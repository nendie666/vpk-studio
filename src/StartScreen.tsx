import { useState, type ReactNode } from "react";
import { ArrowRight, Box, Clock3, Folder, FolderOpen, Layers, Plus, X, type LucideIcon } from "lucide-react";
import Mark from "./Mark";
import { templates, type Template } from "./templates";

type Props = {
  recent: string[];
  onTemplate: (template: Template) => void;
  gamePak?: string;
  archive?: string;
  detecting: boolean;
  busy: boolean;
  onCreate: () => void;
  onOpenFolder: () => void;
  onOpenGame: () => void;
  onOpenRecent: (path: string) => void;
};

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="shrink-0 whitespace-nowrap rounded-md border border-line bg-black/15 px-1.5 py-0.5 text-[11px] font-normal text-muted">{children}</kbd>;
}

type CardProps = { Icon: LucideIcon; title: string; hint: string; keys: string; busy: boolean; onClick: () => void };

function ActionCard({ Icon, title, hint, keys, busy, onClick }: CardProps) {
  return (
    <button onClick={onClick} disabled={busy} className="quick-card group" title={hint}>
      <span className="mb-3 flex w-full items-start justify-between">
        <span className="tile-icon"><Icon size={22} strokeWidth={1.8} /></span>
        <Kbd>{keys}</Kbd>
      </span>
      <span className="flex w-full items-center justify-between gap-1 text-[clamp(16px,1.42vw,21px)] font-semibold tracking-tight text-white">
        {title}
        <ArrowRight size={17} className="shrink-0 text-muted transition-all group-hover:translate-x-1 group-hover:text-[var(--tint)]" />
      </span>
      <span className="mt-1 text-[clamp(12px,1.06vw,15px)] text-slate-300/80">{hint}</span>
    </button>
  );
}

export default function StartScreen(props: Props) {
  const { recent, detecting, gamePak, archive, busy } = props;
  const connected = !!(gamePak || archive);
  return (
    <main className="dashboard relative min-h-0 flex-1 overflow-y-auto">
      <div className="landscape" />
      <div className="enter relative mx-auto w-[86%] max-w-[1160px] pb-2 max-lg:w-[92%]">
        <section className="flex h-[var(--hero)] flex-col justify-center">
          <div className="flex items-center gap-3 text-[11px] font-semibold tracking-[.22em] text-accent-hover">
            <span className="h-px w-8 bg-accent" />МАСТЕРСКАЯ DOTA 2
          </div>
          <h1 className="my-2 flex items-center gap-[.23em] text-[clamp(44px,4.7vw,70px)] leading-[1.12] font-bold tracking-[-.05em] text-white"><Mark size="1.1em" />VPK Studio</h1>
          <p className="text-[clamp(14px,1.3vw,19px)] text-slate-300">Иконки, эффекты, звуки и тексты для вашей Dota 2.</p>
          <button onClick={props.onOpenGame} disabled={busy || detecting}
            title={archive ?? gamePak ?? "Выберите файл pak01_dir.vpk в папке game/dota"}
            className="mt-3 flex items-center gap-2 self-start rounded-full border border-white/12 bg-white/5 px-3 py-1.5 text-xs backdrop-blur-md hover:bg-white/10">
            <span className={`size-2 rounded-full ${connected ? "bg-ok shadow-[0_0_10px_#6de0ae99]" : detecting ? "animate-pulse bg-muted" : "bg-amber-300"}`} />
            {archive ? "Ресурсы открыты" : gamePak ? "Dota 2 найдена" : detecting ? "Ищем Dota 2…" : "Dota 2 не найдена · Выбрать архив"}
          </button>
        </section>

        <section aria-label="Быстрый старт" className="grid grid-cols-3 gap-[clamp(12px,1.5vw,24px)]">
          <ActionCard Icon={Plus} title="Создать новый мод" hint="Начните с пустой папки" keys="Ctrl + N" busy={busy} onClick={props.onCreate} />
          <ActionCard Icon={FolderOpen} title="Открыть папку мода" hint="Продолжите работу с диска" keys="Ctrl + O" busy={busy} onClick={props.onOpenFolder} />
          <ActionCard Icon={Box} title="Посмотреть ресурсы Dota 2" hint={connected ? "Найдите иконки, модели и тексты" : "Выберите архив игры pak01_dir.vpk"} keys="Ctrl + E" busy={busy || detecting} onClick={props.onOpenGame} />
        </section>

        <div className="mt-[clamp(18px,3.8vh,38px)] grid grid-cols-[1.65fr_1fr] items-start gap-6 pb-5">
          <section>
            <h2 className="mb-3 flex items-center gap-2 text-base font-semibold"><Layers size={17} className="text-muted" />Шаблоны модов</h2>
            <div className="grid grid-cols-2 gap-2.5">
              {templates.map((item) => (
                <button key={item.title} onClick={() => props.onTemplate(item)} disabled={busy || detecting}
                  title={item.hint} className="glass group flex min-h-16 items-center gap-3 px-3 text-left hover:border-accent/45 hover:bg-white/5">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-line bg-white/4 text-slate-300 transition-colors group-hover:text-accent-hover">
                    <item.Icon size={18} />
                  </span>
                  <span className="flex-1 font-medium">{item.title}</span>
                  <ArrowRight size={15} className="shrink-0 text-muted transition-transform group-hover:translate-x-1" />
                </button>
              ))}
            </div>
          </section>
          <section className="min-w-0">
            <h2 className="mb-3 flex items-center gap-2 text-base font-semibold"><Clock3 size={17} className="text-muted" />Недавние моды</h2>
            <button disabled={busy || !recent.length} title={recent[0] ?? "Сначала создайте или откройте мод"}
              className="glass flex min-h-16 w-full items-center gap-3 px-4 py-2 text-left enabled:hover:border-accent/45 enabled:hover:bg-white/5 disabled:opacity-75"
              onClick={() => props.onOpenRecent(recent[0])}>
              <FolderOpen size={19} className="shrink-0 text-accent-hover" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">Продолжить последний мод</span>
                <span className="mt-1 block truncate text-xs text-muted">{recent[0]?.split(/[\\/]/).pop() || "Вы ещё не открывали моды"}</span>
              </span>
              {recent.length > 0 && <ArrowRight size={16} />}
            </button>
            {recent.length < 2 && <p className="mt-3 px-1 text-xs leading-relaxed text-muted">
              Откройте шаблон и выберите файл. Studio предложит добавить его в мод и сохранит оригинал в игре.
            </p>}
            {recent.slice(1).map((path) => (
              <button key={path} disabled={busy} title={path} onClick={() => props.onOpenRecent(path)}
                className="mt-1 flex w-full items-center gap-3 rounded-lg px-4 py-2 text-left text-muted hover:bg-card hover:text-white">
                <Folder size={15} className="shrink-0" /><span className="truncate">{path.split(/[\\/]/).pop()}</span>
              </button>
            ))}
          </section>
        </div>
      </div>
    </main>
  );
}

export function NewModDialog({ directory, copying, onCancel, onSubmit }: { directory: string; copying: boolean; onCancel: () => void; onSubmit: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <div className="shade" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <form role="dialog" aria-modal aria-label="Новый мод" className="modal w-[430px] p-6"
        onSubmit={(e) => { e.preventDefault(); if (name.trim()) onSubmit(name.trim()); }}
        onKeyDown={(e) => e.key === "Escape" && onCancel()}>
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-xl font-semibold">Новый мод</h2>
          <button type="button" className="icon-btn" onClick={onCancel} aria-label="Закрыть"><X size={18} /></button>
        </div>
        {copying && <p className="mb-3 text-muted">Создадим мод и сразу добавим выбранный файл.</p>}
        <label htmlFor="mod-name" className="font-medium">Название мода</label>
        <input id="mod-name" autoFocus placeholder="Например, Иконки героев" value={name}
          onChange={(e) => setName(e.target.value)} className="field mt-2 w-full py-2.5 text-sm" />
        <p className="mt-2 break-all text-xs text-muted">Папка проекта · {directory || "Документы → VPK Studio Projects"}</p>
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="btn">Отмена</button>
          <button type="submit" disabled={!name.trim()} className="primary"><Plus size={15} />Создать мод</button>
        </div>
      </form>
    </div>
  );
}
