import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { Search, X } from "lucide-react";
import { api } from "../lib/tauri";
import { parseAnsi, stripAnsi } from "../lib/ansi";
import type { LogLine, LogStream, ManagedProcessSummary } from "../types/process";
import { ShimmerLabel } from "./ShimmerText";

type StreamFilter = "all" | LogStream;

const MAX_LINES = 2000;

function getTabDotClass(proc: ManagedProcessSummary | null, isClosed: boolean) {
  if (isClosed || !proc) return "bg-[#A1A1AA]";
  if (proc.status === "running") {
    return "bg-[#30D158] shadow-[0_0_8px_rgba(48,209,88,0.65)]";
  }
  if (proc.status === "paused") {
    return "bg-[#FFD60A] shadow-[0_0_8px_rgba(255,214,10,0.55)]";
  }
  if (proc.status === "failed") {
    return "bg-[#FF453A] shadow-[0_0_8px_rgba(255,69,58,0.55)]";
  }
  return "bg-[#A1A1AA]";
}

function renderHighlightedText(
  text: string,
  query: string,
  caseSensitive: boolean,
  keyPrefix: string
) {
  if (!query) return text;
  const haystack = caseSensitive ? text : text.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  if (!needle || !haystack.includes(needle)) return text;

  const parts: React.ReactNode[] = [];
  let cursor = 0;
  let matchIdx = haystack.indexOf(needle, cursor);
  let partNum = 0;

  while (matchIdx !== -1) {
    if (matchIdx > cursor) {
      parts.push(text.slice(cursor, matchIdx));
    }
    parts.push(
      <mark
        key={`${keyPrefix}-m-${partNum++}`}
        className="rounded-[2px] bg-[#FFD60A]/30 px-0.5 text-[#FEF08A]"
      >
        {text.slice(matchIdx, matchIdx + needle.length)}
      </mark>
    );
    cursor = matchIdx + needle.length;
    matchIdx = haystack.indexOf(needle, cursor);
  }
  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return parts;
}

interface ParsedLogRow {
  index: number;
  line: LogLine;
  plainText: string;
}

interface LogLineRowProps {
  lineNumber: number;
  lineNumberDigits: number;
  line: LogLine;
  searchQuery: string;
  caseSensitive: boolean;
}

const LogLineRow = memo(function LogLineRow({
  lineNumber,
  lineNumberDigits,
  line,
  searchQuery,
  caseSensitive,
}: LogLineRowProps) {
  const segments = useMemo(() => parseAnsi(line.text, "dark"), [line.text]);
  const isStderr = line.stream === "stderr";
  const isSystem = line.stream === "system";

  const borderCls = isStderr
    ? "border-l-[#FF453A] bg-[#FF453A]/[0.08]"
    : isSystem
      ? "border-l-[#30D158]/70 bg-[#30D158]/[0.06]"
      : "border-l-transparent";

  const defaultTextCls = isStderr
    ? "text-[#FF8A80]"
    : isSystem
      ? "text-[#A7F3D0]"
      : "text-[#FAFAFA]";

  return (
    <div
      className={`flex items-baseline gap-3 border-l-2 px-4 py-[1px] hover:bg-white/[0.04] ${borderCls}`}
    >
      <span
        aria-hidden="true"
        style={{ minWidth: `${lineNumberDigits}ch` }}
        className="shrink-0 text-right text-[11px] tabular-nums text-[#A1A1AA]/55 select-none"
      >
        {lineNumber}
      </span>

      <span
        className={`min-w-0 flex-1 whitespace-pre-wrap break-words ${defaultTextCls}`}
      >
        {segments.length === 0 ? (
          "\u00A0"
        ) : (
          segments.map((seg, segIdx) => {
            const style: React.CSSProperties = {};
            if (seg.color) style.color = seg.color;
            if (seg.bgColor) style.backgroundColor = seg.bgColor;
            if (seg.bold) style.fontWeight = 600;
            if (seg.dim) style.opacity = 0.7;
            if (seg.italic) style.fontStyle = "italic";
            if (seg.underline) style.textDecoration = "underline";

            return (
              <span key={segIdx} style={style}>
                {renderHighlightedText(
                  seg.text,
                  searchQuery,
                  caseSensitive,
                  `${lineNumber}-${segIdx}`
                )}
              </span>
            );
          })
        )}
      </span>
    </div>
  );
});

export function LogsWindowApp() {
  const [processes, setProcesses] = useState<ManagedProcessSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [lastKnownProcess, setLastKnownProcess] =
    useState<ManagedProcessSummary | null>(null);
  const [lines, setLines] = useState<LogLine[]>([]);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [streamFilter, setStreamFilter] = useState<StreamFilter>("all");

  const [copied, setCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const stickToBottomRef = useRef(true);
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;

  const showError = useCallback((err: unknown) => {
    setErrorMsg(
      typeof err === "string"
        ? err
        : err instanceof Error
          ? err.message
          : String(err)
    );
  }, []);

  useEffect(() => {
    let mounted = true;

    Promise.all([api.listProcesses(), api.getSelectedLogProcess()])
      .then(([list, backendSelected]) => {
        if (!mounted) return;
        setProcesses(list);
        setSelectedId((prev) => {
          const candidate = backendSelected || prev;
          if (candidate) return candidate;
          return list[0]?.id ?? null;
        });
      })
      .catch(showError);

    const unlistenProcs = api.onProcessesUpdated((list) => {
      if (!mounted) return;
      setProcesses(list);
      setSelectedId((prev) => prev ?? list[0]?.id ?? null);
    });

    const unlistenSelect = api.onLogsSelectProcess((procId) => {
      if (!mounted) return;
      setSelectedId(procId);
    });

    const unlistenLog = api.onProcessLog((ev) => {
      if (!mounted) return;
      if (ev.process_id !== selectedIdRef.current) return;
      setLines((prev) => {
        const next = [...prev, ev.line];
        return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
      });
    });

    return () => {
      mounted = false;
      unlistenProcs.then((fn) => fn());
      unlistenSelect.then((fn) => fn());
      unlistenLog.then((fn) => fn());
    };
  }, [showError]);

  const liveProcess = useMemo(
    () => (selectedId ? processes.find((p) => p.id === selectedId) ?? null : null),
    [processes, selectedId]
  );

  useEffect(() => {
    if (liveProcess) {
      setLastKnownProcess(liveProcess);
    }
  }, [liveProcess]);

  const activeProcess =
    liveProcess ??
    (lastKnownProcess && lastKnownProcess.id === selectedId
      ? lastKnownProcess
      : null);
  const isSelectedClosed = Boolean(selectedId && !liveProcess);

  useEffect(() => {
    const portSuffix =
      liveProcess && liveProcess.detected_ports[0]
        ? ` (:${liveProcess.detected_ports[0]})`
        : "";
    const title = activeProcess
      ? `Logs — ${activeProcess.name}${portSuffix} · Process Tracker`
      : "Logs · Process Tracker";
    document.title = title;
    try {
      getCurrentWebviewWindow()
        .setTitle(title)
        .catch(() => {});
    } catch {
      // Ignore outside Tauri runtime
    }
  }, [activeProcess, liveProcess]);

  useEffect(() => {
    if (!selectedId) {
      setLines([]);
      return;
    }

    let cancelled = false;
    stickToBottomRef.current = true;
    setErrorMsg(null);

    api
      .getProcessLogs(selectedId, MAX_LINES)
      .then((initial) => {
        if (!cancelled) {
          setLines(initial);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const { parsedRows, streamCounts } = useMemo(() => {
    const counts = { all: lines.length, stdout: 0, stderr: 0, system: 0 };
    const rows: ParsedLogRow[] = lines.map((line, index) => {
      counts[line.stream] += 1;
      return {
        index,
        line,
        plainText: stripAnsi(line.text),
      };
    });
    return { parsedRows: rows, streamCounts: counts };
  }, [lines]);

  const trimmedQuery = searchQuery.trim();

  const filteredRows = useMemo(() => {
    const needle = caseSensitive ? trimmedQuery : trimmedQuery.toLowerCase();
    return parsedRows.filter((row) => {
      if (streamFilter !== "all" && row.line.stream !== streamFilter) {
        return false;
      }
      if (!needle) return true;
      const target = caseSensitive ? row.plainText : row.plainText.toLowerCase();
      return target.includes(needle);
    });
  }, [parsedRows, streamFilter, trimmedQuery, caseSensitive]);

  const scrollToBottom = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, []);

  const scrollToTop = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    el.scrollTop = 0;
  }, []);

  useEffect(() => {
    if (stickToBottomRef.current) {
      scrollToBottom();
    }
  }, [filteredRows.length, scrollToBottom]);

  const handleViewportScroll = () => {
    const el = viewportRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distanceFromBottom <= 28;
  };

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setSearchQuery("");
    setStreamFilter("all");
  }, []);

  const handleClearLogs = useCallback(async () => {
    if (!selectedId || isSelectedClosed) {
      setLines([]);
      return;
    }
    try {
      await api.clearProcessLogs(selectedId);
      setLines([]);
    } catch (e) {
      showError(e);
    }
  }, [selectedId, isSelectedClosed, showError]);

  const handleCopyLogs = async () => {
    try {
      await navigator.clipboard.writeText(
        filteredRows.map((r) => r.plainText).join("\n")
      );
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      showError("No se pudo copiar al portapapeles");
    }
  };

  useEffect(() => {
    if (searchOpen) {
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      });
    }
  }, [searchOpen]);

  // Keyboard shortcuts: Ctrl+F search bar, Esc close search, Home/End scroll, Ctrl+L clear, Ctrl+W close
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === "INPUT" || target?.tagName === "TEXTAREA";

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setSearchOpen(true);
        requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
      } else if (e.key === "Escape" && searchOpen) {
        e.preventDefault();
        closeSearch();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "l") {
        e.preventDefault();
        handleClearLogs();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "w") {
        e.preventDefault();
        try {
          getCurrentWebviewWindow()
            .close()
            .catch(() => {});
        } catch {
          // Ignore
        }
      } else if (!inInput && e.key === "Home") {
        e.preventDefault();
        stickToBottomRef.current = false;
        scrollToTop();
      } else if (!inInput && e.key === "End") {
        e.preventDefault();
        stickToBottomRef.current = true;
        scrollToBottom();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [searchOpen, closeSearch, handleClearLogs, scrollToTop, scrollToBottom]);

  const lineNumberDigits = Math.max(3, String(lines.length).length);

  return (
    <main
      aria-label="Visor de logs"
      className="flex h-screen w-screen flex-col overflow-hidden bg-[#09090B] text-[#FAFAFA]"
    >
      {/* Top Bar: Process Tabs + Minimal Glass Actions */}
      <nav
        aria-label="Procesos monitoreados"
        className="liquid-glass flex h-11 shrink-0 items-stretch justify-between gap-2 border-b border-white/[0.11] px-3"
      >
        <div className="flex min-w-0 flex-1 items-stretch gap-1 overflow-x-auto pt-1.5">
          {processes.map((proc) => {
            const isActive = proc.id === selectedId;
            return (
              <button
                key={proc.id}
                type="button"
                onClick={() => setSelectedId(proc.id)}
                title={`${proc.name} — ${proc.command}`}
                aria-current={isActive ? "page" : undefined}
                className={`flex max-w-[230px] shrink-0 items-center gap-2 rounded-none border border-b-0 px-3 text-[12px] transition-colors duration-[180ms] ${
                  isActive
                    ? "border-white/[0.14] bg-[#030304] font-medium text-[#FAFAFA] shadow-[inset_0_2px_0_#E4E4E7]"
                    : "border-transparent bg-transparent text-[#A1A1AA] hover:bg-white/[0.06] hover:text-[#FAFAFA]"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 shrink-0 rounded-full ${getTabDotClass(
                    proc,
                    false
                  )}`}
                />
                <span className="font-mono-code truncate">{proc.name}</span>
              </button>
            );
          })}

          {isSelectedClosed && activeProcess && (
            <button
              type="button"
              aria-current="page"
              className="flex max-w-[230px] shrink-0 items-center gap-2 rounded-none border border-b-0 border-white/[0.14] bg-[#030304] px-3 text-[12px] font-medium text-[#A1A1AA] shadow-[inset_0_2px_0_rgba(255,255,255,0.28)]"
            >
              <span
                aria-hidden="true"
                className="h-2 w-2 shrink-0 rounded-full bg-[#A1A1AA]"
              />
              <span className="font-mono-code truncate">
                {activeProcess.name}
              </span>
              <span className="shrink-0 border border-white/[0.11] bg-white/[0.06] px-1 text-[10px] text-[#A1A1AA]">
                cerrado
              </span>
            </button>
          )}

          {processes.length === 0 && !activeProcess && (
            <div className="flex items-center px-2 text-[12px] text-[#A1A1AA]">
              Sin procesos activos
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={filteredRows.length === 0}
            onClick={handleCopyLogs}
            className={`kinetic-btn liquid-pill-glass rounded-none px-3 py-1 text-[12px] font-medium disabled:opacity-40 ${
              copied ? "text-[#30D158]" : "text-[#FAFAFA]"
            }`}
          >
            <ShimmerLabel text={copied ? "Copiado" : "Copiar"} />
          </button>
          <button
            type="button"
            disabled={lines.length === 0}
            onClick={handleClearLogs}
            title="Limpiar logs (Ctrl+L)"
            className="kinetic-btn liquid-pill-glass rounded-none px-3 py-1 text-[12px] font-medium text-[#FAFAFA] disabled:opacity-40"
          >
            <ShimmerLabel text="Limpiar" />
          </button>
        </div>
      </nav>

      {/* Error banner */}
      {errorMsg && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-[#FF453A]/30 bg-[#FF453A]/10 px-4 py-1.5 text-[12px] text-[#FF8A80]"
        >
          <span className="truncate">{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            aria-label="Descartar error"
            className="border-0 bg-transparent px-1 font-semibold text-[#FF8A80] hover:opacity-75"
          >
            ×
          </button>
        </div>
      )}

      {/* On-demand Search & Filter Bar (Ctrl+F) */}
      {searchOpen && (
        <section
          aria-label="Buscar y filtrar logs"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/[0.11] bg-[#0E0E12] px-4 py-2"
        >
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex items-center">
              <Search
                className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#A1A1AA]"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Buscar en logs"
                placeholder="Filtrar logs..."
                className="font-mono-code h-7 w-64 rounded-none border border-white/[0.11] bg-white/[0.06] pl-8 pr-14 text-[12px] text-[#FAFAFA] placeholder:text-[#A1A1AA]/60 focus:border-[#E4E4E7] focus:outline-none"
              />
              <div className="absolute right-1 flex items-center gap-0.5">
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    aria-label="Limpiar búsqueda"
                    className="inline-flex h-5 w-5 items-center justify-center rounded-none border-0 bg-transparent text-[#A1A1AA] hover:bg-white/10 hover:text-[#FAFAFA]"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  aria-pressed={caseSensitive}
                  onClick={() => setCaseSensitive((v) => !v)}
                  title="Distinguir mayúsculas y minúsculas"
                  className={`h-5 rounded-none border px-1 text-[10px] font-semibold transition-colors ${
                    caseSensitive
                      ? "border-white/40 bg-white/[0.18] text-[#FAFAFA]"
                      : "border-transparent bg-transparent text-[#A1A1AA] hover:bg-white/10"
                  }`}
                >
                  Aa
                </button>
              </div>
            </div>

            <div
              role="group"
              aria-label="Filtrar por flujo"
              className="inline-flex items-center border border-white/[0.11] bg-white/[0.04]"
            >
              {(
                [
                  { id: "all", label: "Todos", count: streamCounts.all },
                  { id: "stdout", label: "stdout", count: streamCounts.stdout },
                  { id: "stderr", label: "stderr", count: streamCounts.stderr },
                  { id: "system", label: "sistema", count: streamCounts.system },
                ] as const
              ).map((opt) => {
                const active = streamFilter === opt.id;
                const hasErrors = opt.id === "stderr" && opt.count > 0;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setStreamFilter(opt.id)}
                    className={`inline-flex h-7 items-center gap-1.5 rounded-none border-0 px-2.5 text-[11px] font-medium transition-colors ${
                      active
                        ? "bg-white/[0.14] text-[#FAFAFA]"
                        : "bg-transparent text-[#A1A1AA] hover:text-[#FAFAFA]"
                    }`}
                  >
                    <span className={hasErrors ? "text-[#FF453A]" : undefined}>
                      {opt.label}
                    </span>
                    <span
                      className={`font-mono-code px-1 text-[10px] tabular-nums ${
                        hasErrors
                          ? "bg-[#FF453A]/20 font-semibold text-[#FF8A80]"
                          : "bg-white/[0.08] text-[#A1A1AA]"
                      }`}
                    >
                      {opt.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="font-mono-code text-[11px] tabular-nums text-[#A1A1AA]">
              {filteredRows.length} / {lines.length}
            </span>
            <button
              type="button"
              onClick={closeSearch}
              aria-label="Cerrar búsqueda"
              title="Cerrar (Esc)"
              className="inline-flex h-6 w-6 items-center justify-center rounded-none border-0 bg-transparent text-[#A1A1AA] hover:bg-white/10 hover:text-[#FAFAFA]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </section>
      )}

      {/* High-Contrast Obsidian Log Content Canvas */}
      <div
        ref={viewportRef}
        onScroll={handleViewportScroll}
        role="log"
        aria-live="off"
        aria-label={
          activeProcess ? `Salida de ${activeProcess.name}` : "Salida de logs"
        }
        className="font-mono-code min-h-0 w-full flex-1 overflow-auto bg-[#030304] py-3 text-[12px] leading-[19px] text-[#FAFAFA] tabular-nums select-text"
      >
        {!activeProcess ? (
          <div className="flex h-full items-center justify-center px-6 text-center text-[12px] text-[#A1A1AA] select-none">
            Sin proceso seleccionado
          </div>
        ) : lines.length === 0 ? (
          <div className="flex h-full items-center justify-center px-6 text-center text-[12px] text-[#A1A1AA] select-none">
            Sin salida todavía
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-[12px] text-[#A1A1AA] select-none">
            <span>Ninguna línea coincide con el filtro</span>
            <button
              type="button"
              onClick={closeSearch}
              className="rounded-none border border-white/[0.16] bg-white/[0.06] px-3 py-1.5 text-[12px] font-medium text-[#FAFAFA] hover:bg-white/10"
            >
              Limpiar filtro
            </button>
          </div>
        ) : (
          <div className="w-full">
            {filteredRows.map(({ index, line }) => (
              <LogLineRow
                key={`${line.timestamp}-${index}`}
                lineNumber={index + 1}
                lineNumberDigits={lineNumberDigits}
                line={line}
                searchQuery={trimmedQuery}
                caseSensitive={caseSensitive}
              />
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
