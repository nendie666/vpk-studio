import { Files, Keyboard, Search } from "lucide-react";

export type View = "explorer" | "search" | "hotkeys";

const ITEMS = [
  { view: "explorer", Icon: Files, label: "Проводник и ресурсы Dota 2" },
  { view: "search", Icon: Search, label: "Поиск по VPK" },
  { view: "hotkeys", Icon: Keyboard, label: "Горячие клавиши" },
] as const;

type Props = { current: View | null; onSelect: (view: View) => void };

export default function ActivityBar({ current, onSelect }: Props) {
  const index = ITEMS.findIndex((item) => item.view === current);
  return (
    <nav aria-label="Панели" className="relative w-11 shrink-0 border-r border-line bg-panel">
      <span
        aria-hidden
        className={`absolute left-0 top-0 h-11 w-0.5 bg-accent transition-all duration-200 ${index < 0 ? "opacity-0" : ""}`}
        style={{ transform: `translateY(${Math.max(index, 0) * 44}px)` }}
      />
      {ITEMS.map(({ view, Icon, label }) => (
        <button
          key={view}
          onClick={() => onSelect(view)}
          title={`${label} (повторный клик сворачивает панель)`}
          aria-label={label}
          aria-pressed={current === view}
          className={`flex h-11 w-full items-center justify-center ${current === view ? "text-slate-100" : "text-muted hover:text-slate-200"}`}
        >
          <Icon size={19} strokeWidth={1.6} />
        </button>
      ))}
    </nav>
  );
}
