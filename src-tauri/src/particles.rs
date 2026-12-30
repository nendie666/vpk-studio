use heatel::kv3::{self, Value};
use serde::Serialize;
use std::fmt::Write;

mod binary;
type Result<T> = std::result::Result<T, String>;
const INVALID: &str = "Повреждён заголовок эффекта";
const LIMIT: usize = 16 * 1024 * 1024;

fn word(bytes: &[u8], at: usize) -> Result<usize> {
    Ok(u32::from_le_bytes(bytes.get(at..at + 4).ok_or(INVALID)?.try_into().unwrap()) as usize)
}
fn put(bytes: &mut [u8], at: usize, value: usize) {
    bytes[at..at + 4].copy_from_slice(&(value as u32).to_le_bytes());
}
fn data(bytes: &[u8]) -> Result<(usize, usize, &[u8])> {
    let table = 8 + word(bytes, 8)?;
    let count = word(bytes, 12)?;
    if count > 256 || table + count * 12 > bytes.len() || bytes.len() > LIMIT {
        return Err(INVALID.into());
    }
    for i in 0..count {
        let block = table + 12 * i;
        if &bytes[block..block + 4] == b"DATA" {
            let start = block + 4 + word(bytes, block + 4)?;
            let end = start + word(bytes, block + 8)?;
            if start < table + count * 12 {
                return Err(INVALID.into());
            }
            return Ok((block, start, bytes.get(start..end).ok_or(INVALID)?));
        }
    }
    Err("В эффекте нет блока DATA".into())
}

#[derive(Serialize, Default)]
pub struct Particle {
    crc: u32,
    version: u8,
    editable: bool,
    text: String,
    colors: Vec<Color>,
    emitters: Vec<String>,
    renderers: Vec<String>,
    children: Vec<String>,
    speed: Option<f64>,
    radius: Option<f64>,
    rate: Option<f64>,
    lifetime: Option<f64>,
    count: Option<f64>,
    rotation: Option<f64>,
    spread: Option<f64>,
}
#[derive(Serialize)]
struct Color {
    field: String,
    rgb: [u8; 3],
}

fn channels(key: &str, v: &Value) -> Option<([u8; 3], bool)> {
    let a = v.as_array()?;
    if !(3..=4).contains(&a.len()) || !key.to_ascii_lowercase().contains("color") {
        return None;
    }
    let values = [a[0].as_f64()?, a[1].as_f64()?, a[2].as_f64()?];
    if !values.iter().all(|n| (0.0..=255.).contains(n)) {
        return None;
    }
    let unit =
        a[..3].iter().all(|v| matches!(v, Value::Float(_))) && values.iter().all(|&x| x <= 1.);
    Some((
        values.map(|x| (x * if unit { 255. } else { 1. }).round() as u8),
        unit,
    ))
}

impl Particle {
    pub(crate) fn batch_info(self) -> (u32, usize, Vec<String>) {
        (self.crc, if self.editable { self.colors.len() } else { 0 }, self.children)
    }

    fn field(&mut self, k: &str, v: &Value) {
        if let Some((rgb, _)) = channels(k, v) {
            self.colors.push(Color {
                field: k.to_owned(),
                rgb,
            });
        }
        if k == "m_ChildRef" {
            if let Some(path) = v.as_str() {
                self.children.push(path.to_owned())
            }
        }
        let Some(n) = v
            .as_f64()
            .or_else(|| v.get("m_flLiteralValue")?.as_f64())
            .filter(|x| x.is_finite())
        else {
            return;
        };
        match k {
            "m_flInitialRadius" | "m_fRadiusMax" | "m_flRadiusMax" => self.radius = Some(n),
            "m_flConstantRadius" if self.radius.is_none() => self.radius = Some(n),
            "m_fSpeedMax" | "m_flInitialSpeedMax" | "m_flSpeedMax" | "m_flSpeed" => {
                self.speed = Some(n)
            }
            "m_flEmitRate" => self.rate = Some(n),
            "m_flConstantLifespan" | "m_fLifetimeMax" | "m_flLifetime" | "m_flLifeTime" => {
                self.lifetime = Some(n)
            }
            "m_nParticlesToEmit" | "m_nInitialParticles" => self.count = Some(n),
            "m_flRotationRate" | "m_flDegreesPerSecond" | "m_Rate" => self.rotation = Some(n),
            "m_fRadiusMaxInWorldUnits" | "m_flDistanceMax" | "m_flMaxDistance" => {
                self.spread = Some(n)
            }
            _ => {}
        }
    }

    fn print(&mut self, v: &Value, depth: usize) -> Result<()> {
        if self.text.len() > 4 * 1024 * 1024 || depth > 96 {
            return Err("Слишком большая структура KV3".into());
        }
        match v {
            Value::Object(o) => {
                self.text.push_str("{\n");
                for (key, value) in o.iter() {
                    self.field(key, value);
                    let _ = write!(
                        self.text,
                        "{:width$}{} = ",
                        "",
                        key,
                        width = (depth + 1) * 2
                    );
                    self.print(value, depth + 1)?;
                    self.text.push('\n');
                }
                let _ = write!(self.text, "{:width$}}}", "", width = depth * 2);
            }
            Value::Array(a) => {
                self.text.push('[');
                for (i, item) in a.iter().enumerate() {
                    if i > 0 {
                        self.text.push_str(", ");
                    }
                    self.print(item, depth + 1)?;
                }
                self.text.push(']');
            }
            Value::String(s) => {
                let _ = write!(self.text, "{s:?}");
            }
            Value::Bool(b) => self.text.push_str(if *b { "true" } else { "false" }),
            Value::Blob(b) => {
                let _ = write!(self.text, "<{} байт>", b.len());
            }
            Value::Int(i) => {
                let _ = write!(self.text, "{i}");
            }
            Value::UInt(i) => {
                let _ = write!(self.text, "{i}");
            }
            Value::Float(x) => {
                let _ = write!(self.text, "{x}");
            }
            _ => self.text.push_str("null"),
        }
        Ok(())
    }
}

fn decode(block: &[u8]) -> Result<Value> {
    if block.len() < 64 || word(block, 48)? > LIMIT {
        return Err(INVALID.into());
    }
    kv3::decode(block)
        .map(|d| d.root)
        .map_err(|e| format!("Ошибка KV3: {e}"))
}

pub fn inspect(bytes: &[u8]) -> Result<Particle> {
    let (_, _, block) = data(bytes)?;
    let root = decode(block)?;
    let classes = |key: &str| {
        root.get(key)
            .and_then(Value::as_array)
            .unwrap_or_default()
            .iter()
            .filter_map(|v| Some(v.get("_class")?.as_str()?.to_owned()))
            .collect()
    };
    let mut info = Particle {
        crc: crc32fast::hash(bytes),
        version: block[0],
        editable: (2..=5).contains(&block[0]) && word(block, 56)? == 0,
        emitters: classes("m_Emitters"),
        renderers: classes("m_Renderers"),
        ..Default::default()
    };
    info.print(&root, 0)?;
    Ok(info)
}

pub fn recolor(bytes: &[u8], crc: u32, colors: &[[u8; 3]]) -> Result<Vec<u8>> {
    if crc32fast::hash(bytes) != crc {
        return Err("Эффект изменился на диске. Откройте его заново.".into());
    }
    let (row, start, block) = data(bytes)?;
    if colors.is_empty() || word(bytes, 0)? != bytes.len() {
        return Err(INVALID.into());
    }
    let root = decode(block)?;
    let updated = binary::rewrite(block, &root, colors)?;
    let check = decode(&updated)?;
    let mut requested = colors.iter();
    if !matches_edit(&root, &check, "", &mut requested) || requested.next().is_some() {
        return Err("Не удалось проверить результат перекраски. Файл не изменён.".into());
    }
    // Preserve alignment and relative offsets for any resource blocks following DATA.
    let end = start + block.len();
    let mut out = bytes[..start].to_vec();
    out.extend_from_slice(&updated);
    if end < bytes.len() {
        let pad = (end % 16 + 16 - out.len() % 16) % 16;
        out.resize(out.len() + pad, 0);
        let table = 8 + word(bytes, 8)?;
        for i in 0..word(bytes, 12)? {
            let at = table + 12 * i + 4;
            let offset = word(bytes, at)?;
            if at + offset >= end {
                let next = offset + out.len() - end;
                put(&mut out, at, next);
            }
        }
        out.extend_from_slice(&bytes[end..]);
    }
    let size = out.len();
    put(&mut out, 0, size);
    put(&mut out, row + 8, updated.len());
    data(&out)?;
    Ok(out)
}

// Compare the entire tree, including alpha and non-colour arrays, before writing.
fn matches_edit(
    a: &Value,
    b: &Value,
    key: &str,
    colors: &mut std::slice::Iter<'_, [u8; 3]>,
) -> bool {
    if let Some((old, unit)) = channels(key, a) {
        let Some(rgb) = colors.next() else {
            return false;
        };
        if *rgb == old {
            return a == b;
        }
        let Some(values) = b.as_array() else {
            return false;
        };
        return values.len() >= 3
            && values[3..] == a.as_array().unwrap()[3..]
            && values.iter().zip(rgb).all(|(v, n)| {
                v.as_f64()
                    .is_some_and(|x| (x * if unit { 255. } else { 1. } - *n as f64).abs() < 0.001)
            });
    }
    match (a, b) {
        (Value::Object(x), Value::Object(y)) => {
            x.len() == y.len()
                && x.iter()
                    .zip(y.iter())
                    .all(|((k, u), (l, v))| k == l && matches_edit(u, v, k, colors))
        }
        (Value::Array(x), Value::Array(y)) => {
            x.len() == y.len() && x.iter().zip(y).all(|(u, v)| matches_edit(u, v, "", colors))
        }
        _ => a == b,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_truncated_resources() {
        for n in 0..128 {
            assert!(inspect(&vec![0; n]).is_err());
        }
    }

    #[test]
    fn game_roundtrip() {
        let Some(path) = std::env::var_os("VPK_STUDIO_TEST_ARCHIVE") else {
            return;
        };
        let vpk = crate::vpk::Vpk::open(std::path::Path::new(&path)).unwrap();
        let mut counts = std::collections::BTreeMap::new();
        let mut total = 0;
        for entry in vpk
            .entries
            .iter()
            .filter(|e| e.path.ends_with(".vpcf_c"))
            .enumerate()
            .filter(|(i, e)| i % 67 == 0 || e.path.contains("requiem"))
            .map(|(_, e)| e)
        {
            let bytes = vpk.read(entry).unwrap();
            let info = inspect(&bytes).unwrap_or_else(|e| panic!("{}: {e}", entry.path));
            total += 1;
            if !info.editable || info.colors.is_empty() {
                continue;
            }
            let palette = vec![[23, 98, 241]; info.colors.len()];
            let out = recolor(&bytes, info.crc, &palette)
                .unwrap_or_else(|e| panic!("{}: {e}", entry.path));
            let next = inspect(&out).unwrap();
            assert!(next.colors.iter().all(|c| c.rgb == palette[0]));
            assert_eq!(next.emitters, info.emitters);
            assert_eq!(next.renderers, info.renderers);
            assert!(recolor(&bytes, info.crc ^ 1, &palette).is_err());
            if !counts.contains_key(&info.version) {
                let tmp = tempfile::tempdir().unwrap();
                let folder = tmp.path().join("mod");
                std::fs::create_dir(&folder).unwrap();
                crate::atomic_replace(&folder.join("effect.vpcf_c"), &out).unwrap();
                let dest = tmp.path().join("test_dir.vpk");
                crate::pack::pack(&folder, &dest).unwrap();
                let packed = crate::vpk::Vpk::open(&dest).unwrap();
                let restored = packed.read(&packed.entries[0]).unwrap();
                assert_eq!(restored, out);
                let mut second = palette.clone();
                second[0] = [234, 0, 125];
                let edited = recolor(&restored, next.crc, &second).unwrap();
                let again = inspect(&edited).unwrap();
                assert_eq!(again.colors[0].rgb, second[0]);
            }
            *counts.entry(info.version).or_insert(0) += 1;
        }
        println!("{total} particle resources, recolored by version {counts:?}");
        assert!(!counts.is_empty());
    }
}
