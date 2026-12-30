import { useEffect, useRef, useState } from "react";
import { makeBundles, matchesHero, parseQuery, roster, type Hero, type Bundle } from "./heroes";
import { invoke } from "@tauri-apps/api/core";
import { FilePlus2, FolderOpen, Gamepad2, Loader2, Search, X } from "lucide-react";
import { fileIcon } from "./fileIcon";
import { formatSize, type Archive, type FileRow } from "./files";

import type { Template } from "./templates";

type Result = { total: number; files: FileRow[] };
type Props = {
  onBundle: (bundle: Bundle | null) => void;
  selectedBundle?: string;
  template: Template | null;
  onClearTemplate: () => void;
  archive: Archive | null;
  gamePak: string | undefined;
  busy: boolean;
  activeId: number | null;
  loading: boolean;
  canAdd: boolean;
  onOpenArchive: (path?: string) => void;
  onSelect: (file: FileRow) => void;
  onAdd: (file: FileRow) => void;
  onError: (e: unknown) => void;
};

const FILTERS = [["", "Все"], [".vtex_c", "Текстуры"], [".txt", "Тексты"], [".vmdl_c", "Модели"], [".vpcf_c", "Эффекты"], ["type:audio", "Звуки"]];
const EMPTY: Result = { total: 0, files: [] };

export default function ResourcePanel(props: Props) {
  const { template, archive, loading, gamePak, busy, activeId, canAdd, onOpenArchive, onSelect, onAdd, onError } = props;
  const [pending, setPending] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<string>(template?.filter ?? "");
  const [result, setResult] = useState(EMPTY);
  const [sets,setSets] = useState(false);
  const [heroes,setHeroes] = useState<Hero[]>([]);
  const [chosen,setChosen] = useState<Hero>();
  const [bundles,setBundles] = useState<Bundle[]>([]);
  const [offset,setOffset] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const parsed = parseQuery(query);
  const visible = heroes.filter(h => parsed.hero ? h.codes[0] === parsed.hero.codes[0] : matchesHero(h,query));
  const hero = chosen ?? (visible.length === 1 ? visible[0] : undefined);

  // Старые id не относятся к новому архиву.
  useEffect(() => {
    setResult(EMPTY);
    setHeroes([]);
    setChosen(undefined);
    setBundles([]);
    setOffset(0);
  }, [archive]);

  useEffect(() => {
    if (!sets || !archive || loading) return;
    let stale = false;
    setPending(true);
    invoke<string[]>("hero_folders",{path:archive.path}).then(names => {
      if (!stale) setHeroes(roster(names));
    }).catch(e => !stale && onError(e)).finally(() => !stale && setPending(false));
    return () => { stale=true; };
  },[sets,archive,loading]);

  useEffect(() => {
    if (!archive || loading) return;
    if (sets && !hero) {
      if (heroes.length) setPending(false);
      setBundles([]);
      return;
    }
    setBundles([]);
    setPending(true);
    let stale = false;
    const timer = window.setTimeout(() => {
      invoke<Result>("hero_search", {
        path:archive.path, codes:(sets ? hero : parsed.hero)?.codes ?? [], bundle:sets, offset,
        query:sets ? "" : `${template?.folder ?? ""} ${parsed.rest} ${filter}`,
      })
        .then((r) => {
          if (stale) return;
          if (sets && hero) setBundles(makeBundles(hero,r.files));
          else setResult(r);
          list.current?.scrollTo(0,0);
        })
        .catch((e) => { if (!stale) { setResult(EMPTY); onError(e); } })
        .finally(() => !stale && setPending(false));
    }, 120);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [query, filter, archive, loading, template, sets, hero, heroes.length, offset]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center px-2 pb-2">
        <span className="min-w-0 flex-1 truncate pl-2 font-semibold" title={archive?.path}>
          {archive && archive.path !== gamePak ? archive.base : "Ресурсы Dota 2"}
        </span>
        {gamePak && archive?.path !== gamePak && (
          <button onClick={() => onOpenArchive(gamePak)} disabled={busy} title="Вернуться к ресурсам Dota 2" aria-label="Открыть ресурсы игры" className="icon-btn">
            <Gamepad2 size={16} />
          </button>
        )}
        <button onClick={() => onOpenArchive()} disabled={busy} title="Открыть другой архив VPK" aria-label="Открыть архив" className="icon-btn">
          <FolderOpen size={16} />
        </button>
      </div>
      {loading ? (
        <p className="flex items-center gap-2 px-4 text-muted"><Loader2 size={16} className="animate-spin" />Открываем архив…</p>
      ) : !archive ? (
        <div className="space-y-3 px-4 text-muted">
          <p>{gamePak ? "Откройте архив, чтобы найти файлы игры." : "Выберите pak01_dir.vpk в папке Dota 2 → game → dota."}</p>
          <button className="btn" disabled={busy} onClick={() => onOpenArchive(gamePak)}>{gamePak ? "Открыть ресурсы" : "Выбрать архив"}</button>
        </div>
      ) : (
        <>
          {!template && <div className="mx-2 mb-2 flex gap-1">
            <button className="btn flex-1" aria-pressed={!sets} onClick={() => {setSets(false); props.onBundle(null);}}>Файлы</button>
            <button className="btn flex-1" aria-pressed={sets} title="Наборы героев и скиллов" onClick={() => setSets(true)}>Наборы</button>
          </div>}
          <div className="field mx-2 flex items-center gap-2" onInput={() => {setOffset(0);setChosen(undefined);}}>
            <Search size={15} className="shrink-0 text-muted" />
            <input autoFocus={!!template} value={query} onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {if(e.key === "Escape"){setQuery("");setChosen(undefined);setOffset(0);}}}
              placeholder={template?.hint ?? (sets ? "Герой или скилл" : "Пудж, СФ или имя файла")} aria-label="Поиск по ресурсам игры"
              className="min-w-0 flex-1 bg-transparent py-2 outline-none" />
            {query && <button onClick={() => {setQuery("");setChosen(undefined);setOffset(0);}} aria-label="Очистить поиск"><X size={14} /></button>}
          </div>
          {sets ? <div className="min-h-0 flex-1 space-y-2 overflow-auto p-2">
            <p className="px-1 text-xs text-muted">Наборы · Герои и скиллы</p>
            {hero && <button className="btn w-full" onClick={() => {setChosen(undefined); setQuery("");}}>← Все герои</button>}
            {pending && <p className="p-2 text-muted">Ищем наборы…</p>}
            {!pending && !visible.length && <p className="p-2 text-muted">Герои не найдены. Проверьте имя или откройте архив игры.</p>}
            {!hero && visible.map(h => <button key={h.name} onClick={() => setChosen(h)}
              className="glass block w-full p-3 text-left hover:bg-white/5">{h.name}</button>)}
            {hero && !pending && !bundles.length && <p className="p-2 text-muted">Нет подходящих ресурсов.</p>}
            {hero && bundles.map((b,i) => <button key={b.title} disabled={busy} onClick={() => props.onBundle(b)}
              className={`glass block w-full space-y-1 p-3 text-left hover:bg-white/5 ${props.selectedBundle===b.title?"bg-accent/15":""}`}>
              <span className={i===0?"font-semibold text-accent-hover":"font-medium"}>{b.title}</span>
              <span className="block text-xs text-muted">{b.files.length} файлов</span>
            </button>)}
          </div> : <>
          {template ? (
            <button className="btn mx-2 my-2 justify-between text-accent-hover" title="Показать все ресурсы" onClick={props.onClearTemplate}>
              <span className="truncate">{template.title}</span><X size={14} />
            </button>
          ) : <div className="grid grid-cols-3 gap-1 px-2 py-2 text-xs">
            {FILTERS.map(([f, label]) => (
              <button key={f} data-category={f} onClick={() => { setOffset(0); setFilter(f); }} aria-pressed={filter === f} title={f === "type:audio" ? "VSND, WAV, MP3" : f || "Все типы файлов"}
                className={`rounded-lg px-0.5 py-1 ${filter === f ? "bg-accent/15 text-accent-hover" : "text-muted hover:bg-card hover:text-white"}`}>
                {label}
              </button>
            ))}
          </div>}
          {!pending && !result.total && (
            <div className="space-y-3 px-4 py-3 text-muted">
              <p>Файлы не найдены. Проверьте имя или выберите другой тип.</p>
              <button className="btn" onClick={() => { setQuery(""); setFilter(""); props.onClearTemplate(); }}>Сбросить поиск</button>
            </div>
          )}
          <ul ref={list} inert={pending} className="min-h-0 flex-1 overflow-y-auto">
            {result.files.map((file) => {
              const { Icon, color } = fileIcon(file.path);
              const slash = file.path.lastIndexOf("/");
              return (
                <li key={file.id} className={`group mx-1 flex items-center rounded-lg hover:bg-card ${activeId === file.id ? "bg-card shadow-[inset_2px_0_0_var(--color-accent)]" : ""}`}>
                  <Icon size={16} className={`ml-2 shrink-0 ${color}`} />
                  <button onClick={() => onSelect(file)} title={`${file.path} · ${formatSize(file.size)}`} className="min-w-0 flex-1 px-2 py-1.5 text-left text-xs">
                    <span className="block truncate">{file.path.slice(slash + 1)}</span>
                    <span className="block truncate text-muted">{file.path.slice(0, Math.max(slash, 0))}</span>
                  </button>
                  {canAdd && (
                    <button
                      onClick={() => onAdd(file)}
                      disabled={busy}
                      title="Добавить в мод"
                      aria-label={`Добавить в мод: ${file.path}`}
                      className="icon-btn mr-1 hover:text-accent-hover"
                    >
                      <FilePlus2 size={14} />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="border-t border-line px-3 py-2 text-xs text-muted">
            {pending ? "Ищем…" : `Найдено файлов: ${result.total.toLocaleString("ru")}`}
            {!pending && result.total > result.files.length && <div className="mt-1 flex items-center justify-between">
              <button className="btn" disabled={!offset} onClick={() => setOffset(Math.max(0,offset-500))}>Назад</button>
              {offset+1}–{offset+result.files.length}
              <button className="btn" disabled={offset+result.files.length>=result.total} onClick={() => setOffset(offset+result.files.length)}>Далее</button>
            </div>}
          </div>
          </>}
        </>
      )}
    </div>
  );
}
