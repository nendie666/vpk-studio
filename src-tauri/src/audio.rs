//! Читаем DATA и CTRL через heatel. Для новых звуков пишем VSND v4 с PCM16.
use heatel::{sound::Sound, Budget};

const RATE: u32 = 44_100;
pub const MAX_BYTES: usize = 96 * 1024 * 1024;

fn sound(bytes: &[u8]) -> Result<Sound<'_>, String> {
    Sound::parse(bytes, &mut Budget::new(32 * 1024 * 1024))
        .map_err(|e| format!("Не удалось прочитать звук Source 2: {e}"))
}

pub fn playable(name: &str, data: Vec<u8>) -> Result<Vec<u8>, String> {
    if name.ends_with(".vsnd_c") {
        return Ok(sound(&data)?.file().into_owned());
    }
    if name.ends_with(".mp3") || name.ends_with(".wav") {
        return Ok(data);
    }
    Err("Это не аудиофайл".into())
}

pub fn encode(name: &str, original: &[u8], data: &[u8], channels: u16) -> Result<Vec<u8>, String> {
    if data.is_empty() || data.len() > MAX_BYTES || !(1..=2).contains(&channels) {
        return Err("Нужен непустой звук до 96 МБ, моно или стерео".into());
    }
    if name.ends_with(".mp3") {
        if data.starts_with(b"ID3") || (data.len() > 4 && data[0] == 255 && data[1] & 0xe0 == 0xe0)
        {
            return Ok(data.to_vec());
        }
        return Err("Некорректный MP3".into());
    }
    let stride = channels * 2;
    let size = data.len() as u32;
    if size % u32::from(stride) != 0 {
        return Err("Неполный аудиокадр".into());
    }
    let mut out = Vec::with_capacity(data.len() + 176);
    if name.ends_with(".wav") {
        out.extend(b"RIFF");
        out.extend((36 + size).to_le_bytes());
        out.extend(b"WAVEfmt ");
        out.extend(16u32.to_le_bytes());
        out.extend(1u16.to_le_bytes());
        out.extend(channels.to_le_bytes());
        out.extend(RATE.to_le_bytes());
        out.extend((RATE * u32::from(stride)).to_le_bytes());
        out.extend(stride.to_le_bytes());
        out.extend(16u16.to_le_bytes());
        out.extend(b"data");
        out.extend(size.to_le_bytes());
    } else if name.ends_with(".vsnd_c") {
        let looping = sound(original)?.looping();
        let frames = size / u32::from(stride);
        // Resource v12, пустой REDI (80 байт), DATA (48 байт), затем поток PCM.
        out.extend(176u32.to_le_bytes());
        out.extend(12u16.to_le_bytes());
        out.extend(4u16.to_le_bytes());
        out.extend(8u32.to_le_bytes());
        out.extend(2u32.to_le_bytes());
        out.extend(b"REDI");
        out.extend(28u32.to_le_bytes());
        out.extend(80u32.to_le_bytes());
        out.extend(b"DATA");
        out.extend(96u32.to_le_bytes());
        out.extend(48u32.to_le_bytes());
        out.resize(128, 0);
        out.extend((RATE as u16).to_le_bytes());
        out.extend([0, channels as u8]);
        out.extend(if looping { 0i32 } else { -1i32 }.to_le_bytes());
        out.extend(frames.to_le_bytes());
        out.extend((frames as f32 / RATE as f32).to_le_bytes());
        out.resize(156, 0);
        out.extend(size.to_le_bytes());
        out.resize(172, 0);
        out.extend(if looping { frames as i32 } else { -1i32 }.to_le_bytes());
    } else {
        return Err("Замена доступна для VSND, WAV и MP3".into());
    }
    out.extend(data);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn replacement_round_trip() {
        let mut source = vec![0u8; 80];
        source[..16].copy_from_slice(&[76, 0, 0, 0, 12, 0, 4, 0, 8, 0, 0, 0, 1, 0, 0, 0]);
        source[16..28].copy_from_slice(b"DATA\x08\0\0\0\x30\0\0\0");
        source[28..32].copy_from_slice(&[68, 172, 0, 1]);
        source[56] = 4;
        for channels in [1, 2] {
            let pcm = vec![0; RATE as usize * 2 * channels as usize];
            let encoded = encode("voice.vsnd_c", &source, &pcm, channels).unwrap();
            let parsed = sound(&encoded).unwrap();
            assert!(parsed.looping());
            assert_eq!(parsed.channels(), channels);
            assert_eq!(parsed.duration(), 1.);
            assert_eq!(parsed.samples(), u64::from(RATE));
            assert_eq!(
                parsed.file().as_ref(),
                encode("x.wav", &[], &pcm, channels).unwrap()
            );
        }
        assert!(encode("x.vsnd_c", &source, &[1, 2, 3], 2).is_err());
    }
}
