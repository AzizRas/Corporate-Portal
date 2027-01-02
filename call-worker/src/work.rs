//! Asosiy sikl: ish so'rash, yozuvni olish, matnga aylantirish, natijani yuborish.
use crate::{update::Files, asr::{Model, Word}, audio, log::log, portal::{Fail, Next, Portal}};
use serde_json::json;
use std::{sync::atomic::{AtomicBool, Ordering::SeqCst}, time::{Duration, Instant}};

/// Kompyuter bilan bog'liq qism: kutish va uyqu. Windows'da haqiqiy, sinovda oddiy.
pub trait Host: Sync {
    fn stopped(&self) -> bool;
    /// Xizmat to'xtayapti yoki kompyuter uxlayapti: ishni qaytarish kerak.
    fn leaving(&self) -> bool;
    /// Ish qaytarildi, kompyuter kutmasa ham bo'ladi.
    fn left(&self);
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

/// Ish davomida har 10 soniyada portalga signal beradi; kompyuter o'chsa yoki uxlasa, qo'ng'iroqni darhol qaytaradi.
/// `work` ga berilgan funksiya true qaytarsa, ish endi bizniki emas: to'xtash kerak.
fn guarded<T>(portal: &Portal, host: &dyn Host, lease: &str, work: impl FnOnce(&dyn Fn() -> bool) -> T) -> T {
    struct Done<'a>(&'a AtomicBool);
    impl Drop for Done<'_> { fn drop(&mut self) { self.0.store(true, SeqCst); } }
    let (done, lost) = (AtomicBool::new(false), AtomicBool::new(false));
    std::thread::scope(|s| {
        s.spawn(|| {
            let mut next = Instant::now() + Duration::from_secs(10);
            while !done.load(SeqCst) {
                if host.leaving() {
                    lost.store(true, SeqCst);
                    let r = portal.release(lease);
                    host.left();
                    log(if r.is_ok() { "kompyuter to‘xtayapti, qo‘ng‘iroq qaytarildi" } else { "kompyuter to‘xtayapti, qo‘ng‘iroqni qaytarib bo‘lmadi" });
                    return;
                }
                if Instant::now() >= next {
                    if let Err(Fail::Refused(_)) = portal.beat(lease) { lost.store(true, SeqCst); return; }
                    next = Instant::now() + Duration::from_secs(10);
                }
                std::thread::sleep(Duration::from_millis(100));
            }
        });
        let _done = Done(&done);
        work(&|| lost.load(SeqCst) || host.stopped())
    })
}

/// Yangilangan bo'lsa, yangi versiyani qaytaradi: dastur qayta ishga tushishi kerak.
pub fn run(portal: &Portal, models: &Models, host: &dyn Host, files: &Files) -> Option<String> {
    let (mut last, mut errors) = (String::new(), 0u64);
    let (mut skip, mut skip_at, mut fresh) = (files.skip(), None::<Instant>, true);
    while !host.stopped() {
        if host.leaving() { host.wait(5); continue; } // uyquga ketyapmiz: yangi ish olinmaydi
        // yuklanmay qolgan yangilanish olti soatdan keyin yana sinaladi
        if skip_at.is_some_and(|t| t.elapsed() > Duration::from_secs(6 * 3600)) { (skip, skip_at) = (files.skip(), None); }
        let next = portal.claim(skip.as_deref());
        if fresh && next.is_ok() { files.confirm(); fresh = false; }
        match next {
            Ok(Next::Idle(s)) => {
                if errors > 0 { log("aloqa tiklandi"); }
                (last, errors) = (String::new(), 0);
                host.busy(false);
                host.wait(s);
            }
            Ok(Next::Update(v)) => {
                host.busy(true);
                log(&format!("yangi versiya yuklanmoqda: {v}"));
                let r = portal.update(&|| host.leaving()).and_then(|f| files.apply(&f, &v));
                host.busy(false);
                match r {
                    Ok(()) => return Some(v),
                    Err(_) if host.leaving() => {} // keyin qaytadan yuklanadi
                    Err(e) => { log(&format!("yangilanmadi: {e}")); (skip, skip_at) = (Some(v), Some(Instant::now())); }
                }
            }
            Ok(Next::Job(j)) => {
                (last, errors) = (String::new(), 0);
                host.busy(true);
                guarded(portal, host, &j.lease, |gone| {
                    let t = Instant::now();
                    let r = portal.audio(&j.audio).and_then(audio::decode).and_then(|pcm| Ok((pcm.len() as f64 / 16_000.0, models.run(&pcm, gone)?)));
                    if gone() { return; } // qo'ng'iroq navbatga qaytgan yoki boshqasida
                    match r {
                        Ok((_, None)) => {}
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
                });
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
    None
}
