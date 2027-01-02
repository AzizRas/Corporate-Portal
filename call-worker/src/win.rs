//! Windows: xizmat, uyqu, o'rnatish va o'chirish.
use crate::{log, portal::{Code, Portal, VERSION}, work::Host, CONFIG};
use std::{ffi::{OsStr, OsString}, fs, io, path::PathBuf, process::Command, sync::{atomic::{AtomicBool, AtomicU64, Ordering::SeqCst}, OnceLock}, time::Duration};
use windows_service::{define_windows_service, service::*, service_control_handler::{self, ServiceControlHandlerResult}, service_dispatcher, service_manager::{ServiceManager, ServiceManagerAccess}};
use windows_sys::Win32::{Foundation::HANDLE, System::{Power::*, SystemInformation::*, Threading::*}};

const NAME: &str = "VoiceWorker";
/// Uxlab qolgan kompyuter shu oraliqda uyg'onib, yangi qo'ng'iroqlarni tekshiradi.
const WAKE_MIN: i64 = 30;

pub fn now() -> String {
    // SAFETY: SYSTEMTIME oddiy tuzilma, funksiya uni to'ldiradi
    let t = unsafe { let mut t = std::mem::zeroed(); GetLocalTime(&mut t); t };
    format!("{:04}-{:02}-{:02} {:02}:{:02}:{:02}", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond)
}

/* ---------- xizmat ---------- */
struct Events { stop: isize, wake: isize }
static EV: OnceLock<Events> = OnceLock::new();
fn events() -> &'static Events {
    // SAFETY: nomsiz hodisa va taymer; tutqichlar dastur oxirigacha yashaydi
    EV.get_or_init(|| unsafe { Events { stop: CreateEventW(std::ptr::null(), 1, 0, std::ptr::null()) as isize, wake: CreateWaitableTimerW(std::ptr::null(), 0, std::ptr::null()) as isize } })
}

/// Uyqu boshlangan vaqt (Unix soniyasi), 0 — uyqu yo'q. «Zavershenie raboty» ham Windows 11'da ko'pincha uyqu: tizim xizmatlarni o'chirmaydi.
static SLEEP: AtomicU64 = AtomicU64::new(0);
static WORKING: AtomicBool = AtomicBool::new(false);
fn unix() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(1, |d| d.as_secs()) }
/// Windows uyqudan oldin ikki soniyacha kutadi: shu orada qo'ng'iroq qaytariladi.
fn suspend() {
    SLEEP.store(unix(), SeqCst);
    for _ in 0..75 { if !WORKING.load(SeqCst) { break; } std::thread::sleep(Duration::from_millis(20)); }
}

struct Service;
impl Host for Service {
    // uyqu bekor bo'lib, «uyg'ondim» xabari kelmasa ham, bir daqiqadan keyin ish davom etadi
    fn leaving(&self) -> bool { let t = SLEEP.load(SeqCst); self.stopped() || t > 0 && unix().saturating_sub(t) < 60 }
    fn left(&self) { WORKING.store(false, SeqCst); }
    fn stopped(&self) -> bool { unsafe { WaitForSingleObject(events().stop as HANDLE, 0) == 0 } }
    fn wait(&self, secs: u64) {
        let e = events();
        // Vaqt mutlaq (UTC) beriladi: nisbiy vaqt uyqu paytida to'xtab turadi. Oxirgi belgi: kompyuterni uyqudan uyg'otsin.
        unsafe {
            let mut ft = std::mem::zeroed();
            GetSystemTimeAsFileTime(&mut ft);
            let due = (((ft.dwHighDateTime as i64) << 32) | ft.dwLowDateTime as i64) + WAKE_MIN * 60 * 10_000_000;
            SetWaitableTimer(e.wake as HANDLE, &due, 0, None, std::ptr::null(), 1);
            let h = [e.stop as HANDLE, e.wake as HANDLE];
            WaitForMultipleObjects(2, h.as_ptr(), 0, (secs * 1000) as u32);
        }
    }
    fn busy(&self, on: bool) { WORKING.store(on, SeqCst); unsafe { SetThreadExecutionState(if on { ES_CONTINUOUS | ES_SYSTEM_REQUIRED } else { ES_CONTINUOUS }); } }
}

define_windows_service!(ffi_main, service_main);
pub fn service() -> Result<(), String> { service_dispatcher::start(NAME, ffi_main).map_err(|e| format!("xizmat faqat Windows orqali ishga tushadi: {e}")) }

fn service_main(_: Vec<OsString>) {
    let handler = |c| match c {
        ServiceControl::Stop | ServiceControl::Shutdown => { unsafe { SetEvent(events().stop as HANDLE); } ServiceControlHandlerResult::NoError }
        ServiceControl::PowerEvent(PowerEventParam::Suspend) => { suspend(); ServiceControlHandlerResult::NoError }
        ServiceControl::PowerEvent(PowerEventParam::ResumeAutomatic | PowerEventParam::ResumeSuspend) => { SLEEP.store(0, SeqCst); ServiceControlHandlerResult::NoError }
        ServiceControl::PowerEvent(_) => ServiceControlHandlerResult::NoError,
        ServiceControl::Interrogate => ServiceControlHandlerResult::NoError,
        _ => ServiceControlHandlerResult::NotImplemented,
    };
    let Ok(h) = service_control_handler::register(NAME, handler) else { return };
    let set = |state, accept, code| {
        let _ = h.set_service_status(ServiceStatus { service_type: ServiceType::OWN_PROCESS, current_state: state, controls_accepted: accept, exit_code: ServiceExitCode::Win32(code), checkpoint: 0, wait_hint: Duration::from_secs(10), process_id: None });
    };
    set(ServiceState::Running, ServiceControlAccept::STOP | ServiceControlAccept::SHUTDOWN | ServiceControlAccept::POWER_EVENT, 0);
    // xodimning dasturlari doim ustun turadi
    unsafe { SetPriorityClass(GetCurrentProcess(), BELOW_NORMAL_PRIORITY_CLASS); }
    let r = crate::start(&Service);
    if let Err(e) = &r { log::log(&format!("XATO: {e}")); }
    set(ServiceState::Stopped, ServiceControlAccept::empty(), r.is_err() as u32);
}

/* ---------- o'rnatish ---------- */
fn home() -> PathBuf { PathBuf::from(std::env::var_os("ProgramFiles").unwrap_or("C:\\Program Files".into())).join(NAME) }
fn sys(e: windows_service::Error) -> String { match e { windows_service::Error::Winapi(e) => e.to_string(), e => e.to_string() } }
fn manager() -> Result<ServiceManager, String> { ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT | ServiceManagerAccess::CREATE_SERVICE).map_err(sys) }
fn find(m: &ServiceManager) -> Option<windows_service::service::Service> { m.open_service(NAME, ServiceAccess::ALL_ACCESS).ok() }
fn wait_state(s: &windows_service::service::Service, want: ServiceState) -> bool {
    for _ in 0..60 {
        if s.query_status().is_ok_and(|x| x.current_state == want) { return true; }
        std::thread::sleep(Duration::from_millis(500));
    }
    false
}
fn stop(s: &windows_service::service::Service) -> Result<(), String> {
    if s.query_status().is_ok_and(|x| x.current_state == ServiceState::Stopped) { return Ok(()); }
    let _ = s.stop();
    if wait_state(s, ServiceState::Stopped) { Ok(()) } else { Err("eski dastur to‘xtamadi. Kompyuterni qayta yoqib, yana urinib ko‘ring".into()) }
}
fn quiet(cmd: &str, args: &[&OsStr]) -> bool { Command::new(cmd).args(args).output().is_ok_and(|o| o.status.success()) }

/// code: None bo'lsa, avval kiritilgan kalit qoladi (dasturni yangilash).
pub fn install(code: Option<&str>) -> Result<(), String> {
    let code = match code { Some(c) => Code::parse(c)?, None => crate::read_code()? };
    println!("Portal tekshirilmoqda…");
    let name = Portal::new(code.clone()).check().map_err(|e| e.to_string())?;
    println!("Ulandi: «{name}»");

    let m = manager()?;
    let old = find(&m);
    if let Some(s) = &old { stop(s)?; }
    let (dir, exe) = (home(), home().join("VoiceWorker.exe"));
    let me = std::env::current_exe().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| format!("papka yaratilmadi: {e}"))?;
    if fs::canonicalize(&me).ok() != fs::canonicalize(&exe).ok() { fs::copy(&me, &exe).map_err(|e| format!("dastur nusxalanmadi: {e}"))?; }

    crate::update::Files::at(&exe, &log::dir()).forget();

    // kalitni faqat tizim va administratorlar o'qiydi; huquq fayl yozilishidan oldin cheklanadi
    let data = log::dir();
    fs::create_dir_all(&data).map_err(|e| format!("papka yaratilmadi: {e}"))?;
    if !quiet("icacls", &[data.as_os_str(), "/inheritance:r".as_ref(), "/grant:r".as_ref(), "*S-1-5-18:(OI)(CI)F".as_ref(), "*S-1-5-32-544:(OI)(CI)F".as_ref()]) { return Err("sozlama papkasini himoyalab bo‘lmadi".into()); }
    fs::write(data.join(CONFIG), code.text()).map_err(|e| format!("kalit saqlanmadi: {e}"))?;

    let info = ServiceInfo {
        name: NAME.into(), display_name: "VoiceWorker (qo‘ng‘iroqlarni matnga aylantirish)".into(), service_type: ServiceType::OWN_PROCESS, start_type: ServiceStartType::AutoStart,
        error_control: ServiceErrorControl::Normal, executable_path: exe, launch_arguments: vec!["service".into()], dependencies: vec![], account_name: None, account_password: None,
    };
    let s = match old { Some(s) => { s.change_config(&info).map_err(sys)?; s } None => m.create_service(&info, ServiceAccess::ALL_ACCESS).map_err(sys)? };
    let _ = s.set_description("Portaldan yangi qo‘ng‘iroqlarni oladi va matnga aylantiradi. Audio kompyuterda saqlanmaydi.");
    // o'zi yopilib qolsa, Windows bir daqiqadan keyin qayta ishga tushiradi
    let again = ServiceAction { action_type: ServiceActionType::Restart, delay: Duration::from_secs(60) };
    let _ = s.update_failure_actions(ServiceFailureActions { reset_period: ServiceFailureResetPeriod::After(Duration::from_secs(86_400)), reboot_msg: None, command: None, actions: Some(vec![again.clone(), again.clone(), again]) });
    let _ = s.set_failure_actions_on_non_crash_failures(true);
    // elektr tarmog'ida dasturlarga kompyuterni uyqudan uyg'otishga ruxsat
    let wake = ["/setacvalueindex", "scheme_current", "sub_sleep", "rtcwake", "1"].map(OsStr::new);
    if !(quiet("powercfg", &wake) && quiet("powercfg", &["/setactive", "scheme_current"].map(OsStr::new))) { println!("Eslatma: uyqudan uyg‘otishga ruxsat berilmadi. Uxlagan kompyuter faqat yoqilganda ishlaydi."); }
    s.start::<&str>(&[]).map_err(sys)?;
    std::thread::sleep(Duration::from_secs(3)); // sozlamada xato bo'lsa, xizmat darhol to'xtaydi
    if !wait_state(&s, ServiceState::Running) { return Err(format!("dastur ishga tushmadi. Sababi: {}", data.join("jurnal.txt").display())); }
    println!("\nTAYYOR. Dastur orqa fonda ishlayapti, kompyuter yonganda o‘zi ishga tushadi.\nBu oynani yopsangiz bo‘ladi, holati portal sahifasida ko‘rinadi.");
    Ok(())
}

pub fn uninstall() -> Result<(), String> {
    if let Some(s) = find(&manager()?) { stop(&s)?; s.delete().map_err(sys)?; }
    let _ = fs::remove_dir_all(log::dir());
    if home().exists() && fs::remove_dir_all(home()).is_err() { println!("{} papkasini qo‘lda o‘chiring.", home().display()); }
    println!("Dastur o‘chirildi. Portal sahifasida ham kompyuterni «Uzish»ni unutmang.");
    Ok(())
}

fn ask(q: &str) -> String { println!("{q}"); let mut s = String::new(); let _ = io::stdin().read_line(&mut s); s.trim().into() }

pub fn menu() {
    println!("VoiceWorker {VERSION}: qo‘ng‘iroqlarni matnga aylantirish\n");
    let r = if crate::read_code().is_ok() {
        match ask("Dastur o‘rnatilgan. Nima qilamiz?\n  1  Yangilash yoki qayta ishga tushirish\n  2  Boshqa kalit kiritish\n  3  O‘chirib tashlash\n\nRaqamni yozib, Enter bosing:").as_str() {
            "1" => install(None),
            "2" => install(Some(&ask("\nPortaldagi yangi kodni qo‘ying (sichqonchaning o‘ng tugmasi) va Enter bosing:"))),
            "3" => uninstall(),
            _ => Err("bunday buyruq yo‘q".into()),
        }
    } else { install(Some(&ask("Portalda: Boshqaruv, Tizim, «Qo‘ng‘iroq kompyuterlari», «Kompyuter qo‘shish».\nChiqqan kodni shu yerga qo‘ying (sichqonchaning o‘ng tugmasi) va Enter bosing:"))) };
    if let Err(e) = r { println!("\nXATO: {e}"); }
    ask("\nYopish uchun Enter bosing");
}
