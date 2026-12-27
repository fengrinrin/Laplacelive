# Windows x64, PowerShell 7, Node 24. Only the explicit -Online tests use real platform pages.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidateSet('pure','milk-green')][string]$Edition,
  [switch]$UseExistingBuild,
  [switch]$Online
)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$project=Join-Path $root $Edition
$version=(Get-Content -LiteralPath (Join-Path $project 'package.json') -Raw -Encoding UTF8 |ConvertFrom-Json).version
$out=Join-Path $root "reports\$Edition\v$version"
[void][IO.Directory]::CreateDirectory($out)
$summary=@()
function Invoke-Check([string]$Name,[string]$Command,[string[]]$Arguments){
  $log=Join-Path $out "$Name.log"
  $time=[Diagnostics.Stopwatch]::StartNew()
  & $Command @Arguments *> $log
  $status=$LASTEXITCODE
  $record=[ordered]@{suite=$Name;code=$status;seconds=[Math]::Round($time.Elapsed.TotalSeconds,2)}
  $script:summary+=$record
  $script:summary | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $out 'checks.json') -Encoding UTF8
  Write-Host ("{0} / {1}  exit={2}, {3}s" -f $Edition,$Name,$status,$record.seconds)
  if($status -ne 0) {
    if(!$Online){Get-Content -LiteralPath $log -TotalCount 12|ForEach-Object {$_.Substring(0,[Math]::Min(220,$_.Length))}}
    throw "Check failed in $Name"
  }
}
Push-Location -LiteralPath $project
try {
  if(!$UseExistingBuild){
    Invoke-Check 'install' 'npm.cmd' @('ci','--no-audit','--no-fund')
    Invoke-Check 'runtime' 'node' @('node_modules/electron/install.js')
  }
  Invoke-Check 'unit' 'node' @('--experimental-vm-modules','--test')
  Get-Content (Join-Path $out 'unit.log') -Tail 8 | Write-Host
  if(!$UseExistingBuild){
    & ./tools/package.ps1 | Format-List | Out-Host
    & ./tools/verify-release.ps1 | Out-Host
  }
  $verified=Get-Content (Join-Path $out 'release-verification.json') -Raw | ConvertFrom-Json
  $target=$verified.extractedTo
  if($verified.binarySelfTest -ne 0 -or !(Test-Path -LiteralPath $target)){throw 'The verified extract is missing.'}
  $electron=(Resolve-Path './node_modules/.bin/electron.cmd').Path
  $theme=if($Edition -eq 'pure'){'pure'}else{'florist'}
  $cases=@($theme,'yt-extension','following','auth','browser','reconnect','smoke')
  if($Edition -eq 'pure'){$cases+='appearance'}
  foreach($name in $cases) {
    $file=if($name -eq 'smoke'){'tests/smoke.cjs'}else{"tests/$name-smoke.cjs"}
    Invoke-Check $name $electron @($file,"--package-dir=$target")
  }
  Invoke-Check 'scale100' $electron @("tests/$theme-smoke.cjs","--package-dir=$target",'--standard-scale')
  if($Edition -eq 'pure'){
    Invoke-Check 'restart' 'node' @('tests/restart-smoke.cjs',(Join-Path $root "dist/$([IO.Path]::GetFileName($target))"),$target)
  }
  Invoke-Check 'privacy' 'node' @('../tools/privacy-scan.cjs','--runtime','node_modules/electron/dist',$target)
  if($Online){
    & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:exe /platform:x64 /optimize+ /debug- "/out:$out\TestBrowserContinuity.exe" tools\TestBrowserContinuity.cs
    if($LASTEXITCODE){throw 'Anonymous browser test helper compilation failed.'}
    foreach($name in 'guest-login','continuity'){
      Invoke-Check $name $electron @("tests/$name-smoke.cjs","--package-dir=$target")
    }
  }
  Write-Host "$Edition verified $($verified.matchedFiles) files, SHA256 $($verified.sha256)"
} finally {Pop-Location}

