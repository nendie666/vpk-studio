import { useEffect, useMemo, useState } from "react";
import { ChevronRight, Folder, FolderOpen, RotateCcw } from "lucide-react";
import { fileIcon } from "./fileIcon";

export type TreeNode = { path: string; dir: boolean; size: number; mtime: number };
type Props = { busy: boolean; onRestore: (node: TreeNode) => void; onBrowse: () => void; nodes: TreeNode[]; active: string | null; onOpen: (node: TreeNode) => void };

export default function FileTree({ nodes, active, onOpen, onBrowse, onRestore, busy }: Props) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const children = useMemo(() => {
    const map = new Map<string, TreeNode[]>();
    for (const node of nodes) {
      const parent = node.path.slice(0, Math.max(node.path.lastIndexOf("/"), 0));
      const list = map.get(parent);
      if (list) list.push(node);
      else map.set(parent, [node]);
    }
    for (const list of map.values())
      list.sort((a, b) => Number(b.dir) - Number(a.dir) || a.path.localeCompare(b.path));
    return map;
  }, [nodes]);

  useEffect(() => {
    if (!active) return;
    setExpanded((old) => {
      const next = new Set(old);
      for (let i = active.indexOf("/"); i >= 0; i = active.indexOf("/", i + 1)) next.add(active.slice(0, i));
      return next;
    });
  }, [active]);

  function toggle(path: string) {
    setExpanded((old) => {
      const next = new Set(old);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  }

  function render(parent: string, depth: number): React.ReactNode {
    return children.get(parent)?.map((node) => {
      const name = node.path.slice(node.path.lastIndexOf("/") + 1);
      const isOpen = expanded.has(node.path);
      const { Icon, color } = node.dir
        ? { Icon: isOpen ? FolderOpen : Folder, color: "text-muted" }
        : fileIcon(name);
      return (
        <li key={node.path}>
          <div className="flex items-center">
          <button
            onClick={() => (node.dir ? toggle(node.path) : onOpen(node))}
            aria-expanded={node.dir ? isOpen : undefined}
            title={node.path}
            style={{ paddingLeft: depth ? 4 : 8 }}
            className={`flex h-8 min-w-0 flex-1 rounded-lg items-center gap-1.5 pr-2 text-left hover:bg-card active:!scale-100 ${
              active === node.path ? "bg-card shadow-[inset_2px_0_0_var(--color-accent)]" : ""
            }`}
          >
            {node.dir ? <ChevronRight size={12} className={`shrink-0 text-muted transition-transform ${isOpen ? "rotate-90" : ""}`} /> : <span className="w-3 shrink-0" />}
            <Icon size={14} className={`shrink-0 ${color}`} />
            <span className="truncate text-xs">{name}</span>
          </button>
          {!node.dir && (
            <button disabled={busy} className="icon-btn hover:text-accent-hover" title="Вернуть оригинал из Dota 2"
              aria-label={`Вернуть оригинал из Dota 2 — ${name}`} onClick={() => onRestore(node)}>
              <RotateCcw size={14} />
            </button>
          )}
          </div>
          {node.dir && isOpen && (
            <div className="branch grid">
              <ul className="overflow-hidden border-l border-line" style={{ marginLeft: 14, paddingLeft: 1 }}>
                {render(node.path, depth + 1)}
              </ul>
            </div>
          )}
        </li>
      );
    });
  }

  if (nodes.length === 0)
    return (
      <div className="space-y-3 px-4 py-2 text-muted">
        <p>Папка пока пустая. Найдите файл игры и нажмите «Добавить в мод».</p>
        <button className="btn" onClick={onBrowse}>Открыть ресурсы</button>
      </div>
    );
  return <ul className="min-h-0 flex-1 overflow-auto px-1 pb-2">{render("", 0)}</ul>;
}
