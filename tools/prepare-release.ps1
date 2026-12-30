# Validate both Windows downloads together. This command never publishes.
[CmdletBinding()]
param()
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$tag=$null
$files=@()
$lines=foreach($ed in 'pure','milk-green'){
    $paths=& (Join-Path $PSScriptRoot 'bundle-paths.ps1') -Edition $ed
    if($tag -and $tag -cne $paths.Tag){throw 'Both editions must have the same release tag.'}
    $tag=$paths.Tag
    $qa=Join-Path $root "reports/$ed/v$($paths.Version)"
    $verified=Get-Content -LiteralPath (Join-Path $qa 'release-verification.json') -Raw|ConvertFrom-Json
    $checks=@(Get-Content -LiteralPath (Join-Path $qa 'checks.json') -Raw|ConvertFrom-Json)
    $required=@('unit','rooms','library','yt-extension','following','auth','browser','reconnect','smoke','scale100','privacy')
    $required+=if($ed -eq 'pure'){'pure','appearance','restart'}else{'florist'}
    foreach($suite in $required){
        if($checks.suite -notcontains $suite){throw "$ed missing check $suite"}
    }
    if($checks.Where({$_.code -ne 0}).Count){throw "$ed has a failing check"}
    $asset=[IO.Path]::GetFileName($paths.Archive)
    $hash=(Get-FileHash -LiteralPath $paths.Archive -Algorithm SHA256).Hash
    if($verified.binarySelfTest -ne 0 -or $verified.version -ne $paths.Version -or
       $verified.archive -cne $asset -or $verified.sha256 -ne $hash){
        throw "$ed build does not match the verified archive."
    }
    $url="https://github.com/fengrinrin/Laplacelive/releases/latest/download/$asset"
    foreach($readme in 'README.md',"$ed/README.md"){
        if(!(Get-Content -LiteralPath (Join-Path $root $readme) -Raw).Contains($url)){
            throw "Download URL missing from $readme"
        }
    }
    $files+=$paths.Archive
    $hash.ToLowerInvariant()+'  '+$asset
}
$sumFile=Join-Path $paths.Dist 'SHA256SUMS.txt'
$content=($lines -join "`n")+"`n"
if(Test-Path -LiteralPath $sumFile){
    if([IO.File]::ReadAllText($sumFile) -cne $content){throw 'Keep the previous checksums with the corresponding release.'}
}else{
    [IO.File]::WriteAllText($sumFile,$content,[Text.Encoding]::ASCII)
}
[pscustomobject]@{Tag=$tag;Assets=$files+@($sumFile)}
