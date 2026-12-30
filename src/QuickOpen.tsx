import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Loader2, Search, X } from "lucide-react";
import type { FileRow } from "./files";
import type { TreeNode } from "./FileTree";
import { fileIcon } from "./fileIcon";

type Props = {
  nodes: TreeNode[];
  hasArchive: boolean;
  loading: boolean;
  canAdd: boolean;
  onBrowse: () => void;
  onOpenMod: (node: TreeNode) => void;
  onOpenVpk: (file: FileRow) => void;
  onAdd: (file: FileRow) => void;
  onClose: () => void;
  onError: (e: unknown) => void;
};

type Item = { key: string; path: string; where: string; open: () => void; add?: () => void };

export default function QuickOpen(props: Props) {
  const { nodes, hasArchive, loading, canAdd, onClose } = props;
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState(false);
  const [found, setFound] = useState<FileRow[]>([]);
  const [index, setIndex] = useState(0);
  const selected = useRef<HTMLLIElement>(null);

  useEffect(() => {
    setFound([]);
    setPending(!!(hasArchive && query.trim()));
    if (!hasArchive || loading || !query.trim()) return;
    let stale = false;
    const timer = window.setTimeout(() => {
      invoke<{ files: FileRow[] }>("search_files", { query })
        .then((r) => !stale && setFound(r.files.slice(0, 30)))
        .catch((e) => !stale && props.onError(e))
        .finally(() => !stale && setPending(false));
    }, 100);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [query, hasArchive, loading]);

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const items: Item[] = [
    ...nodes
      .filter((n) => !n.dir && words.every((w) => n.path.toLowerCase().includes(w)))
      .slice(0, 8)
      .map((n) => ({ key: `mod:${n.path}`, path: n.path, where: "мод", open: () => props.onOpenMod(n) })),
    ...found.map((f) => ({
      key: `vpk:${f.id}`,
      path: f.path,
      where: "игра",
      open: () => props.onOpenVpk(f),
      add: canAdd ? () => props.onAdd(f) : undefined,
    })),
  ];
  const at = Math.min(index, Math.max(items.length - 1, 0));

  useEffect(() => {
    selected.current?.scrollIntoView({ block: "nearest" });
  }, [at]);

  function run(item: Item | undefined, add: boolean) {
    if (!item) return;
    onClose();
    if (add && item.add) item.add();
    else item.open();
  }

  function onKey(e: React.KeyboardEvent) {
    if (e.key === "Escape") onClose();
    else if (e.key === "Enter") run(items[at], e.ctrlKey || e.metaKey);
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      if (items.length) setIndex((at + step + items.length) % items.length);
    }
  }

  return (
    <div className="shade" onMouseDown={onClose}>
      <div
        role="dialog" aria-modal
        aria-label="Быстрый поиск"
        onMouseDown={(e) => e.stopPropagation()}
        className="modal w-[640px]"
      >
        <div className="flex items-center gap-2 border-b border-line px-3">
          {loading || pending ? <Loader2 size={15} className="animate-spin text-muted" /> : <Search size={15} className="text-muted" />}
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={onKey}
            placeholder="Введите имя файла или героя, например axe"
            aria-label="Запрос"
            className="min-w-0 flex-1 bg-transparent py-4 text-sm outline-none"
          />
          <button onClick={onClose} className="icon-btn" title="Закрыть (Esc)" aria-label="Закрыть"><X size={17} /></button>
        </div>
        {!hasArchive && !loading && (
          <button onClick={props.onBrowse} className="m-3 text-accent-hover">Выбрать архив Dota 2 для поиска в игре</button>
        )}
        <ul className="max-h-[50vh] overflow-y-auto p-2">
          {items.map((item, i) => {
            const name = item.path.split("/").pop() ?? item.path;
            const { Icon, color } = fileIcon(name);
            return (
              <li key={item.key} ref={i === at ? selected : undefined}>
                <button
                  onClick={(e) => run(item, e.ctrlKey || e.metaKey)}
                  onMouseMove={() => setIndex(i)}
                  className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left active:!scale-100 ${i === at ? "bg-accent/12" : ""}`}
                >
                  <Icon size={14} className={`shrink-0 ${color}`} />
                  <span className="max-w-[52%] truncate font-medium">{name}</span>
                  <span className="min-w-0 flex-1 truncate text-xs text-muted">{item.path}</span>
                  <span className="shrink-0 text-xs text-muted">{item.where}</span>
                </button>
              </li>
            );
          })}
          {items.length === 0 && (
            <li className="px-3 py-4 text-muted">
              {loading ? "Открываем ресурсы…" : pending ? "Ищем…" : query ? "Ничего не найдено. Попробуйте часть имени." : "Введите имя файла из мода или из игры"}
            </li>
          )}
        </ul>
        <p className="border-t border-line px-3 py-1.5 text-xs text-muted">
          Enter — открыть{canAdd && " · Ctrl+Enter — добавить в мод"} · Esc — закрыть
        </p>
      </div>
    </div>
  );
}
