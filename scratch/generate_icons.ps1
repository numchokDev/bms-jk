$destDir = "c:\Users\miracle\Desktop\antigravity\public\icons"
if (-not (Test-Path $destDir)) {
    New-Item -ItemType Directory -Force -Path $destDir | Out-Null
}

Add-Type -AssemblyName System.Drawing
$sourcePath = 'C:\Users\miracle\.gemini\antigravity-ide\brain\98af8cb4-c5bc-47d2-98fc-91e6cee7f867\bms_app_icon_1792253562728.jpg'
$srcImg = [System.Drawing.Image]::FromFile($sourcePath)

$sizes = @(
    @{ Name = 'IMG_7541.png'; Size = 180 },
    @{ Name = 'IMG_7541.png'; Size = 192 },
    @{ Name = 'IMG_7541.png'; Size = 512 },
    @{ Name = 'IMG_7541.png'; Size = 32 },
    @{ Name = 'IMG_7541.png'; Size = 64 }
)

foreach ($item in $sizes) {
    $bmp = New-Object System.Drawing.Bitmap $item.Size, $item.Size
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.DrawImage($srcImg, 0, 0, $item.Size, $item.Size)
    $dest = Join-Path $destDir $item.Name
    $bmp.Save($dest, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose()
    $bmp.Dispose()
    Write-Output "Generated $dest"
}
$srcImg.Dispose()
