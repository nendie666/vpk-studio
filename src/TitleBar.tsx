import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, Hammer, Loader2, Minus, Package, Search, Square, X } from "lucide-react";

type Props = {
  project: { root: string; name: string } | null;
  targets: string[];
  slot: string;
  onSlot: (slot: string) => void;
  onSearch: () => void;
  onBuild: () => void;
  building: boolean;
  busy: boolean;
  onError: (e: unknown) => void;
};

const CONTROL = "flex h-full w-[46px] items-center justify-center text-slate-300 active:!scale-100";
const shortPath = (p: string) => p.split(/[\\/]/).slice(-2).join("/");

function WindowControls({ onError }: { onError: (e: unknown) => void }) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    const window_ = getCurrentWindow();
    let disposed = false;
    let stop: (() => void) | undefined;
    const sync = () => window_.isMaximized().then((v) => !disposed && setMaximized(v)).catch(onError);
    sync();
    window_
      .onResized(sync)
      .then((unlisten) => (disposed ? unlisten() : (stop = unlisten)))
      .catch(onError);
    return () => {
      disposed = true;
      stop?.();
    };
  }, []);

  const run = (action: "minimize" | "toggleMaximize" | "close") => () => getCurrentWindow()[action]().catch(onError);

  return (
    <div className="flex h-full shrink-0">
      <button className={`${CONTROL} hover:bg-white/10`} onClick={run("minimize")} aria-label="Свернуть">
        <Minus size={15} strokeWidth={1.4} />
      </button>
      <button className={`${CONTROL} hover:bg-white/10`} onClick={run("toggleMaximize")} aria-label={maximized ? "Восстановить" : "Развернуть"}>
        {maximized ? <Copy size={12} strokeWidth={1.4} className="-scale-x-100" /> : <Square size={12} strokeWidth={1.4} />}
      </button>
      <button className={`${CONTROL} hover:bg-[#c42b1c] hover:text-white`} onClick={run("close")} aria-label="Закрыть">
        <X size={16} strokeWidth={1.4} />
      </button>
    </div>
  );
}

export default function TitleBar(props: Props) {
  const { project, targets, slot, onSlot, onSearch, onBuild, building, busy, onError } = props;
  return (
    <header data-tauri-drag-region className="flex h-[38px] shrink-0 items-center border-b border-line bg-panel">
      <div data-tauri-drag-region className="flex h-full shrink-0 items-center gap-2 pl-3 pr-4">
        <span className="pointer-events-none flex h-5 w-5 items-center justify-center rounded-[5px] bg-accent text-ink">
          <Package size={13} strokeWidth={2.2} />
        </span>
        <span className="pointer-events-none font-semibold tracking-tight">VPK Studio</span>
        <span className="pointer-events-none rounded border border-line px-1 font-mono text-[10px] text-muted">1.0</span>
      </div>

      <div data-tauri-drag-region className="flex h-full min-w-0 flex-1 items-center justify-center gap-2 px-2">
        <button
          onClick={onSearch}
          className="flex h-[26px] w-72 min-w-24 shrink items-center gap-2 rounded-md border border-line bg-ink px-2 text-muted hover:border-white/20 hover:text-slate-300"
        >
          <Search size={13} className="shrink-0" />
          <span className="min-w-0 flex-1 truncate text-left">Быстрый поиск</span>
          <kbd className="shrink-0 font-mono text-[10px]">Ctrl+P</kbd>
        </button>
        <span data-tauri-drag-region className="max-w-40 truncate px-2 font-medium max-lg:hidden" title={project?.root}>
          {project ? project.name : <span className="pointer-events-none text-muted">мод не открыт</span>}
        </span>
        <select
          value={slot}
          aria-label="Слот игры для сборки"
          title={slot || "Путь спросим при сборке"}
          onChange={(e) => onSlot(e.target.value)}
          className="h-[26px] min-w-0 max-w-60 shrink rounded-md border border-line bg-ink px-1 font-mono text-[11px] text-slate-300 outline-none"
        >
          {targets.map((t) => <option key={t} value={t}>{shortPath(t)}</option>)}
          <option value="">Другой файл…</option>
        </select>
        <button
          onClick={onBuild}
          disabled={!project || busy}
          title="Собрать мод (Ctrl+B)"
          className="flex h-[26px] shrink-0 items-center gap-1.5 rounded-md bg-accent px-3 font-medium text-ink hover:bg-accent-hover disabled:opacity-40"
        >
          {building ? <Loader2 size={13} className="animate-spin" /> : <Hammer size={13} />}
          {building ? "Сборка…" : "Собрать мод"}
        </button>
      </div>

      <WindowControls onError={onError} />
    </header>
  );
}
