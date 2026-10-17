$sourcePath = 'c:\Users\miracle\Desktop\antigravity\public\icons\IMG_7541.JPG'
$destDir = 'c:\Users\miracle\Desktop\antigravity\public\icons'

Add-Type -AssemblyName System.Drawing
$srcImg = [System.Drawing.Image]::FromFile($sourcePath)

$sizes = @(
    @{ Name = 'apple-touch-icon.png'; Size = 180 },
    @{ Name = 'icon-192.png'; Size = 192 },
    @{ Name = 'icon-512.png'; Size = 512 },
    @{ Name = 'icon-32.png'; Size = 32 },
    @{ Name = 'favicon.png'; Size = 64 },
    @{ Name = 'IMG_7541.png'; Size = $srcImg.Width }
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
Copy-Item (Join-Path $destDir 'favicon.png') 'c:\Users\miracle\Desktop\antigravity\public\favicon.ico' -Force
Write-Output "Copied favicon.ico"
