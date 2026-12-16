// Zusatzfunktionen: Netzwerk, Temperaturen, Energie (Herunterfahren usw.) und Lautstaerke.
// Wichtig: Nichts hier oeffnet andere Programme oder laedt Treiber. Das ist sicher fuer
// Anti-Cheat-Systeme wie Riot Vanguard.
use serde::Serialize;
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use sysinfo::{Components, Networks};

// ---------------------------------------------------------------- Netzwerk
pub struct NetMonitor {
    nets: Option<Networks>,
    last: Instant,
}

#[derive(Serialize)]
pub struct NetStats {
    pub down: f64, // Bytes pro Sekunde
    pub up: f64,
    pub total_down: u64,
    pub total_up: u64,
}

impl NetMonitor {
    pub fn new() -> Self {
        NetMonitor { nets: Networks::new_with_refreshed_list().ok(), last: Instant::now() }
    }
    pub fn stats(&mut self) -> NetStats {
        let Some(nets) = self.nets.as_mut() else {
            return NetStats { down: 0.0, up: 0.0, total_down: 0, total_up: 0 };
        };
        nets.refresh(true);
        let secs = self.last.elapsed().as_secs_f64().max(0.2);
        self.last = Instant::now();
        let (mut rx, mut tx, mut trx, mut ttx) = (0u64, 0u64, 0u64, 0u64);
        for (_, n) in nets.iter() {
            rx += n.received();
            tx += n.transmitted();
            trx += n.total_received();
            ttx += n.total_transmitted();
        }
        NetStats { down: rx as f64 / secs, up: tx as f64 / secs, total_down: trx, total_up: ttx }
    }
}

/// Misst die Antwortzeit zu einem Server (Verbindungsaufbau, wie ein Ping).
pub fn ping(host: &str) -> Option<f64> {
    let target = if host.contains(':') { host.to_string() } else { format!("{host}:443") };
    let addr = target.to_socket_addrs().ok()?.next()?;
    let start = Instant::now();
    TcpStream::connect_timeout(&addr, Duration::from_millis(2500)).ok()?;
    Some(start.elapsed().as_secs_f64() * 1000.0)
}

// ---------------------------------------------------------------- Temperaturen
#[derive(Serialize, Default)]
pub struct Temps {
    pub cpu: Option<f32>,
    pub gpu: Option<f32>,
    pub gpu_name: Option<String>,
}

static COMPONENTS: Mutex<Option<Components>> = Mutex::new(None);

pub fn temps() -> Temps {
    let mut t = Temps::default();
    // CPU: ueber die Windows-Temperaturzonen (nicht auf jedem PC verfuegbar)
    {
        let mut guard = COMPONENTS.lock().unwrap();
        if guard.is_none() {
            *guard = Components::new_with_refreshed_list().ok();
        }
        if let Some(c) = guard.as_mut() {
            c.refresh(false);
            t.cpu = c
                .iter()
                .filter_map(|c| c.temperature())
                .filter(|v| *v > 1.0 && *v < 125.0)
                .fold(None, |acc: Option<f32>, v| Some(acc.map_or(v, |a| a.max(v))));
        }
    }
    // GPU: NVIDIA ueber die offizielle Treiber-Schnittstelle (NVML)
    #[cfg(windows)]
    {
        if let Some((temp, name)) = nvidia() {
            t.gpu = Some(temp);
            t.gpu_name = Some(name);
        }
    }
    t
}

#[cfg(windows)]
fn nvidia() -> Option<(f32, String)> {
    use nvml_wrapper::enum_wrappers::device::TemperatureSensor;
    use nvml_wrapper::Nvml;
    use std::sync::OnceLock;
    static NVML: OnceLock<Option<Nvml>> = OnceLock::new();
    let nvml = NVML.get_or_init(|| Nvml::init().ok()).as_ref()?;
    let dev = nvml.device_by_index(0).ok()?;
    let temp = dev.temperature(TemperatureSensor::Gpu).ok()?;
    Some((temp as f32, dev.name().unwrap_or_default()))
}

// ---------------------------------------------------------------- Energie
pub fn power(action: &str) -> Result<(), String> {
    let (exe, args): (&str, Vec<&str>) = match action {
        "shutdown" => ("shutdown", vec!["/s", "/t", "0"]),
        "restart" => ("shutdown", vec!["/r", "/t", "0"]),
        "sleep" => ("rundll32.exe", vec!["powrprof.dll,SetSuspendState", "0,1,0"]),
        "lock" => ("rundll32.exe", vec!["user32.dll,LockWorkStation"]),
        _ => return Err("Unbekannte Aktion".into()),
    };
    let mut cmd = std::process::Command::new(exe);
    cmd.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // kein schwarzes Fenster
    }
    cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}

// ---------------------------------------------------------------- Lautstaerke & Audiogeraete
#[derive(Serialize)]
pub struct AudioDevice {
    pub id: String,
    pub name: String,
    pub default: bool,
}

#[derive(Serialize)]
pub struct AudioState {
    pub volume: f32,
    pub muted: bool,
    pub devices: Vec<AudioDevice>,
}

#[cfg(not(windows))]
pub fn audio_state() -> Option<AudioState> { None }
#[cfg(not(windows))]
pub fn set_volume(_v: f32) -> bool { false }
#[cfg(not(windows))]
pub fn set_mute(_m: bool) -> bool { false }
#[cfg(not(windows))]
pub fn set_audio_device(_id: &str) -> bool { false }

#[cfg(windows)]
pub use audio::{audio_state, set_audio_device, set_mute, set_volume};

#[cfg(windows)]
#[allow(non_snake_case)]
mod audio {
    use super::{AudioDevice, AudioState};
    use windows::core::{interface, IUnknown, IUnknown_Vtbl, GUID, HRESULT, PCWSTR};
    use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::Media::Audio::{
        eCommunications, eConsole, eMultimedia, eRender, ERole, IMMDeviceEnumerator, MMDeviceEnumerator,
        DEVICE_STATE_ACTIVE,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED, STGM_READ,
    };

    // Nicht offiziell dokumentierte, aber seit Windows 7 unveraenderte Schnittstelle zum
    // Wechseln des Standard-Audiogeraets (wird z. B. auch von "SoundSwitch" genutzt).
    #[interface("f8679f50-850a-41cf-9c72-430f290290c8")]
    unsafe trait IPolicyConfig: IUnknown {
        fn GetMixFormat(&self, a: PCWSTR, b: *mut *mut core::ffi::c_void) -> HRESULT;
        fn GetDeviceFormat(&self, a: PCWSTR, b: i32, c: *mut *mut core::ffi::c_void) -> HRESULT;
        fn ResetDeviceFormat(&self, a: PCWSTR) -> HRESULT;
        fn SetDeviceFormat(&self, a: PCWSTR, b: *mut core::ffi::c_void, c: *mut core::ffi::c_void) -> HRESULT;
        fn GetProcessingPeriod(&self, a: PCWSTR, b: i32, c: *mut i64, d: *mut i64) -> HRESULT;
        fn SetProcessingPeriod(&self, a: PCWSTR, b: *mut i64) -> HRESULT;
        fn GetShareMode(&self, a: PCWSTR, b: *mut core::ffi::c_void) -> HRESULT;
        fn SetShareMode(&self, a: PCWSTR, b: *mut core::ffi::c_void) -> HRESULT;
        fn GetPropertyValue(&self, a: PCWSTR, b: *const core::ffi::c_void, c: *mut core::ffi::c_void) -> HRESULT;
        fn SetPropertyValue(&self, a: PCWSTR, b: *const core::ffi::c_void, c: *mut core::ffi::c_void) -> HRESULT;
        fn SetDefaultEndpoint(&self, id: PCWSTR, role: ERole) -> HRESULT;
        fn SetEndpointVisibility(&self, id: PCWSTR, visible: i32) -> HRESULT;
    }
    const CLSID_POLICY_CONFIG: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);

    fn init() {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
    }

    fn enumerator() -> windows::core::Result<IMMDeviceEnumerator> {
        unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }
    }

    fn volume_ctl() -> windows::core::Result<IAudioEndpointVolume> {
        unsafe {
            let dev = enumerator()?.GetDefaultAudioEndpoint(eRender, eConsole)?;
            dev.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None)
        }
    }

    pub fn audio_state() -> Option<AudioState> {
        init();
        unsafe {
            let v = volume_ctl().ok()?;
            let volume = v.GetMasterVolumeLevelScalar().ok()?;
            let muted = v.GetMute().ok()?.as_bool();
            let en = enumerator().ok()?;
            let default_id = en
                .GetDefaultAudioEndpoint(eRender, eConsole)
                .and_then(|d| d.GetId())
                .map(|p| {
                    let s = p.to_string().unwrap_or_default();
                    CoTaskMemFree(Some(p.0 as _));
                    s
                })
                .unwrap_or_default();
            let mut devices = Vec::new();
            if let Ok(col) = en.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE) {
                let n = col.GetCount().unwrap_or(0);
                for i in 0..n {
                    let Ok(dev) = col.Item(i) else { continue };
                    let Ok(pid) = dev.GetId() else { continue };
                    let id = pid.to_string().unwrap_or_default();
                    CoTaskMemFree(Some(pid.0 as _));
                    let name = dev
                        .OpenPropertyStore(STGM_READ)
                        .and_then(|st| st.GetValue(&PKEY_Device_FriendlyName))
                        .map(|pv| pv.to_string())
                        .unwrap_or_else(|_| "Audiogerät".into());
                    devices.push(AudioDevice { default: id == default_id, id, name });
                }
            }
            Some(AudioState { volume, muted, devices })
        }
    }

    pub fn set_volume(level: f32) -> bool {
        init();
        unsafe {
            volume_ctl()
                .and_then(|v| v.SetMasterVolumeLevelScalar(level.clamp(0.0, 1.0), std::ptr::null()))
                .is_ok()
        }
    }

    pub fn set_mute(mute: bool) -> bool {
        init();
        unsafe { volume_ctl().and_then(|v| v.SetMute(mute, std::ptr::null())).is_ok() }
    }

    pub fn set_audio_device(id: &str) -> bool {
        init();
        unsafe {
            let Ok(pc) = CoCreateInstance::<_, IPolicyConfig>(&CLSID_POLICY_CONFIG, None, CLSCTX_ALL) else {
                return false;
            };
            let w: Vec<u16> = id.encode_utf16().chain(std::iter::once(0)).collect();
            let mut ok = true;
            for role in [eConsole, eMultimedia, eCommunications] {
                ok &= pc.SetDefaultEndpoint(PCWSTR(w.as_ptr()), role).is_ok();
            }
            ok
        }
    }
}
