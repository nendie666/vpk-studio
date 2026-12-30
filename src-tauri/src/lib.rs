mod pack;
mod preview;
mod steam;
mod vmdl;
mod vpk;
mod vtex;
mod workspace;

use image::{ImageFormat, RgbaImage};
use percent_encoding::percent_decode_str;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, State};
use vpk::Vpk;
use workspace::{Node, ProjectInfo, TextFile, Workspace, DISK_BASE};

/// Сколько совпадений отдаём интерфейсу.
const LIMIT: usize = 500;

#[derive(Default)]
struct AppState(Mutex<Option<Arc<Vpk>>>);

impl AppState {
    fn current(&self) -> Result<Arc<Vpk>, String> {
        let guard = self.0.lock().map_err(|e| e.to_string())?;
        guard.clone().ok_or_else(|| "Архив не открыт".to_string())
    }
}

#[derive(Serialize)]
struct FileRow {
    id: usize,
    path: String,
    size: u64,
    archive: u16,
}

#[derive(Serialize)]
struct SearchResult {
    total: usize,
    files: Vec<FileRow>,
}

#[tauri::command(async)]
fn open_vpk(path: PathBuf, state: State<'_, AppState>) -> Result<usize, String> {
    let vpk = Vpk::open(&path).map_err(|e| e.to_string())?;
    let count = vpk.entries.len();
    *state.0.lock().map_err(|e| e.to_string())? = Some(Arc::new(vpk));
    Ok(count)
}

/// Все слова запроса должны входить в путь файла.
#[tauri::command(async)]
fn search_files(query: String, state: State<'_, AppState>) -> Result<SearchResult, String> {
    let vpk = state.current()?;
    let query = query.to_lowercase().replace('\\', "/");
    let words: Vec<&str> = query.split_whitespace().collect();
    let mut matches = vpk
        .entries
        .iter()
        .enumerate()
        .filter(|(_, e)| words.iter().all(|w| e.search_key.contains(w)));
    let files: Vec<FileRow> = matches
        .by_ref()
        .take(LIMIT)
        .map(|(id, e)| FileRow {
            id,
            path: e.path.clone(),
            size: e.size(),
            archive: e.archive,
        })
        .collect();
    let total = files.len() + matches.count();
    Ok(SearchResult { total, files })
}

#[tauri::command(async)]
fn extract_file(id: usize, dest: PathBuf, state: State<'_, AppState>) -> Result<(), String> {
    let vpk = state.current()?;
    let entry = vpk.entries.get(id).ok_or("Файл не найден")?;
    vpk.extract(entry, &dest).map_err(|e| e.to_string())
}

/// Имя в нижнем регистре и содержимое: из проекта на диске или из открытого VPK.
fn load(id: usize, state: &AppState, ws: &Workspace) -> Result<(String, Vec<u8>), String> {
    if id >= DISK_BASE {
        let path = ws.disk_path(id)?;
        let data = std::fs::read(&path).map_err(|e| e.to_string())?;
        return Ok((path.to_string_lossy().to_lowercase(), data));
    }
    let vpk = state.current()?;
    let entry = vpk.entries.get(id).ok_or("Файл не найден")?;
    let data = vpk.read(entry).map_err(|e| e.to_string())?.to_vec();
    Ok((entry.search_key.to_string(), data))
}

#[tauri::command(async)]
fn preview_file(
    id: usize,
    state: State<'_, AppState>,
    ws: State<'_, Workspace>,
) -> Result<preview::Preview, String> {
    if id >= DISK_BASE {
        return ws.preview(id);
    }
    let vpk = state.current()?;
    let entry = vpk.entries.get(id).ok_or("Файл не найден")?;
    preview::build(&vpk, entry).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn export_png(
    id: usize,
    dest: PathBuf,
    state: State<'_, AppState>,
    ws: State<'_, Workspace>,
) -> Result<(), String> {
    let (_, data) = load(id, &state, &ws)?;
    let png = vtex::parse(&data)?.to_png()?;
    std::fs::write(dest, png).map_err(|e| e.to_string())
}

/// Ширина, высота (u32 LE) и сырые RGBA: без потерь и без JSON.
#[tauri::command(async)]
fn load_rgba(
    id: usize,
    state: State<'_, AppState>,
    ws: State<'_, Workspace>,
) -> Result<Response, String> {
    let (name, data) = load(id, &state, &ws)?;
    let image = if name.ends_with(".vtex_c") {
        vtex::parse(&data)?.to_rgba()?
    } else {
        image::load_from_memory(&data).map_err(|e| e.to_string())?.to_rgba8()
    };
    let mut out = Vec::with_capacity(8 + image.as_raw().len());
    out.extend(image.width().to_le_bytes());
    out.extend(image.height().to_le_bytes());
    out.extend_from_slice(image.as_raw());
    Ok(Response::new(out))
}

/// Заголовки только ASCII, поэтому путь приходит percent-encoded.
fn header(request: &Request<'_>, name: &str) -> Result<String, String> {
    let value = request.headers().get(name).ok_or("в запросе нет заголовка")?;
    let value = value.to_str().map_err(|e| e.to_string())?;
    let decoded = percent_decode_str(value).decode_utf8().map_err(|e| e.to_string())?;
    Ok(decoded.into_owned())
}

fn body_image(request: &Request<'_>) -> Result<RgbaImage, String> {
    let InvokeBody::Raw(rgba) = request.body() else {
        return Err("ожидались байты изображения".into());
    };
    let number = |name: &str| -> Result<u32, String> {
        header(request, name)?.parse::<u32>().map_err(|e| e.to_string())
    };
    RgbaImage::from_raw(number("width")?, number("height")?, rgba.clone())
        .ok_or_else(|| "размер буфера не совпадает с разрешением".to_string())
}

#[tauri::command(async)]
fn save_png(request: Request<'_>) -> Result<(), String> {
    let image = body_image(&request)?;
    image
        .save_with_format(header(&request, "dest")?, ImageFormat::Png)
        .map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn save_as_vtex(
    request: Request<'_>,
    state: State<'_, AppState>,
    ws: State<'_, Workspace>,
) -> Result<(), String> {
    let image = body_image(&request)?;
    let id = header(&request, "id")?.parse::<usize>().map_err(|_| "неверный id")?;
    let (name, data) = load(id, &state, &ws)?;
    let mut flags = 0;
    if name.ends_with(".vtex_c") {
        flags = vtex::parse(&data)?.flags;
    }
    let file = vtex::encode(&image, flags)?;
    std::fs::write(header(&request, "dest")?, file).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn detect_dota_vpk() -> steam::Detected {
    steam::detect()
}

#[tauri::command(async)]
fn create_project(name: String, app: AppHandle, ws: State<'_, Workspace>) -> Result<ProjectInfo, String> {
    let documents = app.path().document_dir().map_err(|e| e.to_string())?;
    let root = workspace::create(&documents, &name)?;
    ws.open(app, root)
}

#[tauri::command(async)]
fn open_project(path: PathBuf, app: AppHandle, ws: State<'_, Workspace>) -> Result<ProjectInfo, String> {
    ws.open(app, path)
}

#[tauri::command(async)]
fn project_tree(ws: State<'_, Workspace>) -> Result<Vec<Node>, String> {
    ws.tree()
}

#[tauri::command(async)]
fn project_file(path: String, ws: State<'_, Workspace>) -> Result<usize, String> {
    ws.register(&path)
}

#[tauri::command(async)]
fn read_text(path: String, ws: State<'_, Workspace>) -> Result<Option<TextFile>, String> {
    ws.read_text(&path)
}

#[tauri::command(async)]
fn write_text(
    path: String,
    text: String,
    original: String,
    crlf: bool,
    ws: State<'_, Workspace>,
) -> Result<(), String> {
    ws.write_text(&path, &text, &original, crlf)
}

#[derive(Serialize)]
struct Added {
    path: String,
    /// Файл уже есть в проекте и не был заменён.
    exists: bool,
}

/// Кладёт файл из VPK в проект по его оригинальному пути.
#[tauri::command(async)]
fn add_to_mod(
    id: usize,
    overwrite: bool,
    state: State<'_, AppState>,
    ws: State<'_, Workspace>,
) -> Result<Added, String> {
    let vpk = state.current()?;
    let entry = vpk.entries.get(id).ok_or("Файл не найден")?;
    let dest = workspace::join_inside(&ws.root()?, &entry.path)?;
    let exists = dest.exists();
    if !exists || overwrite {
        let dir = dest.parent().ok_or("Нет родительской папки")?;
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        vpk.extract(entry, &dest).map_err(|e| e.to_string())?;
    }
    Ok(Added { path: entry.path.clone(), exists: exists && !overwrite })
}

#[derive(Serialize)]
struct PackSummary {
    count: usize,
    size: u64,
}

#[tauri::command(async)]
fn build_mod(dest: PathBuf, ws: State<'_, Workspace>) -> Result<PackSummary, String> {
    let root = ws.root()?;
    let real_root = std::fs::canonicalize(&root).map_err(|e| e.to_string())?;
    let parent = dest.parent().unwrap_or(Path::new("."));
    if std::fs::canonicalize(parent).map_err(|e| e.to_string())?.starts_with(&real_root) {
        return Err("Нельзя собирать архив внутрь самой папки мода".into());
    }
    if !ws.tree()?.iter().any(Node::is_file) {
        return Err("В проекте нет файлов".into());
    }
    let (count, size) = pack::pack(&root, &dest).map_err(|e| e.to_string())?;
    Ok(PackSummary { count, size })
}

/// Модель из проекта. Неизменённую берём из открытого VPK игры, где есть её
/// зависимости; изменённую упаковываем вместе с проектом во временный VPK.
fn project_model(path: &Path, state: &AppState, ws: &Workspace) -> Result<Vec<u8>, String> {
    let root = ws.root()?;
    let rel = path
        .strip_prefix(&root)
        .map_err(|_| "Файл из другого проекта")?
        .to_string_lossy()
        .replace('\\', "/")
        .to_lowercase();
    if let Ok(game) = state.current() {
        if let Some(entry) = game.entries.iter().find(|e| e.search_key == rel) {
            let disk = std::fs::read(path).map_err(|e| e.to_string())?;
            if game.read(entry).map_err(|e| e.to_string())?.to_vec() == disk {
                return vmdl::to_glb(game.path(), &entry.path);
            }
        }
    }
    let tmp = tempfile::tempdir().map_err(|e| e.to_string())?;
    let dest = tmp.path().join("pak01_dir.vpk");
    pack::pack(&root, &dest).map_err(|e| e.to_string())?;
    let packed = Vpk::open(&dest).map_err(|e| e.to_string())?;
    let entry = packed
        .entries
        .iter()
        .find(|e| e.search_key == rel)
        .ok_or("Модель не попала в архив")?;
    vmdl::to_glb(packed.path(), &entry.path)
}

#[tauri::command(async)]
fn model_glb(
    id: usize,
    state: State<'_, AppState>,
    ws: State<'_, Workspace>,
) -> Result<Response, String> {
    if id >= DISK_BASE {
        return project_model(&ws.disk_path(id)?, &state, &ws).map(Response::new);
    }
    let vpk = state.current()?;
    let entry = vpk.entries.get(id).ok_or("Файл не найден")?;
    vmdl::to_glb(vpk.path(), &entry.path).map(Response::new)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::default())
        .manage(Workspace::default())
        .invoke_handler(tauri::generate_handler![
            open_vpk,
            search_files,
            extract_file,
            preview_file,
            export_png,
            load_rgba,
            save_png,
            save_as_vtex,
            detect_dota_vpk,
            model_glb,
            create_project,
            open_project,
            project_tree,
            project_file,
            read_text,
            write_text,
            add_to_mod,
            build_mod
        ])
        .run(tauri::generate_context!());
    if let Err(e) = result {
        eprintln!("не удалось запустить приложение: {e}");
        std::process::exit(1);
    }
}
