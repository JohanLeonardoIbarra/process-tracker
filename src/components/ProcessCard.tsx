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
        label: "En ejecución",
        color: "#0B5A62",
        fill: "#0B5A62",
        path: "M5 1a4 4 0 1 1 0 8a4 4 0 1 1 0-8z",
      }
    : isPaused
      ? {
          label: "En pausa",
          color: "#8F4700",
          fill: "none",
          path: "M3 1v8M7 1v8",
        }
      : isFailed
        ? {
            label: `Error${process.exit_code !== null ? ` (${process.exit_code})` : ""}`,
            color: "#A3241B",
            fill: "none",
            path: "M1.5 1.5h7v7h-7z",
          }
        : {
            label: "Detenido",
            color: "#5F6B76",
            fill: "none",
            path: "M1.5 1.5h7v7h-7z",
          };

  const tooltip = [
    process.name !== process.command ? `${process.name} — ${process.command}` : process.command,
    `${process.cwd || "PATH"} · ${process.shell}${process.wsl_distro ? ` (${process.wsl_distro})` : ""}${process.source === "mcp" ? " · MCP" : ""}`,
    "Clic para ver logs",
  ].join("\n");

  const primaryPort =
    process.detected_ports[0] ?? (isRunning ? process.port_hint : null);
  const portDetected = process.detected_ports.length > 0;
  const pauseLabel = isRunning ? "Pausar" : "Reanudar";

  return (
    <div className="flex h-[30px] items-center pl-2.5 pr-1 hover:bg-[#F2F5F7] transition-colors">
      {/* Geometric status indicator */}
      <svg
        role="img"
        aria-label={statusMeta.label}
        width="8"
        height="8"
        viewBox="0 0 10 10"
        className="mr-2 shrink-0"
      >
        <title>{statusMeta.label}</title>
        <path
          d={statusMeta.path}
          fill={statusMeta.fill}
          stroke={statusMeta.color}
          strokeWidth="1.8"
        />
      </svg>

      {/* Command (click opens Logs modal) */}
      <button
        type="button"
        title={tooltip}
        onClick={() => onOpenLogs(process)}
        className="font-mono-code flex-1 min-w-0 truncate border-0 bg-transparent p-0 text-left text-[12px] leading-4 hover:underline"
        style={{ color: isStopped ? "#5F6B76" : "#17212B" }}
      >
        {process.name !== process.command ? process.name : process.command}
      </button>

      {/* Subtle MCP marker when launched by AI agent */}
      {process.source === "mcp" && (
        <span
          title="Lanzado por agente IA vía MCP"
          className="ml-1 shrink-0 rounded bg-[#E9EDF1] px-1 text-[10px] font-medium text-[#0B5A62]"
        >
          MCP
        </span>
      )}

      {/* Detected / hinted TCP port pill */}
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
          className={`font-mono-code ml-1 shrink-0 rounded px-1.5 py-0.5 text-[11px] leading-none border-0 transition-colors ${
            portDetected && isRunning
              ? "bg-[#E9EDF1] text-[#0B5A62] font-medium hover:bg-[#DCE2E7]"
              : "bg-transparent text-[#5F6B76] cursor-default"
          }`}
        >
          :{primaryPort}
        </button>
      )}

      {/* Action 1: Cerrar (stop & remove from active list) */}
      <button
        type="button"
        title="Cerrar y quitar"
        aria-label={`Cerrar ${process.name}`}
        disabled={busy}
        onClick={() => onClose(process.id)}
        className="ml-0.5 flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[5px] border-0 bg-transparent text-[#4B5965] hover:bg-[#E3E9ED] hover:text-[#A3241B] disabled:text-[#B4BEC6] transition-colors"
      >
        <svg aria-hidden="true" width="11" height="11" viewBox="0 0 14 14">
          <rect x="2" y="2" width="10" height="10" rx="1.5" fill="currentColor" />
        </svg>
      </button>

      {/* Action 2: Reiniciar */}
      <button
        type="button"
        title="Reiniciar"
        aria-label={`Reiniciar ${process.name}`}
        disabled={busy}
        onClick={() => onRestart(process.id)}
        className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[5px] border-0 bg-transparent text-[#4B5965] hover:bg-[#E3E9ED] disabled:text-[#B4BEC6] transition-colors"
      >
        <svg
          aria-hidden="true"
          width="13"
          height="13"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={busy ? "animate-spin" : ""}
        >
          <path d="M13 8a5 5 0 1 1-1.6-3.7L13 5.8M13 2.5v3.3H9.7" />
        </svg>
      </button>

      {/* Action 3: Pausar / Reanudar */}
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
        className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[5px] border-0 bg-transparent text-[#4B5965] hover:bg-[#E3E9ED] disabled:text-[#B4BEC6] transition-colors"
      >
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 14 14">
          {isRunning ? (
            <path d="M3 2h3v10H3zM8 2h3v10H8z" fill="currentColor" />
          ) : (
            <path d="M3 1.5l9 5.5-9 5.5z" fill="currentColor" />
          )}
        </svg>
      </button>
    </div>
  );
}
