using System;
using System.IO;
using System.Security.Cryptography;

// Key material only travels over anonymous stdin/stdout pipes.
class Vault {
    static int Main(string[] args) {
        try {
            if (args.Length != 1 || (args[0] != "protect" && args[0] != "open")) return 2;
            using (var input = new MemoryStream()) {
                Console.OpenStandardInput().CopyTo(input);
                byte[] output = args[0] == "protect"
                    ? ProtectedData.Protect(input.ToArray(), null, DataProtectionScope.CurrentUser)
                    : ProtectedData.Unprotect(input.ToArray(), null, DataProtectionScope.CurrentUser);
                using (var stream = Console.OpenStandardOutput()) stream.Write(output, 0, output.Length);
            }
            return 0;
        } catch { return 1; }
    }
}
