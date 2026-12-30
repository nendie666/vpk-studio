import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { FilePlus2, FolderOpen, Gamepad2, Search } from "lucide-react";
import { formatSize, type Archive, type FileRow } from "./App";

type Result = { total: number; files: FileRow[] };
type Props = {
  archive: Archive | null;
  gamePak: string | undefined;
  busy: boolean;
  activeId: number | null;
  title?: string;
  canAdd: boolean;
  onOpenArchive: (path?: string) => void;
  onSelect: (file: FileRow) => void;
  onAdd: (file: FileRow) => void;
  onError: (e: unknown) => void;
};

const FILTERS = ["", ".vtex_c", ".vmdl_c", ".vpcf_c", ".vsnd_c", ".txt"];
const EMPTY: Result = { total: 0, files: [] };

export default function ResourcePanel(props: Props) {
  const { archive, title = "Ресурсы Dota 2", gamePak, busy, activeId, canAdd, onOpenArchive, onSelect, onAdd, onError } = props;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [result, setResult] = useState(EMPTY);

  // Старые id не относятся к новому архиву.
  useEffect(() => {
    setResult(EMPTY);
  }, [archive]);

  useEffect(() => {
    if (!archive) return;
    let stale = false;
    const timer = window.setTimeout(() => {
      invoke<Result>("search_files", { query: `${query} ${filter}` })
        .then((r) => !stale && setResult(r))
        .catch((e) => !stale && onError(e));
    }, 120);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [query, filter, archive]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 px-3 py-1.5">
        <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
        {gamePak && (
          <button onClick={() => onOpenArchive(gamePak)} disabled={busy} title={gamePak} aria-label="Открыть ресурсы игры" className="text-muted hover:text-slate-100">
            <Gamepad2 size={14} />
          </button>
        )}
        <button onClick={() => onOpenArchive()} disabled={busy} title="Открыть другой VPK" aria-label="Открыть другой VPK" className="text-muted hover:text-slate-100">
          <FolderOpen size={14} />
        </button>
      </div>

      {!archive ? (
        <p className="px-3 text-muted">
          {gamePak ? "Нажмите значок геймпада, чтобы открыть архив игры." : "Dota 2 не найдена. Откройте pak01_dir.vpk вручную."}
        </p>
      ) : (
        <>
          <label className="mx-2 flex items-center gap-2 rounded-md border border-line bg-ink px-2 focus-within:border-accent">
            <Search size={13} className="text-muted" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setQuery("")}
              placeholder="axe .vmdl_c"
              aria-label="Поиск по ресурсам игры"
              className="min-w-0 flex-1 bg-transparent py-1 font-mono text-xs outline-none"
            />
          </label>
          <div className="flex flex-wrap gap-1 px-2 py-1.5 font-mono text-xs">
            {FILTERS.map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                aria-pressed={filter === f}
                className={`rounded px-1.5 py-0.5 ${filter === f ? "bg-card text-slate-100" : "text-muted hover:text-slate-100"}`}
              >
                {f || "все"}
              </button>
            ))}
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {result.files.map((file) => {
              const slash = file.path.lastIndexOf("/");
              return (
                <li key={file.id} className={`group flex items-center hover:bg-card ${activeId === file.id ? "bg-card shadow-[inset_2px_0_0_accent]" : ""}`}>
                  <button onClick={() => onSelect(file)} title={file.path} className="min-w-0 flex-1 px-3 py-0.5 text-left font-mono text-xs">
                    <span className="block truncate">{file.path.slice(slash + 1)}</span>
                    <span className="block truncate text-muted">{file.path.slice(0, Math.max(slash, 0))}</span>
                  </button>
                  <span className="shrink-0 px-1 font-mono text-xs text-muted">{formatSize(file.size)}</span>
                  {canAdd && (
                    <button
                      onClick={() => onAdd(file)}
                      disabled={busy}
                      title="Взять в мод"
                      aria-label={`Взять в мод: ${file.path}`}
                      className="mr-1 rounded p-1 text-muted opacity-0 hover:text-accent focus:opacity-100 group-hover:opacity-100"
                    >
                      <FilePlus2 size={14} />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="border-t border-line px-3 py-0.5 font-mono text-xs text-muted">
            {result.total.toLocaleString("ru")} найдено
            {result.total > result.files.length && `, показано ${result.files.length}`}
          </div>
        </>
      )}
    </div>
  );
}
