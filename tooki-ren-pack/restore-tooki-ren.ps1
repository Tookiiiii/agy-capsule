$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$pluginSidecarSrc = Join-Path $repoRoot 'agy-capsule\sidecars\agy_capsule'
$pluginSidecarDst = Join-Path $env:USERPROFILE '.gemini\config\plugins\agy-capsule\sidecars\agy_capsule'
$userConfigDir = Join-Path $env:USERPROFILE '.gemini\config\agy-capsule'
$desktopPetDir = Join-Path $userConfigDir 'desktop-pet'

if (-not (Test-Path -LiteralPath $pluginSidecarDst)) {
    throw "agy-capsule plugin directory not found: $pluginSidecarDst"
}

$files = @(
    'conversation_db.mjs',
    'deck_injector.mjs',
    'desktop_pet.mjs',
    'desktop_pet.ps1',
    'input_pet.mjs',
    'pet-atlas.ps1',
    'server.mjs',
    'sqlite_cache.mjs',
    'ui.mjs'
)

$pluginRoot = Split-Path -Parent (Split-Path -Parent $pluginSidecarDst)
$lockMarker = Join-Path $pluginRoot '.update-in-progress'
Write-Host '[tooki-ren-pack] Restoring customized sidecar files...' -ForegroundColor Cyan
Set-Content -LiteralPath $lockMarker -Value ([DateTimeOffset]::UtcNow.ToUnixTimeSeconds()) -Encoding ASCII
try {
    foreach ($rel in $files) {
        $src = Join-Path $pluginSidecarSrc $rel
        $dst = Join-Path $pluginSidecarDst $rel
        $parent = Split-Path -Parent $dst
        if (-not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
        Copy-Item -LiteralPath $src -Destination $dst -Force
        Write-Host "  + $rel"
    }
} finally {
    if (Test-Path -LiteralPath $lockMarker) { Remove-Item -LiteralPath $lockMarker -Force -ErrorAction SilentlyContinue }
}

Write-Host '[tooki-ren-pack] Restoring Isuzu Ren desktop & input pet assets...' -ForegroundColor Cyan
New-Item -ItemType Directory -Path $desktopPetDir -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'desktop-pet\atlas.png') -Destination (Join-Path $desktopPetDir 'atlas.png') -Force
Write-Host '  + desktop-pet\atlas.png'

foreach ($state in @('idle', 'running', 'done', 'failed', 'sleeping', 'approval')) {
    $webp = Join-Path $PSScriptRoot "input-pet\pet-$state.webp"
    if (Test-Path -LiteralPath $webp) {
        Copy-Item -LiteralPath $webp -Destination (Join-Path $userConfigDir "pet-$state.webp") -Force
        Write-Host "  + pet-$state.webp"
    }
}

Write-Host '[tooki-ren-pack] Done! agy-capsule will auto-reload within ~2 seconds.' -ForegroundColor Green
