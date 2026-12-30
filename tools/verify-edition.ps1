# Extract a new local build, compare it to the unpacked distribution and project,
# then run the offline diagnostics on the extracted files only.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidateSet('pure','milk-green')][string]$Edition,
  [ValidatePattern('^[\p{L}\p{N}][\p{L}\p{N}. _-]{0,79}$')]
  [string]$TargetName
)
$ErrorActionPreference='Stop'
$isPure=$Edition -eq 'pure'
$paths=& (Join-Path $PSScriptRoot 'bundle-paths.ps1') -Edition $Edition -TargetName $TargetName
$TargetName=$paths.Folder
$project=Join-Path (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path $Edition
$base=Split-Path -Parent $project
$version=$paths.Version
$qa=Join-Path $base "reports\$Edition\v$version"
$dir=$paths.ApplicationDirectory
$archive=$paths.Archive
$destination=Join-Path $qa ('解压复核 '+(Get-Date -Format yyyyMMdd-HHmmss))
$target=Join-Path $destination $TargetName
if (Test-Path -LiteralPath $destination) { throw 'Please use a fresh output directory' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::ExtractToDirectory($archive,$destination)
function Compare-ReleaseFile([string]$Left,[string]$Right) {
  if((Get-FileHash -LiteralPath $Left -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $Right -Algorithm SHA256).Hash) {
    throw "Content mismatch for $Left"
  }
}
$appInfo=Get-Content -LiteralPath (Join-Path $target 'resources/app/package.json') -Raw |ConvertFrom-Json
if ($appInfo.version -ne $version -or $appInfo.name -ne "laplacelive-$Edition"){throw 'ZIP edition/version mismatch'}
$files=@(Get-ChildItem -LiteralPath $dir -File -Recurse -Force)
if($files.Count -ne @(Get-ChildItem -LiteralPath $destination -File -Recurse -Force).Count){throw 'ZIP file count mismatch'}
foreach($file in $files){
  $rel=$file.FullName.Substring($dir.Length+1)
  Compare-ReleaseFile $file.FullName (Join-Path $target $rel)
  if ($rel -match '(^|\\)(Cookies|Login Data|Session Storage|Local Storage|livewall-data\.json|\.env|node_modules|tests|reports)(\\|$)' -or $rel -match '\.(log|bak|before-import|before-v2)$') {throw "Unwanted content in $rel"}
}
$parts=@('youtube-follow','src')
foreach($part in $parts){
  foreach($file in Get-ChildItem -LiteralPath (Join-Path $project $part) -Recurse -File){
    $rel=$file.FullName.Substring($project.Length+1)
    Compare-ReleaseFile $file.FullName (Join-Path $target "resources\app\$rel")
    if($part -eq 'youtube-follow'){Compare-ReleaseFile $file.FullName (Join-Path $target $rel)}
  }
}
foreach($doc in '使用说明.html','YouTube 订阅插件安装说明.html','README.md'){
  Compare-ReleaseFile (Join-Path $project $doc) (Join-Path $target $doc)
}
Compare-ReleaseFile (Join-Path $base 'LICENSE') (Join-Path $target 'COPYING')
Compare-ReleaseFile (Join-Path $base 'ASSETS.md') (Join-Path $target 'ASSETS.md')
if($isPure -and (Test-Path (Join-Path $target 'resources/app/src/renderer/florist'))){throw 'Mixed edition assets'}
$exe=Join-Path $target $(if($isPure){'LaplaceLive-Pure.exe'}else{'LaplaceLive.exe'})
$proc=Start-Process -FilePath $exe -WorkingDirectory $target -ArgumentList '--self-test' -PassThru -Wait -WindowStyle Hidden
if($proc.ExitCode -ne 0){throw "Self-test failed: $($proc.ExitCode)"}
$result=[ordered]@{version=$version;archive=[IO.Path]::GetFileName($archive);sha256=(Get-FileHash -LiteralPath $archive).Hash;bytes=(Get-Item -LiteralPath $archive).Length;matchedFiles=$files.Count;builtFrom=$dir;extractedTo=$target;binarySelfTest=$proc.ExitCode}
$result | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $qa 'release-verification.json') -Encoding UTF8
$result

