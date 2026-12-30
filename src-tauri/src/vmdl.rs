//! `.vmdl_c` → бинарный glTF через крейт heatel (KV3, meshopt, внешние меши, LOD0).

use heatel::export::{export_model, ModelOptions};
use heatel::{DirSource, Vpk};
use std::path::Path;

/// `dir_vpk` — открытый `*_dir.vpk`, `model` — путь модели внутри него.
/// Координаты на выходе в системе glTF: ось Y вверх, метры.
pub fn to_glb(dir_vpk: &Path, model: &str) -> Result<Vec<u8>, String> {
    let folder = dir_vpk.parent().ok_or("неверный путь архива")?;
    let file = dir_vpk
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("неверное имя архива")?;
    let source = DirSource::new(folder.to_path_buf());
    let pak = Vpk::open(&source, file).map_err(|e| e.to_string())?;
    // Текстуры не выгружаем: вьюпорт показывает только геометрию.
    let image_name = |vtex: &str| format!("{}.png", vtex.rsplit('/').next().unwrap_or(vtex));
    let options = ModelOptions::new(&image_name);
    let exported =
        export_model(&source, &[&pak], model, &options).map_err(|e| e.to_string())?;
    Ok(exported.glb)
}
