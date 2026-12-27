[CmdletBinding()]
param([string]$TargetName)
& (Join-Path $PSScriptRoot '../../tools/verify-edition.ps1') -Edition 'pure' @PSBoundParameters
