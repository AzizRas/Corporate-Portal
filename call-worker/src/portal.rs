//! Portal bilan aloqa: faqat chiquvchi HTTPS so'rovlar, kalit Authorization sarlavhasida.
use serde_json::{json, Value};
use std::{io::Read, time::Duration};
use ureq::Agent;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
/// Yozuvning eng katta hajmi: 16 kbit/s da bir necha soatlik suhbatdan ham katta.
const MAX_AUDIO: u64 = 200 * 1024 * 1024;

#[derive(Debug, PartialEq)]
pub enum Fail {
    /// Internet yoki portal javob bermayapti: keyinroq qaytariladi
    Net(String),
    /// Kalit qabul qilinmadi (sahifada uzilgan)
    Key,
    /// Portal so'rovni rad etdi: takrorlash foydasiz
    Refused(String),
}
impl std::fmt::Display for Fail {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        match self {
            Fail::Net(e) => write!(f, "portal bilan aloqa yo‘q: {e}"),
            Fail::Key => write!(f, "portal kalitni qabul qilmadi. Sahifada kompyuterni qaytadan qo‘shing"),
            Fail::Refused(e) => write!(f, "portal so‘rovni rad etdi: {e}"),
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Code { pub url: String, pub key: String }
impl Code {
    /// Portal sahifasi beradigan kod: https://manzil#vw_kalit
    pub fn parse(s: &str) -> Result<Self, String> {
        let (url, key) = s.trim().split_once('#').ok_or("kod to‘liq emas: uni portal sahifasidan to‘liq nusxalang")?;
        let url = url.trim_end_matches('/');
        let local = ["http://localhost:", "http://127.0.0.1:"].iter().any(|p| url.starts_with(p));
        if !(url.starts_with("https://") && url.len() > 8 || local) || url.contains(char::is_whitespace) { return Err("kodda portal manzili noto‘g‘ri".into()); }
        if key.len() != 46 || !key.starts_with("vw_") || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') { return Err("kod to‘liq emas: uni portal sahifasidan to‘liq nusxalang".into()); }
        Ok(Self { url: url.into(), key: key.into() })
    }
    pub fn text(&self) -> String { format!("{}#{}", self.url, self.key) }
}

pub struct Job { pub lease: String, pub audio: String, pub talk: u64 }
pub enum Next { Job(Job), Idle(u64), Update(String) }
/// Signal va ishni qaytarish uzoq kutilmaydi: kompyuter o'chayotgan bo'lishi mumkin.
const QUICK: Duration = Duration::from_secs(4);

pub struct Portal { agent: Agent, code: Code }

impl Portal {
    pub fn new(code: Code) -> Self {
        let c = Agent::config_builder().http_status_as_error(false).user_agent("VoiceWorker").timeout_connect(Some(Duration::from_secs(20))).timeout_global(Some(Duration::from_secs(180)));
        #[cfg(windows)]
        let c = c.tls_config(ureq::tls::TlsConfig::builder().provider(ureq::tls::TlsProvider::NativeTls).root_certs(ureq::tls::RootCerts::PlatformVerifier).build());
        Self { agent: c.build().new_agent(), code }
    }

    fn post(&self, path: &str, body: Value) -> Result<Value, Fail> { self.send(path, body, Duration::from_secs(180)) }
    fn send(&self, path: &str, body: Value, limit: Duration) -> Result<Value, Fail> {
        let net = |e: ureq::Error| Fail::Net(e.to_string());
        let mut r = self.agent.post(format!("{}/api/call-worker/{path}", self.code.url)).header("authorization", format!("Bearer {}", self.code.key))
            .header("content-type", "application/json").config().timeout_global(Some(limit)).build().send(body.to_string()).map_err(net)?;
        let status = r.status().as_u16();
        let text = r.body_mut().read_to_string().map_err(net)?;
        match status {
            200 => serde_json::from_str(&text).map_err(|_| Fail::Net("javob tushunarsiz".into())),
            401 => Err(Fail::Key),
            400 | 409 | 413 => Err(Fail::Refused(serde_json::from_str::<Value>(&text).ok().and_then(|v| v["error"].as_str().map(String::from)).unwrap_or(status.to_string()))),
            s => Err(Fail::Net(format!("javob {s}"))), // 404 ham: portal yangilanayotgan bo'lishi mumkin
        }
    }

    #[cfg_attr(not(windows), allow(dead_code))]
    /// Kalitni tekshiradi; kompyuterning portaldagi nomini qaytaradi.
    pub fn check(&self) -> Result<String, Fail> { Ok(self.post("heartbeat", json!({ "version": VERSION }))?["name"].as_str().unwrap_or("").into()) }

    /// skip: bu kompyuterda o'rnatilmagan versiya, portal uni qayta taklif qilmaydi.
    pub fn claim(&self, skip: Option<&str>) -> Result<Next, Fail> {
        // beat: ish paytida signal yuboramiz, portal uzoq kutmasin
        let r = self.post("claim", json!({ "version": VERSION, "beat": true, "skip": skip }))?;
        if let Some(v) = r["update"].as_str() { return Ok(Next::Update(v.into())); }
        let j = &r["job"];
        match (j["lease"].as_str(), j["audio"].as_str()) {
            (Some(l), Some(a)) => Ok(Next::Job(Job { lease: l.into(), audio: a.into(), talk: j["talk"].as_u64().unwrap_or(0) })),
            _ => Ok(Next::Idle(r["wait"].as_u64().unwrap_or(60).clamp(10, 600))),
        }
    }

    /// Yozuv ATSdan to'g'ridan-to'g'ri olinadi: portal kaliti u yerga yuborilmaydi.
    pub fn audio(&self, url: &str) -> Result<Vec<u8>, String> {
        if !url.starts_with("https://") && !url.starts_with("http://127.0.0.1:") { return Err("yozuv havolasi noto‘g‘ri".into()); }
        let mut r = self.agent.get(url).call().map_err(|e| format!("yozuv yuklanmadi: {}", kind(&e)))?;
        if r.status().as_u16() != 200 { return Err(format!("yozuv yuklanmadi: javob {}", r.status().as_u16())); }
        let b = r.body_mut().with_config().limit(MAX_AUDIO).read_to_vec().map_err(|e| format!("yozuv yuklanmadi: {}", kind(&e)))?;
        if b.len() < 200 { return Err("yozuv bo‘sh".into()); }
        Ok(b)
    }

    /// «Ishlayapman»: Refused bo'lsa, qo'ng'iroq boshqa kompyuterga o'tgan.
    pub fn beat(&self, lease: &str) -> Result<(), Fail> { self.send("heartbeat", json!({ "version": VERSION, "lease": lease }), QUICK).map(|_| ()) }
    /// Kompyuter o'chyapti yoki uxlayapti: qo'ng'iroq darhol boshqasiga.
    pub fn release(&self, lease: &str) -> Result<(), Fail> { self.send("release", json!({ "lease": lease }), QUICK).map(|_| ()) }

    pub fn update(&self, stop: &dyn Fn() -> bool) -> Result<Vec<u8>, String> {
        let mut r = self.agent.get(format!("{}/api/call-worker/update", self.code.url)).header("authorization", format!("Bearer {}", self.code.key))
            .config().timeout_global(Some(Duration::from_secs(1800))).build().call().map_err(|e| kind(&e).to_string())?;
        if r.status().as_u16() != 200 { return Err(format!("javob {}", r.status().as_u16())); }
        let (mut rd, mut out, mut buf) = (r.body_mut().with_config().limit(MAX_AUDIO * 2).reader(), Vec::new(), vec![0u8; 1 << 16]);
        loop {
            if stop() { return Err("to‘xtatildi".into()); }
            match rd.read(&mut buf) { Ok(0) => return Ok(out), Ok(n) => out.extend_from_slice(&buf[..n]), Err(_) => return Err("aloqa uzildi".into()) }
        }
    }

    pub fn complete(&self, body: &Value) -> Result<(), Fail> { self.post("complete", body.clone()).map(|_| ()) }
    pub fn failed(&self, lease: &str, error: &str) -> Result<(), Fail> { self.post("failed", json!({ "lease": lease, "error": error })).map(|_| ()) }
}

/// Xato turi, havolasiz: u jurnalga va portalga tushadi.
fn kind(e: &ureq::Error) -> &'static str { match e { ureq::Error::Timeout(_) => "vaqt tugadi", ureq::Error::BodyExceedsLimit(_) => "juda katta", _ => "aloqa uzildi" } }

#[cfg(test)]
mod tests {
    use super::Code;
    #[test]
    fn code() {
        let k = format!("vw_{}", "a".repeat(43));
        let c = Code::parse(&format!(" https://portal.example/#{k}\r\n")).unwrap();
        assert_eq!((c.url.as_str(), c.key.as_str()), ("https://portal.example", k.as_str()));
        assert_eq!(Code::parse(&c.text()).unwrap(), c);
        for bad in ["", &k, &format!("http://portal.example#{k}"), "https://portal.example#vw_qisqa", &format!("https://#{k}"), &format!("https://a b#{k}")] { assert!(Code::parse(bad).is_err(), "{bad}"); }
    }
}
