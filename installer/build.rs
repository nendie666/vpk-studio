use flate2::{write::GzEncoder, Compression};
use std::{env, fs::File, io, path::PathBuf};

const APP: &str = "../src-tauri/target/release/vpk-studio.exe";
const ICON: &str = "../src-tauri/icons/icon.ico";

fn main() -> io::Result<()> {
    println!("cargo:rerun-if-changed={APP}");
    println!("cargo:rerun-if-changed={ICON}");
    let mut source = File::open(APP).expect("Сначала соберите релиз VPK Studio в src-tauri");
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("studio.exe.gz");
    let mut gzip = GzEncoder::new(File::create(out)?, Compression::best());
    let length = io::copy(&mut source, &mut gzip)?;
    gzip.finish()?;
    println!("cargo:rustc-env=STUDIO_LENGTH={length}");

    tauri_winres::WindowsResource::new()
        .set_icon(ICON)
        .set("FileDescription", "VPK Studio Installer")
        .set("ProductName", "VPK Studio Installer")
        .set("OriginalFilename", "VPK Studio_2.0.0_Setup.exe")
        .set_manifest(
            r#"<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
          <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges>
            <requestedExecutionLevel level="asInvoker" uiAccess="false"/>
          </requestedPrivileges></security></trustInfo>
        </assembly>"#,
        )
        .compile()
}
