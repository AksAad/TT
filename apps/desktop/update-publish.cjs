// Offline signing step only. Hosting and publication are separate operations.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { readPolicy, verify, digest, prefix } = require("./updates.cjs");

async function signManifest(policy, installer, privateKey, published = Date.now()) {
  const file = path.basename(installer);
  const version = /^Verakis-(\d+\.\d+\.\d+)-win32-x64-[a-f0-9]{8}-Setup\.exe$/.exec(file)?.[1];
  if (!version) throw Error("Use the versioned output from setup:win.");
  const bytes = fs.statSync(installer).size;
  const sha256 = await digest(installer, bytes);
  const payload = JSON.stringify({ version, file, bytes, sha256, published,
    expires: published + 14 * 86400000, feed: policy.feed });
  const signature = crypto.sign(null, Buffer.from(prefix + payload), privateKey).toString("base64");
  const raw = JSON.stringify({ payload, signature });
  verify(raw, policy, published);
  return raw;
}

async function main() {
  const { VERAKIS_UPDATE_POLICY: policyPath, VERAKIS_SIGNING_KEY: keyPath } = process.env;
  if (!policyPath || !keyPath) throw Error("Supply paths in VERAKIS_UPDATE_POLICY and VERAKIS_SIGNING_KEY.");
  const policy = readPolicy(policyPath);
  const root = path.resolve(__dirname, "../..");
  const keyFile = fs.realpathSync(keyPath);
  const relative = path.relative(fs.realpathSync(root), keyFile);
  if (!relative.startsWith(".." + path.sep) && !path.isAbsolute(relative))
    throw Error("Keep the publisher private key outside the repository.");
  const release = path.join(root, "release");
  const name = fs.readFileSync(path.join(release, "latest.txt"), "utf8").trim();
  if (!/^Verakis-\d+\.\d+\.\d+-win32-x64-[a-f0-9]{8}\.zip$/.test(name))
    throw Error("Unexpected package filename.");
  const zip = path.join(release, name);
  const installer = zip.slice(0, -4) + "-Setup.exe";
  const embedded = execFileSync(path.join(process.env.SystemRoot, "System32/tar.exe"),
    ["-xOf", zip, "Verakis/resources/app/desktop/update-policy.json"], { windowsHide: true, maxBuffer: 4096 });
  if (embedded.toString() !== JSON.stringify(policy)) throw Error("Rebuild with the same publisher policy.");
  const key = crypto.createPrivateKey(fs.readFileSync(keyFile));
  const raw = await signManifest(policy, installer, key);
  const manifest = path.join(release, "latest.json");
  fs.writeFileSync(manifest, raw + "\n");
  console.log("Signed manifest created locally", manifest, "for", installer);
}

if (require.main === module) main().catch(() => {
  console.error("Update signing failed. Verify the release, embedded policy and offline signing key paths.");
  process.exitCode = 1;
});
module.exports = { signManifest };
