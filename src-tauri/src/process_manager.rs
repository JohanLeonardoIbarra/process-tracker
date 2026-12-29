use crate::models::{
    infer_process_name, LaunchSource, LogLine, LogStream, ManagedProcessSummary, ProcessStatus,
    ShellType, StartProcessRequest,
};
use crate::port_scanner::{scan_windows_listening_ports, scan_wsl_listening_ports};
use crate::storage::StorageService;
use crate::win32_job::{
    collect_descendant_pids, terminate_pid_tree_fallback, JobObject, CREATE_NO_WINDOW,
};
use chrono::Utc;
use std::collections::{BTreeSet, HashMap, VecDeque};
use std::process::Stdio;
use std::sync::{Arc, RwLock};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use uuid::Uuid;

const MAX_LOG_LINES: usize = 2000;
const WSL_PGID_PREFIX: &str = "__PT_PGID__=";

#[derive(Debug, Clone)]
pub enum ManagerEvent {
    ProcessesChanged,
    LogAppended { process_id: String, line: LogLine },
}

pub type EventSink = Arc<dyn Fn(ManagerEvent) + Send + Sync>;

struct ManagedProcessEntry {
    id: String,
    name: String,
    command: String,
    shell: ShellType,
    cwd: Option<String>,
    wsl_distro: Option<String>,
    port_hint: Option<u16>,
    env: HashMap<String, String>,
    source: LaunchSource,
    saved_command_id: Option<String>,
    status: ProcessStatus,
    exit_code: Option<i32>,
    pid: Option<u32>,
    wsl_pgid: Option<u32>,
    detected_ports: Vec<u16>,
    started_at: Option<String>,
    updated_at: String,
    generation: u64,
    job: Option<Arc<JobObject>>,
    logs: VecDeque<LogLine>,
}

impl ManagedProcessEntry {
    fn summary(&self) -> ManagedProcessSummary {
        ManagedProcessSummary {
            id: self.id.clone(),
            name: self.name.clone(),
            command: self.command.clone(),
            shell: self.shell,
            cwd: self.cwd.clone(),
            wsl_distro: self.wsl_distro.clone(),
            port_hint: self.port_hint,
            detected_ports: self.detected_ports.clone(),
            status: self.status,
            exit_code: self.exit_code,
            pid: self.pid,
            source: self.source,
            saved_command_id: self.saved_command_id.clone(),
            started_at: self.started_at.clone(),
            updated_at: self.updated_at.clone(),
            log_count: self.logs.len(),
        }
    }

    fn push_log(&mut self, stream: LogStream, text: String) -> LogLine {
        let line = LogLine {
            timestamp: Utc::now().to_rfc3339(),
            stream,
            text,
        };
        if self.logs.len() >= MAX_LOG_LINES {
            self.logs.pop_front();
        }
        self.logs.push_back(line.clone());
        line
    }
}

pub struct ProcessManager {
    entries: RwLock<Vec<ManagedProcessEntry>>,
    storage: Arc<StorageService>,
    event_sink: RwLock<Option<EventSink>>,
}

impl ProcessManager {
    pub fn new(storage: Arc<StorageService>) -> Arc<Self> {
        Arc::new(Self {
            entries: RwLock::new(Vec::new()),
            storage,
            event_sink: RwLock::new(None),
        })
    }

    pub fn set_event_sink(&self, sink: EventSink) {
        *self.event_sink.write().unwrap() = Some(sink);
    }

    fn emit(&self, event: ManagerEvent) {
        if let Some(sink) = self.event_sink.read().unwrap().clone() {
            sink(event);
        }
    }

    pub fn list_processes(&self) -> Vec<ManagedProcessSummary> {
        self.entries
            .read()
            .unwrap()
            .iter()
            .map(ManagedProcessEntry::summary)
            .collect()
    }

    pub fn get_process(&self, id: &str) -> Option<ManagedProcessSummary> {
        self.entries
            .read()
            .unwrap()
            .iter()
            .find(|e| e.id == id)
            .map(ManagedProcessEntry::summary)
    }

    pub fn active_running_count(&self) -> usize {
        self.entries
            .read()
            .unwrap()
            .iter()
            .filter(|e| e.status == ProcessStatus::Running)
            .count()
    }

    pub fn get_logs(
        &self,
        id: &str,
        tail: Option<usize>,
        stream_filter: Option<&str>,
    ) -> Result<Vec<LogLine>, String> {
        let guard = self.entries.read().unwrap();
        let entry = guard
            .iter()
            .find(|e| e.id == id)
            .ok_or_else(|| format!("Proceso '{id}' no encontrado"))?;

        let filtered: Vec<LogLine> = entry
            .logs
            .iter()
            .filter(|line| match stream_filter {
                Some("stdout") => line.stream == LogStream::Stdout,
                Some("stderr") => line.stream == LogStream::Stderr,
                Some("system") => line.stream == LogStream::System,
                _ => true,
            })
            .cloned()
            .collect();

        let limit = tail.unwrap_or(200);
        if filtered.len() > limit {
            Ok(filtered[filtered.len() - limit..].to_vec())
        } else {
            Ok(filtered)
        }
    }

    pub fn clear_logs(&self, id: &str) -> Result<(), String> {
        let mut guard = self.entries.write().unwrap();
        let entry = guard
            .iter_mut()
            .find(|e| e.id == id)
            .ok_or_else(|| format!("Proceso '{id}' no encontrado"))?;
        entry.logs.clear();
        drop(guard);
        self.emit(ManagerEvent::ProcessesChanged);
        Ok(())
    }

    pub async fn start_process(
        self: &Arc<Self>,
        req: StartProcessRequest,
    ) -> Result<ManagedProcessSummary, String> {
        let command = req.command.trim().to_string();
        if command.is_empty() {
            return Err("El comando no puede estar vacío".to_string());
        }

        let base_name = req
            .name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| infer_process_name(&command));

        let cwd = req
            .cwd
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let wsl_distro = req
            .wsl_distro
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        let now = Utc::now().to_rfc3339();
        let id = Uuid::new_v4().to_string();

        {
            let mut guard = self.entries.write().unwrap();
            let unique_name = deduplicate_active_name(&base_name, &guard);
            let entry = ManagedProcessEntry {
                id: id.clone(),
                name: unique_name,
                command: command.clone(),
                shell: req.shell,
                cwd: cwd.clone(),
                wsl_distro: wsl_distro.clone(),
                port_hint: req.port_hint,
                env: req.env,
                source: req.source,
                saved_command_id: req.saved_command_id.clone(),
                status: ProcessStatus::Paused,
                exit_code: None,
                pid: None,
                wsl_pgid: None,
                detected_ports: Vec::new(),
                started_at: None,
                updated_at: now,
                generation: 0,
                job: None,
                logs: VecDeque::with_capacity(128),
            };
            guard.insert(0, entry);
        }

        // Record clean base name in history & saved command usage
        self.storage.record_history(
            &base_name,
            &command,
            req.shell,
            cwd.as_deref(),
            wsl_distro.as_deref(),
            req.port_hint,
        );
        if let Some(ref saved_id) = req.saved_command_id {
            self.storage.mark_saved_command_used(saved_id);
        }

        match self.spawn_existing(&id).await {
            Ok(summary) => Ok(summary),
            Err(err) => {
                // Remove entry if initial spawn failed to start at all
                self.entries.write().unwrap().retain(|e| e.id != id);
                Err(err)
            }
        }
    }

    async fn spawn_existing(self: &Arc<Self>, id: &str) -> Result<ManagedProcessSummary, String> {
        let (shell, command, cwd, wsl_distro, env, generation) = {
            let mut guard = self.entries.write().unwrap();
            let entry = guard
                .iter_mut()
                .find(|e| e.id == id)
                .ok_or_else(|| format!("Proceso '{id}' no encontrado"))?;
            entry.generation = entry.generation.saturating_add(1);
            (
                entry.shell,
                entry.command.clone(),
                entry.cwd.clone(),
                entry.wsl_distro.clone(),
                entry.env.clone(),
                entry.generation,
            )
        };

        let mut cmd = build_shell_command(shell, &command, cwd.as_deref(), wsl_distro.as_deref(), &env);
        cmd.stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("No se pudo iniciar el proceso ({}): {e}", shell.as_str()))?;

        let pid = child.id();
        let job = match JobObject::new() {
            Ok(j) => {
                #[cfg(windows)]
                if let Some(raw_handle) = child.raw_handle() {
                    let _ = j.assign_raw_handle(raw_handle);
                }
                Some(Arc::new(j))
            }
            Err(_) => None,
        };

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        let summary = {
            let mut guard = self.entries.write().unwrap();
            let entry = guard
                .iter_mut()
                .find(|e| e.id == id)
                .ok_or_else(|| format!("Proceso '{id}' no encontrado"))?;
            let now = Utc::now().to_rfc3339();
            entry.status = ProcessStatus::Running;
            entry.exit_code = None;
            entry.pid = pid;
            entry.wsl_pgid = None;
            entry.detected_ports.clear();
            entry.started_at = Some(now.clone());
            entry.updated_at = now;
            entry.job = job;
            let sys_line = entry.push_log(
                LogStream::System,
                format!("▶ Iniciado [{}] {}", shell.as_str().to_uppercase(), command),
            );
            let s = entry.summary();
            drop(guard);
            self.emit(ManagerEvent::LogAppended {
                process_id: id.to_string(),
                line: sys_line,
            });
            s
        };

        self.emit(ManagerEvent::ProcessesChanged);

        // Spawn stdout reader
        if let Some(out) = stdout {
            let mgr = Arc::clone(self);
            let proc_id = id.to_string();
            let is_wsl = shell == ShellType::Wsl;
            tokio::spawn(async move {
                let mut lines = BufReader::new(out).lines();
                let mut pgid_captured = !is_wsl;
                while let Ok(Some(line)) = lines.next_line().await {
                    if !pgid_captured {
                        if let Some(rest) = line.trim().strip_prefix(WSL_PGID_PREFIX) {
                            if let Ok(pgid) = rest.trim().parse::<u32>() {
                                let mut guard = mgr.entries.write().unwrap();
                                if let Some(entry) = guard
                                    .iter_mut()
                                    .find(|e| e.id == proc_id && e.generation == generation)
                                {
                                    entry.wsl_pgid = Some(pgid);
                                }
                                pgid_captured = true;
                                continue;
                            }
                        }
                    }
                    mgr.append_log(&proc_id, generation, LogStream::Stdout, line);
                }
            });
        }

        // Spawn stderr reader
        if let Some(err) = stderr {
            let mgr = Arc::clone(self);
            let proc_id = id.to_string();
            tokio::spawn(async move {
                let mut lines = BufReader::new(err).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    mgr.append_log(&proc_id, generation, LogStream::Stderr, line);
                }
            });
        }

        // Spawn exit waiter
        {
            let mgr = Arc::clone(self);
            let proc_id = id.to_string();
            tokio::spawn(async move {
                let status_res = child.wait().await;
                let code = status_res.ok().and_then(|s| s.code());
                let log_to_emit = {
                    let mut guard = mgr.entries.write().unwrap();
                    if let Some(entry) = guard
                        .iter_mut()
                        .find(|e| e.id == proc_id && e.generation == generation)
                    {
                        if entry.status == ProcessStatus::Running {
                            entry.status = match code {
                                Some(0) => ProcessStatus::Exited,
                                _ => ProcessStatus::Failed,
                            };
                            entry.exit_code = code;
                            entry.pid = None;
                            entry.wsl_pgid = None;
                            entry.detected_ports.clear();
                            entry.job = None;
                            entry.updated_at = Utc::now().to_rfc3339();
                            let msg = match code {
                                Some(c) => format!("■ Proceso finalizado (código {c})"),
                                None => "■ Proceso finalizado".to_string(),
                            };
                            Some(entry.push_log(LogStream::System, msg))
                        } else {
                            None
                        }
                    } else {
                        None
                    }
                };
                if let Some(line) = log_to_emit {
                    mgr.emit(ManagerEvent::LogAppended {
                        process_id: proc_id,
                        line,
                    });
                    mgr.emit(ManagerEvent::ProcessesChanged);
                }
            });
        }

        Ok(summary)
    }

    fn append_log(&self, id: &str, generation: u64, stream: LogStream, text: String) {
        let log_line = {
            let mut guard = self.entries.write().unwrap();
            guard
                .iter_mut()
                .find(|e| e.id == id && e.generation == generation)
                .map(|entry| entry.push_log(stream, text))
        };
        if let Some(line) = log_line {
            self.emit(ManagerEvent::LogAppended {
                process_id: id.to_string(),
                line,
            });
        }
    }

    async fn stop_running_tree(
        shell: ShellType,
        pid: Option<u32>,
        job: Option<Arc<JobObject>>,
        wsl_pgid: Option<u32>,
        wsl_distro: Option<String>,
    ) {
        if shell == ShellType::Wsl {
            if let Some(pgid) = wsl_pgid {
                kill_wsl_pgid(wsl_distro.as_deref(), pgid).await;
            }
        }
        if let Some(j) = job {
            j.terminate();
        }
        if let Some(root_pid) = pid {
            terminate_pid_tree_fallback(root_pid);
        }
    }

    /// Stops the process tree freeing its ports, keeping the entry in the list as `Paused`.
    pub async fn pause_process(self: &Arc<Self>, id: &str) -> Result<ManagedProcessSummary, String> {
        let stop_info = {
            let mut guard = self.entries.write().unwrap();
            let entry = guard
                .iter_mut()
                .find(|e| e.id == id)
                .ok_or_else(|| format!("Proceso '{id}' no encontrado"))?;
            // Bump generation so exit waiter ignores the intentional termination
            entry.generation = entry.generation.saturating_add(1);
            let info = (
                entry.shell,
                entry.pid.take(),
                entry.job.take(),
                entry.wsl_pgid.take(),
                entry.wsl_distro.clone(),
            );
            entry.status = ProcessStatus::Paused;
            entry.detected_ports.clear();
            entry.updated_at = Utc::now().to_rfc3339();
            let sys_line = entry.push_log(
                LogStream::System,
                "⏸ Proceso pausado (árbol detenido y puertos liberados)".to_string(),
            );
            let summary = entry.summary();
            (info, sys_line, summary)
        };

        let ((shell, pid, job, wsl_pgid, wsl_distro), sys_line, summary) = stop_info;
        Self::stop_running_tree(shell, pid, job, wsl_pgid, wsl_distro).await;

        self.emit(ManagerEvent::LogAppended {
            process_id: id.to_string(),
            line: sys_line,
        });
        self.emit(ManagerEvent::ProcessesChanged);
        Ok(summary)
    }

    /// Resumes (relaunches) a paused, exited, or failed process keeping its slot & ID.
    pub async fn resume_process(self: &Arc<Self>, id: &str) -> Result<ManagedProcessSummary, String> {
        let already_running = {
            let guard = self.entries.read().unwrap();
            let entry = guard
                .iter()
                .find(|e| e.id == id)
                .ok_or_else(|| format!("Proceso '{id}' no encontrado"))?;
            entry.status == ProcessStatus::Running
        };
        if already_running {
            return self
                .get_process(id)
                .ok_or_else(|| format!("Proceso '{id}' no encontrado"));
        }
        self.spawn_existing(id).await
    }

    /// Cleanly stops and restarts a tracked process.
    pub async fn restart_process(
        self: &Arc<Self>,
        id: &str,
    ) -> Result<ManagedProcessSummary, String> {
        let stop_info = {
            let mut guard = self.entries.write().unwrap();
            let entry = guard
                .iter_mut()
                .find(|e| e.id == id)
                .ok_or_else(|| format!("Proceso '{id}' no encontrado"))?;
            entry.generation = entry.generation.saturating_add(1);
            let info = (
                entry.shell,
                entry.pid.take(),
                entry.job.take(),
                entry.wsl_pgid.take(),
                entry.wsl_distro.clone(),
            );
            entry.detected_ports.clear();
            let sys_line = entry.push_log(LogStream::System, "↻ Reiniciando proceso...".to_string());
            (info, sys_line)
        };

        let ((shell, pid, job, wsl_pgid, wsl_distro), sys_line) = stop_info;
        Self::stop_running_tree(shell, pid, job, wsl_pgid, wsl_distro).await;
        self.emit(ManagerEvent::LogAppended {
            process_id: id.to_string(),
            line: sys_line,
        });

        // Brief grace period for OS to release bound sockets
        tokio::time::sleep(std::time::Duration::from_millis(150)).await;
        self.spawn_existing(id).await
    }

    /// Stops the process tree (if running) and removes it from the active list.
    pub async fn close_process(self: &Arc<Self>, id: &str) -> Result<(), String> {
        let removed = {
            let mut guard = self.entries.write().unwrap();
            let pos = guard
                .iter()
                .position(|e| e.id == id)
                .ok_or_else(|| format!("Proceso '{id}' no encontrado"))?;
            let mut entry = guard.remove(pos);
            entry.generation = entry.generation.saturating_add(1);
            (
                entry.shell,
                entry.pid.take(),
                entry.job.take(),
                entry.wsl_pgid.take(),
                entry.wsl_distro.clone(),
            )
        };

        let (shell, pid, job, wsl_pgid, wsl_distro) = removed;
        Self::stop_running_tree(shell, pid, job, wsl_pgid, wsl_distro).await;
        self.emit(ManagerEvent::ProcessesChanged);
        Ok(())
    }

    pub async fn pause_all(self: &Arc<Self>) {
        let running_ids: Vec<String> = self
            .entries
            .read()
            .unwrap()
            .iter()
            .filter(|e| e.status == ProcessStatus::Running)
            .map(|e| e.id.clone())
            .collect();
        for id in running_ids {
            let _ = self.pause_process(&id).await;
        }
    }

    pub async fn shutdown_all(self: &Arc<Self>) {
        let to_stop: Vec<_> = {
            let mut guard = self.entries.write().unwrap();
            guard
                .drain(..)
                .map(|mut e| {
                    e.generation = e.generation.saturating_add(1);
                    (
                        e.shell,
                        e.pid.take(),
                        e.job.take(),
                        e.wsl_pgid.take(),
                        e.wsl_distro.clone(),
                    )
                })
                .collect()
        };

        for (shell, pid, job, wsl_pgid, wsl_distro) in to_stop {
            Self::stop_running_tree(shell, pid, job, wsl_pgid, wsl_distro).await;
        }
    }

    /// Performs one port-scan pass across all currently running processes.
    pub async fn refresh_ports_once(self: &Arc<Self>) {
        let snapshot: Vec<(String, ShellType, Option<u32>, Option<u32>, Option<String>)> = {
            let guard = self.entries.read().unwrap();
            guard
                .iter()
                .filter(|e| e.status == ProcessStatus::Running)
                .map(|e| {
                    (
                        e.id.clone(),
                        e.shell,
                        e.pid,
                        e.wsl_pgid,
                        e.wsl_distro.clone(),
                    )
                })
                .collect()
        };

        if snapshot.is_empty() {
            return;
        }

        let mut new_ports: HashMap<String, Vec<u16>> = HashMap::new();

        // Native Windows process trees (ps1 + cmd)
        let has_native = snapshot
            .iter()
            .any(|(_, sh, _, _, _)| matches!(sh, ShellType::Ps1 | ShellType::Cmd));
        if has_native {
            let win_ports = tokio::task::spawn_blocking(scan_windows_listening_ports)
                .await
                .unwrap_or_default();

            for (id, sh, pid, _, _) in &snapshot {
                if !matches!(sh, ShellType::Ps1 | ShellType::Cmd) {
                    continue;
                }
                let mut ports = BTreeSet::new();
                if let Some(root_pid) = pid {
                    let tree = collect_descendant_pids(*root_pid);
                    for p in tree {
                        if let Some(list) = win_ports.get(&p) {
                            ports.extend(list.iter().copied());
                        }
                    }
                }
                new_ports.insert(id.clone(), ports.into_iter().collect());
            }
        }

        // WSL processes grouped by distro
        let mut wsl_by_distro: HashMap<Option<String>, Vec<(String, u32)>> = HashMap::new();
        for (id, sh, _, wsl_pgid, distro) in &snapshot {
            if *sh == ShellType::Wsl {
                if let Some(pgid) = wsl_pgid {
                    wsl_by_distro
                        .entry(distro.clone())
                        .or_default()
                        .push((id.clone(), *pgid));
                }
            }
        }

        for (distro, items) in wsl_by_distro {
            let pgids: Vec<u32> = items.iter().map(|(_, pg)| *pg).collect();
            let scanned = scan_wsl_listening_ports(distro.as_deref(), &pgids).await;
            for (id, pgid) in items {
                new_ports.insert(id, scanned.get(&pgid).cloned().unwrap_or_default());
            }
        }

        let mut changed = false;
        {
            let mut guard = self.entries.write().unwrap();
            for entry in guard.iter_mut() {
                if entry.status != ProcessStatus::Running {
                    continue;
                }
                if let Some(ports) = new_ports.remove(&entry.id) {
                    if entry.detected_ports != ports {
                        entry.detected_ports = ports;
                        entry.updated_at = Utc::now().to_rfc3339();
                        changed = true;
                    }
                }
            }
        }

        if changed {
            self.emit(ManagerEvent::ProcessesChanged);
        }
    }

    pub fn spawn_port_scanner_loop(self: &Arc<Self>) {
        let mgr = Arc::clone(self);
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(std::time::Duration::from_secs(2));
            loop {
                interval.tick().await;
                if mgr.active_running_count() > 0 {
                    mgr.refresh_ports_once().await;
                }
            }
        });
    }

    /// Helper used by MCP `start_process` when `wait_for_port` is requested.
    pub async fn wait_for_listening_port(
        self: &Arc<Self>,
        id: &str,
        expected_port: Option<u16>,
        timeout_secs: u64,
    ) -> Option<ManagedProcessSummary> {
        let deadline =
            tokio::time::Instant::now() + std::time::Duration::from_secs(timeout_secs.clamp(1, 60));
        loop {
            self.refresh_ports_once().await;
            if let Some(summary) = self.get_process(id) {
                if summary.status != ProcessStatus::Running {
                    return Some(summary);
                }
                let matched = match expected_port {
                    Some(p) => summary.detected_ports.contains(&p),
                    None => !summary.detected_ports.is_empty(),
                };
                if matched {
                    return Some(summary);
                }
            } else {
                return None;
            }
            if tokio::time::Instant::now() >= deadline {
                return self.get_process(id);
            }
            tokio::time::sleep(std::time::Duration::from_millis(350)).await;
        }
    }
}

fn deduplicate_active_name(base_name: &str, existing: &[ManagedProcessEntry]) -> String {
    let exists = |candidate: &str| {
        existing
            .iter()
            .any(|e| e.name.to_lowercase() == candidate.to_lowercase())
    };
    if !exists(base_name) {
        return base_name.to_string();
    }
    let mut n: usize = 2;
    loop {
        let candidate = format!("{base_name} ({n})");
        if !exists(&candidate) {
            return candidate;
        }
        n += 1;
    }
}

fn build_shell_command(
    shell: ShellType,
    command: &str,
    cwd: Option<&str>,
    wsl_distro: Option<&str>,
    env: &HashMap<String, String>,
) -> Command {
    match shell {
        ShellType::Ps1 => {
            let ps_bin = if which_exists("pwsh.exe") {
                "pwsh.exe"
            } else {
                "powershell.exe"
            };
            let mut cmd = Command::new(ps_bin);
            let wrapped = format!(
                "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8; {command}"
            );
            cmd.args([
                "-NoLogo",
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                &wrapped,
            ]);
            if let Some(dir) = cwd {
                cmd.current_dir(dir);
            }
            for (k, v) in env {
                cmd.env(k, v);
            }
            cmd
        }
        ShellType::Cmd => {
            let mut cmd = Command::new("cmd.exe");
            cmd.args(["/D", "/C", command]);
            if let Some(dir) = cwd {
                cmd.current_dir(dir);
            }
            for (k, v) in env {
                cmd.env(k, v);
            }
            cmd
        }
        ShellType::Wsl => {
            let mut cmd = Command::new("wsl.exe");
            if let Some(d) = wsl_distro.filter(|s| !s.trim().is_empty()) {
                cmd.arg("-d").arg(d.trim());
            }
            let mut linux_cwd = String::new();
            if let Some(dir) = cwd {
                if looks_like_windows_path(dir) {
                    cmd.arg("--cd").arg(dir);
                } else {
                    linux_cwd = dir.to_string();
                }
            }

            // Export custom env vars cleanly inside WSL command
            let mut env_prefix = String::new();
            for (k, v) in env {
                if is_safe_env_key(k) {
                    let escaped = v.replace('\'', "'\\''");
                    env_prefix.push_str(&format!("export {k}='{escaped}'; "));
                }
            }
            let full_cmd = format!("{env_prefix}{command}");

            cmd.args([
                "--exec",
                "setsid",
                "-w",
                "bash",
                "-lc",
                "echo __PT_PGID__=$$; if [ -n \"$2\" ]; then cd \"$2\" || exit 1; fi; eval \"$1\"",
                "_",
                &full_cmd,
                &linux_cwd,
            ]);
            cmd
        }
    }
}

fn looks_like_windows_path(p: &str) -> bool {
    let bytes = p.as_bytes();
    (bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':')
        || p.starts_with("\\\\")
}

fn is_safe_env_key(k: &str) -> bool {
    !k.is_empty()
        && k.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_')
        && !k.chars().next().unwrap().is_ascii_digit()
}

fn which_exists(exe: &str) -> bool {
    if let Ok(paths) = std::env::var("PATH") {
        for dir in std::env::split_paths(&paths) {
            if dir.join(exe).is_file() {
                return true;
            }
        }
    }
    false
}

async fn kill_wsl_pgid(distro: Option<&str>, pgid: u32) {
    let mut cmd = Command::new("wsl.exe");
    if let Some(d) = distro.filter(|s| !s.trim().is_empty()) {
        cmd.arg("-d").arg(d.trim());
    }
    cmd.args([
        "--exec",
        "sh",
        "-c",
        &format!("kill -TERM -{pgid} 2>/dev/null || true; sleep 0.25; kill -KILL -{pgid} 2>/dev/null || true"),
    ]);
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let _ = tokio::time::timeout(std::time::Duration::from_secs(4), cmd.output()).await;
}

/// Lists installed WSL distributions on Windows, decoding UTF-16LE output cleanly.
pub async fn list_wsl_distros() -> Vec<String> {
    let mut cmd = Command::new("wsl.exe");
    cmd.args(["-l", "-q"]);
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let Ok(Ok(output)) =
        tokio::time::timeout(std::time::Duration::from_secs(3), cmd.output()).await
    else {
        return Vec::new();
    };
    if !output.status.success() {
        return Vec::new();
    }

    let text = decode_wsl_output(&output.stdout);
    text.lines()
        .map(|l| l.trim().trim_start_matches('\u{feff}'))
        .filter(|l| !l.is_empty())
        .map(str::to_string)
        .collect()
}

fn decode_wsl_output(bytes: &[u8]) -> String {
    // wsl.exe -l -q outputs UTF-16LE on Windows
    if bytes.len() >= 2 && bytes.iter().skip(1).step_by(2).take(8).any(|&b| b == 0) {
        let u16s: Vec<u16> = bytes
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        String::from_utf16_lossy(&u16s)
    } else {
        String::from_utf8_lossy(bytes).to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use tempfile::tempdir;

    fn pick_free_port() -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.local_addr().unwrap().port()
    }

    fn dummy_entry(name: &str) -> ManagedProcessEntry {
        ManagedProcessEntry {
            id: Uuid::new_v4().to_string(),
            name: name.to_string(),
            command: "echo hi".to_string(),
            shell: ShellType::Ps1,
            cwd: None,
            wsl_distro: None,
            port_hint: None,
            env: HashMap::new(),
            source: LaunchSource::Ui,
            saved_command_id: None,
            status: ProcessStatus::Running,
            exit_code: None,
            pid: None,
            wsl_pgid: None,
            detected_ports: Vec::new(),
            started_at: None,
            updated_at: Utc::now().to_rfc3339(),
            generation: 1,
            job: None,
            logs: VecDeque::new(),
        }
    }

    #[test]
    fn test_deduplicate_active_name() {
        let mut entries: Vec<ManagedProcessEntry> = Vec::new();
        assert_eq!(deduplicate_active_name("api", &entries), "api");

        entries.push(dummy_entry("api"));
        assert_eq!(deduplicate_active_name("api", &entries), "api (2)");
        assert_eq!(deduplicate_active_name("API", &entries), "API (2)");

        entries.push(dummy_entry("api (2)"));
        assert_eq!(deduplicate_active_name("api", &entries), "api (3)");

        // Removing the second allows reusing "(2)"
        entries.remove(1);
        entries.push(dummy_entry("api (3)"));
        assert_eq!(deduplicate_active_name("api", &entries), "api (2)");
    }

    #[tokio::test]
    async fn test_ps1_lifecycle_port_detection_pause_resume_close() {
        let dir = tempdir().unwrap();
        let storage = Arc::new(StorageService::with_path(dir.path().join("store.json")).unwrap());
        let pm = ProcessManager::new(storage);
        let port = pick_free_port();

        let cmd = format!(
            "node -e \"const http = require('http'); http.createServer((q,r)=>r.end('ok')).listen({port}, '127.0.0.1', () => console.log('READY_{port}'));\""
        );

        let started = pm
            .start_process(StartProcessRequest {
                name: Some("Test Node PS1".to_string()),
                command: cmd,
                shell: ShellType::Ps1,
                cwd: None,
                wsl_distro: None,
                port_hint: Some(port),
                env: HashMap::new(),
                saved_command_id: None,
                source: LaunchSource::Ui,
            })
            .await
            .unwrap();

        assert_eq!(started.status, ProcessStatus::Running);

        // Wait until port is detected automatically
        let waited = pm
            .wait_for_listening_port(&started.id, Some(port), 12)
            .await
            .unwrap();
        assert!(
            waited.detected_ports.contains(&port),
            "Expected port {port} in {:?}",
            waited.detected_ports
        );

        // Pause should kill the tree, free the port, and keep the entry as Paused
        let paused = pm.pause_process(&started.id).await.unwrap();
        assert_eq!(paused.status, ProcessStatus::Paused);
        assert!(paused.detected_ports.is_empty());

        // Verify port is now bindable (freed by Job Object termination)
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        let rebind = TcpListener::bind(("127.0.0.1", port));
        assert!(rebind.is_ok(), "Port {port} should be freed after pause");
        drop(rebind);

        // Resume should relaunch and listen again
        let resumed = pm.resume_process(&started.id).await.unwrap();
        assert_eq!(resumed.status, ProcessStatus::Running);
        let waited2 = pm
            .wait_for_listening_port(&started.id, Some(port), 12)
            .await
            .unwrap();
        assert!(waited2.detected_ports.contains(&port));

        // Close should stop and remove from list
        pm.close_process(&started.id).await.unwrap();
        assert!(pm.get_process(&started.id).is_none());
    }

    #[tokio::test]
    async fn test_cmd_logs_and_restart() {
        let dir = tempdir().unwrap();
        let storage = Arc::new(StorageService::with_path(dir.path().join("store.json")).unwrap());
        let pm = ProcessManager::new(storage);

        let started = pm
            .start_process(StartProcessRequest {
                name: Some("CMD Echo".to_string()),
                command: "echo HELLO_FROM_CMD && ping -n 10 127.0.0.1 >nul".to_string(),
                shell: ShellType::Cmd,
                cwd: None,
                wsl_distro: None,
                port_hint: None,
                env: HashMap::new(),
                saved_command_id: None,
                source: LaunchSource::Mcp,
            })
            .await
            .unwrap();

        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        let logs = pm.get_logs(&started.id, Some(50), None).unwrap();
        assert!(
            logs.iter().any(|l| l.text.contains("HELLO_FROM_CMD")),
            "Logs did not contain expected output: {logs:?}"
        );

        let restarted = pm.restart_process(&started.id).await.unwrap();
        assert_eq!(restarted.status, ProcessStatus::Running);

        pm.close_process(&started.id).await.unwrap();
    }

    #[tokio::test]
    async fn test_wsl_lifecycle_and_port_detection() {
        let distros = list_wsl_distros().await;
        if distros.is_empty() {
            return;
        }
        let dir = tempdir().unwrap();
        let storage = Arc::new(StorageService::with_path(dir.path().join("store.json")).unwrap());
        let pm = ProcessManager::new(storage);
        let port = pick_free_port();

        let started = pm
            .start_process(StartProcessRequest {
                name: Some("WSL Python Server".to_string()),
                command: format!("python3 -m http.server {port} --bind 127.0.0.1"),
                shell: ShellType::Wsl,
                cwd: None,
                wsl_distro: Some(distros[0].clone()),
                port_hint: Some(port),
                env: HashMap::new(),
                saved_command_id: None,
                source: LaunchSource::Mcp,
            })
            .await
            .unwrap();

        let waited = pm
            .wait_for_listening_port(&started.id, Some(port), 15)
            .await
            .unwrap();
        assert!(
            waited.detected_ports.contains(&port),
            "Expected WSL port {port} in {:?}",
            waited.detected_ports
        );

        // Make sure internal __PT_PGID__ marker was stripped from user logs
        let logs = pm.get_logs(&started.id, Some(50), None).unwrap();
        assert!(!logs.iter().any(|l| l.text.contains(WSL_PGID_PREFIX)));

        pm.close_process(&started.id).await.unwrap();
    }
}
