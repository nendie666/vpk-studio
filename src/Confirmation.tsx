import { useRef, useState, type Ref } from "react";
import { AlertCircle, Save } from "lucide-react";

export type SaveHandle = { save: () => Promise<boolean> };
export type SaveRef = Ref<SaveHandle>;
type Decision = "save" | "discard" | "cancel";
type Question = { title: string; detail: string; action?: string; skip?: string };

export function useConfirmation() {
  const [question, setQuestion] = useState<Question | null>(null);
  const resolve = useRef<((result: Decision) => void) | null>(null);

  function ask(question: Question) {
    if (resolve.current) return Promise.resolve<Decision>("cancel");
    return new Promise<Decision>((done) => {
      resolve.current = done;
      setQuestion(question);
    });
  }

  function answer(result: Decision) {
    resolve.current?.(result);
    resolve.current = null;
    setQuestion(null);
  }

  const dialog = question && (
    <div className="shade z-50" onMouseDown={(e) => e.target === e.currentTarget && answer("cancel")}>
      <section role="alertdialog" aria-modal aria-labelledby="confirm-title" aria-describedby="confirm-detail" className="modal w-[480px] p-6">
        <div className="mb-3 flex items-center gap-3">
          <AlertCircle size={23} className="shrink-0 text-accent-hover" />
          <h2 id="confirm-title" className="text-lg font-semibold">{question.title}</h2>
        </div>
        <p id="confirm-detail" className="selectable max-h-[34vh] overflow-auto break-words whitespace-pre-wrap text-sm leading-relaxed text-slate-300">{question.detail}</p>
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button autoFocus className="btn" onClick={() => answer("cancel")}>Отмена</button>
          {question.skip && <button className="btn" onClick={() => answer("discard")}>{question.skip}</button>}
          <button className="primary" onClick={() => answer("save")}>
            {!question.action && <Save size={15} />}{question.action ?? "Сохранить"}
          </button>
        </div>
      </section>
    </div>
  );
  return { ask, dialog, cancel: () => answer("cancel"), pending: resolve };
}
