import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  enable as enableAutostart,
  disable as disableAutostart,
  isEnabled as isAutostartEnabled,
} from "@tauri-apps/plugin-autostart";
import type {
  AppSettings,
  CommandFolder,
  LibrarySnapshot,
  LogLine,
  ManagedProcessSummary,
  McpStatusInfo,
  ProcessLogEvent,
  SaveCommandRequest,
  SavedCommand,
  StartProcessRequest,
  UpdateSavedCommandRequest,
} from "../types/process";

export const api = {
  // Processes
  listProcesses: () => invoke<ManagedProcessSummary[]>("list_processes"),
  startProcess: (req: StartProcessRequest) =>
    invoke<ManagedProcessSummary>("start_process", { req }),
  pauseProcess: (id: string) =>
    invoke<ManagedProcessSummary>("pause_process", { id }),
  resumeProcess: (id: string) =>
    invoke<ManagedProcessSummary>("resume_process", { id }),
  restartProcess: (id: string) =>
    invoke<ManagedProcessSummary>("restart_process", { id }),
  closeProcess: (id: string) => invoke<void>("close_process", { id }),
  getProcessLogs: (id: string, tail = 2000, stream?: string) =>
    invoke<LogLine[]>("get_process_logs", { id, tail, stream }),
  clearProcessLogs: (id: string) => invoke<void>("clear_process_logs", { id }),
  getWslDistros: () => invoke<string[]>("get_wsl_distros"),

  // Library (folders, saved commands, history)
  getLibrary: () => invoke<LibrarySnapshot>("get_library"),
  createFolder: (name: string, color?: string) =>
    invoke<CommandFolder>("create_folder", { name, color }),
  renameFolder: (id: string, name: string, color?: string) =>
    invoke<CommandFolder>("rename_folder", { id, name, color }),
  deleteFolder: (id: string, deleteCommands: boolean) =>
    invoke<void>("delete_folder", { id, deleteCommands }),
  saveCommand: (req: SaveCommandRequest) =>
    invoke<SavedCommand>("save_command", { req }),
  updateSavedCommand: (req: UpdateSavedCommandRequest) =>
    invoke<SavedCommand>("update_saved_command", { req }),
  deleteSavedCommand: (id: string) =>
    invoke<void>("delete_saved_command", { id }),
  launchSavedCommand: (id: string) =>
    invoke<ManagedProcessSummary>("launch_saved_command", { id }),
  deleteHistoryEntry: (id: string) =>
    invoke<void>("delete_history_entry", { id }),
  clearHistory: () => invoke<void>("clear_history"),

  // Settings & Window
  getSettings: () => invoke<AppSettings>("get_settings"),
  updateSettings: (settings: AppSettings) =>
    invoke<AppSettings>("update_settings", { settings }),
  getPinned: () => invoke<boolean>("get_pinned"),
  setPinned: (pinned: boolean) => invoke<boolean>("set_pinned", { pinned }),
  setSuppressBlur: (suppress: boolean) =>
    invoke<void>("set_suppress_blur", { suppress }),
  hideWindow: () => invoke<void>("hide_window"),
  openLogsWindow: (processId: string) =>
    invoke<void>("open_logs_window", { processId }),
  getSelectedLogProcess: () =>
    invoke<string | null>("get_selected_log_process"),
  resizePopoverHeight: (height: number) =>
    invoke<void>("resize_popover_height", { height }),
  quitApp: () => invoke<void>("quit_app"),
  getMcpStatus: () => invoke<McpStatusInfo>("get_mcp_status"),

  // Native helpers
  pickDirectory: async (defaultPath?: string): Promise<string | null> => {
    await invoke<void>("set_suppress_blur", { suppress: true });
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        defaultPath: defaultPath || undefined,
        title: "Seleccionar directorio de trabajo",
      });
      return typeof selected === "string" ? selected : null;
    } finally {
      await invoke<void>("set_suppress_blur", { suppress: false });
    }
  },
  openPortInBrowser: (port: number) => openUrl(`http://127.0.0.1:${port}`),
  getAutostartEnabled: async (): Promise<boolean> => {
    try {
      return await isAutostartEnabled();
    } catch {
      return false;
    }
  },
  setAutostartEnabled: async (enabled: boolean): Promise<boolean> => {
    if (enabled) {
      await enableAutostart();
    } else {
      await disableAutostart();
    }
    return isAutostartEnabled();
  },

  // Events
  onProcessesUpdated: (
    cb: (processes: ManagedProcessSummary[]) => void
  ): Promise<UnlistenFn> =>
    listen<ManagedProcessSummary[]>("processes-updated", (ev) => cb(ev.payload)),
  onProcessLog: (cb: (ev: ProcessLogEvent) => void): Promise<UnlistenFn> =>
    listen<ProcessLogEvent>("process-log", (ev) => cb(ev.payload)),
  onOpenNewProcessModal: (cb: () => void): Promise<UnlistenFn> =>
    listen<void>("open-new-process-modal", () => cb()),
  onLogsSelectProcess: (cb: (processId: string) => void): Promise<UnlistenFn> =>
    listen<string>("logs-select-process", (ev) => cb(ev.payload)),
};
