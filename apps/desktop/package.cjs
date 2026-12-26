// Package only a prebuilt Windows renderer and desktop runtime. No compiler or API at launch.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createHash, randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const root = path.resolve(__dirname, "../..");
const { version, devDependencies } = require("../../package.json");
const web = path.join(root, "apps/web");
const dist = path.join(web, "dist");
const runtime = path.dirname(require("electron"));
const release = path.join(root, "release");
const tar = path.join(process.env.SystemRoot, "System32/tar.exe");

assert.equal(process.platform, "win32", "Run on Windows with the pinned Electron dependency.");
assert.equal(process.arch, "x64", "Use x64 Node and Electron.");
assert.match(version, /^\d+\.\d+\.\d+$/);
assert.equal(fs.readFileSync(path.join(runtime, "version"), "utf8").trim(), devDependencies.electron);
assert.ok(fs.statSync(path.join(__dirname, "build/Voice.exe")).mtimeMs >=
  fs.statSync(path.join(__dirname, "Voice.cs")).mtimeMs, "Rebuild voice with pnpm desktop:build.");

const runtimeFiles = [
  "chrome_100_percent.pak", "chrome_200_percent.pak", "d3dcompiler_47.dll",
  "dxcompiler.dll", "electron_wer.dll", "ffmpeg.dll", "icudtl.dat",
  "LICENSE", "LICENSES.chromium.html", "resources.pak", "snapshot_blob.bin",
  "v8_context_snapshot.bin", "version", "vk_swiftshader.dll", "vk_swiftshader_icd.json",
  "vulkan-1.dll",
];
const knownSecrets = Object.entries(process.env)
  .filter(([name, value]) => /(?:_SECRET|_TOKEN|_PASSWORD|_API_KEY|DATABASE_URL)$/.test(name) && value.length >= 12)
  .map(([, value]) => value);

function copy(source, target) {
  assert.ok(fs.lstatSync(source).isFile() && fs.statSync(source).size > 0, "Expected a regular non-empty file " + source);
  if (/\.(?:c?js|html|css|svg|webmanifest)$/.test(source) && !source.startsWith(runtime + path.sep)) {
    const content = fs.readFileSync(source, "utf8");
    assert.ok(!/verakis-demo|admin@verakis\.io|-----BEGIN [A-Z ]*PRIVATE KEY-----|postgres(?:ql)?:\/\/\S+:\S+@|sk-(?:proj-|or-)?[a-zA-Z0-9_-]{24,}/.test(content)
      && !knownSecrets.some(value => content.includes(value)), "Potential credential in " + source);
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
}

function brandWindowsApp(dir) {
  const { NtExecutable, NtExecutableResource, Resource, Data } = require("resedit");
  const png = fs.readFileSync(path.join(__dirname, "verakis.png"));
  assert.equal(png.readUInt32BE(16), 256);
  assert.equal(png.readUInt32BE(20), 256);
  const icon = new Data.IconFile();
  icon.icons.push({ data: Data.RawIconItem.from(png, 256, 256, 32) });
  fs.writeFileSync(path.join(dir, "Verakis.ico"), Buffer.from(icon.generate()), { flag: "wx" });

  // Only modify the staged application. The stock Electron signature cannot
  // cover custom resources. Sign the finished program separately for release.
  const exe = NtExecutable.from(fs.readFileSync(path.join(runtime, "electron.exe")), { ignoreCert: true });
  const resources = NtExecutableResource.from(exe);
  const groups = Resource.IconGroupEntry.fromEntries(resources.entries);
  assert.equal(groups.length, 1);
  Resource.IconGroupEntry.replaceIconsForResource(resources.entries, groups[0].id, groups[0].lang,
    icon.icons.map(item => item.data));
  const [info] = Resource.VersionInfo.fromEntries(resources.entries);
  for (const locale of info.getAllLanguagesForStringValues()) {
    info.setFileVersion(version, locale.lang);
    info.setProductVersion(version, locale.lang);
    info.setStringValues(locale, {
      FileDescription: "Verakis", ProductName: "Verakis", InternalName: "Verakis",
      OriginalFilename: "Verakis.exe", CompanyName: "Verakis",
    });
  }
  info.outputToResourceEntries(resources.entries);
  resources.outputResource(exe);
  fs.writeFileSync(path.join(dir, "Verakis.exe"), Buffer.from(exe.generate()), { flag: "wx" });
}

function assemble(dir) {
  const app = path.join(dir, "resources/app");
  fs.mkdirSync(dir);
  brandWindowsApp(dir);
  for (const name of runtimeFiles) copy(path.join(runtime, name), path.join(dir, name));
  for (const name of fs.readdirSync(path.join(runtime, "locales"))) {
    assert.match(name, /^[\w-]+\.pak$/);
    copy(path.join(runtime, "locales", name), path.join(dir, "locales", name));
  }
  for (const name of ["main.cjs", "voice.cjs", "preload.cjs", "standalone.cjs", "startup.html", "verakis.png",
    "management.cjs","workspace-target.cjs","updates.cjs","backup.cjs","build/Voice.exe", "build/Vault.exe"]) {
    copy(path.join(__dirname, name), path.join(app, "desktop", name));
  }
  require("./updates.cjs").packagePolicy(path.join(app,"desktop"));
  const postgres = path.join(root,"node_modules/@embedded-postgres/windows-x64");
  fs.cpSync(path.join(postgres,"native"),path.join(dir,"resources/postgres"),{recursive:true});
  copy(path.join(postgres,"LICENSE.md"),path.join(dir,"LICENSE.embedded-postgres.md"));
  copy(path.join(__dirname,"LICENSE.postgresql.txt"),path.join(dir,"LICENSE.postgresql.txt"));
  const service = path.join(app,"service");
  const build=require("esbuild").buildSync({
    entryPoints:[path.join(root,"apps/api/desktop-service.cjs")],bundle:true,
    platform:"node",target:"node22",format:"cjs",outfile:path.join(service,"api.cjs"),
    external:["pg-native","@fastify/swagger","@fastify/swagger-ui"],legalComments:"eof",metafile:true,
  });
  const notices=new Set();
  // Load the bundle as a library, keeping the standalone API and migration
  // CLI entrypoints inactive in Electron's utility process.
  fs.writeFileSync(path.join(service,"worker.cjs"),'require("./api.cjs");\n');
  for(const file of Object.keys(build.metafile.inputs)){
    if(!file.includes("node_modules/")) continue;
    let folder=path.resolve(path.dirname(file));
    while(folder.startsWith(root+path.sep) && !fs.existsSync(path.join(folder,"package.json"))) folder=path.dirname(folder);
    if(!folder.startsWith(root+path.sep)) continue;
    const pkg=JSON.parse(fs.readFileSync(path.join(folder,"package.json"),"utf8"));
    const license=fs.readdirSync(folder).find(name=>/^licen[cs]e(\.(txt|md))?$/i.test(name));
    notices.add(pkg.name+" "+pkg.version+" "+pkg.license+"\n"+(license?fs.readFileSync(path.join(folder,license),"utf8"):""));
  }
  fs.writeFileSync(path.join(dir,"LICENSE.service.txt"),[...notices].join("\n\n"));
  const migrations=path.join(root,"apps/api/src/db/migrations");
  for(const file of fs.readdirSync(migrations).filter(f=>f.endsWith(".sql")))
    copy(path.join(migrations,file),path.join(service,"migrations",file));
  fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({
    name: "verakis", productName: "Verakis", version, main: "desktop/main.cjs",
  }, null, 2));
  copy(path.join(web, "node_modules/@fontsource-variable/geist/LICENSE"), path.join(dir, "LICENSE.geist.txt"));
  copy(path.join(dist, "index.html"), path.join(app, "web/dist/index.html"));
  const assets = fs.readdirSync(path.join(dist, "assets"));
  for (const name of assets) {
    assert.match(name, /^(?:verakis\.svg|app\.webmanifest|geist-[\w-]+\.woff2|[\w.-]+-[\w-]{8,}\.(?:css|js))$/);
    copy(path.join(dist, "assets", name), path.join(app, "web/dist/assets", name));
  }
  const html = fs.readFileSync(path.join(dist, "index.html"), "utf8");
  for (const [, asset] of html.matchAll(/(?:src|href)="\/assets\/([^"]+)"/g)) {
    assert.ok(assets.includes(asset), "Missing renderer asset " + asset);
  }
  assert.ok(assets.some(name => name.endsWith(".js") && html.includes("/assets/" + name)));
  console.log("Bundled Electron", devDependencies.electron, "with", assets.join(", "));
}

const staging = fs.mkdtempSync(path.join(os.tmpdir(), "verakis-package-"));
try {
  assemble(path.join(staging, "Verakis"));
  fs.mkdirSync(release, { recursive: true });
  const name = "Verakis-" + version + "-win32-x64-" + randomUUID().slice(0, 8) + ".zip";
  const archive = path.join(release, name);
  assert.ok(!fs.existsSync(archive));
  execFileSync(tar, ["-a", "-cf", archive, "-C", staging, "Verakis"], { windowsHide: true });
  const digest = createHash("sha256").update(fs.readFileSync(archive)).digest("hex");
  fs.writeFileSync(archive + ".sha256", digest + "  " + name + "\n", { flag: "wx" });
  fs.writeFileSync(path.join(release, "latest.txt"), name + "\n");
  console.log("Unsigned Windows x64 portable ZIP", archive, "\nSHA-256", digest);
} finally {
  if (path.dirname(staging) === path.resolve(os.tmpdir()) && path.basename(staging).startsWith("verakis-package-")) {
    fs.rmSync(staging, { recursive: true, force: true, maxRetries: 4 });
  }
}
