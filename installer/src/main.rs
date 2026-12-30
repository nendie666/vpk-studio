use flate2::read::GzDecoder;
use std::{
    env, fs,
    io::{self, Read, Write},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, ExitCode},
    ptr,
};
use windows_sys::Win32::{
    System::Console::{
        GetConsoleMode, GetStdHandle, SetConsoleMode, ENABLE_VIRTUAL_TERMINAL_PROCESSING,
        STD_OUTPUT_HANDLE,
    },
    UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST},
};
use winreg::{enums::HKEY_CURRENT_USER, RegKey};

const ARCHIVE: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/studio.exe.gz"));
const VERSION: &str = env!("CARGO_PKG_VERSION");
const APP: &str = "vpk-studio.exe";
const PRISM: [&str; 4] = ["66;133;244", "234;67;53", "251;188;5", "52;168;83"];

struct Console(bool);

impl Console {
    fn new() -> Self {
        let mut mode = 0;
        // A redirected stream or an older console gets plain text.
        let color = unsafe {
            let handle = GetStdHandle(STD_OUTPUT_HANDLE);
            GetConsoleMode(handle, &mut mode) != 0
                && SetConsoleMode(handle, mode | ENABLE_VIRTUAL_TERMINAL_PROCESSING) != 0
        };
        Self(color)
    }

    fn paint(&self, index: usize, text: &str) -> String {
        if self.0 {
            format!("\x1b[1;38;2;{}m{}\x1b[0m", PRISM[index], text)
        } else {
            text.to_owned()
        }
    }

    fn banner(&self) {
        println!();
        for (i, row) in ["██      ██", " ██    ██ ", "  ██  ██  ", "   ████   "]
            .iter()
            .enumerate()
        {
            let label = match i {
                1 => format!(
                    "{}{}{} {}",
                    self.paint(0, "V"),
                    self.paint(1, "P"),
                    self.paint(2, "K"),
                    self.paint(3, "Studio")
                ),
                2 => format!("Установка для текущего пользователя  ·  {VERSION}"),
                _ => String::new(),
            };
            println!("  {}    {label}", self.paint(i, row));
        }
        println!();
    }

    fn progress(&self, done: u64, total: u64) -> io::Result<()> {
        let filled = (done * 32 / total).min(32) as usize;
        print!("\r  [");
        for i in 0..4 {
            let n = filled.saturating_sub(i * 8).min(8);
            print!("{}{}", self.paint(i, &"█".repeat(n)), "·".repeat(8 - n));
        }
        print!("] {:3}%", done * 100 / total);
        io::stdout().flush()
    }
}

fn prompt(message: &str) -> io::Result<String> {
    print!("  {message} ");
    io::stdout().flush()?;
    let mut line = String::new();
    if io::stdin().read_line(&mut line)? == 0 {
        return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "Ввод прерван"));
    }
    Ok(line.trim().to_owned())
}

fn yes(message: &str) -> bool {
    let Ok(answer) = prompt(message) else {
        return false;
    };
    matches!(answer.to_lowercase().as_str(), "да" | "д" | "y" | "yes")
}

fn install_dir() -> io::Result<PathBuf> {
    let default = env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .ok_or_else(|| io::Error::other("Не найдена папка LOCALAPPDATA"))?
        .join("VPK Studio");
    println!("  Папка установки по умолчанию\n  {}\n", default.display());
    let answer = prompt("Введите полный путь или нажмите Enter →")?;
    let path = if answer.is_empty() {
        default
    } else {
        PathBuf::from(answer.trim_matches('"'))
    };
    if !path.is_absolute() {
        return Err(io::Error::other(
            "Укажите полный путь, например D:\\VPK Studio",
        ));
    }
    std::path::absolute(path)
}

fn extract(
    dest: &Path,
    replace: bool,
    mut progress: impl FnMut(u64, u64) -> io::Result<()>,
) -> io::Result<()> {
    let total: u64 = env!("STUDIO_LENGTH").parse().unwrap();
    let mut tmp = tempfile::NamedTempFile::new_in(dest.parent().unwrap())?;
    let mut archive = GzDecoder::new(ARCHIVE);
    let mut buffer = vec![0; 256 * 1024];
    let mut done = 0;
    progress(0, total)?;
    loop {
        let n = archive.read(&mut buffer)?;
        if n == 0 {
            break;
        } // GzDecoder also verifies the CRC at EOF.
        tmp.write_all(&buffer[..n])?;
        done += n as u64;
        if done < total {
            progress(done, total)?;
        }
    }
    if done != total {
        return Err(io::Error::other("Неверный размер распакованного файла"));
    }
    tmp.as_file().sync_all()?;
    if replace {
        tmp.persist(dest)?;
    } else {
        tmp.persist_noclobber(dest)?;
    }
    progress(total, total)
}

fn associate(exe: &Path) -> io::Result<()> {
    let classes = RegKey::predef(HKEY_CURRENT_USER)
        .create_subkey(r"Software\Classes")?
        .0;
    let command = format!(r#""{}" "%1""#, exe.display());
    let icon = format!(r#""{}",0"#, exe.display());
    let prog_id = "VPKStudio.Archive";
    for key in [prog_id, r"Applications\vpk-studio.exe"] {
        let entry = classes.create_subkey(key)?.0;
        entry.set_value("FriendlyAppName", &"VPK Studio")?;
        entry.create_subkey("DefaultIcon")?.0.set_value("", &icon)?;
        entry
            .create_subkey(r"shell\open\command")?
            .0
            .set_value("", &command)?;
        if key == prog_id {
            entry.set_value("", &"Архив Valve Pak")?;
            entry
                .create_subkey("Application")?
                .0
                .set_value("ApplicationName", &"VPK Studio")?;
        } else {
            entry
                .create_subkey("SupportedTypes")?
                .0
                .set_value(".vpk", &"")?;
        }
    }
    // Add a handler without taking over the user's default application.
    classes
        .create_subkey(r".vpk\OpenWithProgids")?
        .0
        .set_value(prog_id, &"")?;
    unsafe {
        SHChangeNotify(
            SHCNE_ASSOCCHANGED as i32,
            SHCNF_IDLIST,
            ptr::null(),
            ptr::null(),
        );
    }
    Ok(())
}

fn shortcuts(exe: &Path) -> io::Result<()> {
    // Pass the path as data, never interpolate user input into PowerShell code.
    let script = r#"
        $ErrorActionPreference = 'Stop'
        [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
        $shell = New-Object -ComObject WScript.Shell
        foreach ($name in 'DesktopDirectory', 'Programs') {
            $dir = [Environment]::GetFolderPath($name)
            if (!$dir) { throw "Missing folder: $name" }
            $link = $shell.CreateShortcut((Join-Path $dir 'VPK Studio.lnk'))
            $link.TargetPath = $env:VPK_STUDIO_TARGET
            $link.Arguments = ''
            $link.WorkingDirectory = [IO.Path]::GetDirectoryName($env:VPK_STUDIO_TARGET)
            $link.IconLocation = $env:VPK_STUDIO_TARGET + ',0'
            $link.Description = 'VPK Studio'
            $link.Save()
        }
    "#;
    let root =
        env::var_os("SystemRoot").ok_or_else(|| io::Error::other("Не найдена папка Windows"))?;
    let output =
        Command::new(PathBuf::from(root).join(r"System32\WindowsPowerShell\v1.0\powershell.exe"))
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .env("VPK_STUDIO_TARGET", exe)
            .creation_flags(0x08000000) // CREATE_NO_WINDOW
            .output()?;
    if !output.status.success() {
        return Err(io::Error::other(
            String::from_utf8_lossy(&output.stderr).trim().to_owned(),
        ));
    }
    Ok(())
}

fn run(ui: &Console) -> io::Result<()> {
    ui.banner();
    let dir = install_dir()?;
    let dest = dir.join(APP);
    let replace = dest.try_exists()?;
    if replace && !yes("vpk-studio.exe уже существует. Заменить его? [д/Н]")
    {
        println!("  Установка отменена.");
        return Ok(());
    }
    fs::create_dir_all(&dir)?;
    println!("\n  Распаковываю VPK Studio…");
    extract(&dest, replace, |n, total| ui.progress(n, total)).map_err(|e| {
        io::Error::other(format!(
            "Не удалось записать файл. Проверьте путь и закройте VPK Studio, если она открыта. {e}"
        ))
    })?;
    println!("\n  {}  {}", ui.paint(3, "Готово"), dest.display());

    let association = associate(&dest);
    let links = shortcuts(&dest);
    let mut failed = false;
    for (name, result) in [
        ("Открыть .vpk с помощью VPK Studio", association),
        ("Ярлыки на рабочем столе и в меню «Пуск»", links),
    ] {
        match result {
            Ok(()) => println!("  {}  {name}", ui.paint(3, "✓")),
            Err(e) => {
                failed = true;
                println!("  {}  {name} — {e}", ui.paint(2, "!"));
            }
        }
    }
    if failed {
        return Err(io::Error::other(
            "Программа распакована, но не все компоненты настроены.",
        ));
    }
    println!("\n  {}", ui.paint(3, "Установка завершена!"));
    if yes("Запустить VPK Studio сейчас? [д/Н]") {
        Command::new(dest).current_dir(dir).spawn()?;
    }
    Ok(())
}

fn main() -> ExitCode {
    let ui = Console::new();
    if let Err(e) = run(&ui) {
        eprintln!("\n  Ошибка: {e}");
        let _ = prompt("Нажмите Enter, чтобы выйти.");
        return ExitCode::FAILURE;
    }
    ExitCode::SUCCESS
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_exe_round_trip() -> io::Result<()> {
        let temp = tempfile::tempdir()?;
        let dir = temp.path().join("Мои программы & VPK Studio");
        fs::create_dir(&dir)?;
        let dest = dir.join(APP);
        let mut last = 0;
        extract(&dest, false, |n, total| {
            assert!(n >= last && n <= total);
            last = n;
            Ok(())
        })?;
        let original = fs::read("../src-tauri/target/release/vpk-studio.exe")?;
        assert_eq!(last, original.len() as u64);
        assert!(fs::read(&dest)? == original);
        fs::write(&dest, b"old")?;
        assert!(extract(&dest, false, |_, _| Ok(())).is_err());
        assert_eq!(fs::read(&dest)?, b"old");
        extract(&dest, true, |_, _| Ok(()))?;
        assert!(fs::read(&dest)? == original);
        Ok(())
    }
}
