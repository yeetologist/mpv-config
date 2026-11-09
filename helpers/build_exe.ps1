param(
    [string]$Python = "C:\Users\BAM\AppData\Local\Programs\Python\Python314\python.exe",
    [string]$Source = "C:\Users\BAM\AppData\Roaming\mpv\helpers\resolver_main.py",
    [string]$OutDir = "C:\Users\BAM\AppData\Local\hermes\profiles\coding\cache\scratch\nuitka-out",
    [string]$Final = "C:\Users\BAM\AppData\Roaming\mpv\helpers\bin\resolver.exe"
)

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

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