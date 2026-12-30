//! Декодер Source 2 `.vtex_c` в PNG: первый мип, первый слой.

use image::{imageops, DynamicImage, ImageFormat, RgbaImage};
use std::borrow::Cow;
use std::io::Cursor;

/// Защита от выделения гигантских буферов на битых файлах.
const MAX_MIP_BYTES: usize = 256 * 1024 * 1024;

pub struct Texture<'a> {
    data: &'a [u8],
    pub flags: u16,
    /// Конец блока DATA: сразу за ним лежат пиксели.
    body: usize,
    width: usize,
    height: usize,
    /// Реальный размер без дополнения до степени двойки.
    crop: (usize, usize),
    slices: usize,
    format: u8,
    mips: usize,
    /// Размеры мипов после LZ4 (пусто, если сжатия нет).
    packed: Vec<usize>,
}

fn bytes(data: &[u8], pos: usize, len: usize) -> Result<&[u8], String> {
    pos.checked_add(len)
        .and_then(|end| data.get(pos..end))
        .ok_or_else(|| "файл текстуры обрезан".to_string())
}

fn u16_at(data: &[u8], pos: usize) -> Result<usize, String> {
    let b = bytes(data, pos, 2)?;
    Ok(usize::from(u16::from_le_bytes([b[0], b[1]])))
}

fn u32_at(data: &[u8], pos: usize) -> Result<usize, String> {
    let b = bytes(data, pos, 4)?;
    Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize)
}

/// Ищет блок DATA в контейнере Valve Resource и читает заголовок VTex.
/// Все смещения в нём отсчитываются от позиции самого поля.
pub fn parse(data: &[u8]) -> Result<Texture<'_>, String> {
    if u16_at(data, 4)? != 12 {
        return Err("это не ресурс Source 2".into());
    }
    let table = 8 + u32_at(data, 8)?;
    for i in 0..u32_at(data, 12)? {
        let block = table + i * 12;
        if bytes(data, block, 4)? != b"DATA" {
            continue;
        }
        let d = block + 4 + u32_at(data, block + 4)?;
        let body = d + u32_at(data, block + 8)?;
        let flags = u16_at(data, d + 2)?;
        let width = u16_at(data, d + 20)?;
        let height = u16_at(data, d + 22)?;
        let depth = u16_at(data, d + 24)?.max(1);
        let header = bytes(data, d + 26, 2)?;
        let mut texture = Texture {
            data,
            body,
            flags: flags as u16,
            width,
            height,
            crop: (width, height),
            slices: if flags & 0x10 != 0 { depth * 6 } else { depth },
            format: header[0],
            mips: usize::from(header[1]).clamp(1, 16),
            packed: Vec::new(),
        };
        let list = d + 32 + u32_at(data, d + 32)?;
        for j in 0..u32_at(data, d + 36)? {
            let item = list + j * 12;
            let at = item + 4 + u32_at(data, item + 4)?;
            match u32_at(data, item)? {
                // Размер до дополнения до степени двойки.
                3 => {
                    let (w, h) = (u16_at(data, at + 2)?, u16_at(data, at + 4)?);
                    if w > 0 && h > 0 && w <= width && h <= height {
                        texture.crop = (w, h);
                    }
                }
                // Таблица размеров сжатых мипов.
                4 if u32_at(data, at)? == 1 => {
                    let sizes = at + 4 + u32_at(data, at + 4)?;
                    texture.packed = (0..u32_at(data, at + 8)?)
                        .map(|m| u32_at(data, sizes + m * 4))
                        .collect::<Result<_, _>>()?;
                }
                _ => {}
            }
        }
        return Ok(texture);
    }
    Err("в ресурсе нет блока DATA".into())
}

impl Texture<'_> {
    pub fn describe(&self) -> String {
        let name = match self.format {
            1 => "DXT1",
            2 => "DXT5",
            3 => "I8",
            4 => "RGBA8888",
            15 => "JPEG RGBA",
            16 => "PNG RGBA",
            17 => "JPEG DXT5",
            18 => "PNG DXT5",
            19 => "BC6H",
            20 => "BC7",
            21 => "ATI2N",
            27 => "ATI1N",
            28 => "BGRA8888",
            _ => "другой",
        };
        let (w, h) = self.crop;
        format!("{w}×{h}, {name} (код {}), мипов: {}", self.format, self.mips)
    }

    fn mip_bytes(&self, level: usize) -> Result<usize, String> {
        let w = (self.width >> level).max(1);
        let h = (self.height >> level).max(1);
        let blocks = w.div_ceil(4) * h.div_ceil(4);
        let one = match self.format {
            1 => blocks * 8,
            2 | 20 => blocks * 16,
            4 | 28 => w * h * 4,
            _ => return Err("этот формат текстуры пока не поддерживается".into()),
        };
        Ok(one * self.slices)
    }

    /// Мипы лежат от меньшего к большему, нулевой уровень последний.
    fn top_mip(&self) -> Result<Cow<'_, [u8]>, String> {
        let size = self.mip_bytes(0)?;
        if size > MAX_MIP_BYTES {
            return Err("текстура слишком большая".into());
        }
        let mut pos = self.body;
        for level in (1..self.mips).rev() {
            pos += match self.packed.get(level) {
                Some(&n) => n,
                None => self.mip_bytes(level)?,
            };
        }
        let stored = self.packed.first().copied().unwrap_or(size);
        let raw = bytes(self.data, pos, stored)?;
        if stored >= size {
            return Ok(Cow::Borrowed(&raw[..size]));
        }
        let out = lz4_flex::block::decompress(raw, size).map_err(|e| format!("LZ4: {e}"))?;
        if out.len() != size {
            return Err("LZ4: неверный размер мипа".into());
        }
        Ok(Cow::Owned(out))
    }

    fn decode(&self) -> Result<DynamicImage, String> {
        // Форматы 15–18 хранят обычный PNG или JPEG целиком.
        if (15..=18).contains(&self.format) {
            let file = self.data.get(self.body..).ok_or("файл текстуры обрезан")?;
            return image::load_from_memory(file).map_err(|e| e.to_string());
        }
        let (w, h) = (self.width, self.height);
        if w == 0 || h == 0 {
            return Err("пустая текстура".into());
        }
        let pixels = self.top_mip()?;
        let rgba = match self.format {
            4 => pixels[..w * h * 4].to_vec(),
            28 => {
                let mut v = pixels[..w * h * 4].to_vec();
                v.chunks_exact_mut(4).for_each(|p| p.swap(0, 2));
                v
            }
            format => {
                let mut out = vec![0u32; w * h];
                match format {
                    1 => texture2ddecoder::decode_bc1(&pixels, w, h, &mut out),
                    2 => texture2ddecoder::decode_bc3(&pixels, w, h, &mut out),
                    _ => texture2ddecoder::decode_bc7(&pixels, w, h, &mut out),
                }
                .map_err(str::to_string)?;
                // Декодер отдаёт пиксели в порядке BGRA.
                out.iter()
                    .flat_map(|p| {
                        let [b, g, r, a] = p.to_le_bytes();
                        [r, g, b, a]
                    })
                    .collect()
            }
        };
        RgbaImage::from_raw(w as u32, h as u32, rgba)
            .map(DynamicImage::ImageRgba8)
            .ok_or_else(|| "неверный размер буфера".to_string())
    }

    /// RGBA8888 в реальном размере, без дополнения до степени двойки.
    pub fn to_rgba(&self) -> Result<RgbaImage, String> {
        let full = self.decode()?;
        let (w, h) = self.crop;
        Ok(imageops::crop_imm(&full, 0, 0, w as u32, h as u32).to_image())
    }

    pub fn to_png(&self) -> Result<Vec<u8>, String> {
        let image = self.to_rgba()?;
        let mut png = Vec::new();
        image
            .write_to(&mut Cursor::new(&mut png), ImageFormat::Png)
            .map_err(|e| e.to_string())?;
        Ok(png)
    }
}

/// Собирает `.vtex_c`: Resource v12, пустой REDI и DATA (VTex v1, RGBA8888, один мип).
pub fn encode(image: &RgbaImage, source_flags: u16) -> Result<Vec<u8>, String> {
    const REDI_AT: u32 = 48;
    // Десять пустых пар «смещение, количество».
    const REDI_LEN: u32 = 80;
    const DATA_AT: u32 = 128;
    const DATA_LEN: u32 = 40;
    let too_big = |_| "сторона текстуры больше 65535".to_string();
    let width = u16::try_from(image.width()).map_err(too_big)?;
    let height = u16::try_from(image.height()).map_err(too_big)?;
    if width == 0 || height == 0 {
        return Err("пустое изображение".into());
    }

    let mut out = Vec::with_capacity((DATA_AT + DATA_LEN) as usize + image.as_raw().len());
    // file_size не включает пиксели: они дописываются после блока DATA.
    out.extend((DATA_AT + DATA_LEN).to_le_bytes());
    out.extend(12u16.to_le_bytes()); // версия заголовка
    out.extend(1u16.to_le_bytes()); // версия типа
    out.extend(8u32.to_le_bytes()); // до таблицы блоков
    out.extend(2u32.to_le_bytes());
    // Смещения блоков отсчитываются от позиции самого поля.
    out.extend(b"REDI");
    out.extend((REDI_AT - 20).to_le_bytes());
    out.extend(REDI_LEN.to_le_bytes());
    out.extend(b"DATA");
    out.extend((DATA_AT - 32).to_le_bytes());
    out.extend(DATA_LEN.to_le_bytes());
    out.resize(DATA_AT as usize, 0);

    out.extend(1u16.to_le_bytes()); // версия VTex
    // Сохраняем clamp-флаги оригинала и ставим NO_LOD.
    out.extend(((source_flags & 0x07) | 0x08).to_le_bytes());
    // reflectivity: средний цвет.
    let mut sum = [0u64; 4];
    for pixel in image.pixels() {
        for (total, value) in sum.iter_mut().zip(pixel.0) {
            *total += u64::from(value);
        }
    }
    let max = (u64::from(width) * u64::from(height) * 255) as f32;
    for total in sum {
        out.extend((total as f32 / max).to_le_bytes());
    }
    out.extend(width.to_le_bytes());
    out.extend(height.to_le_bytes());
    out.extend(1u16.to_le_bytes()); // depth
    out.extend([4u8, 1]); // RGBA8888, один мип
    out.extend([0u8; 12]); // picmip0res, смещение и число extra data
    out.extend_from_slice(image.as_raw());
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encoded_texture_decodes_to_same_pixels() -> Result<(), String> {
        // Нечётные размеры и альфа 0: RGB должен сохраниться.
        let source = RgbaImage::from_fn(3, 5, |x, y| image::Rgba([x as u8, y as u8, 7, 0]));
        let file = encode(&source, 0)?;
        assert_eq!(parse(&file)?.to_rgba()?, source);
        Ok(())
    }
}
