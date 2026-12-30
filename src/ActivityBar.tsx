import type { ReactNode } from "react";
import { Files, Box, Settings } from "lucide-react";

export type View = "explorer" | "search";
const ITEMS = [
  { view: "explorer", Icon: Files, label: "Мод" },
  { view: "search", Icon: Box, label: "Ресурсы" },
] as const;

export default function ActivityBar({ current, onSelect, onSettings, children }: {
  current: View; onSelect: (view: View) => void; onSettings: () => void; children: ReactNode;
}) {
  return (
    <>
    <nav aria-label="Панели" className="activity relative m-2 flex shrink-0 rounded-xl border border-line bg-black/25 p-1">
      <span aria-hidden className={`absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-lg border border-white/10 bg-white/10 shadow-sm transition-transform duration-200 ${current === "search" ? "translate-x-full" : ""}`} />
      {ITEMS.map(({ view, Icon, label }) => (
        <button key={view} onClick={() => onSelect(view)} aria-pressed={current === view}
          className={`relative flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg text-xs font-medium ${current === view ? "text-white" : "text-muted hover:text-slate-200"}`}>
          <Icon size={15} />{label}
        </button>
      ))}
    </nav>
    {children}
    <div className="shrink-0 border-t border-line p-2">
      <button className="btn w-full justify-start gap-2" onClick={onSettings} title="Настройки (Ctrl+,)">
        <Settings size={16} />Настройки
      </button>
    </div>
    </>
  );
}
