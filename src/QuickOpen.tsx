import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Loader2, Search } from "lucide-react";
import type { FileRow } from "./App";
import type { TreeNode } from "./FileTree";
import { fileIcon } from "./fileIcon";

type Props = {
  nodes: TreeNode[];
  hasArchive: boolean;
  loading: boolean;
  canAdd: boolean;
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
  const [found, setFound] = useState<FileRow[]>([]);
  const [index, setIndex] = useState(0);
  const selected = useRef<HTMLLIElement>(null);

  useEffect(() => {
    setFound([]);
    if (!hasArchive || loading || !query.trim()) return;
    let stale = false;
    const timer = window.setTimeout(() => {
      invoke<{ files: FileRow[] }>("search_files", { query })
        .then((r) => !stale && setFound(r.files.slice(0, 30)))
        .catch((e) => !stale && props.onError(e));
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
    <div className="fixed inset-x-0 bottom-0 top-[38px] z-40 flex items-start justify-center bg-black/55 pt-4" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label="Быстрый поиск"
        onMouseDown={(e) => e.stopPropagation()}
        className="animate-modal w-[640px] max-w-[90vw] overflow-hidden rounded-xl border border-white/10 bg-card shadow-2xl shadow-black/50"
      >
        <div className="flex items-center gap-2 border-b border-line px-3">
          {loading ? <Loader2 size={15} className="animate-spin text-muted" /> : <Search size={15} className="text-muted" />}
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={onKey}
            placeholder="Имя, путь или расширение"
            aria-label="Запрос"
            className="flex-1 bg-transparent py-3 font-mono outline-none"
          />
        </div>
        <ul className="max-h-96 overflow-y-auto py-1">
          {items.map((item, i) => {
            const name = item.path.split("/").pop() ?? item.path;
            const { Icon, color } = fileIcon(name);
            return (
              <li key={item.key} ref={i === at ? selected : undefined}>
                <button
                  onClick={(e) => run(item, e.ctrlKey || e.metaKey)}
                  onMouseMove={() => setIndex(i)}
                  className={`flex w-full items-center gap-2 px-3 py-1 text-left active:!scale-100 ${i === at ? "bg-white/[0.06] shadow-[inset_2px_0_0_var(--color-accent)]" : ""}`}
                >
                  <Icon size={14} className={`shrink-0 ${color}`} />
                  <span className="shrink-0 font-mono text-xs">{name}</span>
                  <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted">{item.path}</span>
                  <span className="shrink-0 text-xs text-muted">{item.where}</span>
                </button>
              </li>
            );
          })}
          {items.length === 0 && (
            <li className="px-3 py-4 text-muted">
              {loading ? "Читаю архив игры…" : query ? "Ничего не найдено" : "Введите имя файла из мода или из игры"}
            </li>
          )}
        </ul>
        <p className="border-t border-line px-3 py-1.5 text-xs text-muted">
          Enter открывает файл{canAdd && ", Ctrl+Enter берёт файл игры в мод"}
        </p>
      </div>
    </div>
  );
}
