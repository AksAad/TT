# Install a locally built and tested desktop package for the current user.
$ErrorActionPreference = 'Stop'
$release = Join-Path $PSScriptRoot '../../release'
$name = (Get-Content -LiteralPath (Join-Path $release 'latest.txt') -Raw).Trim()
if ($name -notmatch '^Verakis-\d+\.\d+\.\d+-win32-x64-[a-f0-9]{8}\.zip$') { throw 'Invalid package name' }
$zip = Join-Path $release $name
$sha = [Security.Cryptography.SHA256]::Create()
$stream = [IO.File]::OpenRead($zip)
try { $hash = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '') }
finally { $stream.Dispose(); $sha.Dispose() }
if ((Get-Content -LiteralPath "$zip.sha256" -Raw).Trim() -ne "$hash  $name") { throw 'ZIP checksum mismatch' }
$root = Join-Path $env:LOCALAPPDATA 'Programs\Verakis'
$build = Join-Path $root ([IO.Path]::GetFileNameWithoutExtension($name))
$dir = Join-Path $build 'Verakis'
$exe = Join-Path $dir 'Verakis.exe'
$ico = Join-Path $dir 'Verakis.ico'
$shell = New-Object -ComObject WScript.Shell
$links = foreach ($folder in 'DesktopDirectory','Programs') {
    $path = Join-Path ([Environment]::GetFolderPath($folder)) 'Verakis.lnk'
    $link = $shell.CreateShortcut($path)
    if ((Test-Path -LiteralPath $path) -and !$link.TargetPath.StartsWith("$root\", [StringComparison]::OrdinalIgnoreCase)) {
        throw "Refusing to replace unrelated shortcut $path"
    }
    $link
}
if (!(Test-Path -LiteralPath $build)) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, $build)
}
$version = (Get-Item -LiteralPath $exe).VersionInfo
if ($version.ProductName -ne 'Verakis' -or $version.OriginalFilename -ne 'Verakis.exe' -or !(Test-Path -LiteralPath $ico)) {
    throw 'Missing Verakis branding'
}
foreach ($link in $links) {
    $link.TargetPath = $exe
    $link.Arguments = ''
    $link.WorkingDirectory = $dir
    $link.IconLocation = "$ico,0"
    $link.Description = 'Verakis customer success workspace'
    $link.Save()
    $saved = $shell.CreateShortcut($link.FullName)
    if ($saved.TargetPath -ne $exe -or $saved.IconLocation.Split(',')[0] -ne $ico) { throw 'Shortcut verification failed' }
    Write-Output $link.FullName
}
Write-Output $exe
Write-Output $ico
