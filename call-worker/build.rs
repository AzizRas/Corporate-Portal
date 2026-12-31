use embed_manifest::{embed_manifest, manifest::ExecutionLevel, new_manifest};
fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    // установка службы требует прав администратора: Windows спросит их сама при запуске
    if std::env::var_os("CARGO_CFG_WINDOWS").is_some() {
        embed_manifest(new_manifest("VoiceWorker").requested_execution_level(ExecutionLevel::RequireAdministrator)).expect("manifest");
    }
}
