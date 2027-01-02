//! Yangilanish: portaldagi yangi versiya o'zi o'rnatiladi. Faqat imzolangan va yangiroq fayl qabul qilinadi; yangi versiya portalga ulanolmasa, eskisi qaytadi.
use crate::{log, portal::VERSION};
use ed25519_dalek::{Signature, VerifyingKey};
use sha2::{Digest, Sha256};
use std::{fs, path::{Path, PathBuf}};

/// Ochiq kalit. Yopig'i repozitoriyda ham, portalda ham yo'q: portal buzilsa ham, kompyuterlarga begona dastur o'tmaydi.
const KEY: &str = "c403e45aef95e528299d2bda649e9c84ac5b5351a3445d7ad0955066d234e91d";
const MAGIC: &[u8] = b"VWSIGN1\0";
/// Shuncha marta ishga tushib ham portalga ulanolmagan yangi versiya qaytariladi.
const TRIES: u32 = 3;

fn key() -> VerifyingKey {
    let mut b = [0u8; 32];
    for (i, x) in b.iter_mut().enumerate() { *x = u8::from_str_radix(&KEY[i * 2..i * 2 + 2], 16).expect("kalit"); }
    VerifyingKey::from_bytes(&b).expect("kalit")
}
fn num(v: &str) -> Option<[u32; 3]> { let p: Vec<u32> = v.split('.').map(|x| x.parse().ok()).collect::<Option<_>>()?; p.try_into().ok() }
pub fn newer(a: &str, b: &str) -> bool { matches!((num(a), num(b)), (Some(a), Some(b)) if a > b) }

/// Fayl oxiri: belgi (8), versiya (16), imzo (64). To'g'ri bo'lsa, versiyani qaytaradi.
fn verify(f: &[u8], key: &VerifyingKey) -> Result<String, String> {
    let n = f.len().checked_sub(MAGIC.len() + 16 + 64).ok_or("fayl to‘liq emas")?;
    let (exe, tail) = f.split_at(n);
    if &tail[..8] != MAGIC { return Err("imzo yo‘q".into()); }
    let v = std::str::from_utf8(&tail[8..24]).map_err(|_| "versiya o‘qilmadi")?.trim_end_matches('\0').to_string();
    let hash: String = Sha256::digest(exe).iter().map(|b| format!("{b:02x}")).collect();
    let sig = Signature::from_slice(&tail[24..]).map_err(|_| "imzo noto‘g‘ri")?;
    key.verify_strict(format!("VoiceWorker\n{v}\n{hash}").as_bytes(), &sig).map_err(|_| "imzo noto‘g‘ri")?;
    Ok(v)
}

/// Yonma-yon fayllar: ishlab turgan dasturni Windows o'chirtirmaydi, lekin nomini o'zgartirishga ruxsat beradi.
pub struct Files { exe: PathBuf, old: PathBuf, new: PathBuf, state: PathBuf, skip: PathBuf }
impl Files {
    pub fn at(exe: &Path, data: &Path) -> Self { Self { exe: exe.into(), old: exe.with_extension("eski"), new: exe.with_extension("yangi"), state: data.join("yangilash.txt"), skip: data.join("rad-etilgan.txt") } }
    pub fn here() -> Result<Self, String> { Ok(Self::at(&std::env::current_exe().map_err(|e| e.to_string())?, &log::dir())) }

    /// Shu kompyuterda ishlamagan versiya: qayta olinmaydi.
    pub fn skip(&self) -> Option<String> { fs::read_to_string(&self.skip).ok().map(|s| s.trim().into()) }

    pub fn apply(&self, file: &[u8], want: &str) -> Result<(), String> { self.put(file, want, VERSION, &key()) }
    fn put(&self, file: &[u8], want: &str, mine: &str, key: &VerifyingKey) -> Result<(), String> {
        let v = verify(file, key)?;
        if v != want || !newer(&v, mine) { return Err(format!("versiya mos emas: {v}")); }
        let e = |what: &str| { let w = what.to_string(); move |e: std::io::Error| format!("{w}: {e}") };
        fs::write(&self.new, file).map_err(e("yangi fayl yozilmadi"))?;
        #[cfg(unix)]
        { use std::os::unix::fs::PermissionsExt; fs::set_permissions(&self.new, fs::Permissions::from_mode(0o755)).map_err(e("ruxsat"))?; }
        let _ = fs::remove_file(&self.old);
        fs::write(&self.state, format!("{v} 0")).map_err(e("holat yozilmadi"))?;
        fs::rename(&self.exe, &self.old).map_err(e("eski fayl ko‘chmadi"))?;
        if let Err(x) = fs::rename(&self.new, &self.exe) {
            let _ = fs::rename(&self.old, &self.exe);
            let _ = fs::remove_file(&self.state);
            return Err(format!("yangi fayl joyiga qo‘yilmadi: {x}"));
        }
        Ok(())
    }

    /// Ishga tushishda, hamma narsadan oldin. true: eski versiya qaytarildi, dastur qayta ishga tushishi kerak.
    pub fn boot(&self) -> bool { self.boot_as(VERSION) }
    fn boot_as(&self, mine: &str) -> bool {
        let Ok(s) = fs::read_to_string(&self.state) else { return false };
        let (v, n) = s.trim().split_once(' ').map_or(("", 0), |(v, n)| (v, n.parse().unwrap_or(0)));
        if v != mine { let _ = fs::remove_file(&self.state); return false; }
        if n < TRIES || !self.old.exists() { let _ = fs::write(&self.state, format!("{v} {}", n + 1)); return false; }
        if fs::rename(&self.exe, &self.new).is_err() { return false; }
        if fs::rename(&self.old, &self.exe).is_err() { let _ = fs::rename(&self.new, &self.exe); return false; }
        let _ = fs::write(&self.skip, v);
        let _ = fs::remove_file(&self.state);
        true
    }
    /// Portal javob berdi: yangi versiya ishlayapti, eskisi kerak emas.
    pub fn confirm(&self) { for f in [&self.state, &self.old, &self.new] { let _ = fs::remove_file(f); } }
    /// Qo'lda o'rnatishda oldingi urinishlar izi qolmaydi.
    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn forget(&self) { self.confirm(); let _ = fs::remove_file(&self.skip); }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};
    fn pack(exe: &[u8], v: &str, k: &SigningKey) -> Vec<u8> {
        let hash: String = Sha256::digest(exe).iter().map(|b| format!("{b:02x}")).collect();
        let mut ver = [0u8; 16];
        ver[..v.len()].copy_from_slice(v.as_bytes());
        [exe, MAGIC, &ver, &k.sign(format!("VoiceWorker\n{v}\n{hash}").as_bytes()).to_bytes()].concat()
    }
    #[test]
    fn versions() {
        assert!(newer("0.10.0", "0.9.9") && newer("1.0.0", "0.3.0"));
        for (a, b) in [("0.3.0", "0.3.0"), ("0.2.9", "0.3.0"), ("x", "0.1.0"), ("1.0", "0.1.0")] { assert!(!newer(a, b), "{a} {b}"); }
        key();
    }
    #[test]
    fn swap_and_rollback() {
        let d = std::env::temp_dir().join(format!("vw-upd-{}", std::process::id()));
        fs::create_dir_all(&d).unwrap();
        let (k, f) = (SigningKey::from_bytes(&[7; 32]), Files::at(&d.join("VoiceWorker.exe"), &d));
        let p = k.verifying_key();
        let good = pack(b"yangi", "0.4.0", &k);
        fs::write(&f.exe, "eski").unwrap();
        let mut bad = good.clone(); bad[0] ^= 1;
        let mut ver = good.clone(); ver[5 + 8] = b'9';
        for (x, want) in [(&bad, "0.4.0"), (&ver, "9.4.0"), (&pack(b"yangi", "0.4.0", &SigningKey::from_bytes(&[8; 32])), "0.4.0"), (&pack(b"x", "0.3.0", &k), "0.3.0"), (&good, "0.5.0"), (&b"qisqa".to_vec(), "0.4.0")] { assert!(f.put(x, want, "0.3.0", &p).is_err()); }
        assert_eq!(fs::read(&f.exe).unwrap(), b"eski");
        f.put(&good, "0.4.0", "0.3.0", &p).unwrap();
        assert_eq!(fs::read(&f.exe).unwrap(), good);
        for _ in 0..3 { assert!(!f.boot_as("0.4.0")); }
        assert!(f.boot_as("0.4.0")); // uch marta ulanolmadi
        assert_eq!((fs::read(&f.exe).unwrap(), f.skip().as_deref()), (b"eski".to_vec(), Some("0.4.0")));
        f.put(&good, "0.4.0", "0.3.0", &p).unwrap();
        assert!(!f.boot_as("0.4.0"));
        f.confirm(); // ulandi: endi qaytmaydi
        for _ in 0..5 { assert!(!f.boot_as("0.4.0")); }
        assert!(!f.old.exists() && fs::read(&f.exe).unwrap() == good);
        fs::remove_dir_all(d).unwrap();
    }
}
