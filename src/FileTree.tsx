import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Folder, FolderOpen } from "lucide-react";
import { fileIcon } from "./fileIcon";

export type TreeNode = { path: string; dir: boolean; size: number; mtime: number };
type Props = { nodes: TreeNode[]; active: string | null; onOpen: (node: TreeNode) => void };

export default function FileTree({ nodes, active, onOpen }: Props) {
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
      const Chevron = isOpen ? ChevronDown : ChevronRight;
      return (
        <li key={node.path}>
          <button
            onClick={() => (node.dir ? toggle(node.path) : onOpen(node))}
            aria-expanded={node.dir ? isOpen : undefined}
            title={node.path}
            style={{ paddingLeft: 8 + depth * 12 }}
            className={`flex h-6 w-full items-center gap-1.5 pr-2 text-left hover:bg-card active:!scale-100 ${
              active === node.path ? "bg-card shadow-[inset_2px_0_0_var(--color-accent)]" : ""
            }`}
          >
            {node.dir ? <Chevron size={12} className="shrink-0 text-muted" /> : <span className="w-3 shrink-0" />}
            <Icon size={14} className={`shrink-0 ${color}`} />
            <span className="truncate font-mono text-xs">{name}</span>
          </button>
          {node.dir && isOpen && (
            <ul className="relative">
              <span aria-hidden className="absolute inset-y-0 w-px bg-line" style={{ left: 14 + depth * 12 }} />
              {render(node.path, depth + 1)}
            </ul>
          )}
        </li>
      );
    });
  }

  if (nodes.length === 0)
    return <p className="px-3 text-muted">Пусто. Найдите файл в ресурсах и нажмите «Взять в мод».</p>;
  return <ul className="min-h-0 flex-1 overflow-auto pb-2">{render("", 0)}</ul>;
}
