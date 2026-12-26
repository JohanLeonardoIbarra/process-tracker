export type ShellType = "ps1" | "wsl" | "cmd";

export type ProcessStatus = "running" | "paused" | "exited" | "failed";

export type LaunchSource = "ui" | "mcp";

export type LogStream = "stdout" | "stderr" | "system";

export interface LogLine {
  timestamp: string;
  stream: LogStream;
  text: string;
}

export interface ManagedProcessSummary {
  id: string;
  name: string;
  command: string;
  shell: ShellType;
  cwd: string | null;
  wsl_distro: string | null;
  port_hint: number | null;
  detected_ports: number[];
  status: ProcessStatus;
  exit_code: number | null;
  pid: number | null;
  source: LaunchSource;
  saved_command_id: string | null;
  started_at: string | null;
  updated_at: string;
  log_count: number;
}

export interface StartProcessRequest {
  name?: string | null;
  command: string;
  shell: ShellType;
  cwd?: string | null;
  wsl_distro?: string | null;
  port_hint?: number | null;
  env?: Record<string, string>;
  saved_command_id?: string | null;
  source?: LaunchSource;
}

export interface CommandFolder {
  id: string;
  name: string;
  color: string;
  created_at: string;
}

export interface SavedCommand {
  id: string;
  folder_id: string | null;
  name: string;
  command: string;
  shell: ShellType;
  cwd: string | null;
  wsl_distro: string | null;
  port_hint: number | null;
  env: Record<string, string>;
  created_at: string;
  last_used_at: string | null;
}

export interface SaveCommandRequest {
  folder_id: string | null;
  name: string;
  command: string;
  shell: ShellType;
  cwd: string | null;
  wsl_distro: string | null;
  port_hint: number | null;
  env?: Record<string, string>;
}

export interface UpdateSavedCommandRequest extends SaveCommandRequest {
  id: string;
}

export interface HistoryEntry {
  id: string;
  name: string;
  command: string;
  shell: ShellType;
  cwd: string | null;
  wsl_distro: string | null;
  port_hint: number | null;
  launch_count: number;
  last_used_at: string;
}

export interface AppSettings {
  mcp_enabled: boolean;
  mcp_port: number;
  idle_unload_webview: boolean;
  idle_unload_secs: number;
  default_shell: ShellType;
}

export interface LibrarySnapshot {
  folders: CommandFolder[];
  saved_commands: SavedCommand[];
  history: HistoryEntry[];
}

export interface McpStatusInfo {
  enabled: boolean;
  running: boolean;
  port: number;
  http_url: string;
  bridge_path: string;
}

export interface ProcessLogEvent {
  process_id: string;
  line: LogLine;
}

export type ActiveTab = "active" | "library" | "settings";
