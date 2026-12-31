//! Asosiy sikl: ish so'rash, yozuvni olish, matnga aylantirish, natijani yuborish.
use crate::{asr::{Model, Word}, audio, log::log, portal::{Fail, Next, Portal}};
use serde_json::json;
use std::time::Instant;

/// Kompyuter bilan bog'liq qism: kutish va uyqu. Windows'da haqiqiy, sinovda oddiy.
pub trait Host {
    fn stopped(&self) -> bool;
    /// Shuncha soniya kutadi; to'xtatish so'ralsa, darhol qaytadi. Kutish paytida kompyuter uxlashi mumkin.
    fn wait(&self, secs: u64);
    /// true: ish bor, kompyuter uxlamasin (ekran o'chishi mumkin).
    fn busy(&self, on: bool);
}

pub struct Models { uz: Model, ru: Model }
static VAD: &[u8] = include_bytes!("../models/silero_vad.onnx");
impl Models {
    pub fn load() -> Result<Self, String> {
        // 2 oqim: protsessorning bir qismi band bo'ladi, kunlik qo'ng'iroqlarga shu yetadi
        let n = std::thread::available_parallelism().map_or(1, |n| n.get()).min(2) as u32;
        Ok(Self { uz: Model::load(include_bytes!("../models/uz.tzf"), VAD, "uz", n)?, ru: Model::load(include_bytes!("../models/en-ru-uk.tzf"), VAD, "ru", n)? })
    }
    /// O'zbekcha model so'zlarni kam topsa, ruscha ham sinaladi va ko'proq topgani olinadi.
    pub fn run(&self, pcm: &[f32], stop: &dyn Fn() -> bool) -> Result<Option<(&'static str, Vec<Word>)>, String> {
        let Some(uz) = self.uz.run(pcm, stop)? else { return Ok(None) };
        if uz.len() as f64 >= pcm.len() as f64 / 16_000.0 * 0.9 { return Ok(Some(("uz", uz))); }
        let Some(ru) = self.ru.run(pcm, stop)? else { return Ok(None) };
        Ok(Some(if ru.len() > uz.len() { ("ru", ru) } else { ("uz", uz) }))
    }
}

/// Javob yetib borguncha qaytariladi: internet uzilsa, tayyor matn yo'qolmaydi.
fn deliver(host: &dyn Host, what: &str, send: impl Fn() -> Result<(), Fail>) {
    for n in 0u64.. {
        match send() {
            Ok(()) => return,
            Err(Fail::Net(e)) => {
                if n == 0 { log(&format!("{what} yuborilmadi, qaytariladi: {e}")); }
                if n == 10 { host.busy(false); } // internet uzoq yo'q: kompyuterni uyg'oq ushlab turish foydasiz
                host.wait((15 * (n + 1)).min(120));
                if host.stopped() { return; }
            }
            Err(e) => return log(&format!("{what} qabul qilinmadi: {e}")),
        }
    }
}

pub fn run(portal: &Portal, models: &Models, host: &dyn Host) {
    let (mut last, mut errors) = (String::new(), 0u64);
    while !host.stopped() {
        match portal.claim() {
            Ok(Next::Idle(s)) => {
                if errors > 0 { log("aloqa tiklandi"); }
                (last, errors) = (String::new(), 0);
                host.busy(false);
                host.wait(s);
            }
            Ok(Next::Job(j)) => {
                (last, errors) = (String::new(), 0);
                host.busy(true);
                let t = Instant::now();
                let r = portal.audio(&j.audio).and_then(audio::decode).and_then(|pcm| Ok((pcm.len() as f64 / 16_000.0, models.run(&pcm, &|| host.stopped())?)));
                match r {
                    Ok((_, None)) => return, // xizmat to'xtatildi: qo'ng'iroq navbatga o'zi qaytadi
                    Ok((sec, Some((lang, words)))) => {
                        let work = t.elapsed().as_secs_f64();
                        log(&format!("tayyor: {sec:.0} s suhbat, {work:.1} s ish, {} so‘z, {lang}", words.len()));
                        let body = json!({ "lease": j.lease, "words": words, "lang": lang, "audio_s": sec, "work_s": work });
                        deliver(host, "matn", || portal.complete(&body));
                    }
                    Err(e) => {
                        log(&format!("xato ({} s suhbat): {e}", j.talk));
                        deliver(host, "xato xabari", || portal.failed(&j.lease, &e));
                        host.wait(5);
                    }
                }
            }
            Err(e) => {
                let s = e.to_string();
                if s != last { log(&s); last = s; } // bir xil xato bir marta yoziladi
                errors += 1;
                host.busy(false);
                // uyqudan endi uyg'ongan bo'lsa, tarmoq bir necha soniyada tiklanadi
                host.wait(if e == Fail::Key { 300 } else if errors <= 6 { 10 } else { 60 });
            }
        }
    }
}
