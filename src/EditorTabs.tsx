import { useEffect, useRef } from "react";
import { Home, X } from "lucide-react";
import { fileIcon } from "./fileIcon";
import type { Selected } from "./Preview";

export type Tab = Selected & { key: string };
export type Bench = { tabs: Tab[]; active: string | null };

/** Убирает вкладки; если закрыта активная, выбирает соседнюю. */
export function removeTabs(bench: Bench, drop: (tab: Tab) => boolean): Bench {
  const tabs = bench.tabs.filter((t) => !drop(t));
  if (bench.active === null || tabs.some((t) => t.key === bench.active)) return { tabs, active: bench.active };
  const index = bench.tabs.findIndex((t) => t.key === bench.active);
  const next = bench.tabs.slice(index + 1).find((t) => !drop(t)) ?? tabs[tabs.length - 1];
  return { tabs, active: next?.key ?? null };
}

type Props = Bench & {
  dirty: Set<string>;
  onActivate: (key: string | null) => void;
  onClose: (key: string) => void;
};

export default function EditorTabs({ tabs, active, dirty, onActivate, onClose }: Props) {
  const current = useRef<HTMLDivElement>(null);
  useEffect(() => {
    current.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  return (
    <div className="flex h-9 shrink-0 border-b border-line bg-panel">
      <button
        onClick={() => onActivate(null)}
        title="Стартовый экран"
        aria-label="Стартовый экран"
        className={`flex w-10 shrink-0 items-center justify-center border-r border-line ${active === null ? "bg-ink text-slate-100" : "text-muted hover:bg-card"}`}
      >
        <Home size={14} />
      </button>
      <div role="tablist" className="ide-tabs flex min-w-0 flex-1 overflow-x-auto">
        {tabs.map((tab) => {
          const name = tab.path.split("/").pop() ?? tab.path;
          const { Icon, color } = fileIcon(name);
          const isActive = tab.key === active;
          const unsaved = dirty.has(tab.key);
          return (
            <div
              key={tab.key}
              ref={isActive ? current : undefined}
              onMouseDown={(e) => e.button === 1 && e.preventDefault()}
              onAuxClick={(e) => e.button === 1 && onClose(tab.key)}
              className={`group relative flex max-w-60 shrink-0 items-center border-r border-line pr-1.5 ${isActive ? "bg-ink" : "text-muted hover:bg-card"}`}
            >
              {isActive && <span aria-hidden className="absolute inset-x-0 top-0 h-px bg-accent" />}
              <button
                role="tab"
                aria-selected={isActive}
                onClick={() => onActivate(tab.key)}
                title={`${tab.source === "mod" ? "Мод" : "Игра"}: ${tab.path}`}
                className="flex h-full min-w-0 items-center gap-1.5 pl-3 pr-2"
              >
                <Icon size={14} className={`shrink-0 ${color}`} />
                <span className={`truncate font-mono text-xs ${tab.source === "vpk" ? "italic" : ""}`}>{name}</span>
              </button>
              <button
                onClick={() => onClose(tab.key)}
                aria-label={`Закрыть ${name}${unsaved ? ", есть несохранённые изменения" : ""}`}
                title="Закрыть (Ctrl+W)"
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded hover:bg-white/10"
              >
                {unsaved && <span className="h-2 w-2 rounded-full bg-accent group-hover:hidden" />}
                <X size={13} className={unsaved ? "hidden group-hover:block" : isActive ? "" : "opacity-0 group-hover:opacity-100"} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
