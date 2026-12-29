# Builds bin\Toolbox-Setup-<version>.exe from bin\toolbox.exe with Inno Setup 6.
# Run through `wails3 task installer` (builds the app first), or directly to
# package the exe that is already in bin\:
#   powershell -NoProfile -ExecutionPolicy Bypass -File build\windows\installer\make-installer.ps1
param(
  [string]$Exe = ""
)
$ErrorActionPreference = "Stop"

$root = (Resolve-Path (Join-Path $PSScriptRoot "..\..\..")).Path
if (-not $Exe) { $Exe = Join-Path $root "bin\toolbox.exe" }
if (-not (Test-Path $Exe)) { throw "No app to package at $Exe. Build it first: wails3 build" }
$Exe = (Resolve-Path $Exe).Path

# Inno Setup's compiler: on PATH, or in one of its usual install folders.
$iscc = $null
$cmd = Get-Command ISCC.exe -ErrorAction SilentlyContinue
if ($cmd) { $iscc = $cmd.Source }
if (-not $iscc) {
  $candidates = @(
    (Join-Path $env:LOCALAPPDATA "Programs\Inno Setup 6\ISCC.exe"),
    (Join-Path ${env:ProgramFiles(x86)} "Inno Setup 6\ISCC.exe"),
    (Join-Path $env:ProgramFiles "Inno Setup 6\ISCC.exe")
  )
  foreach ($c in $candidates) { if ($c -and (Test-Path $c)) { $iscc = $c; break } }
}
if (-not $iscc) { throw "Inno Setup 6 isn't installed. Install it with: winget install JRSoftware.InnoSetup" }

# The version shown in Setup and in Settings > Apps comes from the exe's version info.
$info = Get-Content (Join-Path $root "build\windows\info.json") -Raw | ConvertFrom-Json
$version = $info.info.'0409'.ProductVersion
if (-not $version) { $version = "0.1.0" }

$work = Join-Path $root "bin\installer-work"
New-Item -ItemType Directory -Force $work | Out-Null

# The WebView2 bootstrapper (Wails ships Microsoft's; nothing is downloaded here).
$boot = Join-Path $work "MicrosoftEdgeWebview2Setup.exe"
if (-not (Test-Path $boot)) {
  & wails3 generate webview2bootstrapper -dir $work
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $boot)) { throw "Couldn't write the WebView2 bootstrapper (wails3 generate webview2bootstrapper)" }
}

# Wizard pictures from the app icon: the tall welcome picture on the shell green
# (--shell), and the small corner picture. Two sizes each for 100% and 200% DPI.
Add-Type -AssemblyName System.Drawing
$icon = [System.Drawing.Image]::FromFile((Join-Path $root "build\appicon.png"))
# The welcome picture shows the toolbox on the icon's own green, so the tile's
# edge never shows; the small picture is the whole rounded tile.
$inner = New-Object System.Drawing.Rectangle 200, 200, 624, 624
$tile = New-Object System.Drawing.Rectangle 100, 100, 824, 824
$green = ([System.Drawing.Bitmap]$icon).GetPixel(512, 150)

function Save-Picture([int]$w, [int]$h, $bg, $src, [int]$size, [int]$top, [string]$name) {
  $bmp = New-Object System.Drawing.Bitmap $w, $h, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  if ($bg) { $g.Clear($bg) } else { $g.Clear([System.Drawing.Color]::Transparent) }
  $x = [int](($w - $size) / 2)
  $dest = New-Object System.Drawing.Rectangle $x, $top, $size, $size
  $g.DrawImage($icon, $dest, $src, [System.Drawing.GraphicsUnit]::Pixel)
  $g.Dispose()
  $bmp.Save((Join-Path $work $name), [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

try {
  Save-Picture 164 314 $green $inner 100 80 "wizard-164.png"
  Save-Picture 328 628 $green $inner 200 160 "wizard-328.png"
  Save-Picture 58 58 $null $tile 52 3 "wizard-small-58.png"
  Save-Picture 116 116 $null $tile 104 6 "wizard-small-116.png"
} finally {
  $icon.Dispose()
}

$iss = Join-Path $PSScriptRoot "toolbox.iss"
$out = Join-Path $root "bin"
& $iscc /Qp "/DAppVersion=$version" "/DAppExe=$Exe" "/DWorkDir=$work" "/DOutDir=$out" $iss
if ($LASTEXITCODE -ne 0) { throw "Inno Setup failed (exit $LASTEXITCODE)" }

$setup = Join-Path $out "Toolbox-Setup-$version.exe"
Write-Host "Installer: $setup"
