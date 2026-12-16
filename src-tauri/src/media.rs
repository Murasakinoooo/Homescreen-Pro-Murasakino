// Musik: liest den aktuell laufenden Song ueber die Windows-Mediensteuerung
// (dieselbe, die beim Druecken der Lautstaerketasten erscheint). Funktioniert mit
// der Spotify-App ohne Anmeldung oder Entwickler-Konto, aber auch mit anderen Playern.
use serde::Serialize;

#[derive(Serialize, Clone, Default)]
pub struct MediaInfo {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub app: String,
    pub playing: bool,
    pub position: f64,
    pub duration: f64,
    pub thumbnail: Option<String>,
}

#[cfg(not(windows))]
pub fn info() -> Option<MediaInfo> {
    None
}

#[cfg(not(windows))]
pub fn control(_action: &str) -> bool {
    false
}

#[cfg(windows)]
pub use win::{control, info};

#[cfg(windows)]
mod win {
    use super::MediaInfo;
    use base64::Engine;
    use std::sync::Mutex;
    use windows::Media::Control::*;
    use windows::Storage::Streams::DataReader;

    static THUMB_CACHE: Mutex<Option<(String, Option<String>)>> = Mutex::new(None);

    fn session() -> Option<GlobalSystemMediaTransportControlsSession> {
        let mgr = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .ok()?
            .get()
            .ok()?;
        // Spotify bevorzugen, sonst die aktuelle Wiedergabe
        if let Ok(sessions) = mgr.GetSessions() {
            for s in sessions {
                if let Ok(id) = s.SourceAppUserModelId() {
                    if id.to_string().to_lowercase().contains("spotify") {
                        return Some(s);
                    }
                }
            }
        }
        mgr.GetCurrentSession().ok()
    }

    fn thumbnail(props: &GlobalSystemMediaTransportControlsSessionMediaProperties) -> Option<String> {
        let stream = props.Thumbnail().ok()?.OpenReadAsync().ok()?.get().ok()?;
        let size = stream.Size().ok()? as u32;
        if size == 0 || size > 8 * 1024 * 1024 {
            return None;
        }
        let ctype = stream.ContentType().map(|c| c.to_string()).unwrap_or_default();
        let reader = DataReader::CreateDataReader(&stream).ok()?;
        reader.LoadAsync(size).ok()?.get().ok()?;
        let mut buf = vec![0u8; size as usize];
        reader.ReadBytes(&mut buf).ok()?;
        let ctype = if ctype.is_empty() { "image/png".to_string() } else { ctype };
        Some(format!(
            "data:{};base64,{}",
            ctype,
            base64::engine::general_purpose::STANDARD.encode(&buf)
        ))
    }

    pub fn info() -> Option<MediaInfo> {
        let s = session()?;
        let props = s.TryGetMediaPropertiesAsync().ok()?.get().ok()?;
        let title = props.Title().map(|t| t.to_string()).unwrap_or_default();
        let artist = props.Artist().map(|t| t.to_string()).unwrap_or_default();
        let album = props.AlbumTitle().map(|t| t.to_string()).unwrap_or_default();
        let playing = s
            .GetPlaybackInfo()
            .and_then(|p| p.PlaybackStatus())
            .map(|st| st == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
            .unwrap_or(false);
        let (position, duration) = match s.GetTimelineProperties() {
            Ok(t) => {
                let pos = t.Position().map(|d| d.Duration as f64 / 1e7).unwrap_or(0.0);
                let end = t.EndTime().map(|d| d.Duration as f64 / 1e7).unwrap_or(0.0);
                (pos, end)
            }
            Err(_) => (0.0, 0.0),
        };
        let app = s.SourceAppUserModelId().map(|a| a.to_string()).unwrap_or_default();

        let key = format!("{title}|{artist}|{album}");
        let thumbnail = {
            let mut cache = THUMB_CACHE.lock().unwrap();
            match cache.as_ref() {
                Some((k, t)) if *k == key && t.is_some() => t.clone(),
                _ => {
                    let t = thumbnail(&props);
                    *cache = Some((key, t.clone()));
                    t
                }
            }
        };

        Some(MediaInfo {
            title,
            artist,
            album,
            app,
            playing,
            position,
            duration,
            thumbnail,
        })
    }

    pub fn control(action: &str) -> bool {
        let Some(s) = session() else { return false };
        let op = match action {
            "toggle" => s.TryTogglePlayPauseAsync(),
            "next" => s.TrySkipNextAsync(),
            "prev" => s.TrySkipPreviousAsync(),
            _ => return false,
        };
        op.ok().and_then(|o| o.get().ok()).unwrap_or(false)
    }
}
