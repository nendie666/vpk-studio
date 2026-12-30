import { useState, type ReactNode } from "react";
import { ArrowRight, FolderOpen, Gamepad2, Plus } from "lucide-react";

type Props = {
  recent: string[];
  dota: { vpks: string[]; targets: string[] } | null;
  gamePak: string | undefined;
  busy: boolean;
  onCreate: () => void;
  onOpenFolder: () => void;
  onOpenGame: () => void;
  onOpenRecent: (path: string) => void;
};

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="shrink-0 whitespace-nowrap rounded border border-line bg-ink px-1.5 py-0.5 font-mono text-[11px] text-muted">
      {children}
    </kbd>
  );
}

type CardProps = { Icon: typeof Plus; title: string; hint: string; keys: string; busy: boolean; onClick: () => void };

function ActionCard({ Icon, title, hint, keys, busy, onClick }: CardProps) {
  return (
    <button
      onClick={onClick}
      disabled={busy}
      className="group flex w-full items-center gap-3.5 rounded-lg border border-line bg-card p-3.5 text-left hover:border-white/20 hover:bg-[#1d2531] disabled:opacity-40"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-line bg-ink text-slate-300 group-hover:border-accent/50 group-hover:text-accent">
        <Icon size={18} strokeWidth={1.7} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium text-slate-100">{title}</span>
        <span className="block truncate text-xs text-muted">{hint}</span>
      </span>
      <Kbd>{keys}</Kbd>
    </button>
  );
}

const lastPart = (p: string) => p.split(/[\\/]/).pop() ?? p;
const lastTwo = (p: string) => p.split(/[\\/]/).slice(-2).join("/");

export default function StartScreen(props: Props) {
  const { recent, dota, gamePak, busy } = props;
  const found = !!dota && dota.vpks.length > 0;
  return (
    <div className="h-full overflow-y-auto bg-ink px-8 py-10">
      <div className="mx-auto max-w-4xl">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-100">VPK Studio</h1>
        <p className="mt-1 text-muted">Возьмите файл из игры, измените и соберите мод.</p>

        <div className="mt-8 grid items-start gap-5 [grid-template-columns:repeat(auto-fit,minmax(300px,1fr))]">
          <div className="space-y-2.5">
            <ActionCard Icon={Plus} title="Создать мод" hint="Новый проект в Документах" keys="Ctrl+N" busy={busy} onClick={props.onCreate} />
            <ActionCard Icon={FolderOpen} title="Открыть папку мода" hint="Продолжить работу с проектом" keys="Ctrl+O" busy={busy} onClick={props.onOpenFolder} />
            <ActionCard
              Icon={Gamepad2}
              title="Открыть ресурсы Dota 2"
              hint={gamePak ? "Архив pak01_dir.vpk и поиск по нему" : "Поиск по открытому VPK"}
              keys="Ctrl+P"
              busy={busy}
              onClick={props.onOpenGame}
            />

            <section className="rounded-lg border border-line bg-panel p-3.5">
              <h2 className="flex items-center gap-2 font-medium">
                <span className={`h-2 w-2 rounded-full ${found ? "bg-ok" : "bg-slate-600"}`} />
                {dota === null ? "Ищем Dota 2…" : found ? "Dota 2 найдена" : "Dota 2 не найдена"}
              </h2>
              {found ? (
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
                  <dt className="text-muted">Архивов</dt>
                  <dd className="font-mono">{dota.vpks.length}</dd>
                  <dt className="text-muted">Слоты мода</dt>
                  <dd className="min-w-0 font-mono">
                    {dota.targets.length === 0 ? "нет" : dota.targets.map((t) => <div key={t} className="truncate" title={t}>{lastTwo(t)}</div>)}
                  </dd>
                  {gamePak && (
                    <>
                      <dt className="text-muted">Ресурсы</dt>
                      <dd className="selectable break-all font-mono text-muted">{gamePak}</dd>
                    </>
                  )}
                </dl>
              ) : (
                dota && <p className="mt-2 text-xs text-muted">Откройте pak01_dir.vpk вручную в панели ресурсов.</p>
              )}
            </section>
          </div>

          <section className="overflow-hidden rounded-lg border border-line bg-panel">
            <h2 className="flex justify-between border-b border-line px-3.5 py-2.5 font-medium">
              Недавние проекты
              <span className="font-mono text-xs text-muted">{recent.length}</span>
            </h2>
            {recent.length === 0 ? (
              <p className="px-3.5 py-10 text-center text-muted">Здесь появятся моды, которые вы открывали.</p>
            ) : (
              <ul className="p-1.5">
                {recent.map((path) => (
                  <li key={path}>
                    <button
                      onClick={() => props.onOpenRecent(path)}
                      disabled={busy}
                      title={path}
                      className="group flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left hover:bg-card disabled:opacity-40"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{lastPart(path)}</span>
                        <span className="block truncate font-mono text-[11px] text-muted">{path}</span>
                      </span>
                      <ArrowRight size={14} className="shrink-0 text-muted opacity-0 group-hover:opacity-100" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

export function NewModDialog({ onCancel, onSubmit }: { onCancel: () => void; onSubmit: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <div
      className="fixed inset-x-0 bottom-0 top-[38px] z-40 flex items-start justify-center bg-black/60 pt-28"
      onMouseDown={(e) => e.target === e.currentTarget && onCancel()}
    >
      <form
        role="dialog"
        aria-label="Новый мод"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onSubmit(name);
        }}
        onKeyDown={(e) => e.key === "Escape" && onCancel()}
        className="animate-modal w-[420px] rounded-xl border border-white/10 bg-card p-5 shadow-2xl shadow-black/50"
      >
        <label htmlFor="mod-name" className="text-base font-semibold">Создать мод</label>
        <input
          id="mod-name"
          autoFocus
          placeholder="например: pudge_custom_skin"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="mt-3 w-full rounded-lg border border-line bg-ink px-3 py-2 font-mono text-sm outline-none focus:border-accent"
        />
        <p className="mt-2 text-xs text-muted">Папка появится в Документах → VPK Studio Projects.</p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="rounded-lg border border-line px-3.5 py-1.5 hover:bg-panel">
            Отмена
          </button>
          <button type="submit" disabled={!name.trim()} className="rounded-lg bg-accent px-4 py-1.5 font-medium text-ink hover:bg-accent-hover disabled:opacity-40">
            Создать мод
          </button>
        </div>
      </form>
    </div>
  );
}
