// Main process only. The trust root is part of the installation, never supplied
// by the remote workspace, the update manifest or a renderer IPC argument.
const fs = require("node:fs");
const path = require("node:path");
const https = require("node:https");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { pipeline } = require("node:stream/promises");

const maxBytes = 512 * 1024 * 1024;
const day = 86400000;
const policyName = "update-policy.json";
const prefix = "Verakis desktop update v1\n";
const valid = condition => { if (!condition) throw Error("Invalid update"); };
const exact = (value, fields) => valid(value && typeof value === "object" &&
  !Array.isArray(value) && Object.keys(value).sort().join("|") === fields.sort().join("|"));

function versionParts(value) {
  valid(typeof value === "string" && /^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/.test(value));
  const parts = value.split(".").map(Number);
  valid(parts.every(n => n < 65536));
  return parts;
}
function compare(a, b) {
  const x = versionParts(a), y = versionParts(b);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

function readPolicy(file) {
  valid(fs.statSync(file).size <= 4096);
  const policy = JSON.parse(fs.readFileSync(file, "utf8"));
  exact(policy, ["feed", "publicKey"]);
  const url = new URL(policy.feed);
  valid(url.href === policy.feed && url.protocol === "https:" && !url.username && !url.password &&
    !url.search && !url.hash && /^\/(?:[\w.-]+\/)*latest\.json$/.test(url.pathname));
  valid(typeof policy.publicKey === "string" && policy.publicKey.startsWith("-----BEGIN PUBLIC KEY-----"));
  const key = crypto.createPublicKey(policy.publicKey);
  valid(key.asymmetricKeyType === "ed25519");
  // Export only the public key. Never embed arbitrary trailing PEM content.
  return { feed: policy.feed, publicKey: key.export({ type: "spki", format: "pem" }) };
}
function packagePolicy(directory) {
  const file = process.env.VERAKIS_UPDATE_POLICY;
  if (!file) return;
  fs.writeFileSync(path.join(directory, policyName), JSON.stringify(readPolicy(file)), { flag: "wx" });
}

function verify(raw, policy, now = Date.now(), historical = false) {
  valid(raw.length <= 8192);
  const envelope = JSON.parse(raw);
  exact(envelope, ["payload", "signature"]);
  valid(typeof envelope.payload === "string" && typeof envelope.signature === "string");
  const signature = Buffer.from(envelope.signature, "base64");
  valid(signature.length === 64 && signature.toString("base64") === envelope.signature &&
    crypto.verify(null, Buffer.from(prefix + envelope.payload), policy.publicKey, signature));
  const item = JSON.parse(envelope.payload);
  exact(item, ["version", "file", "sha256", "bytes", "published", "expires", "feed"]);
  versionParts(item.version);
  valid(item.feed === policy.feed && typeof item.file === "string" &&
    /^Verakis-[0-9.]+-win32-x64-[a-f0-9]{8}-Setup\.exe$/.test(item.file) &&
    item.file.startsWith("Verakis-" + item.version + "-win32-x64-"));
  valid(Number.isSafeInteger(item.bytes) && item.bytes > 0 && item.bytes <= maxBytes &&
    typeof item.sha256 === "string" && /^[a-f0-9]{64}$/.test(item.sha256));
  valid(Number.isSafeInteger(item.published) && Number.isSafeInteger(item.expires) &&
    item.published > 0 && item.expires > item.published && item.expires - item.published <= 30 * day);
  if (!historical) valid(item.published <= now + 300000 && item.expires > now);
  return item;
}

function request(url, signal) {
  return new Promise((resolve, reject) => {
    valid(url.protocol === "https:");
    const req = https.get(url, { signal, rejectUnauthorized: true, minVersion: "TLSv1.2",
      headers: { "Cache-Control": "no-cache", "Accept-Encoding": "identity" } }, response => {
      if (response.statusCode !== 200 || (response.headers["content-encoding"] || "identity") !== "identity") {
        response.destroy();
        reject(Error("Unexpected update response"));
      } else resolve(response);
    });
    req.setTimeout(20000, () => req.destroy(Error("Update request timed out")));
    req.on("error", reject);
  });
}

async function* bounded(stream, max, hash) {
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += chunk.length;
    valid(bytes <= max);
    hash?.update(chunk);
    yield chunk;
  }
}

async function digest(file, size) {
  const stat = await fs.promises.lstat(file);
  valid(stat.isFile() && stat.size === size && size <= maxBytes);
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

function createUpdater(app, test = {}) {
  const version = app.getVersion();
  const disabled = message => {
    const status = () => ({ configured: false, state: "disabled", version, available: null, checkedAt: null, message });
    return { status, start() {}, check: async () => status(), restart: () => false, applyOnQuit: async () => false };
  };
  const file = test.policy || path.join(__dirname, policyName);
  if (!app.isPackaged || !fs.existsSync(file)) return disabled("No publisher update channel is bundled with this edition.");
  const installRoot = path.resolve(test.root || path.join(process.env.LOCALAPPDATA, "Programs", "Verakis"));
  const installed = path.relative(installRoot, app.getPath("exe")).split(path.sep);
  if (installed.length !== 3 || !/^Verakis-[0-9.]+-win32-x64-[a-f0-9]{8}$/.test(installed[0]) ||
      installed[1] !== "Verakis" || installed[2] !== "Verakis.exe")
    return disabled("Install with Verakis Setup to receive automatic updates.");
  let policy;
  try { policy = readPolicy(file); versionParts(version); }
  catch { return disabled("This installation has an invalid publisher policy. Contact your administrator."); }
  const scope = crypto.createHash("sha256").update(JSON.stringify(policy)).digest("hex").slice(0, 16);
  const cache = path.join(app.getPath("userData"), "updates", scope);
  const record = path.join(cache, "release.json");
  const staged = path.join(cache, "Verakis-Setup.exe");
  const fetchStream = test.request || request;
  const run = test.run || promisify(execFile);
  let state = "idle", message = "Automatic updates are enabled.", available = null, checkedAt = null;
  let timer, active, controller, quitting = false, restartRequested = false;
  const status = () => ({ configured: true, version, state, message, available, checkedAt });
  function set(next, text) { state = next; message = text; }
  async function stage() {
    await fs.promises.mkdir(cache, { recursive: true, mode: 0o700 });
    const previous = fs.existsSync(record) ? verify(fs.readFileSync(record), policy, Date.now(), true) : null;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(300000)]);
    const chunks = [];
    for await (const chunk of bounded(await fetchStream(new URL(policy.feed), signal), 8192)) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    const update = verify(raw, policy);
    if (previous) {
      const delta = compare(update.version, previous.version);
      valid(delta > 0 || (delta === 0 && update.sha256 === previous.sha256 &&
        update.file === previous.file && update.published >= previous.published));
    }
    valid(compare(update.version, version) >= 0);
    if (compare(update.version, version) === 0) {
      await fs.promises.rm(staged, { force: true });
      return set("current", "You have the latest version.");
    }
    available = update.version;
    // Retain a verified high-water mark, including across interrupted downloads.
    const temp = path.join(cache, crypto.randomUUID() + ".part");
    try {
      await fs.promises.writeFile(temp, raw, { flag: "wx", mode: 0o600 });
      await fs.promises.rename(temp, record);
      if ((await digest(staged, update.bytes).catch(() => "")) !== update.sha256) {
        set("downloading", "Downloading the signed update.");
        const hash = crypto.createHash("sha256");
        const stream = await fetchStream(new URL(update.file, policy.feed), signal);
        await pipeline(bounded(stream, update.bytes, hash),
          fs.createWriteStream(temp, { flags: "wx", mode: 0o600 }), { signal });
        valid(hash.digest("hex") === update.sha256 && fs.statSync(temp).size === update.bytes);
        await fs.promises.rename(temp, staged);
      }
    } finally { await fs.promises.rm(temp, { force: true }); }
    set("staged", "Verified update ready. It will install when you close Verakis.");
  }
  function check() {
    if (active) return active;
    if (quitting) return Promise.resolve(status());
    controller = new AbortController();
    set("checking", "Checking for updates…");
    available = null;
    active = stage().catch(() => set("error", "Could not download or verify the update. Check the connection and try again."))
      .finally(() => { checkedAt = new Date().toISOString(); active = null; }).then(status);
    return active;
  }
  function start() {
    if (timer || quitting) return;
    void check();
    timer = setInterval(check, day / 4);
    timer.unref();
  }
  function restart() {
    if (state !== "staged" || quitting || restartRequested) return false;
    restartRequested = true;
    app.quit();
    return true;
  }
  async function applyOnQuit() {
    if (quitting) return false;
    quitting = true;
    clearInterval(timer);
    controller?.abort();
    if (active) await active;
    if (state !== "staged") return false;
    try {
      const update = verify(fs.readFileSync(record), policy);
      valid(compare(update.version, version) > 0 && update.version === available);
      valid(await digest(staged, update.bytes) === update.sha256);
      await run(staged, ["--quiet"], { windowsHide: true, timeout: 180000, cwd: cache });
      const next = path.join(installRoot, update.file.slice(0, -"-Setup.exe".length), "Verakis", "Verakis.exe");
      valid(fs.lstatSync(next).isFile());
      if (restartRequested) app.relaunch({ execPath: next, args: [] });
      await fs.promises.rm(staged, { force: true });
      return true;
    } catch {
      console.error("Update failed. The previous version is retained.");
      return false;
    }
  }
  return { status, start, check, restart, applyOnQuit };
}

module.exports = { createUpdater, packagePolicy, readPolicy, verify, digest, prefix };
