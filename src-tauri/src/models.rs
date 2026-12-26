use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum ShellType {
    Ps1,
    Wsl,
    Cmd,
}

impl ShellType {
    pub fn as_str(&self) -> &'static str {
        match self {
            ShellType::Ps1 => "ps1",
            ShellType::Wsl => "wsl",
            ShellType::Cmd => "cmd",
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ProcessStatus {
    Running,
    Paused,
    Exited,
    Failed,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum LaunchSource {
    Ui,
    Mcp,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum LogStream {
    Stdout,
    Stderr,
    System,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LogLine {
    pub timestamp: String,
    pub stream: LogStream,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ManagedProcessSummary {
    pub id: String,
    pub name: String,
    pub command: String,
    pub shell: ShellType,
    pub cwd: Option<String>,
    pub wsl_distro: Option<String>,
    pub port_hint: Option<u16>,
    pub detected_ports: Vec<u16>,
    pub status: ProcessStatus,
    pub exit_code: Option<i32>,
    pub pid: Option<u32>,
    pub source: LaunchSource,
    pub saved_command_id: Option<String>,
    pub started_at: Option<String>,
    pub updated_at: String,
    pub log_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StartProcessRequest {
    pub name: Option<String>,
    pub command: String,
    pub shell: ShellType,
    pub cwd: Option<String>,
    pub wsl_distro: Option<String>,
    pub port_hint: Option<u16>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    pub saved_command_id: Option<String>,
    #[serde(default = "default_ui_source")]
    pub source: LaunchSource,
}

fn default_ui_source() -> LaunchSource {
    LaunchSource::Ui
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommandFolder {
    pub id: String,
    pub name: String,
    pub color: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedCommand {
    pub id: String,
    pub folder_id: Option<String>,
    pub name: String,
    pub command: String,
    pub shell: ShellType,
    pub cwd: Option<String>,
    pub wsl_distro: Option<String>,
    pub port_hint: Option<u16>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    pub created_at: String,
    pub last_used_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SaveCommandRequest {
    pub folder_id: Option<String>,
    pub name: String,
    pub command: String,
    pub shell: ShellType,
    pub cwd: Option<String>,
    pub wsl_distro: Option<String>,
    pub port_hint: Option<u16>,
    #[serde(default)]
    pub env: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateSavedCommandRequest {
    pub id: String,
    pub folder_id: Option<String>,
    pub name: String,
    pub command: String,
    pub shell: ShellType,
    pub cwd: Option<String>,
    pub wsl_distro: Option<String>,
    pub port_hint: Option<u16>,
    #[serde(default)]
    pub env: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistoryEntry {
    pub id: String,
    pub name: String,
    pub command: String,
    pub shell: ShellType,
    pub cwd: Option<String>,
    pub wsl_distro: Option<String>,
    pub port_hint: Option<u16>,
    pub launch_count: u32,
    pub last_used_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    #[serde(default = "default_true")]
    pub mcp_enabled: bool,
    #[serde(default = "default_mcp_port")]
    pub mcp_port: u16,
    #[serde(default = "default_false")]
    pub idle_unload_webview: bool,
    #[serde(default = "default_idle_secs")]
    pub idle_unload_secs: u64,
    #[serde(default = "default_shell")]
    pub default_shell: ShellType,
}

fn default_true() -> bool {
    true
}

fn default_false() -> bool {
    false
}

pub fn default_mcp_port() -> u16 {
    47831
}

fn default_idle_secs() -> u64 {
    90
}

fn default_shell() -> ShellType {
    ShellType::Ps1
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            mcp_enabled: true,
            mcp_port: default_mcp_port(),
            idle_unload_webview: false,
            idle_unload_secs: default_idle_secs(),
            default_shell: default_shell(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct StoreData {
    #[serde(default)]
    pub folders: Vec<CommandFolder>,
    #[serde(default)]
    pub saved_commands: Vec<SavedCommand>,
    #[serde(default)]
    pub history: Vec<HistoryEntry>,
    #[serde(default)]
    pub settings: AppSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibrarySnapshot {
    pub folders: Vec<CommandFolder>,
    pub saved_commands: Vec<SavedCommand>,
    pub history: Vec<HistoryEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpStatusInfo {
    pub enabled: bool,
    pub running: bool,
    pub port: u16,
    pub http_url: String,
    pub bridge_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProcessLogEvent {
    pub process_id: String,
    pub line: LogLine,
}

pub fn infer_process_name(command: &str) -> String {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return "Proceso".to_string();
    }
    let first_line = trimmed.lines().next().unwrap_or(trimmed).trim();
    if first_line.len() <= 38 {
        first_line.to_string()
    } else {
        let truncated: String = first_line.chars().take(35).collect();
        format!("{truncated}...")
    }
}
