use super::{atomic_replace, particles, workspace, AppState, FileRow, SearchResult, Vpk, Workspace, LIMIT};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::State;

fn resource(path: &str) -> bool {
    matches!(path.rsplit('.').next(), Some("vmdl_c" | "vtex_c" | "vpcf_c" | "vsnd_c"))
}

fn archive(state: &AppState, expected: &str) -> Result<Arc<Vpk>, String> {
    let vpk = state.current()?;
    if vpk.path() != std::path::Path::new(expected) {
        return Err("Архив сменился. Выберите набор заново.".into());
    }
    Ok(vpk)
}

#[tauri::command(async)]
pub fn hero_folders(state: State<'_, AppState>, path: String) -> Result<BTreeSet<String>, String> {
    let vpk = archive(&state, &path)?;
    let mut names = BTreeSet::new();
    for entry in &vpk.entries {
        let p = entry.search_key.as_str();
        if !resource(p) { continue; }
        if let Some((_, rest)) = p.split_once("heroes/") {
            if let Some((name, _)) = rest.split_once('/') {
                let key = name.strip_prefix("hero_").unwrap_or(name);
                if !key.is_empty() && key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
                    names.insert(key.to_owned());
                }
            }
        }
        if let Some(key) = p.rsplit('/').next().and_then(|f| f.strip_prefix("npc_dota_hero_"))
            .and_then(|f| f.strip_suffix("_png.vtex_c")) {
            names.insert(key.to_owned());
        }
    }
    Ok(names)
}

// Boundaries prevent "axe" matching "axes" and "lion" matching "million".
fn belongs(path: &str, hero: &str) -> bool {
    !hero.is_empty() && path.match_indices(hero).any(|(i,_)| {
        let b = path.as_bytes();
        (i == 0 || !b[i-1].is_ascii_alphanumeric()) &&
            b.get(i+hero.len()).is_none_or(|c| !c.is_ascii_alphabetic())
    })
}

#[tauri::command(async)]
pub fn hero_search(
    path: String, codes: Vec<String>, query: String, bundle: bool, offset: usize,
    state: State<'_, AppState>,
) -> Result<SearchResult,String> {
    let vpk = archive(&state, &path)?;
    let q = query.to_lowercase().replace('\\', "/");
    let terms = q.split_whitespace().collect::<Vec<_>>();
    let mut files = Vec::new();
    let mut total = 0;
    for (id, e) in vpk.entries.iter().enumerate() {
        let p = &e.search_key;
        if bundle && !resource(p) { continue; }
        if !codes.is_empty() && !codes.iter().any(|c| belongs(p,c)) { continue; }
        if !terms.iter().all(|w| match *w {
            "type:audio" => [".vsnd_c",".mp3",".wav"].iter().any(|ext|p.ends_with(ext)),
            _ => p.contains(w)
        }) {continue;}
        if bundle || (total>=offset && files.len()<LIMIT) {
            files.push(FileRow{id,path:e.path.clone(),size:e.size(),archive:e.archive});
        }
        total+=1;
    }
    Ok(SearchResult{files,total})
}

fn source(state:&AppState, path:Option<&str>, game:Option<PathBuf>) -> Result<Option<Arc<Vpk>>,String> {
    if let Some(p)=path {return archive(state,p).map(Some);}
    game.map(|p|Vpk::open(&p).map(Arc::new).map_err(|e|e.to_string())).transpose()
}

#[tauri::command(async)]
pub fn model_textures(model:String, path:Option<String>, game:Option<PathBuf>, state:State<'_,AppState>)->Result<Vec<String>,String>{
    let Some((dir,_))=model.rsplit_once('/') else{return Ok(vec![])};
    let prefix=format!("{}/",dir.trim_start_matches("materials/").to_lowercase());
    let Some(vpk)=source(&state,path.as_deref(),game)? else{return Ok(vec![])};
    Ok(vpk.entries.iter().filter(|e|e.search_key.ends_with(".vtex_c") &&
        e.search_key.trim_start_matches("materials/").starts_with(&prefix))
        .map(|e|e.path.clone()).collect())
}

#[derive(Deserialize)]
pub struct Job {
    root: String,
    archive: Option<String>,
    game: Option<PathBuf>,
    paths: Vec<String>,
    protected: Vec<String>,
    color: Option<[u8;3]>,
    recursive: bool,
    crc: Option<u32>,
    local: bool,
}

#[derive(Default,Serialize)]
pub struct Summary {
    written:usize, skipped:usize, failed:usize, errors:Vec<String>,
}

#[tauri::command(async)]
pub fn apply_bundle(job: Job, state:State<'_,AppState>, ws: State<'_,Workspace>)->Result<Summary,String>{
    let root=ws.root()?;
    if root.to_string_lossy()!=job.root {return Err("Папка мода изменилась.".into());}
    let vpk=source(&state,job.archive.as_deref(),job.game)?;
    let mut index=HashMap::new();
    if let Some(v)=&vpk {
        for e in &v.entries {
            if resource(&e.search_key) && (job.color.is_none() || e.search_key.ends_with(".vpcf_c")) {
                index.insert(e.search_key.as_str(),e);
            }
        }
    }
    let protected:HashSet<_>=job.protected.iter().map(|p|p.to_lowercase()).collect();
    let mut queue=VecDeque::from(job.paths);
    let mut seen=HashSet::new();
    let mut summary=Summary::default();
    while let Some(path)=queue.pop_front(){
        let key=path.replace('\\',"/").to_lowercase();
        if !seen.insert(key.clone()){continue;}
        if !resource(&key) || (job.color.is_some() && !key.ends_with(".vpcf_c")) {continue;}
        let first=seen.len()==1 && job.recursive;
        let result=(||->Result<bool,String>{
            let entry=index.get(key.as_str()).copied();
            let rel=entry.map(|e|e.path.as_str()).unwrap_or(&path);
            let dest=workspace::join_inside(&root,rel)?;
            let existing=dest.try_exists().map_err(|e|e.to_string())?;
            if protected.contains(&key){return Err("Есть несохранённые правки".into());}
            if job.color.is_none() && existing{return Ok(false);}
            let local=existing && (!first || job.local);
            if first && job.local && !existing {return Err("Исходный файл удалён".into());}
            let mut bytes=if local {
                std::fs::read(&dest).map_err(|e|e.to_string())?
            }else{
                vpk.as_ref().ok_or("Архив игры недоступен")?
                    .read(entry.ok_or("Нет в архиве")?).map_err(|e|e.to_string())?
            };
            if let Some(color)=job.color {
                let (crc,n,children)=particles::inspect(&bytes)?.batch_info();
                if first && job.crc != Some(crc){return Err("Эффект изменился. Откройте его заново.".into());}
                if job.recursive {
                    for child in children {
                        let mut p=child.replace('\\',"/").to_lowercase();
                        if p.ends_with(".vpcf"){p.push_str("_c");}
                        if p.ends_with(".vpcf_c"){queue.push_back(p);}
                    }
                }
                if n==0 {return Ok(false);}
                bytes=particles::recolor(&bytes,crc,&vec![color;n])?;
            }
            std::fs::create_dir_all(dest.parent().ok_or("Нет папки")?).map_err(|e|e.to_string())?;
            if !existing && dest.exists(){return Err("Файл появился в процессе установки".into());}
            atomic_replace(&dest,&bytes)?;
            Ok(true)
        })();
        match result {
            Ok(true)=>summary.written+=1,
            Ok(false)=>summary.skipped+=1,
            Err(e)=>{
                if first{return Err(e);}
                summary.failed+=1;
                if summary.errors.len()<4 {summary.errors.push(format!("{path} — {e}"));}
            }
        }
    }
    Ok(summary)
}
