import { useEffect, useId, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Settings, Copy, ArrowRight, Hammer, Check, ChevronDown, FileDown, Folder, Gamepad2, Loader2, Minus, PanelLeft, Search, Square, X } from "lucide-react";

import Mark from "./Mark";
import { version } from "../package.json";

type Props = {
  onSettings: () => void;
  home: boolean;
  canReturn: boolean;
  onHome: () => void;
  onReturn: () => void;
  onPanel: () => void;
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

function DestinationMenu({ targets, slot, onSlot }: Pick<Props, "targets" | "slot" | "onSlot">) {
  const paths = [...targets, ""];
  const label = (path: string) => path ? destinationLabel(path) : "Сохранить в файл (.vpk)…";
  const [cursor, setCursor] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const expanded = cursor !== null;
  const selected = paths.indexOf(slot);
  const current = Math.min(cursor ?? (selected < 0 ? paths.length - 1 : selected), paths.length - 1);
  const close = () => setCursor(null);

  useEffect(() => {
    if (!expanded) return;
    function outside(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) setCursor(null);
    }
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("blur", close);
    };
  }, [expanded]);

  useEffect(() => {
    if (expanded) document.getElementById(menuId + current)?.scrollIntoView({ block: "nearest" });
  }, [current, expanded, menuId]);

  function choose(path: string) {
    onSlot(path);
    close();
  }

  return (
    <div ref={root} className="relative min-w-0">
      <button type="button" className="btn destination-trigger" role="combobox"
        aria-label={"Куда сохранить собранный мод · " + label(slot)}
        aria-expanded={expanded} aria-controls={expanded ? menuId : undefined}
        aria-activedescendant={expanded ? menuId + current : undefined}
        title={slot || "Выберите папку при сборке"} onBlur={close}
        onClick={() => expanded ? close() : setCursor(current)}
        onKeyDown={(e) => {
          if (e.ctrlKey || e.metaKey) return;
          switch (e.key) {
            case "ArrowDown": case "ArrowUp":
              setCursor(expanded ? (current + (e.key === "ArrowDown" ? 1 : -1) + paths.length) % paths.length : current);
              break;
            case "Home": setCursor(0); break;
            case "End": setCursor(paths.length - 1); break;
            case "Escape": close(); break;
            case "Enter": case " ":
              if (!e.repeat) expanded ? choose(paths[current]) : setCursor(current);
              break;
            default: return;
          }
          e.preventDefault();
          e.stopPropagation();
        }}>
        <span className="truncate">{label(slot)}</span>
        <ChevronDown size={14} className="shrink-0 transition-transform" />
      </button>
      {expanded && (
        <ul id={menuId} role="listbox" aria-label="Место сборки" className="destination-menu enter"
          onMouseDown={(e) => e.preventDefault()}>
          {paths.map((path, i) => {
            const Icon = !path ? FileDown : /dota_mods[\\/]/i.test(path) ? Folder : Gamepad2;
            return (
              <li key={path} id={menuId + i} role="option" aria-selected={path === slot}
                data-current={i === current} title={path || "Выбрать путь при сборке"}
                onPointerMove={() => setCursor(i)} onClick={() => choose(path)}>
                <Icon size={16} /><span className="flex-1">{label(path)}</span>
                {path === slot && <Check size={15} />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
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
    <header data-tauri-drag-region className="frost-bar relative z-30 flex h-[52px] shrink-0 items-center gap-3 border-b border-line bg-ink/60 pl-4 backdrop-blur-xl">
      <button onClick={props.onHome} className="flex items-center gap-2 rounded-lg py-1 text-sm font-semibold tracking-tight" title="На главную">
        <Mark size={25} />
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
          <DestinationMenu slot={slot} targets={targets} onSlot={onSlot} />
          <button onClick={onBuild} disabled={busy} title="Упаковать сохранённые файлы мода в архив VPK (Ctrl+B)" className="primary build-btn">
            {building ? <Loader2 size={14} className="animate-spin" /> : <Hammer size={14} />}
            {building ? "Сборка…" : "Собрать мод"}
          </button>
        </div>
      )}
      <button onClick={props.onSettings} className="icon-btn" title="Настройки" aria-label="Настройки"><Settings size={18} /></button>
      <span className="h-5 w-px bg-line" />
      <WindowControls onError={onError} />
    </header>
  );
}
