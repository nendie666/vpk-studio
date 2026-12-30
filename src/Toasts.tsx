import { useEffect, useState } from "react";
import { CircleAlert, CircleCheck, X } from "lucide-react";

export type Toast = { id: number; title: string; detail?: string; error?: boolean };
type Dismiss = (id: number) => void;

function Item({ toast, onDismiss }: { toast: Toast; onDismiss: Dismiss }) {
  const [hover, setHover] = useState(false);

  // Ошибки остаются до закрытия; успех исчезает сам, но не из-под курсора.
  useEffect(() => {
    if (toast.error || hover) return;
    const timer = window.setTimeout(() => onDismiss(toast.id), 3000);
    return () => window.clearTimeout(timer);
  }, [hover, toast.id]);

  const Icon = toast.error ? CircleAlert : CircleCheck;
  return (
    <div
      role={toast.error ? "alert" : "status"}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className="animate-toast pointer-events-auto flex items-start gap-2.5 glass rounded-2xl bg-[#191c25]/95 p-4 shadow-xl"
    >
      <Icon size={16} className={`mt-0.5 shrink-0 ${toast.error ? "text-accent" : "text-ok"}`} />
      <div className="selectable min-w-0 flex-1">
        <p className="font-medium">{toast.title}</p>
        {toast.detail && <p className="mt-0.5 break-words text-xs text-muted">{toast.detail}</p>}
      </div>
      <button onClick={() => onDismiss(toast.id)} aria-label="Закрыть уведомление" title="Закрыть" className="text-muted hover:text-slate-100">
        <X size={13} />
      </button>
    </div>
  );
}

export default function Toasts({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: Dismiss }) {
  return (
    <div className="pointer-events-none fixed bottom-12 left-4 z-50 flex w-[clamp(220px,24vw,320px)] flex-col gap-2">
      {toasts.map((toast) => <Item key={toast.id} toast={toast} onDismiss={onDismiss} />)}
    </div>
  );
}
