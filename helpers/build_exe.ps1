param(
    [string]$Python = "C:\Users\BAM\AppData\Local\Programs\Python\Python314\python.exe",
    [string]$Source = "C:\Users\BAM\AppData\Roaming\mpv\helpers\resolver_main.py",
    [string]$OutDir = "C:\Users\BAM\AppData\Local\hermes\profiles\coding\cache\scratch\nuitka-out",
    [string]$Final = "C:\Users\BAM\AppData\Roaming\mpv\helpers\bin\resolver.exe"
)

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

# The bundle unpacks to a fixed dir (the firewall allows that exact path). A bundle still running
# from it - e.g. a ppv/cyberfile proxy - locks it and the new build cannot unpack, so stop them.
# This cuts off any stream those proxies are serving.
$UnpackDir = Join-Path $env:LOCALAPPDATA "mpv-resolvers\1.0.0.0"
Get-Process | Where-Object { $_.Path -and ($_.Path -like "$UnpackDir\*" -or $_.Path -eq $Final) } |
    ForEach-Object { Write-Output "Stopping running bundle PID $($_.Id)"; Stop-Process -Id $_.Id -Force }

& $Python -m nuitka `
    --onefile `
    --onefile-no-compression `
    --assume-yes-for-downloads `
    --onefile-tempdir-spec="{CACHE_DIR}/mpv-resolvers/{VERSION}" `
    --output-dir=$OutDir `
    --output-filename=resolver.exe `
    --remove-output `
    --no-pyi-file `
    --company-name="mpv resolvers" `
    --product-name="mpv resolver bundle" `
    --file-version=1.0.0.0 `
    --product-version=1.0.0.0 `
    --windows-console-mode=hide `
    $Source

if ($LASTEXITCODE -ne 0) { Write-Output "BUILD_FAILED $LASTEXITCODE"; exit 1 }
$built = Join-Path $OutDir "resolver.exe"
if (-not (Test-Path $built)) { Write-Output "BUILD_NO_OUTPUT"; exit 1 }
New-Item -ItemType Directory -Force -Path (Split-Path $Final) | Out-Null
Move-Item -Force $built $Final
$size = [math]::Round((Get-Item $Final).Length / 1MB, 1)
Write-Output "BUILD_OK $Final ($size MB)"
