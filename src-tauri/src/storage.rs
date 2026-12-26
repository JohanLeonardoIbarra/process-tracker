use crate::models::{
    infer_process_name, AppSettings, CommandFolder, HistoryEntry, LibrarySnapshot,
    SaveCommandRequest, SavedCommand, ShellType, StoreData, UpdateSavedCommandRequest,
};
use chrono::Utc;
use directories::ProjectDirs;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use uuid::Uuid;

const MAX_HISTORY_ENTRIES: usize = 100;

pub struct StorageService {
    path: PathBuf,
    data: RwLock<StoreData>,
}

impl StorageService {
    pub fn default_store_path() -> PathBuf {
        // Portable mode: if a `data` folder exists alongside the executable, store state there.
        if let Ok(exe_path) = std::env::current_exe() {
            if let Some(exe_dir) = exe_path.parent() {
                let portable_data = exe_dir.join("data");
                if portable_data.is_dir() {
                    return portable_data.join("store.json");
                }
            }
        }
        if let Some(proj_dirs) = ProjectDirs::from("com", "processtracker", "process-tracker") {
            return proj_dirs.config_dir().join("store.json");
        }
        std::env::current_dir()
            .unwrap_or_else(|_| PathBuf::from("."))
            .join("process-tracker-store.json")
    }

    pub fn load_default() -> Result<Self, String> {
        Self::with_path(Self::default_store_path())
    }

    pub fn with_path(path: PathBuf) -> Result<Self, String> {
        let data = if path.exists() {
            let content = fs::read_to_string(&path)
                .map_err(|e| format!("Failed to read store {}: {e}", path.display()))?;
            serde_json::from_str::<StoreData>(&content).unwrap_or_default()
        } else {
            StoreData::default()
        };

        Ok(Self {
            path,
            data: RwLock::new(data),
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    fn persist_locked(&self, data: &StoreData) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create store directory: {e}"))?;
        }
        let tmp_path = self.path.with_extension("json.tmp");
        let serialized = serde_json::to_string_pretty(data)
            .map_err(|e| format!("Failed to serialize store: {e}"))?;
        fs::write(&tmp_path, serialized)
            .map_err(|e| format!("Failed to write temp store file: {e}"))?;
        // On Windows, fs::rename replaces an existing target if we use rename after fallback
        if fs::rename(&tmp_path, &self.path).is_err() {
            let _ = fs::remove_file(&self.path);
            fs::rename(&tmp_path, &self.path)
                .map_err(|e| format!("Failed to commit store file: {e}"))?;
        }
        Ok(())
    }

    pub fn get_library(&self) -> LibrarySnapshot {
        let guard = self.data.read().unwrap();
        LibrarySnapshot {
            folders: guard.folders.clone(),
            saved_commands: guard.saved_commands.clone(),
            history: guard.history.clone(),
        }
    }

    pub fn get_settings(&self) -> AppSettings {
        self.data.read().unwrap().settings.clone()
    }

    pub fn update_settings(&self, settings: AppSettings) -> Result<AppSettings, String> {
        let mut guard = self.data.write().unwrap();
        guard.settings = settings.clone();
        self.persist_locked(&guard)?;
        Ok(settings)
    }

    pub fn create_folder(&self, name: String, color: Option<String>) -> Result<CommandFolder, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("El nombre de la carpeta no puede estar vacío".to_string());
        }
        let mut guard = self.data.write().unwrap();
        if guard
            .folders
            .iter()
            .any(|f| f.name.eq_ignore_ascii_case(trimmed))
        {
            return Err(format!("Ya existe una carpeta llamada '{trimmed}'"));
        }
        let folder = CommandFolder {
            id: Uuid::new_v4().to_string(),
            name: trimmed.to_string(),
            color: color
                .filter(|c| !c.trim().is_empty())
                .unwrap_or_else(|| "#38BDF8".to_string()),
            created_at: Utc::now().to_rfc3339(),
        };
        guard.folders.push(folder.clone());
        self.persist_locked(&guard)?;
        Ok(folder)
    }

    pub fn get_or_create_folder_by_name(&self, name: &str) -> Result<CommandFolder, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("El nombre de la carpeta no puede estar vacío".to_string());
        }
        {
            let guard = self.data.read().unwrap();
            if let Some(existing) = guard
                .folders
                .iter()
                .find(|f| f.name.eq_ignore_ascii_case(trimmed) || f.id == trimmed)
            {
                return Ok(existing.clone());
            }
        }
        self.create_folder(trimmed.to_string(), None)
    }

    pub fn rename_folder(
        &self,
        id: &str,
        name: String,
        color: Option<String>,
    ) -> Result<CommandFolder, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("El nombre de la carpeta no puede estar vacío".to_string());
        }
        let mut guard = self.data.write().unwrap();
        if guard
            .folders
            .iter()
            .any(|f| f.id != id && f.name.eq_ignore_ascii_case(trimmed))
        {
            return Err(format!("Ya existe una carpeta llamada '{trimmed}'"));
        }
        let folder = guard
            .folders
            .iter_mut()
            .find(|f| f.id == id)
            .ok_or_else(|| "Carpeta no encontrada".to_string())?;
        folder.name = trimmed.to_string();
        if let Some(c) = color.filter(|c| !c.trim().is_empty()) {
            folder.color = c;
        }
        let updated = folder.clone();
        self.persist_locked(&guard)?;
        Ok(updated)
    }

    pub fn delete_folder(&self, id: &str, delete_commands: bool) -> Result<(), String> {
        let mut guard = self.data.write().unwrap();
        let before = guard.folders.len();
        guard.folders.retain(|f| f.id != id);
        if guard.folders.len() == before {
            return Err("Carpeta no encontrada".to_string());
        }
        if delete_commands {
            guard
                .saved_commands
                .retain(|c| c.folder_id.as_deref() != Some(id));
        } else {
            for cmd in &mut guard.saved_commands {
                if cmd.folder_id.as_deref() == Some(id) {
                    cmd.folder_id = None;
                }
            }
        }
        self.persist_locked(&guard)?;
        Ok(())
    }

    pub fn save_command(&self, req: SaveCommandRequest) -> Result<SavedCommand, String> {
        let command = req.command.trim();
        if command.is_empty() {
            return Err("El comando no puede estar vacío".to_string());
        }
        let name = if req.name.trim().is_empty() {
            infer_process_name(command)
        } else {
            req.name.trim().to_string()
        };

        let mut guard = self.data.write().unwrap();
        if let Some(ref fid) = req.folder_id {
            if !guard.folders.iter().any(|f| &f.id == fid) {
                return Err("La carpeta seleccionada no existe".to_string());
            }
        }

        let saved = SavedCommand {
            id: Uuid::new_v4().to_string(),
            folder_id: req.folder_id,
            name,
            command: command.to_string(),
            shell: req.shell,
            cwd: req.cwd.filter(|s| !s.trim().is_empty()),
            wsl_distro: req.wsl_distro.filter(|s| !s.trim().is_empty()),
            port_hint: req.port_hint,
            env: req.env,
            created_at: Utc::now().to_rfc3339(),
            last_used_at: None,
        };
        guard.saved_commands.push(saved.clone());
        self.persist_locked(&guard)?;
        Ok(saved)
    }

    pub fn update_saved_command(
        &self,
        req: UpdateSavedCommandRequest,
    ) -> Result<SavedCommand, String> {
        let command = req.command.trim();
        if command.is_empty() {
            return Err("El comando no puede estar vacío".to_string());
        }
        let mut guard = self.data.write().unwrap();
        if let Some(ref fid) = req.folder_id {
            if !guard.folders.iter().any(|f| &f.id == fid) {
                return Err("La carpeta seleccionada no existe".to_string());
            }
        }
        let item = guard
            .saved_commands
            .iter_mut()
            .find(|c| c.id == req.id)
            .ok_or_else(|| "Comando guardado no encontrado".to_string())?;
        item.folder_id = req.folder_id;
        item.name = if req.name.trim().is_empty() {
            infer_process_name(command)
        } else {
            req.name.trim().to_string()
        };
        item.command = command.to_string();
        item.shell = req.shell;
        item.cwd = req.cwd.filter(|s| !s.trim().is_empty());
        item.wsl_distro = req.wsl_distro.filter(|s| !s.trim().is_empty());
        item.port_hint = req.port_hint;
        item.env = req.env;
        let updated = item.clone();
        self.persist_locked(&guard)?;
        Ok(updated)
    }

    pub fn delete_saved_command(&self, id: &str) -> Result<(), String> {
        let mut guard = self.data.write().unwrap();
        let before = guard.saved_commands.len();
        guard.saved_commands.retain(|c| c.id != id);
        if guard.saved_commands.len() == before {
            return Err("Comando guardado no encontrado".to_string());
        }
        self.persist_locked(&guard)?;
        Ok(())
    }

    pub fn find_saved_command(
        &self,
        id: Option<&str>,
        name: Option<&str>,
        folder_name: Option<&str>,
    ) -> Option<SavedCommand> {
        let guard = self.data.read().unwrap();
        if let Some(cmd_id) = id {
            if let Some(found) = guard.saved_commands.iter().find(|c| c.id == cmd_id) {
                return Some(found.clone());
            }
        }
        let target_name = name?.trim();
        let folder_id_filter = folder_name.and_then(|fnm| {
            guard
                .folders
                .iter()
                .find(|f| f.name.eq_ignore_ascii_case(fnm.trim()) || f.id == fnm.trim())
                .map(|f| f.id.clone())
        });

        guard
            .saved_commands
            .iter()
            .find(|c| {
                let name_matches = c.name.eq_ignore_ascii_case(target_name);
                let folder_matches = match (&folder_name, &folder_id_filter) {
                    (Some(_), Some(fid)) => c.folder_id.as_deref() == Some(fid.as_str()),
                    (Some(_), None) => false,
                    (None, _) => true,
                };
                name_matches && folder_matches
            })
            .cloned()
    }

    pub fn mark_saved_command_used(&self, id: &str) {
        let mut guard = self.data.write().unwrap();
        if let Some(item) = guard.saved_commands.iter_mut().find(|c| c.id == id) {
            item.last_used_at = Some(Utc::now().to_rfc3339());
            let _ = self.persist_locked(&guard);
        }
    }

    pub fn record_history(
        &self,
        name: &str,
        command: &str,
        shell: ShellType,
        cwd: Option<&str>,
        wsl_distro: Option<&str>,
        port_hint: Option<u16>,
    ) {
        let trimmed_cmd = command.trim();
        if trimmed_cmd.is_empty() {
            return;
        }
        let now = Utc::now().to_rfc3339();
        let norm_cwd = cwd.map(|s| s.trim()).filter(|s| !s.is_empty());
        let norm_distro = wsl_distro.map(|s| s.trim()).filter(|s| !s.is_empty());

        let mut guard = self.data.write().unwrap();
        if let Some(pos) = guard.history.iter().position(|h| {
            h.shell == shell
                && h.command == trimmed_cmd
                && h.cwd.as_deref() == norm_cwd
                && h.wsl_distro.as_deref() == norm_distro
        }) {
            let mut entry = guard.history.remove(pos);
            entry.name = name.to_string();
            entry.port_hint = port_hint.or(entry.port_hint);
            entry.launch_count = entry.launch_count.saturating_add(1);
            entry.last_used_at = now;
            guard.history.insert(0, entry);
        } else {
            guard.history.insert(
                0,
                HistoryEntry {
                    id: Uuid::new_v4().to_string(),
                    name: name.to_string(),
                    command: trimmed_cmd.to_string(),
                    shell,
                    cwd: norm_cwd.map(str::to_string),
                    wsl_distro: norm_distro.map(str::to_string),
                    port_hint,
                    launch_count: 1,
                    last_used_at: now,
                },
            );
            if guard.history.len() > MAX_HISTORY_ENTRIES {
                guard.history.truncate(MAX_HISTORY_ENTRIES);
            }
        }
        let _ = self.persist_locked(&guard);
    }

    pub fn delete_history_entry(&self, id: &str) -> Result<(), String> {
        let mut guard = self.data.write().unwrap();
        guard.history.retain(|h| h.id != id);
        self.persist_locked(&guard)?;
        Ok(())
    }

    pub fn clear_history(&self) -> Result<(), String> {
        let mut guard = self.data.write().unwrap();
        guard.history.clear();
        self.persist_locked(&guard)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use tempfile::tempdir;

    #[test]
    fn test_folders_saved_commands_and_history_persistence() {
        let dir = tempdir().unwrap();
        let store_path = dir.path().join("store.json");
        let storage = StorageService::with_path(store_path.clone()).unwrap();

        let folder = storage
            .create_folder("Backend".to_string(), Some("#22C55E".to_string()))
            .unwrap();
        assert_eq!(folder.name, "Backend");

        let saved = storage
            .save_command(SaveCommandRequest {
                folder_id: Some(folder.id.clone()),
                name: "API Dev".to_string(),
                command: "pnpm dev".to_string(),
                shell: ShellType::Ps1,
                cwd: Some("C:\\Projects\\api".to_string()),
                wsl_distro: None,
                port_hint: Some(3000),
                env: HashMap::new(),
            })
            .unwrap();
        assert_eq!(saved.folder_id.as_deref(), Some(folder.id.as_str()));

        storage.record_history(
            "API Dev",
            "pnpm dev",
            ShellType::Ps1,
            Some("C:\\Projects\\api"),
            None,
            Some(3000),
        );
        storage.record_history(
            "API Dev",
            "pnpm dev",
            ShellType::Ps1,
            Some("C:\\Projects\\api"),
            None,
            Some(3000),
        );

        // Reload from disk to verify atomic persistence
        let reloaded = StorageService::with_path(store_path).unwrap();
        let lib = reloaded.get_library();
        assert_eq!(lib.folders.len(), 1);
        assert_eq!(lib.saved_commands.len(), 1);
        assert_eq!(lib.history.len(), 1);
        assert_eq!(lib.history[0].launch_count, 2);

        // Deleting folder without delete_commands moves command to root (None)
        reloaded.delete_folder(&folder.id, false).unwrap();
        let lib2 = reloaded.get_library();
        assert!(lib2.folders.is_empty());
        assert_eq!(lib2.saved_commands.len(), 1);
        assert_eq!(lib2.saved_commands[0].folder_id, None);
    }
}
