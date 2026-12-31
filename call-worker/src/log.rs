//! Jurnal: holat va xatolar. Suhbat matni, havola va kalit yozilmaydi.
use std::{fs, io::Write, path::PathBuf};

/// Sozlama va jurnal papkasi.
pub fn dir() -> PathBuf {
    if let Some(d) = std::env::var_os("VOICE_WORKER_DIR") { return d.into(); }
    if cfg!(windows) { PathBuf::from(std::env::var_os("ProgramData").unwrap_or("C:\\ProgramData".into())).join("VoiceWorker") } else { PathBuf::from("voice-worker-data") }
}

pub fn log(s: &str) {
    let line = format!("{}  {s}", crate::now());
    println!("{line}");
    let p = dir().join("jurnal.txt");
    if fs::metadata(&p).is_ok_and(|m| m.len() > 1_000_000) { let _ = fs::rename(&p, p.with_extension("eski.txt")); }
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(p) { let _ = write!(f, "{line}\r\n"); }
}
