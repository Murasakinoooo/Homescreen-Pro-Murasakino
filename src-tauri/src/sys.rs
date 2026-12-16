// Systemauslastung: CPU und RAM ueber "sysinfo", GPU ueber die Windows-Leistungsindikatoren
// (dieselbe Quelle wie im Task-Manager).
use serde::Serialize;
use sysinfo::{CpuRefreshKind, MemoryRefreshKind, RefreshKind, System};

#[derive(Serialize)]
pub struct Stats {
    pub cpu: f32,
    pub cpu_name: String,
    pub cores: usize,
    pub ram_used: u64,
    pub ram_total: u64,
    pub gpu: Option<f32>,
    pub uptime: u64,
}

pub struct Monitor {
    sys: System,
    #[cfg(windows)]
    gpu: Option<gpu::Gpu>,
}

impl Monitor {
    pub fn new() -> Self {
        let sys = System::new_with_specifics(
            RefreshKind::nothing()
                .with_cpu(CpuRefreshKind::everything())
                .with_memory(MemoryRefreshKind::everything()),
        )
        .or_else(|_| System::new())
        .expect("Systeminfo nicht verfuegbar");
        Monitor {
            sys,
            #[cfg(windows)]
            gpu: gpu::Gpu::new(),
        }
    }

    pub fn stats(&mut self) -> Stats {
        self.sys.refresh_cpu_usage();
        self.sys.refresh_memory();
        let cpu_name = self
            .sys
            .cpus()
            .first()
            .map(|c| c.brand().trim().to_string())
            .unwrap_or_default();
        #[cfg(windows)]
        let gpu = self.gpu.as_mut().and_then(|g| g.read());
        #[cfg(not(windows))]
        let gpu = None;
        Stats {
            cpu: self.sys.global_cpu_usage(),
            cpu_name,
            cores: self.sys.cpus().len(),
            ram_used: self.sys.used_memory(),
            ram_total: self.sys.total_memory(),
            gpu,
            uptime: System::uptime().unwrap_or(0),
        }
    }

    /// Prueft, ob Programme mit diesen Namen laufen (z. B. "Discord.exe").
    /// Wichtig: Es werden nur die Namen aus der Windows-Prozessliste gelesen.
    /// Kein anderes Programm wird geoeffnet oder ausgelesen, damit Anti-Cheat-Systeme
    /// (z. B. Riot Vanguard bei League of Legends) nicht reagieren.
    pub fn running(&mut self, names: &[String]) -> Vec<bool> {
        let procs = process_names();
        names
            .iter()
            .map(|n| {
                let n = n.to_lowercase();
                let n2 = n.trim_end_matches(".exe").to_string();
                procs.iter().any(|p| *p == n || p.trim_end_matches(".exe") == n2)
            })
            .collect()
    }
}

#[cfg(windows)]
fn process_names() -> Vec<String> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    let mut out = Vec::new();
    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return out };
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        if Process32FirstW(snap, &mut entry).is_ok() {
            loop {
                let len = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
                out.push(String::from_utf16_lossy(&entry.szExeFile[..len]).to_lowercase());
                if Process32NextW(snap, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);
    }
    out
}

#[cfg(not(windows))]
fn process_names() -> Vec<String> {
    Vec::new()
}

#[cfg(windows)]
mod gpu {
    use windows::core::PCWSTR;
    use windows::Win32::System::Performance::*;

    pub struct Gpu {
        query: PDH_HQUERY,
        counter: PDH_HCOUNTER,
    }
    unsafe impl Send for Gpu {}

    impl Gpu {
        pub fn new() -> Option<Self> {
            unsafe {
                let mut query = PDH_HQUERY::default();
                if PdhOpenQueryW(PCWSTR::null(), 0, &mut query) != 0 {
                    return None;
                }
                let path: Vec<u16> = "\\GPU Engine(*engtype_3D)\\Utilization Percentage\0"
                    .encode_utf16()
                    .collect();
                let mut counter = PDH_HCOUNTER::default();
                if PdhAddEnglishCounterW(query, PCWSTR(path.as_ptr()), 0, &mut counter) != 0 {
                    let _ = PdhCloseQuery(query);
                    return None;
                }
                let _ = PdhCollectQueryData(query);
                Some(Gpu { query, counter })
            }
        }

        pub fn read(&mut self) -> Option<f32> {
            unsafe {
                if PdhCollectQueryData(self.query) != 0 {
                    return None;
                }
                let mut size = 0u32;
                let mut count = 0u32;
                let r = PdhGetFormattedCounterArrayW(self.counter, PDH_FMT_DOUBLE, &mut size, &mut count, None);
                if r != PDH_MORE_DATA || size == 0 {
                    return Some(0.0);
                }
                // u64-Puffer, damit die Eintraege richtig ausgerichtet sind
                let mut buf = vec![0u64; (size as usize).div_ceil(8) + 1];
                let r = PdhGetFormattedCounterArrayW(
                    self.counter,
                    PDH_FMT_DOUBLE,
                    &mut size,
                    &mut count,
                    Some(buf.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W),
                );
                if r != 0 {
                    return None;
                }
                let items = std::slice::from_raw_parts(
                    buf.as_ptr() as *const PDH_FMT_COUNTERVALUE_ITEM_W,
                    count as usize,
                );
                let mut sum = 0.0f64;
                for it in items {
                    if it.FmtValue.CStatus == 0 {
                        sum += it.FmtValue.Anonymous.doubleValue;
                    }
                }
                Some(sum.clamp(0.0, 100.0) as f32)
            }
        }
    }

    impl Drop for Gpu {
        fn drop(&mut self) {
            unsafe {
                let _ = PdhCloseQuery(self.query);
            }
        }
    }
}
