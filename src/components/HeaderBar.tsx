import type { McpStatusInfo } from "../types/process";

interface HeaderBarProps {
  pinned: boolean;
  onTogglePin: () => void;
  onOpenHistory: () => void;
  onOpenMcp: () => void;
  onOpenNew: () => void;
  mcpStatus: McpStatusInfo | null;
}

export function HeaderBar({
  pinned,
  onTogglePin,
  onOpenHistory,
  onOpenMcp,
  onOpenNew,
  mcpStatus,
}: HeaderBarProps) {
  const mcpActive = Boolean(mcpStatus?.running);
  const mcpDotColor = mcpActive ? "#0B5A62" : "#B4BEC6";
  const mcpTooltip = mcpActive
    ? `Servidor MCP activo (:${mcpStatus?.port})`
    : "Servidor MCP inactivo";

  return (
    <header
      data-tauri-drag-region
      className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center h-8 border-b border-[#DCE2E7] bg-[#FAFBFC]"
    >
      <div className="flex items-center justify-self-start">
        <button
          type="button"
          onClick={onOpenHistory}
          className="h-8 px-2.5 border-0 bg-[#FAFBFC] text-[#4B5965] hover:bg-[#E3E9ED] transition-colors"
        >
          Historial
        </button>
      </div>

      <button
        type="button"
        title={mcpTooltip}
        aria-label="Configurar servidor MCP"
        onClick={onOpenMcp}
        className="flex h-8 items-center gap-1.5 px-2.5 border-0 bg-[#FAFBFC] text-[#4B5965] hover:bg-[#E3E9ED] transition-colors"
      >
        <svg aria-hidden="true" width="6" height="6" viewBox="0 0 6 6">
          <circle cx="3" cy="3" r="3" fill={mcpDotColor} />
        </svg>
        <span>MCP</span>
      </button>

      <div className="flex items-center justify-self-end">
        <button
          type="button"
          onClick={onTogglePin}
          title={pinned ? "Desanclar ventana" : "Fijar ventana flotante"}
          aria-label={pinned ? "Desanclar ventana" : "Fijar ventana flotante"}
          className={`flex h-8 w-7 items-center justify-center border-0 transition-colors hover:bg-[#E3E9ED] ${
            pinned ? "bg-[#E9EDF1] text-[#0B5A62]" : "bg-[#FAFBFC] text-[#8593A0]"
          }`}
        >
          <svg
            aria-hidden="true"
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill={pinned ? "currentColor" : "none"}
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M9.8 2.2l4 4-1.3 1.3-.8-.3-2.6 2.6.5 2.2-1.2 1.2-2.6-2.6-3.1 3.1-.6-.6 3.1-3.1-2.6-2.6 1.2-1.2 2.2.5 2.6-2.6-.3-.8z" />
          </svg>
        </button>

        <button
          type="button"
          onClick={onOpenNew}
          className="h-8 px-2.5 border-0 bg-[#FAFBFC] text-[#0B5A62] font-semibold hover:bg-[#E3E9ED] transition-colors"
        >
          Nuevo
        </button>
      </div>
    </header>
  );
}
