[CmdletBinding()]
param([string]$TargetName,[string]$RuntimePath,[switch]$SkipIcon)
& (Join-Path $PSScriptRoot '../../tools/package-edition.ps1') -Edition 'pure' @PSBoundParameters
