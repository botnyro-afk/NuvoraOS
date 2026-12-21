# Builds the main app in release mode (no bundling) and zips the exe into
# installer-app/src-tauri/payload.zip, which the installer embeds at compile time
# via `include_bytes!` (see src-tauri/src/payload.rs). Run this before building
# installer-app itself, and re-run it any time the main app changes.

$ErrorActionPreference = "Stop"

$root = Resolve-Path "$PSScriptRoot/../.."
$mainSrcTauri = Join-Path $root "src-tauri"
$installerSrcTauri = Join-Path $root "installer-app/src-tauri"

Write-Host "Building main app (release, no bundle)..."
Push-Location $root
bun run tauri build --no-bundle
Pop-Location

$exePath = Join-Path $mainSrcTauri "target/release/nuvoraos.exe"
if (-not (Test-Path $exePath)) {
    throw "Expected build output not found at $exePath"
}

$payloadZip = Join-Path $installerSrcTauri "payload.zip"
if (Test-Path $payloadZip) { Remove-Item $payloadZip }

# The install folder is not just the exe. NuvoraOS is GPLv3 software, so the copy a
# user receives has to come with the licence and the notices, and buyers need
# the sale terms and the privacy policy next to the program they installed.
$stage = Join-Path $env:TEMP "nuvoraos-payload-stage"
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage | Out-Null

Copy-Item $exePath (Join-Path $stage "nuvoraos.exe")
foreach ($doc in @("LICENSE", "NOTICE.md", "PRIVACY.md", "TERMS.md")) {
    $src = Join-Path $root $doc
    if (-not (Test-Path $src)) { throw "Missing $doc at $src" }
    $name = if ($doc -eq "LICENSE") { "LICENSE.txt" } else { [System.IO.Path]::GetFileNameWithoutExtension($doc) + ".txt" }
    Copy-Item $src (Join-Path $stage $name)
}

Write-Host "Zipping payload..."
Compress-Archive -Path (Join-Path $stage "*") -DestinationPath $payloadZip
Remove-Item $stage -Recurse -Force

$sizeMb = [Math]::Round((Get-Item $payloadZip).Length / 1MB, 1)
Write-Host "Payload written to $payloadZip ($sizeMb MB)"
Write-Host ""
Write-Host "Now build the installer itself:"
Write-Host "  cd installer-app; bun install; bun run tauri build --no-bundle"
