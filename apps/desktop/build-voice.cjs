const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
if (process.platform === "win32") {
  const root = process.env.SystemRoot;
  const csc = path.join(root, "Microsoft.NET/Framework64/v4.0.30319/csc.exe");
  const gac = path.join(root, "Microsoft.NET/assembly/GAC_MSIL/System.Speech");
  const version = fs.existsSync(gac) && fs.readdirSync(gac).find(v=>v.startsWith("v4.0_"));
  if (!version || !fs.existsSync(csc)) {
    console.warn("Windows Speech or .NET Framework is unavailable. Native voice disabled.");
  } else {
    fs.mkdirSync(path.join(__dirname,"build"),{recursive:true});
    execFileSync(csc,["/nologo","/out:build/Vault.exe","/reference:System.Security.dll","Vault.cs"],
      {cwd:__dirname,windowsHide:true,stdio:"inherit"});
    execFileSync(csc,["/nologo","/out:build/Voice.exe","/reference:"+path.join(gac, version, "System.Speech.dll"),"Voice.cs"],
      {cwd:__dirname,windowsHide:true,stdio:"inherit"});
  }
}
