import { useCallback, useEffect, useState } from "react";
import { api } from "./lib/tauri";
import type {
  AppSettings,
  HistoryEntry,
  LibrarySnapshot,
  ManagedProcessSummary,
  McpStatusInfo,
  StartProcessRequest,
} from "./types/process";
import { HeaderBar } from "./components/HeaderBar";
import { ActiveProcessList } from "./components/ActiveProcessList";
import { LaunchProcessModal } from "./components/LaunchProcessModal";
import { FolderManagerView } from "./components/FolderManagerView";
import { SettingsView } from "./components/SettingsView";
import { LogDrawerModal } from "./components/LogDrawerModal";

type ActiveModal = "none" | "new" | "history" | "mcp" | "logs";

const DEFAULT_SETTINGS: AppSettings = {
  mcp_enabled: true,
  mcp_port: 47831,
  idle_unload_webview: false,
  idle_unload_secs: 90,
  default_shell: "ps1",
};

export default function App() {
  const [modal, setModal] = useState<ActiveModal>("none");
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
  const [logProcessId, setLogProcessId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const showError = useCallback((err: unknown) => {
    setErrorMsg(
      typeof err === "string" ? err : err instanceof Error ? err.message : String(err)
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
    // Load WSL distros non-blocking so initial render is instant
    api.getWslDistros().then(setWslDistros).catch(() => {});
  }, [showError]);

  useEffect(() => {
    refreshAll();
    const unlistenProcs = api.onProcessesUpdated((list) => {
      setProcesses(list);
      api.getLibrary().then(setLibrary).catch(() => {});
    });
    const unlistenNew = api.onOpenNewProcessModal(() => {
      setModal("new");
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setModal("new");
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      unlistenProcs.then((fn) => fn());
      unlistenNew.then((fn) => fn());
    };
  }, [refreshAll]);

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

  const handleLaunchProcess = async (
    req: StartProcessRequest,
    saveToFolder: { enabled: boolean; folderId: string | null; newFolderName?: string }
  ) => {
    let savedId: string | null = null;
    if (saveToFolder.enabled) {
      let targetFolderId = saveToFolder.folderId;
      if (!targetFolderId && saveToFolder.newFolderName) {
        const created = await api.createFolder(saveToFolder.newFolderName);
        targetFolderId = created.id;
      }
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

  const logProcess =
    logProcessId ? processes.find((p) => p.id === logProcessId) ?? null : null;

  return (
    <section
      aria-label="Procesos"
      className="flex h-screen w-screen flex-col overflow-hidden border border-[#DCE2E7] bg-[#FAFBFC] text-[#17212B]"
    >
      {errorMsg && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#A3241B]/30 bg-[#FDF2F2] px-2.5 py-1 text-[11px] text-[#A3241B]">
          <span className="truncate">{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="border-0 bg-transparent text-[#A3241B] font-semibold"
          >
            ×
          </button>
        </div>
      )}

      {modal === "none" && (
        <>
          <HeaderBar
            pinned={pinned}
            onTogglePin={handleTogglePin}
            onOpenHistory={() => setModal("history")}
            onOpenMcp={() => setModal("mcp")}
            onOpenNew={() => setModal("new")}
            mcpStatus={mcpStatus}
          />
          <ActiveProcessList
            processes={processes}
            busyIds={busyIds}
            onPause={(id) => withBusy(id, () => api.pauseProcess(id))}
            onResume={(id) => withBusy(id, () => api.resumeProcess(id))}
            onRestart={(id) => withBusy(id, () => api.restartProcess(id))}
            onClose={(id) => withBusy(id, () => api.closeProcess(id))}
            onOpenLogs={(proc) => {
              setLogProcessId(proc.id);
              setModal("logs");
            }}
            onOpenPort={(port) => api.openPortInBrowser(port).catch(showError)}
            onOpenNewModal={() => setModal("new")}
          />
        </>
      )}

      {modal === "new" && (
        <LaunchProcessModal
          defaultShell={settings.default_shell}
          folders={library.folders}
          wslDistros={wslDistros}
          onClose={() => setModal("none")}
          onLaunch={handleLaunchProcess}
        />
      )}

      {modal === "history" && (
        <FolderManagerView
          library={library}
          onClose={() => setModal("none")}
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
          onSaveHistoryToFolder={async (entry: HistoryEntry, folderId: string | null) => {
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
          onDeleteSavedCommand={async (id) => {
            try {
              await api.deleteSavedCommand(id);
              await refreshLibrary();
            } catch (e) {
              showError(e);
            }
          }}
          onLaunchSavedCommand={async (id) => {
            try {
              await api.launchSavedCommand(id);
              setModal("none");
              await refreshLibrary();
            } catch (e) {
              showError(e);
            }
          }}
          onLaunchHistory={async (entry) => {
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
              setModal("none");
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
      )}

      {modal === "mcp" && (
        <SettingsView
          settings={settings}
          mcpStatus={mcpStatus}
          onClose={() => setModal("none")}
          onSaveSettings={handleSaveSettings}
          onQuitApp={() => api.quitApp().catch(() => {})}
        />
      )}

      {modal === "logs" && logProcess && (
        <LogDrawerModal
          process={logProcess}
          onClose={() => {
            setLogProcessId(null);
            setModal("none");
          }}
        />
      )}
    </section>
  );
}
