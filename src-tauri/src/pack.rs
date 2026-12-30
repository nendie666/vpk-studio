//! Сборка папки мода в однофайловый VPK v2.

use md5::{Digest, Md5};
use serde::Serialize;
use std::collections::{BTreeMap, HashSet};
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use tempfile::NamedTempFile;

const HEADER_LEN: u64 = 28;
/// tree MD5, archive section MD5 и MD5 всего файла.
const OTHER_MD5_LEN: u32 = 48;

/// расширение → папка → (имя, номер файла). BTreeMap даёт стабильный порядок.
type Tree = BTreeMap<String, BTreeMap<String, Vec<(String, usize)>>>;

#[derive(Debug, thiserror::Error)]
pub enum PackError {
    #[error("ошибка ввода-вывода: {0}")]
    Io(#[from] io::Error),
    #[error("в папке нет файлов для упаковки")]
    Empty,
    #[error("имя файла не в UTF-8: {0}")]
    Name(String),
    #[error("два файла отличаются только регистром: {0}")]
    Duplicate(String),
    #[error("архив получается больше 4 ГБ")]
    TooBig,
    #[error("нельзя сохранять архив внутрь упаковываемой папки")]
    Inside,
    #[error("это многотомный архив игры, перезаписывать его нельзя")]
    GameArchive,
}

#[derive(Serialize)]
pub struct SourceFile {
    #[serde(skip)]
    disk: PathBuf,
    /// Путь внутри VPK.
    pub path: String,
    pub size: u64,
}

/// Обходит папку. Ссылки, скрытые и служебные файлы пропускаются.
pub fn scan(root: &Path) -> Result<Vec<SourceFile>, PackError> {
    let mut files = Vec::new();
    let mut pending = vec![(root.to_path_buf(), String::new())];
    while let Some((dir, prefix)) = pending.pop() {
        for item in fs::read_dir(dir)? {
            let item = item?;
            let kind = item.file_type()?;
            let name = item
                .file_name()
                .into_string()
                .map_err(|n| PackError::Name(n.to_string_lossy().into_owned()))?
                // Source 2 ищет ресурсы по путям в нижнем регистре.
                .to_lowercase();
            if kind.is_symlink() || name.starts_with('.') || name == "thumbs.db" || name == "desktop.ini" {
                continue;
            }
            let path = format!("{prefix}{name}");
            if kind.is_dir() {
                pending.push((item.path(), format!("{path}/")));
            } else {
                let size = item.metadata()?.len();
                files.push(SourceFile { disk: item.path(), path, size });
            }
        }
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(files)
}

fn group(files: &[SourceFile]) -> Result<Tree, PackError> {
    let mut tree = Tree::new();
    let mut seen = HashSet::new();
    for (index, file) in files.iter().enumerate() {
        if !seen.insert(&file.path) {
            return Err(PackError::Duplicate(file.path.clone()));
        }
        // Один пробел означает корень или отсутствие расширения.
        let (dir, full) = file.path.rsplit_once('/').unwrap_or((" ", &file.path));
        let (name, ext) = match full.rsplit_once('.') {
            Some((name, ext)) if !name.is_empty() && !ext.is_empty() => (name, ext),
            _ => (full, " "),
        };
        tree.entry(ext.to_string())
            .or_default()
            .entry(dir.to_string())
            .or_default()
            .push((name.to_string(), index));
    }
    Ok(tree)
}

fn push_str(out: &mut Vec<u8>, text: &str) {
    out.extend_from_slice(text.as_bytes());
    out.push(0);
}

/// `meta`: CRC32, смещение и длина каждого файла. Длина дерева от них не зависит.
fn build_tree(tree: &Tree, meta: &[(u32, u32, u32)]) -> Vec<u8> {
    let mut out = Vec::new();
    for (ext, dirs) in tree {
        push_str(&mut out, ext);
        for (dir, names) in dirs {
            push_str(&mut out, dir);
            for (name, index) in names {
                let (crc, offset, length) = meta[*index];
                push_str(&mut out, name);
                out.extend(crc.to_le_bytes());
                out.extend(0u16.to_le_bytes()); // preload
                out.extend(0x7fffu16.to_le_bytes()); // данные в этом же файле
                out.extend(offset.to_le_bytes());
                out.extend(length.to_le_bytes());
                out.extend(0xffffu16.to_le_bytes());
            }
            out.push(0);
        }
        out.push(0);
    }
    out.push(0);
    out
}

fn check_destination(source: &Path, dest: &Path) -> Result<PathBuf, PackError> {
    let parent = dest
        .parent()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "неверный путь"))?;
    fs::create_dir_all(parent)?;
    if parent.canonicalize()?.starts_with(source.canonicalize()?) {
        return Err(PackError::Inside);
    }
    let base = dest
        .file_name()
        .and_then(|n| n.to_str())
        .and_then(|n| n.strip_suffix("_dir.vpk"));
    if base.is_some_and(|base| parent.join(format!("{base}_000.vpk")).exists()) {
        return Err(PackError::GameArchive);
    }
    Ok(parent.to_path_buf())
}

/// Пишет архив во временный файл и заменяет `dest` только при полном успехе.
/// Возвращает число файлов и их общий размер.
pub fn pack(source: &Path, dest: &Path) -> Result<(usize, u64), PackError> {
    let parent = check_destination(source, dest)?;
    let files = scan(source)?;
    if files.is_empty() {
        return Err(PackError::Empty);
    }
    let tree = group(&files)?;
    let mut meta = vec![(0, 0, 0); files.len()];
    let tree_len = build_tree(&tree, &meta).len();
    let tree_size = u32::try_from(tree_len).map_err(|_| PackError::TooBig)?;

    let mut out = NamedTempFile::new_in(parent)?;
    out.seek(SeekFrom::Start(HEADER_LEN + u64::from(tree_size)))?;
    let mut total = 0u64;
    let mut buf = vec![0u8; 64 * 1024];
    for index in tree.values().flat_map(|d| d.values()).flatten().map(|f| f.1) {
        let mut input = File::open(&files[index].disk)?;
        let mut hasher = crc32fast::Hasher::new();
        let start = total;
        loop {
            let n = input.read(&mut buf)?;
            if n == 0 {
                break;
            }
            total += n as u64;
            if total > u64::from(u32::MAX) {
                return Err(PackError::TooBig);
            }
            hasher.update(&buf[..n]);
            out.write_all(&buf[..n])?;
        }
        // Обе величины не больше u32::MAX: проверено выше.
        meta[index] = (hasher.finalize(), start as u32, (total - start) as u32);
    }

    let tree_bytes = build_tree(&tree, &meta);
    out.write_all(&Md5::digest(&tree_bytes))?;
    out.write_all(&Md5::digest(b""))?; // секция ArchiveMD5 пустая

    out.seek(SeekFrom::Start(0))?;
    // Подпись, версия, дерево, данные, ArchiveMD5, OtherMD5, подпись.
    for value in [0x55aa_1234, 2, tree_size, total as u32, 0, OTHER_MD5_LEN, 0] {
        out.write_all(&u32::to_le_bytes(value))?;
    }
    out.write_all(&tree_bytes)?;

    // Последняя контрольная сумма покрывает всё, что перед ней.
    out.seek(SeekFrom::Start(0))?;
    let mut whole = Md5::new();
    io::copy(out.as_file_mut(), &mut whole)?;
    out.write_all(&whole.finalize())?;
    out.persist(dest).map_err(|e| e.error)?;
    Ok((files.len(), total))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vpk::Vpk;

    #[test]
    fn packed_archive_reads_back() -> Result<(), Box<dyn std::error::Error>> {
        let source = tempfile::tempdir()?;
        let target = tempfile::tempdir()?;
        fs::create_dir(source.path().join("Scripts"))?;
        fs::write(source.path().join("Scripts/a.txt"), b"hi")?;
        fs::write(source.path().join("readme"), b"root")?;
        let dest = target.path().join("pak01_dir.vpk");
        pack(source.path(), &dest)?;

        let vpk = Vpk::open(&dest)?;
        let paths: Vec<_> = vpk.entries.iter().map(|e| e.path.as_str()).collect();
        assert_eq!(paths, ["readme", "scripts/a.txt"]);
        assert_eq!(vpk.read(&vpk.entries[1])?, b"hi");
        Ok(())
    }
}
