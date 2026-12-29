import { useEffect, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { api } from "../lib/tauri";
import type { AppSettings, McpStatusInfo } from "../types/process";

interface SettingsViewProps {
  settings: AppSettings;
  mcpStatus: McpStatusInfo | null;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  onQuitApp: () => void;
}

export function SettingsView({
  settings,
  mcpStatus,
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

  const numericPort = Math.min(65535, Math.max(1024, Number(puerto) || 47831));
  const bridgePath = mcpStatus?.bridge_path ?? "process-tracker-mcp.exe";
  const isStdio = transporte === "stdio";
  const isRunning = Boolean(mcpStatus?.running && activo);

  const conexion =
    transporte === "http"
      ? `http://127.0.0.1:${numericPort}/mcp`
      : `${bridgePath} --port ${numericPort}`;

  const jsonSnippet =
    transporte === "http"
      ? JSON.stringify(
          {
            mcpServers: {
              "process-tracker": {
                type: "http",
                url: `http://127.0.0.1:${numericPort}/mcp`,
              },
            },
          },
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
      setTimeout(() => setCopiedMode(null), 1400);
    } catch {
      // Ignore
    }
  };

  return (
    <div className="panel-wipe flex flex-col">
      <div className="liquid-surface-inner flex flex-col gap-3 rounded-none p-3">
        {/* Header: Servidor MCP + Status pill */}
        <div className="flex items-center justify-between border-b border-white/[0.11] pb-2">
          <span className="text-[14px] font-semibold leading-5 tracking-[-0.01em] text-[#FAFAFA]">
            Servidor MCP
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-none border border-white/[0.11] bg-white/[0.06] px-2 py-0.5 text-[12px] font-medium text-[#FAFAFA]">
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${
                isRunning
                  ? "bg-[#30D158] shadow-[0_0_6px_rgba(48,209,88,0.65)]"
                  : "bg-[#A1A1AA]"
              }`}
            />
            <span>{isRunning ? "Activo" : "Inactivo"}</span>
          </span>
        </div>

        {/* Row 1: Activo checkbox + Transport select + Port input */}
        <div className="flex items-center justify-between gap-2">
          <label className="inline-flex cursor-pointer select-none items-center gap-2">
            <input
              type="checkbox"
              checked={activo}
              onChange={(e) => {
                const next = e.target.checked;
                setActivo(next);
                persist({ mcp_enabled: next });
              }}
              className="peer sr-only"
            />
            <span
              aria-hidden="true"
              className="inline-flex h-4 w-4 items-center justify-center rounded-none border border-white/[0.11] bg-white/[0.06] text-[#FAFAFA] transition-colors peer-checked:border-white/40 peer-checked:bg-white/[0.18] peer-focus-visible:outline peer-focus-visible:outline-1 peer-focus-visible:outline-[#E4E4E7]"
            >
              <Check
                className={`h-3 w-3 transition-opacity ${
                  activo ? "opacity-100" : "opacity-0"
                }`}
              />
            </span>
            <span className="text-[12px] font-medium text-[#FAFAFA]">
              Activo
            </span>
          </label>

          <div className="flex items-center gap-1.5">
            <div className="relative">
              <select
                aria-label="Protocolo MCP"
                value={transporte}
                onChange={(e) => {
                  setTransporte(e.target.value as "http" | "stdio");
                  setCopiedMode(null);
                }}
                className="cursor-pointer appearance-none rounded-none border border-white/[0.11] bg-white/[0.06] py-1.5 pl-2.5 pr-7 text-[12px] font-medium text-[#FAFAFA] focus:border-[#E4E4E7] focus:outline-none"
              >
                <option value="http" className="bg-[#141418] text-[#FAFAFA]">
                  HTTP
                </option>
                <option value="stdio" className="bg-[#141418] text-[#FAFAFA]">
                  STDIO
                </option>
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-1.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#A1A1AA]"
                aria-hidden="true"
              />
            </div>

            <input
              type="text"
              inputMode="numeric"
              aria-label="Puerto MCP"
              disabled={isStdio}
              value={puerto}
              onChange={(e) =>
                setPuerto(e.target.value.replace(/\D/g, "").slice(0, 5))
              }
              onBlur={() => {
                if (numericPort !== settings.mcp_port) {
                  persist({ mcp_port: numericPort });
                }
              }}
              className={`font-mono-code w-[74px] rounded-none border border-white/[0.11] bg-white/[0.06] px-2 py-1.5 text-center text-[12px] tabular-nums text-[#FAFAFA] focus:border-[#E4E4E7] focus:outline-none ${
                isStdio ? "opacity-40" : ""
              }`}
            />
          </div>
        </div>

        {/* Row 2: Endpoint URL + Copiar */}
        <div
          className={`flex items-center justify-between gap-2 border border-white/[0.11] bg-white/[0.05] px-2.5 py-2 transition-opacity ${
            !activo ? "opacity-50" : ""
          }`}
        >
          <span
            title={conexion}
            className="font-mono-code min-w-0 flex-1 truncate text-[12px] text-[#FAFAFA] select-all"
          >
            {conexion}
          </span>
          <button
            type="button"
            onClick={() => copyValue("conn", conexion)}
            className={`shrink-0 rounded-none border-0 bg-transparent px-1.5 py-0.5 text-[12px] font-medium transition-colors hover:bg-white/10 ${
              copiedMode === "conn"
                ? "text-[#30D158]"
                : "text-[#E4E4E7] hover:text-white"
            }`}
          >
            {copiedMode === "conn" ? "Copiado" : "Copiar"}
          </button>
        </div>

        {/* Row 3: Configuración JSON + Copiar JSON */}
        <div className="flex items-center justify-between gap-2 border-t border-white/[0.11] pt-2">
          <span className="text-[12px] text-[#A1A1AA]">
            Configuración JSON ({transporte})
          </span>
          <button
            type="button"
            onClick={() => copyValue("json", jsonSnippet)}
            className={`rounded-none border border-white/[0.11] bg-white/[0.06] px-2.5 py-1.5 text-[12px] font-medium hover:bg-white/10 transition-colors ${
              copiedMode === "json" ? "text-[#30D158]" : "text-[#FAFAFA]"
            }`}
          >
            {copiedMode === "json" ? "Copiado" : "Copiar JSON"}
          </button>
        </div>

        {/* Compact App Preferences */}
        <div className="flex flex-col gap-2 border-t border-white/[0.11] pt-2.5">
          <label className="inline-flex cursor-pointer select-none items-center gap-2">
            <input
              type="checkbox"
              checked={idleUnload}
              onChange={(e) => {
                const next = e.target.checked;
                setIdleUnload(next);
                persist({ idle_unload_webview: next });
              }}
              className="peer sr-only"
            />
            <span
              aria-hidden="true"
              className="inline-flex h-4 w-4 items-center justify-center rounded-none border border-white/[0.11] bg-white/[0.06] text-[#FAFAFA] transition-colors peer-checked:border-white/40 peer-checked:bg-white/[0.18]"
            >
              <Check
                className={`h-3 w-3 transition-opacity ${
                  idleUnload ? "opacity-100" : "opacity-0"
                }`}
              />
            </span>
            <span className="text-[12px] text-[#D4D4D8]">
              Bajo consumo al ocultar ({settings.idle_unload_secs}s)
            </span>
          </label>

          <label className="inline-flex cursor-pointer select-none items-center gap-2">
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
              className="peer sr-only"
            />
            <span
              aria-hidden="true"
              className="inline-flex h-4 w-4 items-center justify-center rounded-none border border-white/[0.11] bg-white/[0.06] text-[#FAFAFA] transition-colors peer-checked:border-white/40 peer-checked:bg-white/[0.18]"
            >
              <Check
                className={`h-3 w-3 transition-opacity ${
                  autostart ? "opacity-100" : "opacity-0"
                }`}
              />
            </span>
            <span className="text-[12px] text-[#D4D4D8]">
              Iniciar con Windows
            </span>
          </label>
        </div>

        <div className="flex justify-end border-t border-white/[0.11] pt-2.5">
          <button
            type="button"
            onClick={onQuitApp}
            className="rounded-none border border-white/[0.11] bg-white/[0.04] px-2.5 py-1.5 text-[11px] font-medium text-[#FF453A] hover:bg-[#FF453A]/15 transition-colors"
          >
            Salir de Process Tracker
          </button>
        </div>
      </div>
    </div>
  );
}
