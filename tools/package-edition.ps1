# Build one Windows x64 edition using its pinned local Electron installation.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('pure','milk-green')][string]$Edition,
    [ValidatePattern('^[\p{L}\p{N}][\p{L}\p{N}. _-]{0,79}$')]
    [string]$TargetName,
    [string]$RuntimePath,
    [switch]$SkipIcon
)
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

function Set-LiveWallBundleIcon {
    param([string]$Executable, [string]$ImagePath)
    # The local Windows Electron runtime uses group #1, English (US), with
    # four image entries (#1 to #4). Update only these resources on the copy.
    if (-not ('LiveWall.BundleIcon' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.ComponentModel;
using System.Runtime.InteropServices;

namespace LiveWall {
    public static class BundleIcon {
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true, ExactSpelling=true)]
        static extern IntPtr BeginUpdateResourceW(string file, bool replaceAll);
        [DllImport("kernel32.dll", SetLastError=true, ExactSpelling=true)]
        static extern bool UpdateResourceW(IntPtr handle, IntPtr type, IntPtr name, ushort lang, byte[] data, uint size);
        [DllImport("kernel32.dll", SetLastError=true, ExactSpelling=true)]
        static extern bool EndUpdateResourceW(IntPtr handle, bool discard);

        static void Put(IntPtr handle, int type, int id, byte[] data) {
            if (!UpdateResourceW(handle, new IntPtr(type), new IntPtr(id), 1033, data, (uint)data.Length))
                throw new Win32Exception(Marshal.GetLastWin32Error());
        }

        public static void Write(string file, int[] sizes, byte[][] images) {
            if (sizes.Length != images.Length || sizes.Length != 4) throw new ArgumentException("Missing icon image.");
            IntPtr handle = BeginUpdateResourceW(file, false);
            if (handle == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
            bool complete = false;
            try {
                using (MemoryStream group = new MemoryStream())
                using (BinaryWriter writer = new BinaryWriter(group)) {
                    writer.Write((ushort)0);
                    writer.Write((ushort)1);
                    writer.Write((ushort)images.Length);
                    for (int i = 0; i < images.Length; i++) {
                        int size = sizes[i] == 256 ? 0 : sizes[i];
                        writer.Write((byte)size);
                        writer.Write((byte)size);
                        writer.Write((ushort)0);
                        writer.Write((ushort)1);
                        writer.Write((ushort)32);
                        writer.Write((uint)images[i].Length);
                        writer.Write((ushort)(i + 1));
                        Put(handle, 3, i + 1, images[i]); // RT_ICON
                    }
                    writer.Flush();
                    Put(handle, 14, 1, group.ToArray()); // RT_GROUP_ICON
                }
                complete = true;
            } finally {
                if (!EndUpdateResourceW(handle, !complete) && complete)
                    throw new Win32Exception(Marshal.GetLastWin32Error());
            }
        }
    }
}
'@
    }
    Add-Type -AssemblyName System.Drawing
    $sizes = [int[]]@(16, 32, 48, 256)
    $images = [System.Collections.Generic.List[byte[]]]::new()
    $source = [System.Drawing.Image]::FromFile($ImagePath)
    try {
        foreach ($size in $sizes) {
            $bitmap = [System.Drawing.Bitmap]::new($size, $size)
            $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
            $buffer = [System.IO.MemoryStream]::new()
            try {
                $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
                $graphics.DrawImage($source, [System.Drawing.Rectangle]::new(0, 0, $size, $size))
                $bitmap.Save($buffer, [System.Drawing.Imaging.ImageFormat]::Png)
                $images.Add($buffer.ToArray())
            }
            finally {
                $graphics.Dispose()
                $bitmap.Dispose()
                $buffer.Dispose()
            }
        }
    }
    finally { $source.Dispose() }
    [LiveWall.BundleIcon]::Write($Executable, $sizes, $images.ToArray())
}

$isPure = $Edition -eq 'pure'
if (!$TargetName) { $TargetName=if($isPure){'LaplaceLive-Pure-V1.0'}else{'LaplaceLive-MilkGreen-V1.0'} }
if ($TargetName -match '[. ]$|^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])([.]|$)') {
    throw "Invalid Windows bundle name: $TargetName"
}
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).ProviderPath
$project = Join-Path $repo $Edition
if (-not $RuntimePath) { $RuntimePath = Join-Path $project 'node_modules\electron\dist' }
$runtime = (Resolve-Path -LiteralPath $RuntimePath).ProviderPath
$dist = Join-Path (Split-Path -Parent $project) 'dist'
$output = Join-Path $dist $TargetName
$zip = Join-Path $dist ($TargetName + '.zip')
$exeName = if($isPure){'LaplaceLive-Pure.exe'}else{'LaplaceLive.exe'}

# Reserve a new destination. Existing builds, including partial ones, stay intact.
foreach ($item in @($output, $zip)) {
    if (Test-Path -LiteralPath $item) {
        throw "Already exists: $item. Choose a different -TargetName."
    }
}
foreach ($name in @('resources\app', 'resources\app.asar', $exeName)) {
    if (Test-Path -LiteralPath (Join-Path $runtime $name)) {
        throw "Unexpected file or directory in the source runtime: $name"
    }
}

# Ship only the Windows runtime, never the Electron dev shell, install cache,
# user profiles, browser storage, tests or local drafts.
$runtimeFiles = @(
    'electron.exe', 'LICENSE', 'LICENSES.chromium.html', 'version',
    'chrome_100_percent.pak', 'chrome_200_percent.pak', 'resources.pak',
    'd3dcompiler_47.dll', 'dxcompiler.dll', 'electron_wer.dll', 'ffmpeg.dll', 'icudtl.dat',
    'snapshot_blob.bin', 'v8_context_snapshot.bin', 'vk_swiftshader_icd.json',
    'vk_swiftshader.dll', 'vulkan-1.dll'
)
$locales = @(Get-ChildItem -LiteralPath (Join-Path $runtime 'locales') -File |
    Where-Object { $_.Name -cmatch '^[a-z]{2,3}(-[A-Z0-9]{2,3})?\.pak$' } |
    ForEach-Object { 'locales\' + $_.Name })
if ($locales -notcontains 'locales\en-US.pak' -or $locales -notcontains 'locales\zh-CN.pak') {
    throw 'Missing Electron locales.'
}
$runtimeFiles += $locales
$docs = @('README.md', '使用说明.html', 'YouTube 订阅插件安装说明.html')
if(!$isPure){$docs += '明前奶绿设计考据.md'}
foreach ($notice in @('LICENSE', 'LICENSE.md', 'LICENSE.txt', 'NOTICE', 'NOTICE.md', 'THIRD_PARTY_NOTICES.md')) {
    if (Test-Path -LiteralPath (Join-Path $project $notice) -PathType Leaf) { $docs += $notice }
}
$extensionFiles = @('manifest.json', 'feed.js', 'link.js', 'panel.js', 'worker.js', 'README.md')
$sourceFiles = @(
    'main\authManager.js', 'main\authProbe.js', 'main\browserPlayback.js', 'main\followService.js',
    'main\guard.js', 'main\liveService.js', 'main\loginWindow.js', 'main\main.js', 'main\PlaceBrowser.exe',
    'main\selfCheck.js', 'main\store.js', 'main\youtubeFollowing.js',
    'preload\appPreload.js', 'preload\loginBar.js', 'preload\webviewPreload.js',
    'renderer\browser-start.html', 'renderer\browser-start.js', 'renderer\index.html', 'renderer\login.html',
    'renderer\layout.css', 'renderer\player.css', 'renderer\sidebar.css', 'renderer\studio.css', 'renderer\styles.css',
    'renderer\demo\index.html', 'renderer\demo\landscape.js', 'renderer\demo\sample.js',
    'renderer\js\app.js', 'renderer\js\audioEngine.js', 'renderer\js\following.js', 'renderer\js\icons.js',
    'renderer\js\layoutEngine.js', 'renderer\js\preferences.js', 'renderer\js\sidebar.js', 'renderer\js\state.js',
    'renderer\js\studio.js', 'renderer\js\theme.js', 'renderer\js\themeModel.js', 'renderer\js\tileManager.js',
    'renderer\theme\components.css', 'renderer\theme\pure.css', 'renderer\theme\icon.png', 'renderer\theme\logo.svg',
    'renderer\theme\ocean.webp', 'renderer\theme\iris.webp', 'renderer\theme\forest.webp', 'renderer\theme\ember.webp'
)
function Confirm-BundleFiles {
    param([string]$Root, [string[]]$Names)
    foreach ($name in $Names) {
        $path = Join-Path $Root $name
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Missing release file: $name" }
        $file = Get-Item -LiteralPath $path -Force
        if ($file.Length -eq 0 -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Empty or linked release file: $name"
        }
    }
}
function Copy-BundleFile {
    param([string]$From, [string]$To)
    [void][System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($To))
    [System.IO.File]::Copy($From, $To, $false)
}
$source = Join-Path $project 'src'
$extension = Join-Path $project 'youtube-follow'
$icon = Join-Path $source 'renderer\theme\icon.png'
if(!$isPure){
  $sourceFiles=@($sourceFiles | Where-Object {$_ -notlike 'renderer\theme\*' -and $_ -notin @('renderer\js\theme.js','renderer\js\themeModel.js')})
  $sourceFiles+=@('renderer\js\flowerShop.js','renderer\florist\florist.css','renderer\florist\wordmark.svg','renderer\florist\icon.png','renderer\florist\day.png','renderer\florist\sun.png','renderer\florist\night.png','renderer\florist\night-clerk.png')
  $icon=Join-Path $source 'renderer\florist\icon.png'
}
& (Join-Path $PSScriptRoot 'build-helper.ps1') -Edition $Edition
Confirm-BundleFiles $repo @('LICENSE','ASSETS.md')
Confirm-BundleFiles $runtime $runtimeFiles
Confirm-BundleFiles $project ($docs + @('package.json'))
Confirm-BundleFiles $source $sourceFiles
Confirm-BundleFiles $extension $extensionFiles

$manifest = Get-Content -LiteralPath (Join-Path $project 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if ($manifest.main -ne 'src/main/main.js' -or $manifest.version -ne '1.0.0') {
    throw 'Unexpected application entry point or release version.'
}
$runtimeVersion = (Get-Content -Raw -LiteralPath (Join-Path $runtime 'version')).Trim()
if ($manifest.devDependencies.electron -ne $runtimeVersion) {
    throw "Runtime $runtimeVersion does not match project Electron version."
}
if ($manifest.PSObject.Properties['dependencies'] -and
    ($manifest.dependencies.PSObject.Properties | Measure-Object).Count -gt 0) {
    throw 'Include any new runtime dependencies before packaging.'
}
# Preserve Electron app identity for local data. Omit npm scripts and devDependencies.
$appManifest = [ordered]@{name=$manifest.name; version=$manifest.version; main=$manifest.main}
foreach ($key in @('productName', 'description', 'license', 'type')) {
    if ($manifest.PSObject.Properties[$key]) { $appManifest[$key] = $manifest.$key }
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
[void][System.IO.Directory]::CreateDirectory($dist)
New-Item -Path $output -ItemType Directory | Out-Null
foreach ($file in $runtimeFiles) {
    $name = if ($file -eq 'electron.exe') { $exeName }
        elseif ($file -eq 'LICENSE' -and $docs -contains 'LICENSE') { 'LICENSE.electron.txt' }
        else { $file }
    Copy-BundleFile (Join-Path $runtime $file) (Join-Path $output $name)
}
$exe = Join-Path $output $exeName
if (-not $SkipIcon) {
    Set-LiveWallBundleIcon -Executable $exe -ImagePath $icon
}
$appDir = Join-Path $output 'resources\app'
foreach ($name in $sourceFiles) {
    Copy-BundleFile (Join-Path $source $name) (Join-Path $appDir ('src\' + $name))
}
[System.IO.File]::WriteAllText((Join-Path $appDir 'package.json'),
    ($appManifest | ConvertTo-Json), [System.Text.UTF8Encoding]::new($false))
Copy-BundleFile (Join-Path $repo 'LICENSE') (Join-Path $output 'COPYING')
Copy-BundleFile (Join-Path $repo 'ASSETS.md') (Join-Path $output 'ASSETS.md')
foreach ($doc in $docs) {
    Copy-BundleFile (Join-Path $project $doc) (Join-Path $output $doc)
}

# The easy-to-find copy and the in-app fallback must match byte-for-byte.
$topExtension = Join-Path $output 'youtube-follow'
$inAppExtension = Join-Path $appDir 'youtube-follow'
foreach ($name in $extensionFiles) {
    $original = Join-Path $extension $name
    $hash = (Get-FileHash -LiteralPath $original -Algorithm SHA256).Hash
    foreach ($destination in @($topExtension, $inAppExtension)) {
        $copy = Join-Path $destination $name
        Copy-BundleFile $original $copy
        if ((Get-FileHash -LiteralPath $copy -Algorithm SHA256).Hash -ne $hash) {
            throw "Extension copy mismatch: $name"
        }
    }
}

# Keep the batch file ASCII-only. The containing directory can use Unicode.
$batch = @'
@echo off
cd /d "%~dp0"
start "" "%~dp0__EXE__"
'@
$vb = @'
Option Explicit
Dim fso, shell, folder, exe
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
folder = fso.GetParentFolderName(WScript.ScriptFullName)
exe = fso.BuildPath(folder, "__EXE__")
shell.CurrentDirectory = folder
shell.Run Chr(34) & exe & Chr(34), 1, False
'@
[System.IO.File]::WriteAllText((Join-Path $output ('启动'+[IO.Path]::GetFileNameWithoutExtension($exeName)+'.bat')),
    ($batch.Replace('__EXE__', $exeName) -replace '\r?\n', "`r`n") + "`r`n", [System.Text.Encoding]::ASCII)
[System.IO.File]::WriteAllText((Join-Path $output ('启动'+[IO.Path]::GetFileNameWithoutExtension($exeName)+'.vbs')),
    ($vb.Replace('__EXE__', $exeName) -replace '\r?\n', "`r`n") + "`r`n", [System.Text.Encoding]::Unicode)

# CreateFromDirectory opens the archive in create-new mode and includes the
# top-level folder, so extract-all does not scatter runtime files.
[System.IO.Compression.ZipFile]::CreateFromDirectory(
    $output, $zip, [System.IO.Compression.CompressionLevel]::Optimal, $true, [System.Text.Encoding]::UTF8
)
$archive = [System.IO.Compression.ZipFile]::OpenRead($zip)
try {
    $files = @(Get-ChildItem -LiteralPath $output -Force -File -Recurse)
    $entries = @{}
    foreach ($entry in $archive.Entries) {
        $entries[$entry.FullName.Replace('\', '/')] = $entry.Length
    }
    foreach ($file in $files) {
        $relative = $file.FullName.Substring($dist.Length + 1).Replace('\', '/')
        if (-not $entries.ContainsKey($relative) -or $entries[$relative] -ne $file.Length) {
            throw "Missing or truncated ZIP entry: $relative"
        }
    }
}
finally { $archive.Dispose() }
[pscustomobject]@{
    Application = $exe
    Archive = $zip
    Files = $files.Count
    Bytes = (Get-Item -LiteralPath $zip).Length
    SHA256 = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
}
