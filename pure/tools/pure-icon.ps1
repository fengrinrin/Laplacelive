# Run with pwsh -STA -File tools/pure-icon.ps1 on Windows.
# Both assets share the same original outlines in a 256-unit coordinate space.
[CmdletBinding()]
param()
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName WindowsBase, PresentationCore
$directory = Join-Path $PSScriptRoot '..\src\renderer\theme'
[void][IO.Directory]::CreateDirectory($directory)

# The exposed edge of the second screen makes the L. The triangle cuts
# through the first screen, so the mark works as a single-color alpha mask.
$rear = 'M44 94Q47 80 61 80H69L50 164Q46 181 62 181H170L167 195Q164 209 150 209H41Q22 209 26 190Z'
$face = 'M89 60Q92 46 106 46H213Q232 46 228 65L208 153Q205 167 191 167H84Q65 167 69 148Z'
$play = 'M129 77Q130 66 140 72L185 99Q197 106 185 113L129 142Q118 147 120 136Z'
$logo = @"
<svg xmlns="http://www.w3.org/2000/svg" viewBox="24 45 206 165" fill="currentColor" aria-label="LaplaceLive Pure" role="img">
  <path d="$rear"/>
  <path fill-rule="evenodd" d="$face $play"/>
</svg>
"@

function New-PureGradient([string]$top, [string]$bottom) {
    $brush = [Windows.Media.LinearGradientBrush]::new()
    $brush.StartPoint = [Windows.Point]::new(0.16,0)
    $brush.EndPoint = [Windows.Point]::new(0.83,1)
    $brush.GradientStops.Add([Windows.Media.GradientStop]::new([Windows.Media.Color]$top,0))
    $brush.GradientStops.Add([Windows.Media.GradientStop]::new([Windows.Media.Color]$bottom,1))
    return $brush
}

$size = 512
$visual = [Windows.Media.DrawingVisual]::new()
$ctx = $visual.RenderOpen()
try {
    $ctx.PushTransform([Windows.Media.ScaleTransform]::new($size/256,$size/256))
    $base = New-PureGradient '#229BFF' '#5033D9'
    $base.GradientStops.Insert(1, [Windows.Media.GradientStop]::new([Windows.Media.Color]'#2868F8',0.45))
    $ctx.DrawRoundedRectangle($base,$null,[Windows.Rect]::new(5,5,246,246),58,58)
    $rim = [Windows.Media.Pen]::new((New-PureGradient '#35CBF4FF' '#070E1546'),1.5)
    $ctx.DrawRoundedRectangle($null,$rim,[Windows.Rect]::new(5.75,5.75,244.5,244.5),57.25,57.25)

    $backPanel = [Windows.Media.Geometry]::Parse($rear)
    $frontPanel = [Windows.Media.Geometry]::Parse("F0 $face $play")
    $ctx.PushTransform([Windows.Media.TranslateTransform]::new(0,2))
    $ctx.DrawGeometry([Windows.Media.Brush]'#20161F87',$null,$backPanel)
    $ctx.DrawGeometry([Windows.Media.Brush]'#20161F87',$null,$frontPanel)
    $ctx.Pop()
    $ctx.DrawGeometry((New-PureGradient '#9DFBFF' '#4DCCFF'),$null,$backPanel)
    $ctx.DrawGeometry((New-PureGradient '#FFFFFF' '#F2FAFF'),$null,$frontPanel)
    $ctx.Pop()
}
finally { $ctx.Close() }

$bitmap = [Windows.Media.Imaging.RenderTargetBitmap]::new($size,$size,96,96,[Windows.Media.PixelFormats]::Pbgra32)
$bitmap.Render($visual)
$encoder = [Windows.Media.Imaging.PngBitmapEncoder]::new()
$encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bitmap))
$stream = [IO.File]::Create((Join-Path $directory 'icon.png'))
try { $encoder.Save($stream) }
finally { $stream.Dispose() }
[IO.File]::WriteAllText((Join-Path $directory 'logo.svg'), $logo + "`n", [Text.UTF8Encoding]::new($false))
