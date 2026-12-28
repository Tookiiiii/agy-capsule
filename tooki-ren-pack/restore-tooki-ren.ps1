$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$pluginSrc = Join-Path $repoRoot 'agy-capsule'
$pluginDst = Join-Path $env:USERPROFILE '.gemini\config\plugins\agy-capsule'
$sidecarSrc = Join-Path $pluginSrc 'sidecars\agy_capsule'
$sidecarDst = Join-Path $pluginDst 'sidecars\agy_capsule'

if (-not (Test-Path -LiteralPath $sidecarDst)) {
    throw "agy-capsule plugin directory not found: $sidecarDst"
}

$lockMarker = Join-Path $pluginDst '.update-in-progress'
Write-Host '[tooki-ren-edition] Syncing self-hosted Isuzu Ren Edition plugin...' -ForegroundColor Cyan
Set-Content -LiteralPath $lockMarker -Value ([DateTimeOffset]::UtcNow.ToUnixTimeSeconds()) -Encoding ASCII
try {
    # Sync root plugin metadata & docs
    foreach ($rootFile in @('plugin.json', 'logo.svg', 'README.md', 'THIRD-PARTY-NOTICES.md')) {
        $srcRoot = Join-Path $pluginSrc $rootFile
        if (Test-Path -LiteralPath $srcRoot) {
            Copy-Item -LiteralPath $srcRoot -Destination (Join-Path $pluginDst $rootFile) -Force
        }
    }

    # Sync sidecar scripts & assets (preserve existing sidecar.json launcher)
    Get-ChildItem -LiteralPath $sidecarSrc -File | Where-Object { $_.Name -ne 'sidecar.json' } | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $sidecarDst $_.Name) -Force
    }

    # Replace pet-assets/ and input-pet/ cleanly so no old built-in pets remain
    foreach ($dirName in @('pet-assets', 'input-pet')) {
        $dstSub = Join-Path $sidecarDst $dirName
        if (Test-Path -LiteralPath $dstSub) { Remove-Item -LiteralPath $dstSub -Recurse -Force }
        Copy-Item -LiteralPath (Join-Path $sidecarSrc $dirName) -Destination $dstSub -Recurse -Force
        Write-Host "  + sidecars/agy_capsule/$dirName"
    }
} finally {
    if (Test-Path -LiteralPath $lockMarker) { Remove-Item -LiteralPath $lockMarker -Force -ErrorAction SilentlyContinue }
}

Write-Host '[tooki-ren-edition] Done! agy-capsule will auto-reload within ~2 seconds.' -ForegroundColor Green
