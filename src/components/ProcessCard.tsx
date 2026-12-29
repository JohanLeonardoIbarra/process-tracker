import { Pause, Play, RotateCw, Square } from "lucide-react";
import type { ManagedProcessSummary } from "../types/process";

interface ProcessCardProps {
  process: ManagedProcessSummary;
  busy: boolean;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onRestart: (id: string) => void;
  onClose: (id: string) => void;
  onOpenLogs: (proc: ManagedProcessSummary) => void;
  onOpenPort: (port: number) => void;
}

export function ProcessCard({
  process,
  busy,
  onPause,
  onResume,
  onRestart,
  onClose,
  onOpenLogs,
  onOpenPort,
}: ProcessCardProps) {
  const isRunning = process.status === "running";
  const isPaused = process.status === "paused";
  const isFailed = process.status === "failed";
  const isStopped = process.status === "exited" || isFailed;

  const statusMeta = isRunning
    ? {
        label: "Activo",
        dotCls: "bg-[#30D158] shadow-[0_0_8px_rgba(48,209,88,0.65)]",
      }
    : isPaused
      ? {
          label: "Pausado",
          dotCls: "bg-[#FFD60A] shadow-[0_0_8px_rgba(255,214,10,0.55)]",
        }
      : isFailed
        ? {
            label: `Error${process.exit_code !== null ? ` (${process.exit_code})` : ""}`,
            dotCls: "bg-[#FF453A] shadow-[0_0_8px_rgba(255,69,58,0.55)]",
          }
        : {
            label: "Detenido",
            dotCls: "bg-[#A1A1AA]",
          };

  const tooltip = [
    process.name !== process.command
      ? `${process.name} — ${process.command}`
      : process.command,
    `${process.cwd || "PATH"} · ${process.shell}${process.wsl_distro ? ` (${process.wsl_distro})` : ""}${process.source === "mcp" ? " · MCP" : ""}`,
    "Clic para abrir logs",
  ].join("\n");

  const primaryPort =
    process.detected_ports[0] ?? (isRunning ? process.port_hint : null);
  const portDetected = process.detected_ports.length > 0;
  const pauseLabel = isRunning ? "Pausar" : "Reanudar";

  return (
    <article
      data-proc-status={process.status}
      className="monolog-row flex items-center justify-between gap-2 px-3 py-2.5"
    >
      {/* Status dot + process name (opens standalone Logs window) */}
      <button
        type="button"
        title={tooltip}
        onClick={() => onOpenLogs(process)}
        className="flex min-w-0 flex-1 items-center gap-2 border-0 bg-transparent p-0 text-left focus-visible:outline-none"
      >
        <span
          role="img"
          aria-label={statusMeta.label}
          title={statusMeta.label}
          className={`proc-dot h-2.5 w-2.5 shrink-0 rounded-full ${statusMeta.dotCls}`}
        />
        <span
          className={`font-mono-code truncate text-[13px] leading-[18px] ${
            isStopped ? "text-[#A1A1AA]" : "text-[#FAFAFA]"
          }`}
        >
          {process.name !== process.command ? process.name : process.command}
        </span>
      </button>

      {/* Right metadata & actions */}
      <div className="flex shrink-0 items-center gap-1">
        {process.source === "mcp" && (
          <span
            title="Lanzado por agente IA vía MCP"
            className="rounded-none border border-white/[0.11] bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-[#D4D4D8]"
          >
            MCP
          </span>
        )}

        {primaryPort !== null && (
          <button
            type="button"
            disabled={!isRunning}
            onClick={() => onOpenPort(primaryPort)}
            title={
              portDetected && isRunning
                ? `Abrir http://127.0.0.1:${primaryPort}${
                    process.detected_ports.length > 1
                      ? ` (puertos: ${process.detected_ports.join(", ")})`
                      : ""
                  }`
                : `Puerto :${primaryPort}`
            }
            className={`font-mono-code rounded-full border px-2 py-0.5 text-[12px] leading-4 tabular-nums transition-colors ${
              portDetected && isRunning
                ? "border-white/[0.14] bg-white/[0.08] text-[#E4E4E7] hover:border-white/30 hover:bg-white/[0.14]"
                : "border-white/[0.08] bg-white/[0.03] text-[#A1A1AA] cursor-default"
            }`}
          >
            :{primaryPort}
          </button>
        )}

        <button
          type="button"
          title="Detener y quitar"
          aria-label={`Detener ${process.name}`}
          disabled={busy}
          onClick={() => onClose(process.id)}
          className="inline-flex h-7 w-7 items-center justify-center rounded-none border-0 bg-transparent text-[#A1A1AA] hover:bg-white/10 hover:text-[#FF453A] disabled:opacity-35 transition-colors duration-[180ms]"
        >
          <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
        </button>

        <button
          type="button"
          title="Reiniciar"
          aria-label={`Reiniciar ${process.name}`}
          disabled={busy}
          onClick={() => onRestart(process.id)}
          className="icon-spin-hover inline-flex h-7 w-7 items-center justify-center rounded-none border-0 bg-transparent text-[#A1A1AA] hover:bg-white/10 hover:text-[#FAFAFA] disabled:opacity-35 transition-colors duration-[180ms]"
        >
          <RotateCw
            className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
        </button>

        <button
          type="button"
          title={
            isRunning
              ? "Pausar (libera puerto y mantiene en lista)"
              : "Reanudar proceso"
          }
          aria-label={`${pauseLabel} ${process.name}`}
          disabled={busy}
          onClick={() => (isRunning ? onPause(process.id) : onResume(process.id))}
          className="inline-flex h-7 w-7 items-center justify-center rounded-none border-0 bg-transparent text-[#A1A1AA] hover:bg-white/10 hover:text-[#FAFAFA] disabled:opacity-35 transition-colors duration-[180ms]"
        >
          {isRunning ? (
            <Pause className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
          )}
        </button>
      </div>
    </article>
  );
}
