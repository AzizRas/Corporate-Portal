//! TinyASR: PCM 16 kHz mono -> so'zlar (JSON). C interfeysi orqali, xuddi app/asr.py kabi.
extern crate tinyasr;
use std::ffi::{c_char, c_void, CStr, CString};

extern "C" {
    fn tinyasr_load(asr: *const u8, n: usize, vad: *const u8, vn: usize, err: *mut c_char, en: usize) -> *mut c_void;
    fn tinyasr_set_threads(m: *mut c_void, threads: u32);
    fn tinyasr_file_new(m: *const c_void, lang: *const c_char, beam: u32, err: *mut c_char, en: usize) -> *mut c_void;
    fn tinyasr_file_push(f: *mut c_void, pcm: *const f32, n: usize);
    fn tinyasr_file_next(f: *mut c_void) -> *const c_char;
    fn tinyasr_file_finish(f: *mut c_void);
    fn tinyasr_file_free(f: *mut c_void);
}

pub struct Model { ptr: *mut c_void, lang: CString }

fn text(buf: &[u8]) -> String { CStr::from_bytes_until_nul(buf).map(|c| c.to_string_lossy().into_owned()).unwrap_or_default() }

// SAFETY: model yuklangach o'zgarmaydi va bitta oqimdan ishlatiladi
unsafe impl Send for Model {}

/// So'z: matn, boshlanishi va tugashi (soniya).
pub type Word = (String, f64, f64);

impl Model {
    pub fn load(asr: &[u8], vad: &[u8], lang: &str, threads: u32) -> Result<Self, String> {
        let mut err = [0u8; 1024];
        // SAFETY: buferlar chaqiruv davomida yashaydi, uzunliklar aniq
        let ptr = unsafe { tinyasr_load(asr.as_ptr(), asr.len(), vad.as_ptr(), vad.len(), err.as_mut_ptr().cast(), err.len()) };
        if ptr.is_null() { return Err(text(&err)); }
        unsafe { tinyasr_set_threads(ptr, threads) };
        Ok(Self { ptr, lang: CString::new(lang).unwrap() })
    }

    /// None: ish o'rtasida to'xtatildi.
    pub fn run(&self, pcm: &[f32], stop: &dyn Fn() -> bool) -> Result<Option<Vec<Word>>, String> {
        let mut err = [0u8; 1024];
        let f = unsafe { tinyasr_file_new(self.ptr, self.lang.as_ptr(), 0, err.as_mut_ptr().cast(), err.len()) };
        if f.is_null() { return Err(text(&err)); }
        let mut out = vec![];
        let mut drain = || loop {
            let r = unsafe { tinyasr_file_next(f) };
            if r.is_null() { break }
            out.push(unsafe { CStr::from_ptr(r) }.to_string_lossy().into_owned());
        };
        let mut stopped = false;
        for c in pcm.chunks(16_000) {
            if stop() { stopped = true; break }
            unsafe { tinyasr_file_push(f, c.as_ptr(), c.len()) };
            drain();
        }
        if !stopped { unsafe { tinyasr_file_finish(f) }; drain(); }
        unsafe { tinyasr_file_free(f) };
        if stopped { return Ok(None); }
        let mut words = vec![];
        for part in out {
            let v: Vec<serde_json::Value> = serde_json::from_str(&part).map_err(|e| format!("model javobi: {e}"))?;
            for w in v {
                let t = w["text"].as_str().unwrap_or("").trim();
                let (a, b) = (w["start"].as_f64().unwrap_or(0.0).max(0.0), w["end"].as_f64().unwrap_or(0.0));
                // yuzdan bir soniya yetarli: JSON ixcham bo'ladi
                let r = |x: f64| (x * 100.0).round() / 100.0;
                if !t.is_empty() { words.push((t.chars().take(100).collect(), r(a), r(b.max(a)))); }
            }
        }
        Ok(Some(words))
    }
}
