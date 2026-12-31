//! VoiceWorker: ofis kompyuterida qo'ng'iroqlarni matnga aylantiradi va natijani portalga yuboradi.
//! Fayl bitta: ikki marta bosilsa o'rnatadi, keyin Windows xizmati bo'lib o'zi ishlaydi.
mod asr;
mod audio;
mod log;
mod portal;
#[cfg(windows)]
mod win;
mod work;

use portal::{Code, Portal};
use std::fs;

pub const CONFIG: &str = "kalit.txt";
pub fn read_code() -> Result<Code, String> {
    let p = log::dir().join(CONFIG);
    Code::parse(&fs::read_to_string(&p).map_err(|e| format!("{} o‘qilmadi: {e}", p.display()))?)
}
pub fn start(host: &dyn work::Host) -> Result<(), String> {
    let code = read_code()?;
    log::log(&format!("VoiceWorker {} ishga tushdi, portal {}", portal::VERSION, code.url));
    let models = work::Models::load()?;
    work::run(&Portal::new(code), &models, host);
    log::log("to‘xtadi");
    Ok(())
}

#[cfg(windows)]
pub fn now() -> String { win::now() }
#[cfg(not(windows))]
pub fn now() -> String { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs()).to_string() }

/// Terminalda ishlash (sinov uchun): uyquga aralashmaydi.
struct Console;
impl work::Host for Console {
    fn stopped(&self) -> bool { false }
    fn wait(&self, secs: u64) { std::thread::sleep(std::time::Duration::from_secs(secs)); }
    fn busy(&self, _: bool) {}
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let r = match args.first().map(String::as_str) {
        Some("run") => start(&Console),
        #[cfg(windows)]
        Some("service") => win::service(),
        #[cfg(windows)]
        Some("install") => win::install(args.get(1).map(String::as_str)),
        #[cfg(windows)]
        Some("uninstall") => win::uninstall(),
        #[cfg(windows)]
        None => { win::menu(); Ok(()) }
        _ => Err("buyruqlar: run | install <kod> | uninstall".into()),
    };
    if let Err(e) = r { eprintln!("XATO: {e}"); std::process::exit(1); }
}
