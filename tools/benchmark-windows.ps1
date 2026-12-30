# Use two local, trusted edition roots, or two extracted Windows package folders.
# The two runs always use the same pinned Electron runtime, synthetic data and isolated profiles.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidateSet('pure','milk-green')][string]$Edition,
  [Parameter(Mandatory)][string]$Baseline,
  [string]$Candidate,
  [ValidateRange(1,9)][int]$Rounds=3,
  [string]$ReportDirectory
)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$project=Join-Path $root $Edition
if(!$Candidate){$Candidate=$project}
if(!$ReportDirectory){$ReportDirectory=Join-Path $root ("reports/benchmark-"+(Get-Date -Format 'yyyyMMdd-HHmmss'))}
$report=Join-Path $ReportDirectory $Edition
if(Test-Path -LiteralPath $report){throw 'Please use a new report directory'}
[void][IO.Directory]::CreateDirectory($report)
function Resolve-EditionRoot([string]$Folder) {
  if(Test-Path -LiteralPath (Join-Path $Folder 'resources/app/src/main/main.js')){$Folder=Join-Path $Folder 'resources/app'}
  if(!(Test-Path -LiteralPath (Join-Path $Folder 'src/main/main.js'))){throw 'Missing application code'}
  $manifest=Get-Content -LiteralPath (Join-Path $Folder 'package.json') -Raw|ConvertFrom-Json
  $expected=Get-Content -LiteralPath (Join-Path $project 'package.json') -Raw|ConvertFrom-Json
  if($manifest.name -ne $expected.name){throw 'Edition mismatch'}
  return (Resolve-Path -LiteralPath $Folder).Path
}
$electron=Join-Path $project 'node_modules/.bin/electron.cmd'
$roots=@{baseline=(Resolve-EditionRoot $Baseline);candidate=(Resolve-EditionRoot $Candidate)}
for($i=1;$i -le $Rounds;$i++){
  $order=if($i%2){'baseline','candidate'}else{'candidate','baseline'}
  foreach($variant in $order){
    $file=Join-Path $report "$variant-$i.json"
    & $electron (Join-Path $PSScriptRoot 'performance-smoke.cjs') $roots[$variant] $file > (Join-Path $report "$variant-$i.log")
    if($LASTEXITCODE -or !(Test-Path -LiteralPath $file)){throw "UI benchmark failed in $variant round $i"}
    $run=Get-Content -LiteralPath $file -Raw|ConvertFrom-Json
    Write-Host ("{0} / {1} / {2}   live refresh {3:N2} ms   chat {4:N2} ms" -f $Edition,$variant,$i,$run.roomChange.medianMs,$run.chatAppend.medianMs)
  }
}
& node (Join-Path $project 'tests/store-perf.bench.cjs') (Join-Path $roots.baseline 'src/main/store.js') 2000 15 (Join-Path $roots.candidate 'src/main/store.js') (Join-Path $report 'store.json') > (Join-Path $report 'store.log')
if($LASTEXITCODE){throw 'Store benchmark failed'}
& $electron (Join-Path $project 'tests/preload-perf-bench.cjs') (Join-Path $roots.baseline 'src/preload/webviewPreload.js') (Join-Path $roots.candidate 'src/preload/webviewPreload.js') > (Join-Path $report 'preload.log')
if($LASTEXITCODE){throw 'Danmaku benchmark failed'}
$chat=@(Get-Content -LiteralPath (Join-Path $report 'preload.log')|Where-Object {$_ -match '^\{'}|ForEach-Object {$_|ConvertFrom-Json})
if($chat.Count -ne 4 -or ($chat.shown|Sort-Object -Unique).Count -ne 1){throw 'Inconsistent danmaku counts'}
$chat|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $report 'preload.json') -Encoding utf8
Write-Host "Verified $Edition benchmark results in $report"
