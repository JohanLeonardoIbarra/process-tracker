import { useEffect, useRef, useState } from "react";
import { api } from "../lib/tauri";
import type { LogLine, ManagedProcessSummary } from "../types/process";

interface LogDrawerModalProps {
  process: ManagedProcessSummary;
  onClose: () => void;
}

export function LogDrawerModal({ process, onClose }: LogDrawerModalProps) {
  const [lines, setLines] = useState<LogLine[]>([]);
  const [copied, setCopied] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getProcessLogs(process.id, 400)
      .then((initial) => {
        if (active) setLines(initial);
      })
      .catch(() => {});

    const unlistenPromise = api.onProcessLog((ev) => {
      if (active && ev.process_id === process.id) {
        setLines((prev) => {
          const next = [...prev, ev.line];
          return next.length > 2000 ? next.slice(next.length - 2000) : next;
        });
      }
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);

    return () => {
      active = false;
      window.removeEventListener("keydown", onKey);
      unlistenPromise.then((fn) => fn());
    };
  }, [process.id, onClose]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "instant" });
  }, [lines.length]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(lines.map((l) => l.text).join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      // Ignore
    }
  };

  const handleClear = async () => {
    try {
      await api.clearProcessLogs(process.id);
      setLines([]);
    } catch {
      // Ignore
    }
  };

  return (
    <div
      role="dialog"
      aria-label={`Logs de ${process.name}`}
      className="flex flex-1 flex-col overflow-hidden bg-[#FAFBFC]"
    >
      <div
        data-tauri-drag-region
        className="flex h-8 shrink-0 items-center justify-between gap-1 border-b border-[#DCE2E7] pl-2.5"
      >
        <h2 className="font-mono-code m-0 flex-1 min-w-0 truncate text-[12px] font-semibold leading-4 text-[#17212B]">
          {process.name}
        </h2>
        <div className="flex shrink-0 items-center">
          <button
            type="button"
            onClick={handleCopy}
            className="h-8 px-2 border-0 bg-[#FAFBFC] text-[11px] font-medium text-[#0B5A62] hover:bg-[#E3E9ED]"
          >
            {copied ? "Copiado" : "Copiar"}
          </button>
          <button
            type="button"
            onClick={handleClear}
            className="h-8 px-2 border-0 bg-[#FAFBFC] text-[11px] text-[#4B5965] hover:bg-[#E3E9ED]"
          >
            Limpiar
          </button>
          <button
            type="button"
            aria-label="Cerrar"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center border-0 bg-[#FAFBFC] text-[#4B5965] hover:bg-[#E3E9ED]"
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
      </div>

      <div className="font-mono-code flex-1 overflow-y-auto bg-[#F3F6F8] p-2 text-[11px] leading-[15px] select-text">
        {lines.length === 0 ? (
          <div className="py-6 text-center text-[#5F6B76]">Sin salida todavía</div>
        ) : (
          lines.map((line, i) => {
            const cls =
              line.stream === "stderr"
                ? "text-[#A3241B]"
                : line.stream === "system"
                  ? "text-[#0B5A62]"
                  : "text-[#17212B]";
            return (
              <div
                key={`${line.timestamp}-${i}`}
                className={`whitespace-pre-wrap break-all ${cls}`}
              >
                {line.text}
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
