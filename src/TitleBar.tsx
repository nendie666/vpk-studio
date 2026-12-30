import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Settings, Copy, ArrowRight, Hammer, Keyboard, Loader2, Minus, PanelLeft, Search, Square, X } from "lucide-react";

import { version } from "../package.json";

type Props = {
  onSettings: () => void;
  home: boolean;
  canReturn: boolean;
  onHome: () => void;
  onReturn: () => void;
  onPanel: () => void;
  onKeys: () => void;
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
export function destinationLabel(path: string) {
  const folder = path.split(/[\\/]/).slice(-2)[0] ?? "";
  const labels: Record<string, string> = {
    dota_russian: "В игру · Русский",
    dota_schinese: "В игру · Китайский",
    dota_koreana: "В игру · Корейский",
    dota_mods: "В папку модов",
  };
  return labels[folder] ?? folder;
}

function WindowControls({ onError }: { onError: (e: unknown) => void }) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isTauri()) return;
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
    <div className="flex h-full shrink-0" inert={!isTauri()}>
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
    <header data-tauri-drag-region className="frost-bar flex h-[52px] shrink-0 items-center gap-3 border-b border-line bg-ink/60 pl-4 backdrop-blur-xl">
      <button onClick={props.onHome} className="flex items-center gap-2 rounded-lg py-1 text-sm font-semibold tracking-tight" title="На главную">
        <img src={new URL("./assets/mark.svg", import.meta.url).href} draggable={false} width="25" alt="" />
        VPK Studio <span className="text-[10px] font-medium text-muted">v{version}</span>
      </button>
      {!props.home && (
        <button className="icon-btn" onClick={props.onPanel} title={"Свернуть или раскрыть панель (Ctrl+\\)"} aria-label="Боковая панель"><PanelLeft size={17} /></button>
      )}
      {!props.home && project && <span className="max-w-40 truncate text-muted max-lg:hidden" title={project.root}>{project.name}</span>}
      <div data-tauri-drag-region className="flex h-full min-w-0 flex-1 items-center justify-center">
        <button onClick={onSearch} title="Найти файл по имени или пути (Ctrl+P)"
          className={`flex h-8 min-w-0 items-center gap-2 rounded-lg border border-line bg-white/4 px-2.5 text-muted hover:border-white/25 hover:text-slate-200 ${props.home && !props.canReturn ? "absolute left-1/2 w-[31%] -translate-x-1/2" : "w-[75%] max-w-96"}`}>
          <Search size={15} className="shrink-0" />
          <span className="min-w-0 flex-1 truncate text-left">Поиск файлов</span>
          <kbd className="shrink-0 text-[11px]">Ctrl + P</kbd>
        </button>
      </div>
      {props.home && props.canReturn && (
        <button className="btn" onClick={props.onReturn}>К работе <ArrowRight size={14} /></button>
      )}
      {!props.home && project && (
        <div className="flex items-center gap-2">
            <select value={slot} aria-label="Куда сохранить собранный мод" title={slot || "Выберите папку при сборке"}
              onChange={(e) => onSlot(e.target.value)} className="field h-8 max-w-56 text-xs text-muted">
              {targets.map((t) => <option key={t} value={t} title={t}>{destinationLabel(t)}</option>)}
              <option value="">Сохранить в файл (.vpk)...</option>
            </select>
          <button onClick={onBuild} disabled={busy} title="Упаковать сохранённые файлы мода в архив VPK (Ctrl+B)" className="primary">
            {building ? <Loader2 size={14} className="animate-spin" /> : <Hammer size={14} />}
            {building ? "Сборка…" : "Собрать мод"}
          </button>
        </div>
      )}
      <button onClick={props.onKeys} className="icon-btn" title="Горячие клавиши" aria-label="Горячие клавиши"><Keyboard size={19} /></button>
      <button onClick={props.onSettings} className="icon-btn" title="Настройки (Ctrl+,)" aria-label="Настройки"><Settings size={18} /></button>
      <span className="h-5 w-px bg-line" />
      <WindowControls onError={onError} />
    </header>
  );
}
