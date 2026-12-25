// Build only from a locally verified release ZIP, with no downloads at install time.
const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");
const assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const release=path.resolve(__dirname,"../../release");
const name=fs.readFileSync(path.join(release,"latest.txt"),"utf8").trim();
assert.match(name,/^Verakis-\d+\.\d+\.\d+-win32-x64-[a-f0-9]{8}\.zip$/);
const zip=path.join(release,name);
const digest=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const hash=digest(zip);
assert.equal(fs.readFileSync(zip+".sha256","utf8").trim(),hash+"  "+name);
const output=zip.slice(0,-4)+"-Setup.exe";
const build=path.join(__dirname,"build");
fs.mkdirSync(build,{recursive:true});
const code=path.join(build,"Payload.cs");
const icon=path.join(build,"Setup.ico");
fs.writeFileSync(code,'static class Build { public const string Name="'+name.slice(0,-4)+'"; public const string Hash="'+hash+'"; }');
fs.writeFileSync(icon,execFileSync(path.join(process.env.SystemRoot,"System32/tar.exe"),["-xOf",zip,"Verakis/Verakis.ico"],{windowsHide:true}));
const csc=path.join(process.env.SystemRoot,"Microsoft.NET/Framework64/v4.0.30319/csc.exe");
execFileSync(csc,["/nologo","/target:winexe","/platform:x64","/optimize+","/win32icon:"+icon,
  "/reference:System.IO.Compression.dll","/reference:System.IO.Compression.FileSystem.dll",
  "/reference:System.Windows.Forms.dll","/reference:Microsoft.CSharp.dll","/out:"+output,
  "/resource:"+zip+",Verakis.zip",code,path.join(__dirname,"Setup.cs")],{windowsHide:true,stdio:"inherit"});
fs.writeFileSync(output+".sha256",digest(output)+"  "+path.basename(output)+"\n");
console.log(output);
