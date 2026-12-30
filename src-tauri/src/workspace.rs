//! Проект мода: папка на диске, дерево, запись файлов, слежение за изменениями.

use crate::{pack, preview, vpk::Vpk};
use notify::{Event, EventKind, RecursiveMode, Watcher};
use serde::Serialize;
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Emitter};

/// Id не меньше этого значения означают файл проекта, а не запись VPK.
pub const DISK_BASE: usize = 1 << 30;
const TREE_LIMIT: usize = 50_000;
// Полная русская локализация Dota 2 превышает 5 МиБ.
pub(crate) const TEXT_LIMIT: u64 = 16 * 1024 * 1024;

struct Project {
    root: PathBuf,
    _watcher: notify::RecommendedWatcher,
}

#[derive(Default)]
pub struct Workspace {
    project: Mutex<Option<Project>>,
    /// Реестр файлов диска, открытых в предпросмотре. Id не переиспользуются.
    opened: Mutex<Vec<PathBuf>>,
}

#[derive(Serialize)]
pub struct ProjectInfo {
    root: String,
    name: String,
}

#[derive(Serialize)]
pub struct Node {
    path: String,
    dir: bool,
    size: u64,
    mtime: u64,
}

impl Node {
    pub fn is_file(&self) -> bool {
        !self.dir
    }
}

#[derive(Serialize)]
pub struct TextFile {
    text: String,
    crlf: bool,
}

fn text_of<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

fn lock<T>(mutex: &Mutex<T>) -> Result<MutexGuard<'_, T>, String> {
    mutex.lock().map_err(text_of)
}

/// Соединяет корень с относительным путём и не даёт выйти за пределы проекта.
pub fn join_inside(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let rel_path = Path::new(rel);
    if rel.is_empty() || !rel_path.components().all(|c| matches!(c, Component::Normal(_))) {
        return Err(format!("Недопустимый путь: {rel}"));
    }
    let full = root.join(rel_path);
    let existing = full
        .ancestors()
        .find(|p| p.symlink_metadata().is_ok())
        .ok_or("Папка проекта недоступна")?;
    let real_root = fs::canonicalize(root).map_err(text_of)?;
    if !fs::canonicalize(existing).map_err(text_of)?.starts_with(real_root) {
        return Err(format!("Путь ведёт за пределы проекта: {rel}"));
    }
    Ok(full)
}

fn check_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    let stem = name.split('.').next().unwrap_or_default().to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.ends_with(|c: char| c.is_ascii_digit()));
    let bad = name.is_empty()
        || name.ends_with('.')
        || name.chars().any(|c| c.is_control() || "<>:\"/\\|?*".contains(c));
    if bad || reserved {
        return Err("Недопустимое имя мода".into());
    }
    Ok(name)
}

pub fn create(documents: &Path, name: &str) -> Result<PathBuf, String> {
    let base = documents.join("VPK Studio Projects");
    fs::create_dir_all(&base).map_err(text_of)?;
    create_in(&base, name)
}

pub fn create_in(base: &Path, name: &str) -> Result<PathBuf, String> {
    let name = check_name(name)?;
    if !base.is_absolute() || !base.is_dir() {
        return Err("Папка проектов недоступна. Выберите другую папку в настройках.".into());
    }
    let root = base.join(name);
    // create_dir атомарно отказывает, если проект уже есть.
    fs::create_dir(&root).map_err(|e| format!("Не удалось создать «{name}»: {e}"))?;
    Ok(root)
}

impl Workspace {
    pub fn open(&self, app: AppHandle, root: PathBuf) -> Result<ProjectInfo, String> {
        if !root.is_dir() {
            return Err(format!("Папка не найдена: {}", root.display()));
        }
        let mut watcher = notify::recommended_watcher(move |event: notify::Result<Event>| {
            // События чтения игнорируем, иначе обход дерева вызывал бы сам себя.
            if matches!(event, Ok(ref e) if !matches!(e.kind, EventKind::Access(_))) {
                // Окно могло уже закрыться: сообщать об этом некому.
                let _ = app.emit("project-changed", ());
            }
        })
        .map_err(text_of)?;
        watcher.watch(&root, RecursiveMode::Recursive).map_err(text_of)?;
        let info = ProjectInfo {
            root: root.to_string_lossy().into_owned(),
            name: root
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| "mod".into()),
        };
        *lock(&self.project)? = Some(Project { root, _watcher: watcher });
        Ok(info)
    }

    pub fn root(&self) -> Result<PathBuf, String> {
        lock(&self.project)?
            .as_ref()
            .map(|p| p.root.clone())
            .ok_or_else(|| "Проект мода не открыт".to_string())
    }

    pub fn register(&self, rel: &str) -> Result<usize, String> {
        let path = join_inside(&self.root()?, rel)?;
        let mut opened = lock(&self.opened)?;
        let index = match opened.iter().position(|p| *p == path) {
            Some(index) => index,
            None => {
                opened.push(path);
                opened.len() - 1
            }
        };
        Ok(DISK_BASE + index)
    }

    pub fn disk_path(&self, id: usize) -> Result<PathBuf, String> {
        id.checked_sub(DISK_BASE)
            .and_then(|i| lock(&self.opened).ok()?.get(i).cloned())
            .ok_or_else(|| "Файл не найден".to_string())
    }

    pub fn tree(&self) -> Result<Vec<Node>, String> {
        let root = self.root()?;
        let mut nodes = Vec::new();
        let mut stack = vec![root.clone()];
        while let Some(dir) = stack.pop() {
            for entry in fs::read_dir(&dir).map_err(text_of)? {
                let entry = entry.map_err(text_of)?;
                // Файл мог исчезнуть между чтением папки и запросом метаданных.
                let Ok(meta) = entry.metadata() else { continue };
                if meta.file_type().is_symlink() {
                    continue;
                }
                let path = entry.path();
                let rel = path.strip_prefix(&root).map_err(text_of)?;
                nodes.push(Node {
                    path: rel.to_string_lossy().replace('\\', "/"),
                    dir: meta.is_dir(),
                    size: meta.len(),
                    mtime: meta
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                        .map_or(0, |d| d.as_millis() as u64),
                });
                if nodes.len() > TREE_LIMIT {
                    return Err(format!("В проекте больше {TREE_LIMIT} файлов и папок"));
                }
                if meta.is_dir() {
                    stack.push(path);
                }
            }
        }
        Ok(nodes)
    }

    /// `None`: файл большой или не текст в UTF-8, редактировать его нельзя.
    pub fn read_text(&self, rel: &str) -> Result<Option<TextFile>, String> {
        let path = join_inside(&self.root()?, rel)?;
        if fs::metadata(&path).map_err(text_of)?.len() > TEXT_LIMIT {
            return Ok(None);
        }
        let Ok(text) = String::from_utf8(fs::read(&path).map_err(text_of)?) else {
            return Ok(None);
        };
        if text.contains('\0') {
            return Ok(None);
        }
        let crlf = text.contains("\r\n");
        Ok(Some(TextFile { text: text.replace("\r\n", "\n"), crlf }))
    }

    /// Атомарная запись. `original` защищает от затирания внешних правок.
    pub fn write_text(&self, rel: &str, text: &str, original: &str, crlf: bool) -> Result<(), String> {
        let path = join_inside(&self.root()?, rel)?;
        let current = fs::read_to_string(&path).map_err(text_of)?;
        if current.replace("\r\n", "\n") != original {
            return Err("Файл изменён на диске. Откройте его заново, прежде чем сохранять".into());
        }
        let dir = path.parent().ok_or("Нет родительской папки")?;
        let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(text_of)?;
        let out = if crlf { text.replace('\n', "\r\n") } else { text.to_string() };
        tmp.write_all(out.as_bytes()).map_err(text_of)?;
        let permissions = fs::metadata(&path).map_err(text_of)?.permissions();
        tmp.as_file().set_permissions(permissions).map_err(text_of)?;
        tmp.as_file().sync_all().map_err(text_of)?;
        tmp.persist(&path).map_err(text_of)?;
        Ok(())
    }

    /// Обычный предпросмотр для файла с диска: кладём его копию во временный VPK.
    pub fn preview(&self, id: usize) -> Result<preview::Preview, String> {
        let path = self.disk_path(id)?;
        let root = self.root()?;
        let rel = path.strip_prefix(&root).map_err(|_| "Файл из другого проекта")?;
        let tmp = tempfile::tempdir().map_err(text_of)?;
        let source = tmp.path().join("src");
        let copy = source.join(rel);
        fs::create_dir_all(copy.parent().ok_or("Нет родительской папки")?).map_err(text_of)?;
        fs::copy(&path, &copy).map_err(text_of)?;
        let dest = tmp.path().join("pak01_dir.vpk");
        pack::pack(&source, &dest).map_err(text_of)?;
        let vpk = Vpk::open(&dest).map_err(text_of)?;
        let entry = vpk.entries.first().ok_or("Файл не попал в архив")?;
        preview::build(&vpk, entry).map_err(text_of)
    }
}
