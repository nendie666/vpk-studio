//! Что показать в панели предпросмотра для конкретной записи VPK.

use crate::vpk::{Entry, Vpk, VpkError};
use crate::vtex;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;

const TEXT_LIMIT: u64 = 512 * 1024;
const DATA_LIMIT: u64 = 128 * 1024 * 1024;
const TEXT_EXTS: &[&str] = &[
    "txt", "vdf", "kv", "kv3", "cfg", "json", "xml", "lua", "css", "js", "res", "gi", "ini",
];

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum Body {
    Text { text: String },
    Image { url: String },
    Texture { url: Option<String>, info: String, note: Option<String> },
    Binary { note: Option<String> },
    /// Геометрию интерфейс запрашивает отдельно командой `model_glb`.
    Model,
}

#[derive(Serialize)]
pub struct Preview {
    crc: u32,
    #[serde(flatten)]
    body: Body,
}

fn data_url(mime: &str, data: &[u8]) -> String {
    format!("data:{mime};base64,{}", STANDARD.encode(data))
}

fn texture(data: &[u8]) -> Body {
    let (info, png) = match vtex::parse(data) {
        Ok(t) => (t.describe(), t.to_png()),
        Err(e) => (String::new(), Err(e)),
    };
    let (url, note) = match png {
        Ok(png) => (Some(data_url("image/png", &png)), None),
        Err(e) => (None, Some(e)),
    };
    Body::Texture { url, info, note }
}

/// Нулевой байт или неверный UTF-8 у незнакомого расширения означают бинарный файл.
fn text(mut data: Vec<u8>, ext: &str) -> Body {
    if data.starts_with(&[0xef, 0xbb, 0xbf]) {
        data.drain(..3);
    }
    if !data.contains(&0) {
        match String::from_utf8(data) {
            Ok(text) => return Body::Text { text },
            Err(e) if TEXT_EXTS.contains(&ext) => {
                let text = String::from_utf8_lossy(e.as_bytes()).into_owned();
                return Body::Text { text };
            }
            Err(_) => {}
        }
    }
    Body::Binary { note: None }
}

pub fn build(vpk: &Vpk, entry: &Entry) -> Result<Preview, VpkError> {
    let ext = entry.search_key.rsplit('.').next().unwrap_or_default();
    let size = entry.size();
    let mime = match ext {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "svg" => Some("image/svg+xml"),
        _ => None,
    };
    let compiled = ext.ends_with("_c");

    let body = if ext == "vmdl_c" {
        Body::Model
    } else if ext == "vtex_c" && size <= DATA_LIMIT {
        texture(&vpk.read(entry)?)
    } else if let Some(mime) = mime.filter(|_| size <= DATA_LIMIT) {
        Body::Image { url: data_url(mime, &vpk.read(entry)?) }
    } else if !compiled && (size <= TEXT_LIMIT || (ext == "txt" && size <= crate::workspace::TEXT_LIMIT)) {
        text(vpk.read(entry)?, ext)
    } else {
        let note = (!compiled).then(|| "Файл слишком большой для предпросмотра".to_string());
        Body::Binary { note }
    };
    Ok(Preview { crc: entry.crc, body })
}
