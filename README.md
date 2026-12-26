# Process Tracker

Microaplicación portable para Windows anclada al área de notificaciones (mini-iconos de la barra de tareas) para lanzar, supervisar y controlar procesos de desarrollo/pruebas en **PowerShell (`ps1`)**, **WSL** y **CMD**, con detección automática de puertos TCP, gestor de carpetas e historial persistente y un **servidor MCP híbrido** para agentes de IA.

## Características

- **Popover ultra-compacto de bandeja (`340×330`)**: vista principal dedicada únicamente al listado de procesos activos (estado geométrico, comando en monospace, puerto TCP clicable y acciones de **Cerrar**, **Reiniciar** y **Pausar/Reanudar**).
- **Todo lo demás en modales**:
  - **Nuevo proceso**: comando, directorio de trabajo (con selector nativo), shell (`ps1` / `wsl` / `cmd`), distro WSL y guardado opcional en carpeta.
  - **Historial y carpetas**: recuerda procesos lanzados anteriormente (`Recientes`) y permite organizarlos en carpetas personalizadas con relanzamiento en 1 clic.
  - **Servidor MCP**: configuración de estado, puerto y copia rápida para transporte **Streamable HTTP** (`http://127.0.0.1:47831/mcp`) y **stdio** (`process-tracker-mcp.exe`).
  - **Visor de logs**: clic en cualquier proceso activo para inspeccionar `stdout`/`stderr` en vivo.
- **Control limpio de árboles de procesos**:
  - **Windows (`ps1`/`cmd`)**: **Win32 Job Objects** (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`) + escaneo de puertos vía `GetExtendedTcpTable`.
  - **WSL**: aislamiento por grupo de procesos (`wsl.exe --exec setsid -w bash -lc`) + detección de puertos vía `ss -tlnpH`.
  - **Pausar** detiene el árbol liberando puertos inmediatamente y mantiene la entrada visible en la lista lista para reanudar.
- **Bajo consumo en reposo**: libera la instancia de WebView2 tras inactividad oculta manteniendo activo el backend Rust (~10–15 MB RAM).
- **Modo 100 % portable**: si existe una carpeta `data/` junto a `process-tracker.exe`, guarda `store.json` ahí en lugar de `%APPDATA%`.

## Servidor MCP (Agentes de IA)

### Conexión `stdio` (Claude Desktop, Cursor, Antigravity, Claude Code)

```json
{
  "mcpServers": {
    "process-tracker": {
      "command": "RUTA\\A\\process-tracker-mcp.exe",
      "args": ["--port", "47831"]
    }
  }
}
```

### Conexión `Streamable HTTP`

```json
{
  "mcpServers": {
    "process-tracker": {
      "url": "http://127.0.0.1:47831/mcp"
    }
  }
}
```

### Herramientas MCP disponibles

- `list_processes` — Lista procesos gestionados, estado, shell, PID y puertos TCP detectados.
- `start_process` — Lanza un proceso en `ps1`, `wsl` o `cmd` (con opción `wait_for_port`).
- `pause_process` / `resume_process` / `restart_process` / `close_process` — Control completo del ciclo de vida.
- `get_process_logs` — Lee las últimas líneas de `stdout`/`stderr`.
- `list_saved_commands` / `launch_saved_command` / `save_command` — Gestión y ejecución de carpetas e historial.

## Desarrollo y Build Portable (Windows)

Requisitos: Node.js + `pnpm`, Rust (`x86_64-pc-windows-msvc`), MSVC Build Tools y WebView2 (preinstalado en Windows 11).

```powershell
# Instalar dependencias
pnpm install

# Ejecutar en desarrollo
pnpm tauri dev

# Ejecutar pruebas automatizadas (Rust + PS1 + CMD + WSL + MCP HTTP & stdio)
cargo test --manifest-path src-tauri/Cargo.toml

# Generar únicamente el build portable de Windows (.zip + carpeta en release/)
pnpm run build:portable
```
