import { useCallback, useEffect, useRef, useState } from "react";
import { Pin, Plus } from "lucide-react";
import { api } from "./lib/tauri";
import type {
  AppSettings,
  HistoryEntry,
  LibrarySnapshot,
  ManagedProcessSummary,
  McpStatusInfo,
  SaveCommandRequest,
  SavedCommand,
  StartProcessRequest,
  UpdateSavedCommandRequest,
} from "./types/process";
import { ActiveProcessList } from "./components/ActiveProcessList";
import {
  LaunchProcessModal,
  type OverlayOrigin,
} from "./components/LaunchProcessModal";
import { FoldersPanel } from "./components/FoldersPanel";
import { HistoryPanel } from "./components/HistoryPanel";
import { SettingsView } from "./components/SettingsView";
import { ShimmerLabel, ShimmerTitle } from "./components/ShimmerText";

type PopoverTab = "activos" | "carpetas" | "historial" | "mcp";

const TABS: { id: PopoverTab; label: string }[] = [
  { id: "activos", label: "Activos" },
  { id: "carpetas", label: "Carpetas" },
  { id: "historial", label: "Historial" },
  { id: "mcp", label: "MCP" },
];

const DEFAULT_SETTINGS: AppSettings = {
  mcp_enabled: true,
  mcp_port: 47831,
  idle_unload_webview: false,
  idle_unload_secs: 90,
  default_shell: "ps1",
};

export default function App() {
  const [activeTab, setActiveTab] = useState<PopoverTab>("activos");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerClosing, setDrawerClosing] = useState(false);
  const [editingCommand, setEditingCommand] = useState<SavedCommand | null>(
    null
  );
  const [overlayOrigin, setOverlayOrigin] = useState<OverlayOrigin>({
    originX: 350,
    originY: 32,
    sx: 0.18,
    sy: 0.08,
  });

  const [processes, setProcesses] = useState<ManagedProcessSummary[]>([]);
  const [library, setLibrary] = useState<LibrarySnapshot>({
    folders: [],
    saved_commands: [],
    history: [],
  });
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [mcpStatus, setMcpStatus] = useState<McpStatusInfo | null>(null);
  const [wslDistros, setWslDistros] = useState<string[]>([]);
  const [pinned, setPinned] = useState(false);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [formNaturalHeight, setFormNaturalHeight] = useState(418);

  const cardRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const errorRef = useRef<HTMLDivElement | null>(null);
  const panelInnerRef = useRef<HTMLDivElement | null>(null);
  const toggleBtnRef = useRef<HTMLButtonElement | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastWindowHeightRef = useRef<number>(0);

  const showError = useCallback((err: unknown) => {
    setErrorMsg(
      typeof err === "string"
        ? err
        : err instanceof Error
          ? err.message
          : String(err)
    );
  }, []);

  const refreshLibrary = useCallback(async () => {
    try {
      setLibrary(await api.getLibrary());
    } catch (e) {
      showError(e);
    }
  }, [showError]);

  const refreshAll = useCallback(async () => {
    try {
      const [procs, lib, cfg, mcp, isPinned] = await Promise.all([
        api.listProcesses(),
        api.getLibrary(),
        api.getSettings(),
        api.getMcpStatus(),
        api.getPinned(),
      ]);
      setProcesses(procs);
      setLibrary(lib);
      setSettings(cfg);
      setMcpStatus(mcp);
      setPinned(isPinned);
    } catch (e) {
      showError(e);
    }
    api.getWslDistros().then(setWslDistros).catch(() => {});
  }, [showError]);

  const measureOrigin = useCallback(() => {
    const card = cardRef.current;
    const btn = toggleBtnRef.current;
    if (!card || !btn) return;
    const cardRect = card.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    if (!cardRect.width || !cardRect.height) return;
    setOverlayOrigin({
      originX: btnRect.left - cardRect.left + btnRect.width / 2,
      originY: btnRect.top - cardRect.top + btnRect.height / 2,
      sx: Math.max(0.05, btnRect.width / cardRect.width),
      sy: Math.max(0.04, btnRect.height / cardRect.height),
    });
  }, []);

  const openDrawer = useCallback(
    (editTarget: SavedCommand | null = null) => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      measureOrigin();
      setEditingCommand(editTarget);
      setDrawerClosing(false);
      setDrawerOpen(true);
    },
    [measureOrigin]
  );

  const closeDrawer = useCallback(() => {
    if (!drawerOpen) return;
    measureOrigin();
    setDrawerOpen(false);
    setDrawerClosing(true);
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      setDrawerClosing(false);
      setEditingCommand(null);
    }, 230);
  }, [drawerOpen, measureOrigin]);

  // Dynamically sync native popover window height to content (min = form height, max = 600px)
  const syncPopoverWindowHeight = useCallback(() => {
    const headerH = headerRef.current?.offsetHeight ?? 64;
    const tabsH = tabsRef.current?.offsetHeight ?? 48;
    const errorH = errorRef.current ? errorRef.current.offsetHeight + 8 : 0;
    const panelH = panelInnerRef.current?.offsetHeight ?? 0;

    // 16px matches pb-4 on the panels scroll area
    const contentH = Math.ceil(headerH + tabsH + errorH + panelH + 16);
    const minH = Math.min(600, Math.max(418, formNaturalHeight));
    const targetH = Math.min(600, Math.max(minH, contentH));

    if (targetH !== lastWindowHeightRef.current) {
      lastWindowHeightRef.current = targetH;
      api.resizePopoverHeight(targetH).catch(() => {});
    }
  }, [formNaturalHeight]);

  useEffect(() => {
    syncPopoverWindowHeight();
    const ro = new ResizeObserver(() => {
      syncPopoverWindowHeight();
    });
    if (panelInnerRef.current) ro.observe(panelInnerRef.current);
    if (headerRef.current) ro.observe(headerRef.current);
    if (tabsRef.current) ro.observe(tabsRef.current);
    return () => ro.disconnect();
  }, [syncPopoverWindowHeight, activeTab, drawerOpen, errorMsg]);

  useEffect(() => {
    refreshAll();
    const unlistenProcs = api.onProcessesUpdated((list) => {
      setProcesses(list);
      api.getLibrary().then(setLibrary).catch(() => {});
    });
    const unlistenNew = api.onOpenNewProcessModal(() => {
      openDrawer(null);
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        openDrawer(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      unlistenProcs.then((fn) => fn());
      unlistenNew.then((fn) => fn());
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, [refreshAll, openDrawer]);

  const withBusy = async (id: string, fn: () => Promise<unknown>) => {
    setBusyIds((prev) => new Set(prev).add(id));
    try {
      await fn();
    } catch (e) {
      showError(e);
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  const resolveOrCreateFolder = async (
    folderId: string | null,
    newFolderName?: string
  ): Promise<string | null> => {
    if (!folderId && newFolderName) {
      const created = await api.createFolder(newFolderName);
      return created.id;
    }
    return folderId;
  };

  const handleLaunchProcess = async (
    req: StartProcessRequest,
    saveToFolder: {
      enabled: boolean;
      folderId: string | null;
      newFolderName?: string;
    }
  ) => {
    let savedId: string | null = null;
    if (saveToFolder.enabled) {
      const targetFolderId = await resolveOrCreateFolder(
        saveToFolder.folderId,
        saveToFolder.newFolderName
      );
      const saved = await api.saveCommand({
        folder_id: targetFolderId,
        name: req.name || "",
        command: req.command,
        shell: req.shell,
        cwd: req.cwd ?? null,
        wsl_distro: req.wsl_distro ?? null,
        port_hint: req.port_hint ?? null,
      });
      savedId = saved.id;
    }

    await api.startProcess({ ...req, saved_command_id: savedId });
    setActiveTab("activos");
    await refreshLibrary();
  };

  const handleSaveOnly = async (
    req: SaveCommandRequest,
    newFolderName?: string
  ) => {
    const targetFolderId = await resolveOrCreateFolder(
      req.folder_id,
      newFolderName
    );
    await api.saveCommand({ ...req, folder_id: targetFolderId });
    setActiveTab("carpetas");
    await refreshLibrary();
  };

  const handleUpdateSaved = async (
    req: UpdateSavedCommandRequest,
    newFolderName?: string
  ) => {
    const targetFolderId = await resolveOrCreateFolder(
      req.folder_id,
      newFolderName
    );
    await api.updateSavedCommand({ ...req, folder_id: targetFolderId });
    await refreshLibrary();
  };

  const handleTogglePin = async () => {
    try {
      setPinned(await api.setPinned(!pinned));
    } catch (e) {
      showError(e);
    }
  };

  const handleSaveSettings = async (next: AppSettings) => {
    try {
      const updated = await api.updateSettings(next);
      setSettings(updated);
      setMcpStatus(await api.getMcpStatus());
    } catch (e) {
      showError(e);
    }
  };

  const activeTabIndex = TABS.findIndex((t) => t.id === activeTab);

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      setActiveTab(TABS[(idx + 1) % TABS.length].id);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      setActiveTab(TABS[(idx - 1 + TABS.length) % TABS.length].id);
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveTab(TABS[0].id);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveTab(TABS[TABS.length - 1].id);
    }
  };

  return (
    <div
      ref={cardRef}
      className="popover-frame flex h-screen w-screen flex-col overflow-hidden rounded-[24px] text-[#FAFAFA]"
    >
      {/* Popover Header */}
      <header
        ref={headerRef}
        data-tauri-drag-region
        className="flex shrink-0 items-center justify-between gap-2 px-4 py-4"
      >
        <ShimmerTitle
          text="Process Tracker"
          className="text-[22px] font-semibold leading-7 tracking-[-0.025em]"
        />

        <div className="relative z-40 flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={handleTogglePin}
            title={pinned ? "Desanclar ventana" : "Fijar ventana flotante"}
            aria-label={pinned ? "Desanclar ventana" : "Fijar ventana flotante"}
            aria-pressed={pinned}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-none border transition-colors duration-[180ms] ${
              pinned
                ? "border-white/30 bg-white/[0.16] text-[#FAFAFA]"
                : "border-white/[0.11] bg-white/[0.05] text-[#A1A1AA] hover:bg-white/10 hover:text-[#FAFAFA]"
            }`}
          >
            <Pin
              className={`h-3.5 w-3.5 ${pinned ? "fill-current" : ""}`}
              aria-hidden="true"
            />
          </button>

          <button
            ref={toggleBtnRef}
            type="button"
            aria-expanded={drawerOpen}
            aria-controls="create-process-drawer"
            onClick={() => (drawerOpen ? closeDrawer() : openDrawer(null))}
            className="kinetic-btn liquid-pill-glass inline-flex h-8 items-center justify-center gap-1 rounded-none px-3 text-[12px] font-medium text-[#FAFAFA] active:scale-95"
          >
            <Plus
              className={`toggle-create-icon h-4 w-4 ${drawerOpen ? "is-open" : ""}`}
              aria-hidden="true"
            />
            <ShimmerLabel text={drawerOpen ? "Cerrar" : "Nuevo"} />
          </button>
        </div>
      </header>

      {/* Grow-from-button viscous liquid creation / edit overlay */}
      <LaunchProcessModal
        open={drawerOpen}
        closing={drawerClosing}
        origin={overlayOrigin}
        defaultShell={settings.default_shell}
        folders={library.folders}
        wslDistros={wslDistros}
        editingCommand={editingCommand}
        onNaturalHeightChange={setFormNaturalHeight}
        onClose={closeDrawer}
        onLaunch={handleLaunchProcess}
        onSaveOnly={handleSaveOnly}
        onUpdateSaved={handleUpdateSaved}
      />

      {/* Segmented Control (4 sharp tabs with smooth sliding indicator) */}
      <div ref={tabsRef} className="shrink-0 pb-3">
        <div
          role="tablist"
          aria-label="Secciones de Process Tracker"
          className="relative grid grid-cols-4 border-y border-white/[0.11] bg-white/[0.06]"
        >
          <div
            aria-hidden="true"
            className="tab-indicator pointer-events-none absolute bottom-0 left-0 top-0 w-1/4"
            style={{ transform: `translateX(${activeTabIndex * 100}%)` }}
          >
            <div className="h-full w-full bg-white/[0.14]" />
          </div>

          {TABS.map((tab, idx) => {
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                id={`pop-tab-${tab.id}`}
                type="button"
                aria-selected={isSelected}
                aria-controls={`pop-panel-${tab.id}`}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={`relative z-10 border-0 bg-transparent py-2.5 text-center text-[12px] font-medium leading-4 transition-colors duration-[180ms] ${
                  isSelected
                    ? "text-[#FAFAFA]"
                    : "text-[#A1A1AA] hover:text-[#FAFAFA]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Inline Error Banner */}
      {errorMsg && (
        <div
          ref={errorRef}
          role="alert"
          className="mx-3 mb-2 flex shrink-0 items-center justify-between gap-2 border border-[#FF453A]/35 bg-[#FF453A]/10 px-2.5 py-1.5 text-[11px] text-[#FF8A80]"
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

      {/* Main Panels Scroll Container */}
      <main className="min-h-0 flex-1 overflow-y-auto pb-4">
        <div ref={panelInnerRef} className="flex flex-col gap-3">
        {activeTab === "activos" && (
          <div
            role="tabpanel"
            id="pop-panel-activos"
            aria-labelledby="pop-tab-activos"
            className="panel-wipe flex flex-col gap-2"
          >
            <ActiveProcessList
              processes={processes}
              busyIds={busyIds}
              onPause={(id) => withBusy(id, () => api.pauseProcess(id))}
              onResume={(id) => withBusy(id, () => api.resumeProcess(id))}
              onRestart={(id) => withBusy(id, () => api.restartProcess(id))}
              onClose={(id) => withBusy(id, () => api.closeProcess(id))}
              onOpenLogs={(proc) => {
                api.openLogsWindow(proc.id).catch(showError);
              }}
              onOpenPort={(port) =>
                api.openPortInBrowser(port).catch(showError)
              }
              onOpenNewModal={() => openDrawer(null)}
            />
          </div>
        )}

        {activeTab === "carpetas" && (
          <div
            role="tabpanel"
            id="pop-panel-carpetas"
            aria-labelledby="pop-tab-carpetas"
          >
            <FoldersPanel
              library={library}
              onCreateFolder={async (name) => {
                try {
                  await api.createFolder(name);
                  await refreshLibrary();
                } catch (e) {
                  showError(e);
                }
              }}
              onDeleteFolder={async (id) => {
                try {
                  await api.deleteFolder(id, false);
                  await refreshLibrary();
                } catch (e) {
                  showError(e);
                }
              }}
              onLaunchSavedCommand={async (id) => {
                try {
                  await api.launchSavedCommand(id);
                  setActiveTab("activos");
                  await refreshLibrary();
                } catch (e) {
                  showError(e);
                }
              }}
              onEditSavedCommand={(cmd) => openDrawer(cmd)}
              onDeleteSavedCommand={async (id) => {
                try {
                  await api.deleteSavedCommand(id);
                  await refreshLibrary();
                } catch (e) {
                  showError(e);
                }
              }}
            />
          </div>
        )}

        {activeTab === "historial" && (
          <div
            role="tabpanel"
            id="pop-panel-historial"
            aria-labelledby="pop-tab-historial"
          >
            <HistoryPanel
              library={library}
              onLaunchHistory={async (entry: HistoryEntry) => {
                try {
                  await api.startProcess({
                    name: entry.name,
                    command: entry.command,
                    shell: entry.shell,
                    cwd: entry.cwd,
                    wsl_distro: entry.wsl_distro,
                    port_hint: entry.port_hint,
                    source: "ui",
                  });
                  setActiveTab("activos");
                  await refreshLibrary();
                } catch (e) {
                  showError(e);
                }
              }}
              onSaveHistoryToFolder={async (entry, folderId) => {
                try {
                  await api.saveCommand({
                    folder_id: folderId,
                    name: entry.name,
                    command: entry.command,
                    shell: entry.shell,
                    cwd: entry.cwd,
                    wsl_distro: entry.wsl_distro,
                    port_hint: entry.port_hint,
                  });
                  await refreshLibrary();
                } catch (e) {
                  showError(e);
                }
              }}
              onDeleteHistory={async (id) => {
                try {
                  await api.deleteHistoryEntry(id);
                  await refreshLibrary();
                } catch (e) {
                  showError(e);
                }
              }}
            />
          </div>
        )}

        {activeTab === "mcp" && (
          <div
            role="tabpanel"
            id="pop-panel-mcp"
            aria-labelledby="pop-tab-mcp"
          >
            <SettingsView
              settings={settings}
              mcpStatus={mcpStatus}
              onSaveSettings={handleSaveSettings}
              onQuitApp={() => api.quitApp().catch(() => {})}
            />
          </div>
        )}
        </div>
      </main>
    </div>
  );
}
