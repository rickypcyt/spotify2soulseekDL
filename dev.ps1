# Desarrollo: backend desde fuente + servidor de Vite con hot reload.
# - Cambios de UI (frontend/src): se ven al instante, sin reiniciar nada.
# - Cambios de Python: Ctrl+C y volver a ejecutar.
# La app se abre en http://localhost:5317 (Vite hace proxy de /api al backend).
# Puerto propio, fijado también en frontend/vite.config.js (server.port).
# Con -Window se abre en la ventana propia del programa (WebView2) en vez del navegador.
param([switch]$Window)

$DevPort = 5317  # debe coincidir con server.port de frontend/vite.config.js

. (Join-Path $PSScriptRoot "_common.ps1")

Initialize-Python

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    Install-WithWinget "OpenJS.NodeJS.LTS" "Node.js"
}
if (-not (Test-Path (Join-Path $FrontendDir "node_modules"))) {
    Write-Host "Instalando dependencias del frontend..."
    Push-Location $FrontendDir
    try {
        npm install
        if ($LASTEXITCODE -ne 0) { throw "Falló npm install." }
    } finally { Pop-Location }
}

# Misma base de datos que el exe empaquetado.
Initialize-AppData
$env:SOULSEEK_DATA_DIR = $AppDataDir
# El navegador lo abre Vite (puerto $DevPort), no el backend (que serviría un build viejo).
$env:SOULSEEK_NO_BROWSER = "1"
Stop-SoulseekProcesses

Write-Host "Iniciando Vite (hot reload)..."
# Se intenta conectar (IPv4 e IPv6): en algunos equipos Get-NetTCPConnection
# no rellena el estado "Listen" y no sirve para saber si está ocupado.
$busy = $false
foreach ($address in "127.0.0.1", "::1") {
    $family = if ($address.Contains(":")) { "InterNetworkV6" } else { "InterNetwork" }
    $client = New-Object System.Net.Sockets.TcpClient ([System.Net.Sockets.AddressFamily]$family)
    try {
        if ($client.ConnectAsync($address, $DevPort).Wait(300)) { $busy = $true }
    } catch {
        # conexión rechazada: libre en esa dirección
    } finally { $client.Dispose() }
}
if ($busy) {
    $owners = Get-NetTCPConnection -LocalPort $DevPort -ErrorAction SilentlyContinue |
        Where-Object { $_.OwningProcess -ne 0 -and -not $_.RemotePort } |
        ForEach-Object { Get-CimInstance Win32_Process -Filter "ProcessId=$($_.OwningProcess)" } |
        Sort-Object ProcessId -Unique |
        ForEach-Object { "  PID $($_.ProcessId): $($_.CommandLine)" }
    $detail = if ($owners) { "`n" + ($owners -join "`n") } else { "" }
    throw "El puerto $DevPort está ocupado (cierra el otro dev.ps1 o usa Stop-Process -Id <PID>):$detail"
}
if ($Window) {
    # La ventana del programa carga Vite en vez de abrir el navegador.
    $env:SOULSEEK_WINDOW = "1"
    $env:SOULSEEK_WINDOW_URL = "http://localhost:$DevPort"
    $viteArgs = "npm run dev"
} else {
    Remove-Item Env:SOULSEEK_WINDOW, Env:SOULSEEK_WINDOW_URL -ErrorAction SilentlyContinue
    $viteArgs = "npm run dev -- --open"
}
$vite = Start-Process -FilePath "cmd.exe" -ArgumentList "/c", $viteArgs `
    -WorkingDirectory $FrontendDir -PassThru -NoNewWindow

Write-Host "Iniciando backend desde fuente (dev)..."
Push-Location $Root
try {
    & $Python -m backend.spotify_web
} finally {
    Pop-Location
    if ($vite -and -not $vite.HasExited) {
        & taskkill /PID $vite.Id /T /F | Out-Null
    }
}
