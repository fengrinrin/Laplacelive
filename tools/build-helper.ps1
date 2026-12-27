# Rebuild the Windows placement helper from source, without debug information.
param([Parameter(Mandatory)][ValidateSet('pure','milk-green')][string]$Edition)
$ErrorActionPreference='Stop'
$project=Join-Path (Split-Path -Parent $PSScriptRoot) $Edition
$compiler=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if(!(Test-Path -LiteralPath $compiler)){throw 'Windows x64 with .NET Framework 4 is required to build the browser placement helper.'}
Push-Location -LiteralPath $project
try {
  & $compiler /nologo /target:exe /platform:x64 /optimize+ /debug- /out:src\main\PlaceBrowser.exe tools\PlaceBrowser.cs
  if($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath 'src/main/PlaceBrowser.exe')){throw 'Cannot compile PlaceBrowser.cs'}
} finally {Pop-Location}

