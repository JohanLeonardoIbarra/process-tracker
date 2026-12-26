$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$pkg = Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json
$version = $pkg.version

Write-Host "=== [1/3] Building frontend (pnpm run build) ===" -ForegroundColor Cyan
pnpm run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "=== [2/3] Building Windows portable release binaries ===" -ForegroundColor Cyan
cargo build --manifest-path (Join-Path $root 'src-tauri\Cargo.toml') --release --features custom-protocol --bins
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "=== [3/3] Packaging Windows portable bundle ===" -ForegroundColor Cyan
$releaseRoot = Join-Path $root 'release'
$portableDir = Join-Path $releaseRoot 'process-tracker-win64-portable'
$zipPath = Join-Path $releaseRoot "process-tracker-v$version-win64-portable.zip"

if (Test-Path $portableDir) { Remove-Item -Recurse -Force $portableDir }
if (Test-Path $zipPath) { Remove-Item -Force $zipPath }

New-Item -ItemType Directory -Force -Path (Join-Path $portableDir 'data') | Out-Null

$targetRelease = Join-Path $root 'src-tauri\target\release'
Copy-Item (Join-Path $targetRelease 'process-tracker.exe') $portableDir
Copy-Item (Join-Path $targetRelease 'process-tracker-mcp.exe') $portableDir

$portableReadme = @"
Process Tracker v$version — Windows Portable (x64)
==================================================

Contenido:
- process-tracker.exe      Aplicacion principal de bandeja del sistema (Windows 10/11 + WebView2).
- process-tracker-mcp.exe  Bridge MCP por transporte stdio para agentes de IA.
- data\                    Carpeta de datos portables (store.json con carpetas, historial y ajustes).

Uso rapido:
1. Ejecuta process-tracker.exe. Aparecera el mini-icono en el area de notificaciones
   (en Windows 11, revisa la flecha '^' de iconos ocultos y arrastralo a la barra si quieres fijarlo).
2. Haz clic en el mini-icono para abrir el popover de procesos activos.
3. Usa 'Nuevo' para lanzar comandos en PowerShell (ps1), WSL o CMD.
4. Usa 'Historial' para consultar procesos recientes y organizar comandos en carpetas.
5. Usa 'MCP' para activar/copiar la conexion HTTP (http://127.0.0.1:47831/mcp) o stdio
   apuntando a process-tracker-mcp.exe.

Nota: Manten la carpeta 'data\' junto al ejecutable para conservar el modo 100% portable.
"@
Set-Content -Path (Join-Path $portableDir 'README-PORTABLE.txt') -Value $portableReadme -Encoding UTF8

Compress-Archive -Path (Join-Path $portableDir '*') -DestinationPath $zipPath -CompressionLevel Optimal

Write-Host ""
Write-Host "Portable build ready:" -ForegroundColor Green
Write-Host "  Folder: $portableDir"
Write-Host "  Zip:    $zipPath"
Get-Item $zipPath | Select-Object Name, @{Name='SizeMB';Expression={[math]::Round($_.Length/1MB,2)}} | Format-Table -AutoSize
