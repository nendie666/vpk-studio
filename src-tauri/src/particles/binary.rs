//! KV3 v2–v5 stores numeric values in separate width-aligned streams.
//! Walk the original type tags alongside heatel's decoded tree. Copy unrelated
//! values and flags verbatim. Inline zero/one tags can grow into real values.
use super::{channels, put, word, Result, Value, INVALID, LIMIT};
use std::io::Read;

#[derive(Default)]
struct Lane {
    src: Vec<u8>,
    pos: usize,
    out: Vec<u8>,
}
impl Lane {
    fn copy(&mut self, n: usize) -> Result<()> {
        self.out
            .extend_from_slice(self.src.get(self.pos..self.pos + n).ok_or(INVALID)?);
        self.pos += n;
        Ok(())
    }
}
#[derive(Default)]
struct Buffer {
    prefix: Vec<u8>,
    lanes: [Lane; 4],
    tail: Vec<u8>,
}
const AUX: [usize; 4] = [28, 64, 32, 36];
const MAIN: [usize; 4] = [88, 92, 96, 100];

impl Buffer {
    fn split(h: &[u8], bytes: &[u8], main: bool) -> Result<Self> {
        let v = h[0];
        let mut pos = if main { word(h, 108)? * 4 } else { 0 };
        let mut b = Self {
            prefix: bytes.get(..pos).ok_or(INVALID)?.to_vec(),
            ..Default::default()
        };
        let counts = if main { MAIN } else { AUX };
        for (i, lane) in b.lanes.iter_mut().enumerate() {
            if i == 1 && v < 4 {
                continue;
            }
            let n = word(h, counts[i])?;
            let width = 1usize << i;
            if n > 0 || (v < 5 && i == 3) {
                pos = pos.next_multiple_of(width);
            }
            let end = pos + n * width;
            lane.src = bytes.get(pos..end).ok_or(INVALID)?.to_vec();
            pos = end;
        }
        b.tail = bytes.get(pos..).ok_or(INVALID)?.to_vec();
        Ok(b)
    }
    fn join(self, h: &mut [u8], main: bool) -> Result<Vec<u8>> {
        let mut bytes = self.prefix;
        let counts = if main { MAIN } else { AUX };
        for (i, lane) in self.lanes.into_iter().enumerate() {
            if i == 1 && h[0] < 4 {
                continue;
            }
            if lane.pos != lane.src.len() {
                return Err("Размер потока KV3 не совпадает".into());
            }
            let width = 1usize << i;
            if !lane.out.is_empty() || (h[0] < 5 && i == 3) {
                bytes.resize(bytes.len().next_multiple_of(width), 0);
            }
            put(h, counts[i], lane.out.len() / width);
            bytes.extend(lane.out);
        }
        bytes.extend(self.tail);
        Ok(bytes)
    }
}

struct Writer<'a> {
    main: Buffer,
    aux: Buffer,
    version: u8,
    pos: usize,
    colors: std::slice::Iter<'a, [u8; 3]>,
}
impl Writer<'_> {
    fn tag(&mut self) -> Result<(usize, u8)> {
        let at = self.pos;
        let b = *self.main.tail.get(at).ok_or(INVALID)?;
        let mut extra = 0;
        if b & 128 != 0 {
            extra = 1;
            if self.version == 2 && self.main.tail.get(at + 1).ok_or(INVALID)? & 128 != 0 {
                extra += 1;
            }
        }
        if self.version >= 3 && b & 64 != 0 {
            extra += 1;
        }
        self.pos += 1 + extra;
        Ok((at, b & 63))
    }
    fn visit(
        &mut self,
        v: &Value,
        key: &str,
        (at, t): (usize, u8),
        aux: bool,
        channel: Option<f64>,
    ) -> Result<()> {
        match v {
            Value::Object(o) => {
                if self.version < 5 {
                    self.main.lanes[2].copy(4)?;
                }
                for (k, item) in o.iter() {
                    let tag = self.tag()?;
                    self.main.lanes[2].copy(4)?;
                    self.visit(item, k, tag, false, None)?;
                }
            }
            Value::Array(a) => {
                let rgb = if let Some((old, unit)) = channels(key, v) {
                    let next = *self.colors.next().ok_or("Недостаточно цветов")?;
                    (next != old).then(|| next.map(|c| f64::from(c) / if unit { 255. } else { 1. }))
                } else {
                    None
                };
                if t == 8 || t == 10 {
                    self.main.lanes[2].copy(4)?;
                } else {
                    self.main.lanes[0].copy(1)?;
                }
                let shared = if t == 8 { None } else { Some(self.tag()?) };
                for (i, item) in a.iter().enumerate() {
                    let tag = match shared {
                        Some(tag) => tag,
                        None => self.tag()?,
                    };
                    let mut n = rgb.and_then(|c| c.get(i).copied());
                    if shared.is_some()
                        && rgb.is_some()
                        && matches!(tag.1, 15..=18 | 26 | 27)
                        && i >= 3
                    {
                        n = item.as_f64();
                    }
                    self.visit(item, "", tag, t == 25, n)?;
                }
            }
            _ => {
                let lanes = if aux && t != 6 {
                    &mut self.aux.lanes
                } else {
                    &mut self.main.lanes
                };
                let index = match t {
                    2 | 22 | 23 => Some(0),
                    20 | 21 => Some(1),
                    6 | 11 | 12 | 19 => Some(2),
                    3..=5 => Some(3),
                    _ => None,
                };
                if let Some(x) = channel {
                    if let Some(i) = index {
                        lanes[i].pos += 1 << i;
                    }
                    let kind = match t {
                        15 | 16 => 3,
                        17 | 18 => 5,
                        26 | 27 => 12,
                        _ => t,
                    };
                    self.main.tail[at] = (self.main.tail[at] & 0xc0) | kind;
                    match kind {
                        3 | 4 => lanes[3].out.extend((x as u64).to_le_bytes()),
                        5 => lanes[3].out.extend(x.to_le_bytes()),
                        11 | 12 => lanes[2].out.extend((x as u32).to_le_bytes()),
                        19 => lanes[2].out.extend((x as f32).to_le_bytes()),
                        20 | 21 => lanes[1].out.extend((x as u16).to_le_bytes()),
                        22 | 23 => lanes[0].out.push(x as u8),
                        _ => return Err("Неизвестный тип канала RGB".into()),
                    }
                } else if let Some(i) = index {
                    lanes[i].copy(1 << i)?;
                }
            }
        }
        Ok(())
    }
}

fn unpack(input: &mut &[u8], kind: usize, size: usize, packed: usize) -> Result<Vec<u8>> {
    if size > LIMIT {
        return Err(INVALID.into());
    }
    let length = if kind == 0 { size } else { packed };
    let src = input.get(..length).ok_or(INVALID)?;
    *input = &input[length..];
    match kind {
        0 => Ok(src.to_vec()),
        1 => lz4_flex::block::decompress(src, size).map_err(|e| e.to_string()),
        2 => {
            let mut out = Vec::new();
            ruzstd::decoding::StreamingDecoder::new(src)
                .map_err(|e| e.to_string())?
                .take(size as u64 + 1)
                .read_to_end(&mut out)
                .map_err(|e| e.to_string())?;
            if out.len() != size {
                return Err(INVALID.into());
            }
            Ok(out)
        }
        _ => Err(INVALID.into()),
    }
}

pub(super) fn rewrite(block: &[u8], root: &Value, colors: &[[u8; 3]]) -> Result<Vec<u8>> {
    let version = block[0];
    let len = match version {
        2 | 3 => 64,
        4 => 72,
        5 => 120,
        _ => return Err("Версия KV3 доступна только для просмотра".into()),
    };
    if word(block, 56)? != 0 {
        return Err("Вложенные бинарные данные доступны только для просмотра".into());
    }
    let mut h = block.get(..len).ok_or(INVALID)?.to_vec();
    let mut rest = &block[len..];
    let method = word(&h, 20)?;
    let offset = if version == 5 { 72 } else { 48 };
    let first = unpack(&mut rest, method, word(&h, offset)?, word(&h, offset + 4)?)?;
    let mut aux = Buffer::split(&h, &first, false)?;
    let count = word(&aux.lanes[2].src, 0)?;
    aux.lanes[2].copy(4)?;
    let strings = if version == 5 {
        &aux.lanes[0].src
    } else {
        &aux.tail
    };
    let mut skip = 0;
    for _ in 0..count {
        skip += strings[skip..]
            .iter()
            .position(|&b| b == 0)
            .ok_or(INVALID)?
            + 1;
    }
    let main = if version == 5 {
        aux.lanes[0].copy(skip)?;
        skip = 0;
        Buffer::split(
            &h,
            &unpack(&mut rest, method, word(&h, 80)?, word(&h, 84)?)?,
            true,
        )?
    } else {
        std::mem::take(&mut aux)
    };
    let mut w = Writer {
        main,
        aux,
        version,
        pos: skip,
        colors: colors.iter(),
    };
    let tag = w.tag()?;
    w.visit(root, "", tag, false, None)?;
    if w.colors.next().is_some() {
        return Err("Лишние цвета в палитре".into());
    }
    let mut raw = 0;
    let mut encoded = Vec::new();
    let buffers = if version == 5 {
        vec![w.aux.join(&mut h, false)?, w.main.join(&mut h, true)?]
    } else {
        vec![w.main.join(&mut h, false)?]
    };
    for (i, b) in buffers.into_iter().enumerate() {
        let packed = lz4_flex::block::compress(&b);
        if version == 5 {
            put(&mut h, 72 + 8 * i, b.len());
            put(&mut h, 76 + 8 * i, packed.len());
        }
        raw += b.len();
        encoded.extend(packed);
    }
    put(&mut h, 20, 1);
    put(&mut h, 24, 16384 << 16);
    put(&mut h, 48, raw);
    put(&mut h, 52, encoded.len());
    h.extend(encoded);
    h.extend(rest);
    Ok(h)
}
