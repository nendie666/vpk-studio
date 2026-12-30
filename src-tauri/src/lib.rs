mod audio;
mod bundles;
mod pack;
mod particles;
mod preview;
mod steam;
mod vmdl;
mod vpk;
mod vtex;
mod workspace;

use image::{ImageFormat, RgbaImage};
use percent_encoding::percent_decode_str;
use serde::Serialize;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, State};
use vpk::Vpk;
use workspace::{Node, ProjectInfo, TextFile, Workspace, DISK_BASE};

fn archive_arg(args: impl Iterator<Item = std::ffi::OsString>) -> Option<PathBuf> {
    args.skip(1).map(PathBuf::from).find(|path| {
        path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("vpk"))
    })
}

#[tauri::command]
fn startup_vpk() -> Option<PathBuf> {
    archive_arg(std::env::args_os())
}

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
        .filter(|(_, e)| words.iter().all(|w| match *w {
            "type:audio" => [".vsnd_c", ".wav", ".mp3"].iter().any(|ext| e.search_key.ends_with(ext)),
            _ => e.search_key.contains(w),
        }));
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
    Ok(rgba_response(image))
}

fn rgba_response(image: RgbaImage) -> Response {
    let mut out = Vec::with_capacity(8 + image.as_raw().len());
    out.extend(image.width().to_le_bytes());
    out.extend(image.height().to_le_bytes());
    out.extend_from_slice(image.as_raw());
    Response::new(out)
}

// Оригиналы ищем по точному пути в архиве игры, независимо от открытого мода/VPK.
fn original_entry(game: &Path, path: &str, state: &AppState) -> Result<(Arc<Vpk>, usize), String> {
    let vpk = match state.current() {
        Ok(vpk) if vpk.path() == game => vpk,
        _ => Arc::new(Vpk::open(game).map_err(|e| e.to_string())?),
    };
    let key = path.replace('\\', "/").to_lowercase();
    let index = vpk.entries.iter().position(|e| e.search_key == key)
        .ok_or("В ресурсах Dota 2 нет такого файла")?;
    Ok((vpk, index))
}

#[tauri::command(async)]
fn original_rgba(game: PathBuf, path: String, state: State<'_, AppState>) -> Result<Response, String> {
    let (vpk, index) = original_entry(&game, &path, &state)?;
    let data = vpk.read(&vpk.entries[index]).map_err(|e| e.to_string())?;
    Ok(rgba_response(vtex::parse(&data)?.to_rgba()?))
}

#[tauri::command(async)]
fn restore_original(game: PathBuf, path: String, state: State<'_, AppState>, ws: State<'_, Workspace>) -> Result<(), String> {
    let dest = workspace::join_inside(&ws.root()?, &path)?;
    if !dest.is_file() {
        return Err("Файл мода не найден".into());
    }
    let (vpk, index) = original_entry(&game, &path, &state)?;
    vpk.extract(&vpk.entries[index], &dest).map_err(|e| e.to_string())
}

fn mod_file(id: usize, ws: &Workspace) -> Result<PathBuf, String> {
    let root = ws.root()?;
    let path = ws.disk_path(id)?;
    let rel = path.strip_prefix(&root).map_err(|_| "Открыт другой мод")?;
    workspace::join_inside(&root, &rel.to_string_lossy())
}

fn atomic_replace(dest: &Path, data: &[u8]) -> Result<(), String> {
    let mut tmp = tempfile::NamedTempFile::new_in(dest.parent().ok_or("Нет папки")?)
        .map_err(|e| e.to_string())?;
    tmp.write_all(data).map_err(|e| e.to_string())?;
    tmp.as_file().sync_all().map_err(|e| e.to_string())?;
    tmp.persist(dest).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command(async)]
fn load_particle(id: usize, state: State<'_, AppState>, ws: State<'_, Workspace>) -> Result<particles::Particle, String> {
    let (path, bytes) = load(id, &state, &ws)?;
    if !path.ends_with(".vpcf_c") { return Err("Выберите эффект .vpcf_c".into()); }
    particles::inspect(&bytes)
}

#[tauri::command(async)]
fn save_particle(
    id: usize, crc: u32, colors: Vec<[u8; 3]>, overwrite: bool,
    state: State<'_, AppState>, ws: State<'_, Workspace>,
) -> Result<Added, String> {
    let (path, dest, bytes) = if id >= DISK_BASE {
        let dest = mod_file(id, &ws)?;
        let bytes = std::fs::read(&dest).map_err(|e| e.to_string())?;
        (dest.to_string_lossy().into_owned(), dest, bytes)
    } else {
        let archive = state.current()?;
        let entry = archive.entries.get(id).ok_or("Эффект не найден")?;
        let dest = workspace::join_inside(&ws.root()?, &entry.path)?;
        if dest.exists() && !overwrite {
            return Ok(Added { path: entry.path.clone(), exists: true });
        }
        let bytes = archive.read(entry).map_err(|e| e.to_string())?;
        (entry.path.clone(), dest, bytes)
    };
    if !path.to_ascii_lowercase().ends_with(".vpcf_c") { return Err("Требуется файл .vpcf_c".into()); }
    let output = particles::recolor(&bytes, crc, &colors)?;
    std::fs::create_dir_all(dest.parent().ok_or("Нет папки мода")?).map_err(|e| e.to_string())?;
    atomic_replace(&dest, &output)?;
    Ok(Added { path, exists: false })
}

#[tauri::command(async)]
fn load_audio(id: usize, state: State<'_, AppState>, ws: State<'_, Workspace>) -> Result<Response, String> {
    let size = if id >= DISK_BASE {
        mod_file(id, &ws)?.metadata().map_err(|e| e.to_string())?.len()
    } else {
        state.current()?.entries.get(id).ok_or("Звук не найден")?.size()
    };
    if size > audio::MAX_BYTES as u64 {
        return Err("Звук больше 96 МБ".into());
    }
    let (name, data) = load(id, &state, &ws)?;
    audio::playable(&name, data).map(Response::new)
}

#[tauri::command(async)]
fn replace_audio(request: Request<'_>, ws: State<'_, Workspace>) -> Result<(), String> {
    let id = header(&request, "id")?.parse().map_err(|_| "Неверный id")?;
    let channels = header(&request, "channels")?.parse().map_err(|_| "Неверное число каналов")?;
    let InvokeBody::Raw(data) = request.body() else { return Err("Ожидался аудиопоток".into()); };
    let path = mod_file(id, &ws)?;
    let name = path.to_string_lossy().to_lowercase();
    if path.metadata().map_err(|e| e.to_string())?.len() > audio::MAX_BYTES as u64 {
        return Err("Звук больше 96 МБ".into());
    }
    let original = std::fs::read(&path).map_err(|e| e.to_string())?;
    let bytes = audio::encode(&name, &original, data, channels)?;
    atomic_replace(&path, &bytes)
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
    let dest = PathBuf::from(header(&request, "dest")?);
    if id >= DISK_BASE && dest == ws.disk_path(id)? {
        return atomic_replace(&mod_file(id, &ws)?, &file);
    }
    std::fs::write(dest, file).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn detect_dota_vpk() -> steam::Detected {
    steam::detect()
}

#[tauri::command(async)]
fn detect_dota_folder(path: PathBuf) -> Result<steam::Detected, String> {
    steam::from_folder(path)
}

#[tauri::command(async)]
fn create_project_in(base: PathBuf, name: String, app: AppHandle, ws: State<'_, Workspace>) -> Result<ProjectInfo, String> {
    ws.open(app, workspace::create_in(&base, &name)?)
}

#[tauri::command]
fn open_repository() -> Result<(), String> {
    let opener = if cfg!(windows) { "explorer.exe" } else if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    std::process::Command::new(opener)
        .arg("https://github.com")
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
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
    // pack::check_destination создаёт отсутствующую dota_mods и проверяет
    // канонический путь назначения, в том числе запрет на сборку внутрь проекта.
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
            bundles::hero_folders,
            bundles::hero_search,
            bundles::model_textures,
            bundles::apply_bundle,
            startup_vpk,
            original_rgba,
            restore_original,
            load_particle,
            save_particle,
            load_audio,
            replace_audio,
            open_vpk,
            search_files,
            extract_file,
            preview_file,
            export_png,
            load_rgba,
            save_png,
            save_as_vtex,
            detect_dota_vpk,
            detect_dota_folder,
            create_project_in,
            open_repository,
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

#[cfg(test)]
mod tests {
    use super::*;

    // Optional integration check. Never writes to the game directory.
    #[test]
    fn game_resources_round_trip() -> Result<(), Box<dyn std::error::Error>> {
        let Some(game) = std::env::var_os("VPK_STUDIO_TEST_ARCHIVE") else { return Ok(()) };
        let game = PathBuf::from(game);
        let state = AppState(Mutex::new(Some(Arc::new(Vpk::open(&game)?))));
        let read = |path: &str| -> Result<Vec<u8>, String> {
            let (archive, index) = original_entry(&game, path, &state)?;
            archive.read(&archive.entries[index]).map_err(|e| e.to_string())
        };
        let text = read("resource/localization/dota_russian.txt")?;
        assert!(text.len() as u64 <= workspace::TEXT_LIMIT);
        assert!(!text.contains(&0) && std::str::from_utf8(&text).is_ok());
        let icon = read("panorama/images/heroes/npc_dota_hero_axe_png.vtex_c")?;
        let texture = vtex::parse(&icon)?;
        let rgba = texture.to_rgba()?;
        assert_eq!(vtex::parse(&vtex::encode(&rgba, texture.flags)?)?.to_rgba()?, rgba);

        let tmp = tempfile::tempdir()?;
        let source = tmp.path().join("mod");
        std::fs::create_dir(&source)?;
        for path in ["sounds/ui/buttonclick.vsnd_c", "sounds/ui/ping.vsnd_c"] {
            let bytes = read(path)?;
            let playable = audio::playable(path, bytes.clone())?;
            assert!(!playable.is_empty());
            let replacement = audio::encode(path, &bytes, &[0; 8820], 1)?;
            let dest = source.join("click.vsnd_c");
            atomic_replace(&dest, &replacement)?;
            let output = tmp.path().join("friend.vpk");
            pack::pack(&source, &output)?;
            let packed = Vpk::open(&output)?;
            let wav = audio::playable(path, packed.read(&packed.entries[0])?)?;
            assert!(wav.starts_with(b"RIFF") && wav.len() == 8820 + 44);
        }
        Ok(())
    }

    #[test]
    fn finds_windows_vpk_argument() {
        let path = r"C:\Мои моды\pack.VPK";
        assert_eq!(archive_arg(["studio.exe", "--", path].into_iter().map(Into::into)), Some(path.into()));
        assert!(archive_arg(["studio.exe", "x.vpk.txt"].into_iter().map(Into::into)).is_none());
    }
}
