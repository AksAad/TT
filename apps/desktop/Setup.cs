using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Windows.Forms;

[assembly: AssemblyTitle("Verakis Setup")]
[assembly: AssemblyProduct("Verakis")]
class Setup {
    static string Hash(Stream stream) {
        using (var sha=SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","").ToLowerInvariant();
    }

    [STAThread]
    static int Main(string[] args) {
        bool quiet=args.Length==1 && args[0]=="--quiet";
        try {
            string root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs","Verakis");
            string target=Path.Combine(root,Build.Name);
            string dir=Path.Combine(target,"Verakis");
            string exe=Path.Combine(dir,"Verakis.exe");
            if (!quiet && MessageBox.Show("Install Verakis for this Windows account? Close any running copy first. Your existing workspace will be preserved.",
                "Verakis Setup",MessageBoxButtons.OKCancel)!=DialogResult.OK) return 2;
            Directory.CreateDirectory(root);
            using (Stream payload=Assembly.GetExecutingAssembly().GetManifestResourceStream("Verakis.zip")) {
                if (Hash(payload)!=Build.Hash) throw new InvalidDataException("The embedded package did not pass verification.");
                payload.Position=0;
                if (!Directory.Exists(target)) {
                    string temp=Path.Combine(root,"staging-"+Guid.NewGuid().ToString("N"));
                    using(var archive=new ZipArchive(payload,ZipArchiveMode.Read)) archive.ExtractToDirectory(temp);
                    Directory.Move(temp,target);
                } else {
                    using(var archive=new ZipArchive(payload,ZipArchiveMode.Read)) {
                        foreach(var entry in archive.Entries) {
                            if (entry.Name.Length==0) continue;
                            using(var input=entry.Open())
                            using(var installed=File.OpenRead(Path.Combine(target,entry.FullName))) {
                                if (Hash(input)!=Hash(installed)) throw new InvalidDataException("The existing installation differs. Move it aside and retry.");
                            }
                        }
                    }
                }
            }
            if(FileVersionInfo.GetVersionInfo(exe).ProductName!="Verakis") throw new InvalidDataException("Invalid application metadata.");
            dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
            foreach(var folder in new[]{Environment.SpecialFolder.DesktopDirectory, Environment.SpecialFolder.Programs}){
                string shortcut=Path.Combine(Environment.GetFolderPath(folder),"Verakis.lnk");
                dynamic link=shell.CreateShortcut(shortcut);
                if(File.Exists(shortcut) && !((string)link.TargetPath).StartsWith(root+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))
                    throw new IOException("Another application owns "+shortcut);
                link.TargetPath=exe;
                link.WorkingDirectory=dir;
                link.IconLocation=Path.Combine(dir,"Verakis.ico")+",0";
                link.Arguments="";
                link.Description="Verakis customer success workspace";
                link.Save();
            }
            if (!quiet && MessageBox.Show("Verakis is installed. Open it now?","Verakis Setup",MessageBoxButtons.YesNo)==DialogResult.Yes)
                Process.Start(new ProcessStartInfo(exe){WorkingDirectory=dir});
            return 0;
        } catch(Exception error) {
            if(!quiet) MessageBox.Show(error.Message,"Verakis setup failed",MessageBoxButtons.OK,MessageBoxIcon.Error);
            return 1;
        }
    }
}
