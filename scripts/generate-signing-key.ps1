# NuvoraOS - GitHub Secrets için Signing Key Oluştur
# Bu scripti BIR KERE çalıştır, çıkan değerleri GitHub'a ekle.

$env:Path = "$env:USERPROFILE\.bun\bin;$env:USERPROFILE\.cargo\bin;$env:Path"
$keyFile = Join-Path $PSScriptRoot "..\src-tauri\nuvoraos_signing_key"

Write-Host "=================================================="
Write-Host "  NuvoraOS Signing Key Oluşturma"
Write-Host "=================================================="
Write-Host ""
Write-Host "Şifre isterse boş bırakıp Enter'a basın (iki kez)"
Write-Host ""

Set-Location (Join-Path $PSScriptRoot "..")
bun x tauri signer generate -w "$keyFile"

if (Test-Path "$keyFile") {
    Write-Host ""
    Write-Host "=================================================="
    Write-Host "  GitHub Secrets olarak eklenecek değerler:"
    Write-Host "=================================================="
    Write-Host ""
    Write-Host "Secret adı : TAURI_SIGNING_PRIVATE_KEY"
    Write-Host "Secret değeri:"
    Get-Content "$keyFile" -Raw
    Write-Host ""
    Write-Host "Secret adı : TAURI_SIGNING_PRIVATE_KEY_PASSWORD"
    Write-Host "Secret değeri: (boş bıraktıysanız boş bırakın)"
    Write-Host ""

    if (Test-Path "$keyFile.pub") {
        Write-Host "PUBLIC KEY (tauri.conf.json pubkey alanına kopyala):"
        $pubContent = Get-Content "$keyFile.pub" -Raw
        $pubBase64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($pubContent))
        Write-Host $pubBase64
        Write-Host ""

        # tauri.conf.json'u otomatik güncelle
        $confPath = Join-Path $PSScriptRoot "..\src-tauri\tauri.conf.json"
        $conf = Get-Content $confPath -Raw | ConvertFrom-Json
        $conf.plugins.updater.pubkey = $pubBase64
        $conf | ConvertTo-Json -Depth 10 | Set-Content $confPath
        Write-Host "tauri.conf.json pubkey otomatik güncellendi!"

        # Güvenlik için key dosyalarını sil
        Remove-Item "$keyFile" -Force
        Remove-Item "$keyFile.pub" -Force
        Write-Host "Yerel key dosyaları silindi (güvenlik)"
    }
} else {
    Write-Host "HATA: Key dosyası oluşturulamadı." -ForegroundColor Red
}

Write-Host ""
Write-Host "Sonraki adımlar:"
Write-Host "1. GitHub repo açın: https://github.com/botnyro-afk/NuvoraOS"
Write-Host "2. Settings > Secrets and variables > Actions"
Write-Host "3. TAURI_SIGNING_PRIVATE_KEY ve TAURI_SIGNING_PRIVATE_KEY_PASSWORD ekleyin"
Write-Host "4. main branch'e push yapın → otomatik build başlar"
