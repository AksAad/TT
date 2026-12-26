// No network or executable is used. Fixtures use ephemeral keys and byte strings.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const crypto = require("node:crypto");
const path = require("node:path");
const os = require("node:os");
const { Readable } = require("node:stream");
const { createUpdater, packagePolicy, readPolicy, verify, prefix } = require("./updates.cjs");
const { signManifest } = require("./update-publish.cjs");
const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const policy = { feed: "https://updates.example.test/windows/latest.json",
  publicKey: publicKey.export({ type: "spki", format: "pem" }) };

function signed(item) {
  const payload = JSON.stringify(item);
  const signature = crypto.sign(null, Buffer.from(prefix + payload), privateKey).toString("base64");
  return Buffer.from(JSON.stringify({ payload, signature }));
}
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "verakis-update-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const file = path.join(root, "policy.json");
  fs.writeFileSync(file, JSON.stringify(policy));
  const bytes = Buffer.from("Synthetic setup fixture only");
  const item = { file: "Verakis-1.10.0-win32-x64-beefcafe-Setup.exe", version: "1.10.0",
    bytes: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
    feed: policy.feed, published: Date.now(), expires: Date.now() + 86400000 };
  const app = {
    isPackaged: true, getVersion: () => "1.9.5",
    getPath: key => key === "exe" ? path.join(root, "Verakis-1.9.5-win32-x64-deadbeef", "Verakis", "Verakis.exe") : root,
    quit() { f.quit++; }, relaunch(data) { f.relaunch = data; },
  };
  const f = { root, file, item, app, bytes, manifest: signed(item), download: bytes, quit: 0, runs: 0, urls: [] };
  const deps = { root, policy: file,
    request(url) {
      f.urls.push(url.href);
      if (f.offline) throw Error("Synthetic network failure");
      return Readable.from([url.href === policy.feed ? f.manifest : f.download]);
    },
    async run(exe, args, options) {
      assert.deepEqual(fs.readFileSync(exe), bytes);
      assert.deepEqual(args, ["--quiet"]);
      assert.equal(options.windowsHide, true);
      f.runs++;
      if (f.setupFailure) throw Error("Synthetic setup error");
      f.next = path.join(root, item.file.slice(0, -10), "Verakis", "Verakis.exe");
      fs.mkdirSync(path.dirname(f.next), { recursive: true });
      fs.writeFileSync(f.next, bytes);
    },
  };
  f.make = () => createUpdater(app, deps);
  return f;
}

test("automatic startup coalesces checks and applies once on clean exit", async t => {
  const f = fixture(t);
  const updater = f.make();
  updater.start();
  updater.start();
  assert.equal((await updater.check()).state, "staged");
  assert.deepEqual(f.urls, [policy.feed, new URL(f.item.file, policy.feed).href]);
  assert.equal(f.runs, 0);
  assert.equal(await updater.applyOnQuit(), true);
  assert.equal(await updater.applyOnQuit(), false);
  assert.equal(f.runs, 1);
  assert.equal(f.relaunch, undefined);
});
test("publisher signature matches pin and explicitly requested restart targets new build", async t => {
  const f = fixture(t);
  const installer = path.join(f.root, f.item.file);
  fs.writeFileSync(installer, f.bytes);
  const raw = await signManifest(policy, installer, privateKey);
  await assert.rejects(signManifest(policy, installer, crypto.generateKeyPairSync("ed25519").privateKey));
  f.manifest = Buffer.from(raw);
  const updater = f.make();
  assert.equal(updater.restart(), false);
  assert.equal((await updater.check()).available, f.item.version);
  assert.equal(updater.restart(), true);
  assert.equal(f.quit, 1);
  assert.equal(await updater.applyOnQuit(), true);
  assert.deepEqual(f.relaunch, { execPath: f.next, args: [] });
});
test("publisher policy is validated and bundled without unrelated PEM text", t => {
  const f = fixture(t);
  const prior = process.env.VERAKIS_UPDATE_POLICY;
  try {
    process.env.VERAKIS_UPDATE_POLICY = f.file;
    fs.writeFileSync(f.file, JSON.stringify({ ...policy, publicKey: policy.publicKey + "ignored" }));
    packagePolicy(f.root);
    assert.deepEqual(readPolicy(path.join(f.root, "update-policy.json")), policy);
  } finally {
    if (prior === undefined) delete process.env.VERAKIS_UPDATE_POLICY;
    else process.env.VERAKIS_UPDATE_POLICY = prior;
  }
  for (const feed of ["http://updates.example.test/latest.json", "https://user@host/latest.json",
    "https://host/latest.json?token=abc", "file:///local/latest.json"]) {
    fs.writeFileSync(f.file, JSON.stringify({ ...policy, feed }));
    assert.equal(f.make().status().state, "disabled");
  }
  fs.unlinkSync(f.file);
  assert.equal(f.make().status().configured, false);
});
test("reject wrong signature, feed, expiry, platform, oversized metadata or executable", async t => {
  const f = fixture(t);
  assert.throws(() => verify(f.manifest, { ...policy, publicKey: crypto.generateKeyPairSync("ed25519").publicKey }));
  for (const change of [{ feed: "https://example.test/latest.json" }, { expires: Date.now() - 1 },
    { file: "../" + f.item.file }, { file: f.item.file.replace("x64", "arm64") },
    { bytes: 1024 ** 3 }, { published: Date.now() + 600000 }, { unknown: 1 }]) {
    assert.throws(() => verify(signed({ ...f.item, ...change }), policy));
  }
  f.manifest = Buffer.alloc(8193);
  assert.equal((await f.make().check()).state, "error");
  assert.deepEqual(f.urls, [policy.feed]);
});
test("current version skips download and older version is refused", async t => {
  const f = fixture(t);
  f.app.getVersion = () => f.item.version;
  assert.equal((await f.make().check()).state, "current");
  f.app.getVersion = () => "2.0.0";
  assert.equal((await f.make().check()).state, "error");
  assert.equal(f.urls.length, 2);
});
test("retries after offline, corrupt, short and oversized downloads", async t => {
  const f = fixture(t), updater = f.make();
  f.offline = true;
  assert.equal((await updater.check()).state, "error");
  f.offline = false;
  for (const n of [f.bytes.length, 1, f.bytes.length + 1]) {
    f.download = Buffer.alloc(n);
    assert.equal((await updater.check()).state, "error");
  }
  f.download = f.bytes;
  assert.equal((await updater.check()).state, "staged");
  assert.equal(await updater.applyOnQuit(), true);
});
test("replay protection survives restart, including after an interrupted update", async t => {
  const f = fixture(t);
  f.download = Buffer.alloc(2);
  assert.equal((await f.make().check()).state, "error");
  f.download = f.bytes;
  f.manifest = signed({ ...f.item, version: "1.9.6", file: f.item.file.replace("1.10.0", "1.9.6") });
  assert.equal((await f.make().check()).state, "error");
  f.manifest = signed({ ...f.item, sha256: "0".repeat(64) });
  assert.equal((await f.make().check()).state, "error");
  assert.equal(f.urls.length, 4);
});
test("staging tamper check blocks execution", async t => {
  const f = fixture(t), updater = f.make();
  assert.equal((await updater.check()).state, "staged");
  const directory = path.join(f.root, "updates");
  const stage = path.join(directory, fs.readdirSync(directory)[0], "Verakis-Setup.exe");
  fs.writeFileSync(stage, Buffer.alloc(f.bytes.length));
  assert.equal(await updater.applyOnQuit(), false);
  assert.equal(f.runs, 0);
});
test("installer failure never opens the new executable", async t => {
  const f = fixture(t), updater = f.make();
  f.setupFailure = true;
  await updater.check();
  updater.restart();
  assert.equal(await updater.applyOnQuit(), false);
  assert.equal(f.runs, 1);
  assert.equal(f.relaunch, undefined);
});
