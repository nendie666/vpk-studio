import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { Check, CodeXml, ExternalLink, FolderOpen, Info, Layers, Palette, RotateCcw, Settings2, X } from "lucide-react";
import HotkeysPanel from "./HotkeysPanel";
import { destinationLabel } from "./TitleBar";
import { defaults, isGamePak, themes, type SettingsModel, type Theme } from "./preferences";
import { version } from "../package.json";

const pages = [
  ["appearance", "Оформление и темы", Palette],
  ["paths", "Пути и сборка", Layers],
  ["editor", "Редактор", CodeXml],
  ["about", "О программе", Info],
] as const;
export type SettingsPage = typeof pages[number][0];

function Switch({ label, hint, value, onChange }: {
  label: string; hint: string; value: boolean; onChange: (v: boolean) => void;
}) {
  return (
    <button className="pref-switch" role="switch" aria-checked={value} aria-label={label} onClick={() => onChange(!value)}>
      <span><strong>{label}</strong><small>{hint}</small></span>
      <span aria-hidden className="switch-track" />
    </button>
  );
}

function Folder({ label, path, fallback, onChange, disabled }: {
  label: string; path: string; fallback: string; disabled?: boolean; onChange: (v: string) => Promise<void> | void;
}) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  async function pick(reset: boolean) {
    setPending(true);
    setError("");
    try {
      const selected = reset ? "" : await open({ directory: true, title: label, defaultPath: path || undefined });
      if (selected !== null) await onChange(selected);
    } catch (e) {
      setError(String(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <div>
      <strong>{label}</strong>
      <div className="mt-2 flex items-center gap-2">
        <span className="field selectable min-w-0 flex-1 truncate py-2 text-xs" title={path || fallback}>{path || fallback}</span>
        <button className="btn" disabled={pending || disabled} onClick={() => pick(false)}><FolderOpen size={15} />Выбрать</button>
        {path && <button className="icon-btn" disabled={pending || disabled} onClick={() => pick(true)} title="Вернуть значение по умолчанию" aria-label={"Сбросить " + label}><RotateCcw size={15} /></button>}
      </div>
      {error && <p className="mt-1 text-xs text-rose-300" role="alert">{error}</p>}
    </div>
  );
}

export default function Settings({ model, initial, onClose }: {
  model: SettingsModel; initial: SettingsPage; onClose: () => void;
}) {
  const { prefs, theme, update, dota, gameError, changeGame, recommended } = model;
  const [page, setPage] = useState(initial);
  const [linkError, setLinkError] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const targets = dota?.targets ?? [];
  const detected = dota?.vpks.find(isGamePak)?.split(/[\\/]/).slice(0, -3).join("\\");
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog ref={dialog} className="modal settings m-auto text-slate-200 backdrop:bg-black/60 backdrop:backdrop-blur-sm"
      aria-label="Настройки" onCancel={onClose} onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onClose();
      }}>
      <div className="flex items-center gap-2.5 border-b border-line px-5 py-3">
        <Settings2 size={19} className="text-accent-hover" />
        <h2 className="text-lg font-semibold">Настройки</h2>
        <button className="icon-btn ml-auto" aria-label="Закрыть" onClick={onClose}><X size={18} /></button>
      </div>
      <div className="flex min-h-0 flex-1">
        <nav className="pref-nav" aria-label="Разделы настроек">
          {pages.map(([key, title, Icon]) => (
            <button key={key} aria-current={page === key ? "page" : undefined} onClick={() => setPage(key)}>
              <Icon size={16} />{title}
            </button>
          ))}
        </nav>
        <section key={page} className="enter min-w-0 flex-1 overflow-y-auto p-5">
          <h3 className="mb-4 text-base font-semibold">{pages.find(([key]) => page === key)?.[1]}</h3>
          {page === "appearance" && <>
            <div className="mb-3 grid grid-cols-2 gap-2.5">
              {(Object.keys(themes) as Theme[]).map((id) => (
                <button key={id} className="theme-option" aria-pressed={prefs.theme === id} onClick={() => update({ theme: id })}>
                  <span className="theme-sample" data-sample={id}><i /><i /><i /></span>
                  <span className="flex items-center justify-between gap-1">{themes[id]}{prefs.theme === id && <Check size={15} className="shrink-0 text-accent-hover" />}</span>
                </button>
              ))}
            </div>
            <small>Сейчас выбрана тема «{themes[theme]}». В режиме «Авто» зима длится с 1 декабря по 5 января включительно.</small>
            <Switch label="Падающий снег" hint="Только в зимней теме, пока включены анимации." value={prefs.snow} onChange={(snow) => update({ snow })} />
            <Switch label="Анимации" hint="Плавные переходы и эффекты интерфейса." value={prefs.animations} onChange={(animations) => update({ animations })} />
          </>}
          {page === "paths" && <div className="space-y-5">
            <div>
              <Folder disabled={!dota} label="Папка Dota 2" path={prefs.gameDir} fallback={detected || (dota ? "Автопоиск в Steam" : "Поиск…")} onChange={changeGame} />
              {gameError ? <p role="alert" className="mt-1 text-xs text-rose-300">{gameError}</p> :
                <small>{prefs.gameDir ? "Сброс вернёт автоматический поиск в Steam." : "Можно указать папку dota 2 beta или game вручную."}</small>}
            </div>
            <label className="block"><strong>Слот сборки по умолчанию</strong>
              <select className="field mt-2 w-full py-2" value={prefs.slot} disabled={!dota} onChange={(e) => update({ slot: e.target.value })}>
                <option value="auto">Авто · {recommended ? destinationLabel(recommended) : "Отдельный файл"}</option>
                {targets.map((target) => <option key={target} title={target} value={target}>{destinationLabel(target)}</option>)}
                {prefs.slot && prefs.slot !== "auto" && !targets.includes(prefs.slot) && <option value={prefs.slot} disabled>Слот недоступен · Сборка в файл</option>}
                <option value="">Сохранить в файл (.vpk)…</option>
              </select>
              <small>При сборке можно выбрать другой вариант в верхней панели.</small>
            </label>
            <div>
              <Folder label="Папка проектов модов" path={prefs.projectsDir} fallback="Документы → VPK Studio Projects" onChange={(projectsDir) => update({ projectsDir })} />
              <small>Здесь появятся новые моды. Существующие проекты останутся на месте.</small>
            </div>
          </div>}
          {page === "editor" && <>
            <label className="flex items-center justify-between" htmlFor="pref-size"><strong>Размер шрифта в редакторе кода</strong><output>{prefs.fontSize} px</output></label>
            <div className="my-3 flex items-center gap-3">
              <input id="pref-size" className="flex-1 accent-accent" type="range" min="10" max="28" step=".5" value={prefs.fontSize} onChange={(e) => update({ fontSize: e.target.valueAsNumber })} />
              <button className="icon-btn" title="Вернуть исходный размер" onClick={() => update({ fontSize: defaults.fontSize })}><RotateCcw size={15} /></button>
            </div>
            <pre className="overflow-auto rounded-xl bg-black/25 p-4 font-mono" style={{ fontSize: prefs.fontSize }}><span className="text-accent-hover">"HeroName"</span>  "Axe"</pre>
            <Switch label="Пиксельная сетка по умолчанию" hint="Видна при масштабе от 500%. Клавиша G переключает её на холсте." value={prefs.grid} onChange={(grid) => update({ grid })} />
          </>}
          {page === "about" && <>
            <div className="flex items-center gap-3 rounded-xl bg-white/5 p-3">
              <img src={new URL("./assets/mark.svg", import.meta.url).href} alt="" width="34" />
              <strong>VPK Studio · v{version}</strong>
              <a className="ml-auto flex items-center gap-1 text-accent-hover hover:underline" href="https://github.com" target="_blank" rel="noreferrer"
                onClick={(e) => {
                  if (!isTauri()) return;
                  e.preventDefault();
                  invoke("open_repository").catch(() => setLinkError(true));
                }}>GitHub <ExternalLink size={14} /></a>
            </div>
            {linkError && <p role="alert" className="selectable mt-2">Откройте в браузере https://github.com</p>}
            <h4 className="mt-4 font-semibold">Горячие клавиши</h4>
            <HotkeysPanel />
          </>}
        </section>
      </div>
      <footer className="flex items-center justify-between gap-2 border-t border-line px-5 py-3">
        <span className={model.error ? "text-rose-300" : "text-muted"}>{model.error || "Изменения сохраняются автоматически"}</span>
        <button className="primary min-w-24" onClick={onClose}>Готово</button>
      </footer>
    </dialog>
  );
}
