//! Минимальный ридер и экстрактор VPK v2.

use byteorder::{LittleEndian as LE, ReadBytesExt};
use std::fs::File;
use std::io::{self, BufRead, Cursor, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use tempfile::NamedTempFile;

const SIGNATURE: u32 = 0x55aa_1234;
const HEADER_LEN: u64 = 28;
/// Индекс архива, означающий «данные лежат в самом _dir.vpk».
const IN_DIR: u16 = 0x7fff;

#[derive(Debug, thiserror::Error)]
pub enum VpkError {
    #[error("ошибка ввода-вывода: {0}")]
    Io(#[from] io::Error),
    #[error("это не VPK-файл")]
    BadSignature,
    #[error("поддерживается только VPK v2, а это v{0}")]
    Version(u32),
    #[error("повреждённый VPK: {0}")]
    Corrupt(&'static str),
    #[error("для многотомного архива нужен файл вида *_dir.vpk")]
    NotDirFile,
    #[error("не удалось открыть архив {0}: {1}")]
    Archive(String, io::Error),
    #[error("CRC32 не совпал: данные повреждены")]
    Crc,
}

/// Запись дерева каталогов.
pub struct Entry {
    pub path: String,
    /// Путь в нижнем регистре для поиска.
    pub search_key: String,
    pub crc: u32,
    pub archive: u16,
    pub offset: u32,
    pub length: u32,
    pub preload: Vec<u8>,
}

impl Entry {
    /// Полный размер файла: preload плюс данные архива.
    pub fn size(&self) -> u64 {
        self.preload.len() as u64 + u64::from(self.length)
    }
}

/// Открытый VPK: в памяти только дерево, данные читаются по запросу.
pub struct Vpk {
    dir_path: PathBuf,
    data_start: u64,
    pub entries: Vec<Entry>,
}

impl Vpk {
    /// Читает заголовок и дерево из `*_dir.vpk`.
    pub fn open(path: &Path) -> Result<Self, VpkError> {
        let mut file = File::open(path)?;
        if file.read_u32::<LE>()? != SIGNATURE {
            return Err(VpkError::BadSignature);
        }
        let version = file.read_u32::<LE>()?;
        if version != 2 {
            return Err(VpkError::Version(version));
        }
        let tree_size = u64::from(file.read_u32::<LE>()?);
        if HEADER_LEN + tree_size > file.metadata()?.len() {
            return Err(VpkError::Corrupt("дерево длиннее самого файла"));
        }
        file.seek(SeekFrom::Start(HEADER_LEN))?;
        let mut tree = Vec::new();
        file.take(tree_size).read_to_end(&mut tree)?;

        let mut entries = parse_tree(&tree)?;
        entries.sort_unstable_by(|a, b| a.path.cmp(&b.path));
        Ok(Self {
            dir_path: path.to_path_buf(),
            data_start: HEADER_LEN + tree_size,
            entries,
        })
    }

    /// Путь открытого `*_dir.vpk`.
    pub fn path(&self) -> &Path {
        &self.dir_path
    }

    /// Извлекает файл потоково, проверяя CRC32. При ошибке `dest` не меняется.
    pub fn extract(&self, entry: &Entry, dest: &Path) -> Result<(), VpkError> {
        let parent = dest
            .parent()
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "неверный путь"))?;
        let mut out = NamedTempFile::new_in(parent)?;
        self.copy_to(entry, &mut out)?;
        out.persist(dest).map_err(|e| e.error)?;
        Ok(())
    }

    /// Читает файл целиком в память с проверкой CRC32.
    pub fn read(&self, entry: &Entry) -> Result<Vec<u8>, VpkError> {
        let mut data = Vec::new();
        self.copy_to(entry, &mut data)?;
        Ok(data)
    }

    fn copy_to(&self, entry: &Entry, out: &mut impl Write) -> Result<(), VpkError> {
        let mut hasher = crc32fast::Hasher::new();
        hasher.update(&entry.preload);
        out.write_all(&entry.preload)?;

        if entry.length > 0 {
            let (path, start) = self.locate(entry)?;
            let mut file = File::open(&path)
                .map_err(|e| VpkError::Archive(path.display().to_string(), e))?;
            file.seek(SeekFrom::Start(start))?;
            let mut src = file.take(u64::from(entry.length));
            let mut buf = vec![0u8; 64 * 1024];
            loop {
                let n = src.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                hasher.update(&buf[..n]);
                out.write_all(&buf[..n])?;
            }
            if src.limit() != 0 {
                return Err(VpkError::Corrupt("архив короче, чем указано в дереве"));
            }
        }
        if hasher.finalize() != entry.crc {
            return Err(VpkError::Crc);
        }
        Ok(())
    }

    /// Возвращает файл архива и смещение данных в нём.
    fn locate(&self, entry: &Entry) -> Result<(PathBuf, u64), VpkError> {
        if entry.archive == IN_DIR {
            let start = self.data_start + u64::from(entry.offset);
            return Ok((self.dir_path.clone(), start));
        }
        let base = self
            .dir_path
            .file_name()
            .and_then(|n| n.to_str())
            .and_then(|n| n.strip_suffix("_dir.vpk"))
            .ok_or(VpkError::NotDirFile)?;
        let name = format!("{base}_{:03}.vpk", entry.archive);
        Ok((self.dir_path.with_file_name(name), u64::from(entry.offset)))
    }
}

fn read_str(r: &mut Cursor<&[u8]>) -> Result<String, VpkError> {
    let mut buf = Vec::new();
    r.read_until(0, &mut buf)?;
    if buf.pop() != Some(0) {
        return Err(VpkError::Corrupt("строка без нуль-терминатора"));
    }
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

/// Дерево: расширение → папка → имя; пустая строка закрывает уровень.
fn parse_tree(tree: &[u8]) -> Result<Vec<Entry>, VpkError> {
    let mut r = Cursor::new(tree);
    let mut entries = Vec::new();
    loop {
        let ext = read_str(&mut r)?;
        if ext.is_empty() {
            return Ok(entries);
        }
        loop {
            let dir = read_str(&mut r)?;
            if dir.is_empty() {
                break;
            }
            loop {
                let name = read_str(&mut r)?;
                if name.is_empty() {
                    break;
                }
                let crc = r.read_u32::<LE>()?;
                let preload_len = r.read_u16::<LE>()?;
                let archive = r.read_u16::<LE>()?;
                let offset = r.read_u32::<LE>()?;
                let length = r.read_u32::<LE>()?;
                if r.read_u16::<LE>()? != 0xffff {
                    return Err(VpkError::Corrupt("нет терминатора записи"));
                }
                let mut preload = vec![0; usize::from(preload_len)];
                r.read_exact(&mut preload)?;

                // Один пробел означает «корень» или «без расширения».
                let mut path = if dir == " " { String::new() } else { format!("{dir}/") };
                path.push_str(&name);
                if ext != " " {
                    path.push('.');
                    path.push_str(&ext);
                }
                entries.push(Entry {
                    search_key: path.to_lowercase(),
                    path,
                    crc,
                    archive,
                    offset,
                    length,
                    preload,
                });
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_root_file_with_preload() -> Result<(), VpkError> {
        let mut t = b"txt\0 \0readme\0".to_vec();
        t.extend([0, 0, 0, 0, 2, 0, 0xff, 0x7f]); // crc, preload_len, archive
        t.extend([0; 8]); // offset, length
        t.extend([0xff, 0xff, b'h', b'i', 0, 0, 0]);
        let entries = parse_tree(&t)?;
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].path, "readme.txt");
        assert_eq!(entries[0].size(), 2);
        Ok(())
    }
}
