import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { ChevronLeft, ChevronRight, Search, Terminal, X } from "lucide-react";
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
  const [knownProcesses, setKnownProcesses] = useState<
    Record<string, ManagedProcessSummary>
  >({});
  // Only processes explicitly clicked by the user appear as tabs
  const [openTabIds, setOpenTabIds] = useState<string[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [logsById, setLogsById] = useState<Record<string, LogLine[]>>({});

  const [isMaximized, setIsMaximized] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [streamFilter, setStreamFilter] = useState<StreamFilter>("all");

  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const [copied, setCopied] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const tabsScrollRef = useRef<HTMLDivElement | null>(null);
  const tabItemRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const stickToBottomRef = useRef(true);
  const openTabIdsRef = useRef<string[]>(openTabIds);
  openTabIdsRef.current = openTabIds;

  const showError = useCallback((err: unknown) => {
    setErrorMsg(
      typeof err === "string"
        ? err
        : err instanceof Error
          ? err.message
          : String(err)
    );
  }, []);

  const handleCloseWindow = useCallback(() => {
    try {
      getCurrentWebviewWindow()
        .close()
        .catch(() => {});
    } catch {
      // Ignore
    }
  }, []);

  const openOrFocusTab = useCallback((procId: string) => {
    setOpenTabIds((prev) =>
      prev.includes(procId) ? prev : [...prev, procId]
    );
    setSelectedId(procId);
    stickToBottomRef.current = true;
    api
      .getProcessLogs(procId, MAX_LINES)
      .then((initial) => {
        setLogsById((prev) => ({ ...prev, [procId]: initial }));
      })
      .catch(() => {});
  }, []);

  const closeTab = useCallback(
    (tabId: string) => {
      setOpenTabIds((prev) => {
        const idx = prev.indexOf(tabId);
        if (idx === -1) return prev;
        const next = prev.filter((id) => id !== tabId);

        if (next.length === 0) {
          setSelectedId(null);
          handleCloseWindow();
        } else {
          setSelectedId((curr) => {
            if (curr !== tabId) return curr;
            const fallbackIdx = Math.min(idx, next.length - 1);
            return next[fallbackIdx] ?? null;
          });
        }
        return next;
      });

      setLogsById((prev) => {
        if (!(tabId in prev)) return prev;
        const copy = { ...prev };
        delete copy[tabId];
        return copy;
      });
    },
    [handleCloseWindow]
  );

  // Track window maximized state for restore/maximize icon
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    try {
      const win = getCurrentWebviewWindow();
      win.isMaximized().then(setIsMaximized).catch(() => {});
      win
        .onResized(() => {
          win.isMaximized().then(setIsMaximized).catch(() => {});
        })
        .then((fn) => {
          unlisten = fn;
        })
        .catch(() => {});
    } catch {
      // Ignore outside Tauri runtime
    }
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const mergeKnownProcesses = useCallback((list: ManagedProcessSummary[]) => {
    setProcesses(list);
    setKnownProcesses((prev) => {
      const next = { ...prev };
      for (const p of list) {
        next[p.id] = p;
      }
      return next;
    });
  }, []);

  useEffect(() => {
    let mounted = true;

    Promise.all([api.listProcesses(), api.getSelectedLogProcess()])
      .then(([list, backendSelected]) => {
        if (!mounted) return;
        mergeKnownProcesses(list);
        if (backendSelected) {
          openOrFocusTab(backendSelected);
        }
      })
      .catch(showError);

    const unlistenProcs = api.onProcessesUpdated((list) => {
      if (!mounted) return;
      mergeKnownProcesses(list);
    });

    const unlistenSelect = api.onLogsSelectProcess((procId) => {
      if (!mounted) return;
      openOrFocusTab(procId);
    });

    const unlistenLog = api.onProcessLog((ev) => {
      if (!mounted) return;
      if (!openTabIdsRef.current.includes(ev.process_id)) return;
      setLogsById((prev) => {
        const existing = prev[ev.process_id] ?? [];
        const next = [...existing, ev.line];
        return {
          ...prev,
          [ev.process_id]:
            next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next,
        };
      });
    });

    return () => {
      mounted = false;
      unlistenProcs.then((fn) => fn());
      unlistenSelect.then((fn) => fn());
      unlistenLog.then((fn) => fn());
    };
  }, [mergeKnownProcesses, openOrFocusTab, showError]);

  // Tab strip overflow detection (hides native scrollbar, shows sleek chevrons only when overflowing)
  const updateTabScrollButtons = useCallback(() => {
    const el = tabsScrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  useEffect(() => {
    updateTabScrollButtons();
    const el = tabsScrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(updateTabScrollButtons);
    ro.observe(el);
    return () => ro.disconnect();
  }, [updateTabScrollButtons, openTabIds]);

  // Keep active tab scrolled smoothly into view
  useEffect(() => {
    if (!selectedId) return;
    const node = tabItemRefs.current[selectedId];
    if (node) {
      node.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
        inline: "nearest",
      });
    }
    const t = setTimeout(updateTabScrollButtons, 220);
    return () => clearTimeout(t);
  }, [selectedId, openTabIds.length, updateTabScrollButtons]);

  const scrollTabsBy = (delta: number) => {
    tabsScrollRef.current?.scrollBy({ left: delta, behavior: "smooth" });
  };

  const handleTabsWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const el = tabsScrollRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (delta !== 0) {
      e.preventDefault();
      el.scrollLeft += delta;
      updateTabScrollButtons();
    }
  };

  const liveById = useMemo(() => {
    const map: Record<string, ManagedProcessSummary> = {};
    for (const p of processes) map[p.id] = p;
    return map;
  }, [processes]);

  const liveProcess = selectedId ? liveById[selectedId] ?? null : null;
  const activeProcess = selectedId
    ? liveProcess ?? knownProcesses[selectedId] ?? null
    : null;
  const isSelectedClosed = Boolean(selectedId && !liveProcess);
  const lines = useMemo(
    () => (selectedId ? logsById[selectedId] ?? [] : []),
    [selectedId, logsById]
  );

  const portSuffix =
    liveProcess && liveProcess.detected_ports[0]
      ? ` (:${liveProcess.detected_ports[0]})`
      : "";
  const headerTitle = activeProcess
    ? `Logs — ${activeProcess.name}${portSuffix}`
    : "Logs — Process Tracker";

  useEffect(() => {
    document.title = headerTitle;
    try {
      getCurrentWebviewWindow()
        .setTitle(headerTitle)
        .catch(() => {});
    } catch {
      // Ignore outside Tauri runtime
    }
  }, [headerTitle]);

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
  }, [filteredRows.length, selectedId, scrollToBottom]);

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
    if (!selectedId) return;
    if (isSelectedClosed) {
      setLogsById((prev) => ({ ...prev, [selectedId]: [] }));
      return;
    }
    try {
      await api.clearProcessLogs(selectedId);
      setLogsById((prev) => ({ ...prev, [selectedId]: [] }));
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

  const handleMinimize = () => {
    try {
      getCurrentWebviewWindow()
        .minimize()
        .catch(() => {});
    } catch {
      // Ignore
    }
  };

  const handleToggleMaximize = () => {
    try {
      const win = getCurrentWebviewWindow();
      win
        .toggleMaximize()
        .then(() => win.isMaximized().then(setIsMaximized))
        .catch(() => {});
    } catch {
      // Ignore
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

  // Keyboard shortcuts: Ctrl+F search bar, Esc close search, Home/End scroll, Ctrl+L clear, Ctrl+W close tab/window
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
        if (selectedId) {
          closeTab(selectedId);
        } else {
          handleCloseWindow();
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
  }, [
    searchOpen,
    selectedId,
    closeSearch,
    closeTab,
    handleClearLogs,
    handleCloseWindow,
    scrollToTop,
    scrollToBottom,
  ]);

  const lineNumberDigits = Math.max(3, String(lines.length).length);

  return (
    <main
      aria-label="Visor de logs"
      className={`popover-frame flex h-screen w-screen flex-col overflow-hidden text-[#FAFAFA] ${
        isMaximized ? "rounded-none" : "rounded-[24px]"
      }`}
    >
      {/* Custom Windows Title Bar */}
      <header className="flex h-11 shrink-0 select-none items-center justify-between border-b border-white/[0.11] pl-4 pr-0">
        <div
          data-tauri-drag-region
          onDoubleClick={handleToggleMaximize}
          className="flex h-full min-w-0 flex-1 items-center gap-2 pr-3"
        >
          <Terminal
            className="pointer-events-none h-4 w-4 shrink-0 text-[#E4E4E7]"
            aria-hidden="true"
          />
          <span className="pointer-events-none truncate text-[14px] font-semibold leading-5 tracking-[-0.01em] text-[#FAFAFA]">
            {headerTitle}
          </span>
        </div>

        <div
          className="flex h-full shrink-0 items-stretch"
          aria-label="Controles de ventana de Windows"
        >
          <button
            type="button"
            onClick={handleMinimize}
            aria-label="Minimizar ventana"
            className="inline-flex h-full w-11 items-center justify-center rounded-none border-0 bg-transparent text-[#A1A1AA] hover:bg-white/10 hover:text-[#FAFAFA] transition-colors duration-[180ms]"
          >
            <svg
              className="h-2.5 w-2.5"
              viewBox="0 0 10 10"
              fill="none"
              aria-hidden="true"
            >
              <line
                x1="0"
                y1="5"
                x2="10"
                y2="5"
                stroke="currentColor"
                strokeWidth="1.1"
              />
            </svg>
          </button>

          <button
            type="button"
            onClick={handleToggleMaximize}
            aria-label={isMaximized ? "Restaurar ventana" : "Maximizar ventana"}
            className="inline-flex h-full w-11 items-center justify-center rounded-none border-0 bg-transparent text-[#A1A1AA] hover:bg-white/10 hover:text-[#FAFAFA] transition-colors duration-[180ms]"
          >
            {isMaximized ? (
              <svg
                className="h-2.5 w-2.5"
                viewBox="0 0 10 10"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M2.5 2.5V0.6H9.4V7.5H7.5"
                  stroke="currentColor"
                  strokeWidth="1.1"
                />
                <rect
                  x="0.6"
                  y="2.5"
                  width="6.9"
                  height="6.9"
                  stroke="currentColor"
                  strokeWidth="1.1"
                />
              </svg>
            ) : (
              <svg
                className="h-2.5 w-2.5"
                viewBox="0 0 10 10"
                fill="none"
                aria-hidden="true"
              >
                <rect
                  x="0.6"
                  y="0.6"
                  width="8.8"
                  height="8.8"
                  stroke="currentColor"
                  strokeWidth="1.1"
                />
              </svg>
            )}
          </button>

          <button
            type="button"
            onClick={handleCloseWindow}
            aria-label="Cerrar ventana"
            className="inline-flex h-full w-11 items-center justify-center rounded-none border-0 bg-transparent text-[#A1A1AA] hover:bg-[#C42B1C] hover:text-white transition-colors duration-[180ms]"
          >
            <svg
              className="h-2.5 w-2.5"
              viewBox="0 0 10 10"
              fill="none"
              aria-hidden="true"
            >
              <line
                x1="1"
                y1="1"
                x2="9"
                y2="9"
                stroke="currentColor"
                strokeWidth="1.1"
              />
              <line
                x1="9"
                y1="1"
                x2="1"
                y2="9"
                stroke="currentColor"
                strokeWidth="1.1"
              />
            </svg>
          </button>
        </div>
      </header>

      {/* Toolbar: Scrollbar-free Closable Log Tabs + Copiar & Limpiar */}
      <nav
        aria-label="Pestañas de logs abiertas"
        className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.11] bg-white/[0.03] px-4 py-2"
      >
        <div className="relative flex min-w-0 flex-1 items-center">
          {canScrollLeft && (
            <button
              type="button"
              onClick={() => scrollTabsBy(-180)}
              aria-label="Desplazar pestañas a la izquierda"
              className="z-10 mr-1 inline-flex h-7 w-6 shrink-0 items-center justify-center rounded-none border border-white/[0.11] bg-[#141418]/90 text-[#A1A1AA] hover:bg-white/10 hover:text-[#FAFAFA] transition-colors"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}

          <div
            ref={tabsScrollRef}
            onScroll={updateTabScrollButtons}
            onWheel={handleTabsWheel}
            className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto scroll-smooth"
          >
            {openTabIds.map((tabId) => {
              const live = liveById[tabId] ?? null;
              const proc = live ?? knownProcesses[tabId] ?? null;
              const closed = !live;
              const isActive = tabId === selectedId;
              const label = proc?.name ?? tabId.slice(0, 8);

              return (
                <div
                  key={tabId}
                  ref={(node) => {
                    tabItemRefs.current[tabId] = node;
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      closeTab(tabId);
                    }
                  }}
                  className={`group flex max-w-[230px] shrink-0 items-center rounded-none border transition-colors duration-[180ms] ${
                    isActive
                      ? "border-white/[0.18] bg-white/[0.12] text-[#FAFAFA]"
                      : "border-white/[0.06] bg-white/[0.02] text-[#A1A1AA] hover:border-white/[0.12] hover:bg-white/[0.06] hover:text-[#FAFAFA]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      stickToBottomRef.current = true;
                      setSelectedId(tabId);
                    }}
                    title={proc ? `${proc.name} — ${proc.command}` : label}
                    aria-current={isActive ? "page" : undefined}
                    className="flex min-w-0 flex-1 items-center gap-2 border-0 bg-transparent py-1 pl-2.5 pr-1.5 text-left text-[12px] font-medium text-inherit focus-visible:outline-none"
                  >
                    <span
                      aria-hidden="true"
                      className={`h-2 w-2 shrink-0 rounded-full ${getTabDotClass(
                        proc,
                        closed
                      )}`}
                    />
                    <span className="font-mono-code truncate">{label}</span>
                    {closed && (
                      <span className="shrink-0 border border-white/[0.11] bg-white/[0.06] px-1 text-[10px] font-normal text-[#A1A1AA]">
                        cerrado
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => closeTab(tabId)}
                    title={`Cerrar pestaña ${label}`}
                    aria-label={`Cerrar pestaña ${label}`}
                    className="mr-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-none border-0 bg-transparent text-[#A1A1AA]/75 opacity-70 hover:bg-white/10 hover:text-[#FAFAFA] hover:opacity-100 group-hover:opacity-100 transition-colors"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>

          {canScrollRight && (
            <button
              type="button"
              onClick={() => scrollTabsBy(180)}
              aria-label="Desplazar pestañas a la derecha"
              className="z-10 ml-1 inline-flex h-7 w-6 shrink-0 items-center justify-center rounded-none border border-white/[0.11] bg-[#141418]/90 text-[#A1A1AA] hover:bg-white/10 hover:text-[#FAFAFA] transition-colors"
            >
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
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
            Haz clic en un proceso del popup para abrir sus logs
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

      {/* Status Bar */}
      <footer className="flex shrink-0 items-center justify-between border-t border-white/[0.11] bg-white/[0.02] px-4 py-2">
        <span className="font-mono-code text-[12px] leading-4 tabular-nums text-[#A1A1AA]">
          UTF-8 · LF · Stream en vivo
        </span>
        <span className="font-mono-code text-[12px] leading-4 tabular-nums text-[#E4E4E7]">
          {filteredRows.length === lines.length
            ? `${lines.length} ${lines.length === 1 ? "línea" : "líneas"}`
            : `${filteredRows.length} / ${lines.length} líneas`}
        </span>
      </footer>
    </main>
  );
}
