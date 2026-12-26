import { useEffect, useState } from "react";
import { api } from "../lib/tauri";
import type { AppSettings, McpStatusInfo } from "../types/process";

interface SettingsViewProps {
  settings: AppSettings;
  mcpStatus: McpStatusInfo | null;
  onClose: () => void;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  onQuitApp: () => void;
}

export function SettingsView({
  settings,
  mcpStatus,
  onClose,
  onSaveSettings,
  onQuitApp,
}: SettingsViewProps) {
  const [activo, setActivo] = useState(settings.mcp_enabled);
  const [transporte, setTransporte] = useState<"http" | "stdio">("http");
  const [puerto, setPuerto] = useState(String(settings.mcp_port));
  const [idleUnload, setIdleUnload] = useState(settings.idle_unload_webview);
  const [autostart, setAutostart] = useState(false);
  const [copiedMode, setCopiedMode] = useState<"conn" | "json" | null>(null);

  useEffect(() => {
    setActivo(settings.mcp_enabled);
    setPuerto(String(settings.mcp_port));
    setIdleUnload(settings.idle_unload_webview);
  }, [settings]);

  useEffect(() => {
    api.getAutostartEnabled().then(setAutostart).catch(() => {});
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const numericPort = Math.min(65535, Math.max(1024, Number(puerto) || 47831));
  const bridgePath = mcpStatus?.bridge_path ?? "process-tracker-mcp.exe";
  const conexion =
    transporte === "http"
      ? `http://127.0.0.1:${numericPort}/mcp`
      : `${bridgePath} --port ${numericPort}`;

  const jsonSnippet =
    transporte === "http"
      ? JSON.stringify(
          { mcpServers: { "process-tracker": { url: `http://127.0.0.1:${numericPort}/mcp` } } },
          null,
          2
        )
      : JSON.stringify(
          {
            mcpServers: {
              "process-tracker": {
                command: bridgePath,
                args: ["--port", String(numericPort)],
              },
            },
          },
          null,
          2
        );

  const persist = async (patch: Partial<AppSettings>) => {
    await onSaveSettings({
      ...settings,
      mcp_enabled: activo,
      mcp_port: numericPort,
      idle_unload_webview: idleUnload,
      ...patch,
    });
  };

  const copyValue = async (mode: "conn" | "json", text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMode(mode);
      setTimeout(() => setCopiedMode(null), 1500);
    } catch {
      // Ignore
    }
  };

  return (
    <div role="dialog" aria-label="Servidor MCP" className="flex flex-1 flex-col overflow-hidden bg-[#FAFBFC]">
      {/* Exact 32px modal header */}
      <div
        data-tauri-drag-region
        className="flex h-8 shrink-0 items-center justify-between border-b border-[#DCE2E7] pl-2.5"
      >
        <h2 className="m-0 text-[12px] font-semibold leading-4 text-[#17212B]">
          Servidor MCP
        </h2>
        <button
          type="button"
          aria-label="Cerrar"
          onClick={onClose}
          className="flex h-8 w-8 items-center justify-center border-0 bg-[#FAFBFC] text-[#4B5965] hover:bg-[#E3E9ED] transition-colors"
        >
          <svg
            aria-hidden="true"
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
          </svg>
        </button>
      </div>

      <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-2">
        {/* Exact Row 1: Activo + Transporte + Puerto */}
        <div className="flex items-center gap-1.5">
          <label className="flex h-7 flex-1 cursor-pointer items-center gap-1.5 text-[12px] text-[#17212B]">
            <input
              type="checkbox"
              checked={activo}
              onChange={(e) => {
                const next = e.target.checked;
                setActivo(next);
                persist({ mcp_enabled: next });
              }}
              className="m-0 h-3.5 w-3.5 accent-[#0B5A62]"
            />
            <span>Activo</span>
          </label>

          <select
            aria-label="Transporte"
            value={transporte}
            onChange={(e) => {
              setTransporte(e.target.value as "http" | "stdio");
              setCopiedMode(null);
            }}
            className="h-7 rounded-[5px] border border-[#8593A0] bg-[#FFFFFF] px-1.5 text-[12px] text-[#17212B]"
          >
            <option value="http">HTTP</option>
            <option value="stdio">stdio</option>
          </select>

          {transporte === "http" && (
            <input
              type="text"
              inputMode="numeric"
              aria-label="Puerto"
              title="Puerto"
              value={puerto}
              onChange={(e) =>
                setPuerto(e.target.value.replace(/\D/g, "").slice(0, 5))
              }
              onBlur={() => {
                if (numericPort !== settings.mcp_port) {
                  persist({ mcp_port: numericPort });
                }
              }}
              className="font-mono-code h-7 w-14 rounded-[5px] border border-[#8593A0] bg-[#FFFFFF] px-2 text-[12px] text-[#17212B]"
            />
          )}
        </div>

        {/* Exact Row 2: Connection bar with Copiar */}
        <div className="flex h-7 items-center rounded-[5px] bg-[#E9EDF1] pl-2">
          <span
            title={conexion}
            className="font-mono-code flex-1 min-w-0 truncate text-[12px] text-[#17212B] select-text"
          >
            {conexion}
          </span>
          <button
            type="button"
            onClick={() => copyValue("conn", conexion)}
            className="h-7 shrink-0 rounded-[5px] border-0 bg-[#E9EDF1] px-2 text-[12px] font-medium text-[#0B5A62] hover:bg-[#E3E9ED] transition-colors"
          >
            {copiedMode === "conn" ? "Copiado" : "Copiar"}
          </button>
        </div>

        {/* Copy full MCP JSON snippet */}
        <div className="flex items-center justify-between pt-0.5">
          <span className="text-[11px] text-[#5F6B76]">
            Configuración JSON ({transporte})
          </span>
          <button
            type="button"
            onClick={() => copyValue("json", jsonSnippet)}
            className="h-6 rounded-[5px] border border-[#C3CCD4] bg-[#FFFFFF] px-2 text-[11px] font-medium text-[#0B5A62] hover:bg-[#E3E9ED] transition-colors"
          >
            {copiedMode === "json" ? "JSON copiado" : "Copiar JSON"}
          </button>
        </div>

        {/* Compact app preferences */}
        <div className="mt-1 border-t border-[#DCE2E7] pt-2 space-y-1.5">
          <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-[#4B5965]">
            <input
              type="checkbox"
              checked={idleUnload}
              onChange={(e) => {
                const next = e.target.checked;
                setIdleUnload(next);
                persist({ idle_unload_webview: next });
              }}
              className="m-0 h-3.5 w-3.5 accent-[#0B5A62]"
            />
            <span>Bajo consumo al ocultar ({settings.idle_unload_secs}s)</span>
          </label>

          <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-[#4B5965]">
            <input
              type="checkbox"
              checked={autostart}
              onChange={async (e) => {
                try {
                  const res = await api.setAutostartEnabled(e.target.checked);
                  setAutostart(res);
                } catch {
                  // Ignore
                }
              }}
              className="m-0 h-3.5 w-3.5 accent-[#0B5A62]"
            />
            <span>Iniciar con Windows</span>
          </label>
        </div>

        <div className="mt-auto flex justify-end border-t border-[#DCE2E7] pt-2">
          <button
            type="button"
            onClick={onQuitApp}
            className="h-7 rounded-[5px] border border-[#C3CCD4] bg-[#FFFFFF] px-2.5 text-[11px] font-medium text-[#A3241B] hover:bg-[#E3E9ED] transition-colors"
          >
            Salir de Process Tracker
          </button>
        </div>
      </div>
    </div>
  );
}
