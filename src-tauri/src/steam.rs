//! Поиск установленной Dota 2 во всех библиотеках Steam.

use serde::Serialize;
use std::collections::HashSet;
use std::path::PathBuf;

/// Папки, которые игра подключает в зависимости от языка озвучки.
const LANGUAGE_DIRS: [&str; 3] = ["dota_russian", "dota_koreana", "dota_schinese"];

#[derive(Serialize)]
pub struct Detected {
    /// Найденные `*_dir.vpk`; первыми идут архивы из `game/dota`.
    vpks: Vec<PathBuf>,
    /// Куда можно сохранить собранный мод.
    targets: Vec<PathBuf>,
}

fn steam_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    #[cfg(windows)]
    {
        use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
        use winreg::RegKey;

        let keys = [
            (HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Valve\Steam", "InstallPath"),
            (HKEY_CURRENT_USER, r"Software\Valve\Steam", "SteamPath"),
        ];
        for (hive, key, value) in keys {
            let found = RegKey::predef(hive)
                .open_subkey(key)
                .and_then(|k| k.get_value::<String, _>(value));
            if let Ok(path) = found {
                roots.push(PathBuf::from(path.replace('/', "\\")));
            }
        }
        for drive in ["C:", "D:", "E:"] {
            for dir in [r"Program Files (x86)\Steam", r"Program Files\Steam", "Steam", "SteamLibrary"] {
                roots.push(PathBuf::from(format!(r"{drive}\{dir}")));
            }
        }
    }
    #[cfg(not(windows))]
    if let Some(home) = std::env::var_os("HOME") {
        for dir in [".steam/steam", ".local/share/Steam", "Library/Application Support/Steam"] {
            roots.push(std::path::Path::new(&home).join(dir));
        }
    }
    roots
}

/// Достаёт все значения `"path"` из libraryfolders.vdf.
fn vdf_libraries(text: &str) -> Vec<PathBuf> {
    text.lines()
        .filter_map(|line| {
            let mut parts = line.split('"').skip(1);
            (parts.next()? == "path").then_some(())?;
            parts.nth(1).map(|p| PathBuf::from(p.replace(r"\\", r"\")))
        })
        .collect()
}

pub fn detect() -> Detected {
    let mut libraries = Vec::new();
    for root in steam_roots() {
        if let Ok(text) = std::fs::read_to_string(root.join("steamapps").join("libraryfolders.vdf")) {
            libraries.extend(vdf_libraries(&text));
        }
        libraries.push(root);
    }

    let mut seen = HashSet::new();
    let mut result = Detected { vpks: Vec::new(), targets: Vec::new() };
    for library in libraries {
        let game: PathBuf = ["steamapps", "common", "dota 2 beta", "game"]
            .iter()
            .fold(library, |path, part| path.join(part));
        if !game.join("dota").is_dir() || !seen.insert(game.to_string_lossy().to_lowercase()) {
            continue;
        }
        result.add_game(&game);
    }
    result
}

pub fn from_folder(path: PathBuf) -> Result<Detected, String> {
    let mut candidates = vec![path.join("game"), path.clone()];
    if path.ends_with("dota") {
        if let Some(parent) = path.parent() {
            candidates.push(parent.to_owned());
        }
    }
    let game = candidates.into_iter()
        .find(|dir| dir.is_absolute() && dir.join("dota/pak01_dir.vpk").is_file())
        .ok_or("Не найден game/dota/pak01_dir.vpk. Выберите папку dota 2 beta или game.")?;
    let mut result = Detected { vpks: Vec::new(), targets: Vec::new() };
    result.add_game(&game);
    if result.vpks.is_empty() {
        return Err("Не удалось прочитать архивы игры. Проверьте доступ к папке.".into());
    }
    Ok(result)
}

impl Detected {
    fn add_game(&mut self, game: &std::path::Path) {
        for folder in std::iter::once("dota").chain(LANGUAGE_DIRS) {
            let dir = game.join(folder);
            let Ok(entries) = std::fs::read_dir(&dir) else {
                continue;
            };
            let mut found: Vec<PathBuf> = entries
                .flatten()
                .map(|e| e.path())
                .filter(|p| p.to_string_lossy().ends_with("_dir.vpk"))
                .collect();
            found.sort();
            self.vpks.extend(found);
            if folder != "dota" {
                // pak01 в языковой папке принадлежит Valve, берём отдельный слот.
                self.targets.push(dir.join("pak30_dir.vpk"));
            }
        }
        self.targets.push(game.join("dota_mods").join("pak01_dir.vpk"));
    }
}
