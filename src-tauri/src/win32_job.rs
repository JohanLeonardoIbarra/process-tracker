use std::collections::HashSet;

#[cfg(windows)]
mod imp {
    use super::*;
    use std::collections::{HashMap, VecDeque};
    use std::ffi::c_void;
    use std::mem::size_of;
    use windows::Win32::Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE};
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE};

    pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    pub struct JobObject {
        handle: HANDLE,
    }

    // Kernel job object handles are safe to move/share across threads under synchronization
    unsafe impl Send for JobObject {}
    unsafe impl Sync for JobObject {}

    impl JobObject {
        pub fn new() -> Result<Self, String> {
            unsafe {
                let handle = CreateJobObjectW(None, None)
                    .map_err(|e| format!("CreateJobObjectW failed: {e}"))?;
                let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                if let Err(e) = SetInformationJobObject(
                    handle,
                    JobObjectExtendedLimitInformation,
                    &info as *const _ as *const c_void,
                    size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                ) {
                    let _ = CloseHandle(handle);
                    return Err(format!("SetInformationJobObject failed: {e}"));
                }
                Ok(Self { handle })
            }
        }

        pub fn assign_raw_handle(&self, process_handle: *mut c_void) -> Result<(), String> {
            unsafe {
                AssignProcessToJobObject(self.handle, HANDLE(process_handle))
                    .map_err(|e| format!("AssignProcessToJobObject failed: {e}"))
            }
        }

        pub fn terminate(&self) {
            unsafe {
                let _ = TerminateJobObject(self.handle, 1);
            }
        }
    }

    impl Drop for JobObject {
        fn drop(&mut self) {
            unsafe {
                if !self.handle.is_invalid() {
                    let _ = CloseHandle(self.handle);
                }
            }
        }
    }

    pub fn collect_descendant_pids(root_pid: u32) -> HashSet<u32> {
        let mut result = HashSet::new();
        result.insert(root_pid);

        unsafe {
            let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
                return result;
            };
            if snapshot == INVALID_HANDLE_VALUE {
                return result;
            }

            let mut children_map: HashMap<u32, Vec<u32>> = HashMap::new();
            let mut entry = PROCESSENTRY32W {
                dwSize: size_of::<PROCESSENTRY32W>() as u32,
                ..Default::default()
            };

            if Process32FirstW(snapshot, &mut entry).is_ok() {
                loop {
                    children_map
                        .entry(entry.th32ParentProcessID)
                        .or_default()
                        .push(entry.th32ProcessID);
                    if Process32NextW(snapshot, &mut entry).is_err() {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snapshot);

            let mut queue = VecDeque::new();
            queue.push_back(root_pid);
            while let Some(pid) = queue.pop_front() {
                if let Some(children) = children_map.get(&pid) {
                    for &child in children {
                        if result.insert(child) {
                            queue.push_back(child);
                        }
                    }
                }
            }
        }

        result
    }

    pub fn terminate_pid_tree_fallback(root_pid: u32) {
        let pids = collect_descendant_pids(root_pid);
        unsafe {
            for pid in pids {
                if let Ok(h) = OpenProcess(PROCESS_TERMINATE, false, pid) {
                    let _ = TerminateProcess(h, 1);
                    let _ = CloseHandle(h);
                }
            }
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;
    use std::ffi::c_void;

    pub const CREATE_NO_WINDOW: u32 = 0;

    pub struct JobObject;
    impl JobObject {
        pub fn new() -> Result<Self, String> {
            Ok(Self)
        }
        pub fn assign_raw_handle(&self, _process_handle: *mut c_void) -> Result<(), String> {
            Ok(())
        }
        pub fn terminate(&self) {}
    }
    pub fn collect_descendant_pids(root_pid: u32) -> HashSet<u32> {
        let mut s = HashSet::new();
        s.insert(root_pid);
        s
    }
    pub fn terminate_pid_tree_fallback(_root_pid: u32) {}
}

pub use imp::{collect_descendant_pids, terminate_pid_tree_fallback, JobObject, CREATE_NO_WINDOW};
