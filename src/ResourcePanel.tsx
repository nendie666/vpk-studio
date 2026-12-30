import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { FilePlus2, FolderOpen, Gamepad2, Loader2, Search, X } from "lucide-react";
import { fileIcon } from "./fileIcon";
import { formatSize, type Archive, type FileRow } from "./files";

import type { Template } from "./templates";

type Result = { total: number; files: FileRow[] };
type Props = {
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

  // Старые id не относятся к новому архиву.
  useEffect(() => {
    setResult(EMPTY);
  }, [archive]);

  useEffect(() => {
    if (!archive || loading) return;
    setPending(true);
    let stale = false;
    const timer = window.setTimeout(() => {
      invoke<Result>("search_files", { query: `${template?.folder ?? ""} ${query} ${filter}` })
        .then((r) => !stale && setResult(r))
        .catch((e) => { if (!stale) { setResult(EMPTY); onError(e); } })
        .finally(() => !stale && setPending(false));
    }, 120);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [query, filter, archive, loading, template]);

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
          <div className="field mx-2 flex items-center gap-2">
            <Search size={15} className="shrink-0 text-muted" />
            <input autoFocus={!!template} value={query} onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setQuery("")}
              placeholder={template?.hint ?? "Имя файла, например axe"} aria-label="Поиск по ресурсам игры"
              className="min-w-0 flex-1 bg-transparent py-2 outline-none" />
            {query && <button onClick={() => setQuery("")} aria-label="Очистить поиск"><X size={14} /></button>}
          </div>
          {template ? (
            <button className="btn mx-2 my-2 justify-between text-accent-hover" title="Показать все ресурсы" onClick={props.onClearTemplate}>
              <span className="truncate">{template.title}</span><X size={14} />
            </button>
          ) : <div className="grid grid-cols-3 gap-1 px-2 py-2 text-xs">
            {FILTERS.map(([f, label]) => (
              <button key={f} data-category={f} onClick={() => setFilter(f)} aria-pressed={filter === f} title={f === "type:audio" ? "VSND, WAV, MP3" : f || "Все типы файлов"}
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
          <ul inert={pending} className="min-h-0 flex-1 overflow-y-auto">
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
            {!pending && result.total > result.files.length && `, показано ${result.files.length}`}
          </div>
        </>
      )}
    </div>
  );
}
