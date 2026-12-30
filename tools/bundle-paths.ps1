# The ZIP name is part of the public releases/latest/download contract.
# Keep versions in the build directory and ZIP root, not in the public filename.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidateSet('pure','milk-green')][string]$Edition,
  [string]$TargetName
)
$ErrorActionPreference='Stop'
$repo=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$manifest=Get-Content -LiteralPath (Join-Path $repo "$Edition/package.json") -Raw -Encoding UTF8 | ConvertFrom-Json
if($manifest.name -ne "laplacelive-$Edition" -or $manifest.version -notmatch '^(\d+\.\d+)\.(\d+)$'){
  throw 'Unexpected edition or version in package.json'
}
$tag='V'+$Matches[1]
if($Matches[2] -ne '0'){$tag='V'+$manifest.version}
$dist=Join-Path $repo 'dist'
if ($TargetName) {
  if($TargetName -notmatch '^[\p{L}\p{N}][\p{L}\p{N}. _-]{0,79}$' -or
     $TargetName -match '[. ]$|^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])([.]|$)'){
    throw 'Invalid Windows bundle name'
  }
  $asset="$TargetName.zip"
} else {
  $stem=if($Edition -eq 'pure'){'LaplaceLive-Pure'}else{'LaplaceLive-MilkGreen'}
  $dist=Join-Path $dist $tag
  $TargetName="$stem-$tag"
  $asset="$stem.zip"
}
[pscustomobject]@{
  Version=$manifest.version
  Tag=$tag
  Folder=$TargetName
  Dist=$dist
  ApplicationDirectory=(Join-Path $dist $TargetName)
  Archive=(Join-Path $dist $asset)
}
