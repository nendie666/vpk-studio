import type { SaveRef } from "./Confirmation";
import { PreferencesContext } from "./preferences";
import { useContext, useImperativeHandle, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { indentWithTab } from "@codemirror/commands";
import { indentUnit } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { openSearchPanel } from "@codemirror/search";
import { basicSetup } from "codemirror";
import { Save, Search } from "lucide-react";
import { editorLook, languageFor } from "./codeLanguage";

type Props = {
  path: string;
  /** Текст с переводами строк LF. Меняется, если файл изменили на диске. */
  initial: string;
  crlf: boolean;
  /** Вкладка на переднем плане: только она реагирует на Ctrl+S. */
  active: boolean;
  saveRef?: SaveRef;
  readOnly?: boolean;
  onDirty: (dirty: boolean) => void;
  onStatus: (text: string, error?: boolean) => void;
};

// CodeMirror считает одиночный \r переводом строки, сравнивать нужно так же.
const normalize = (text: string) => text.replace(/\r\n?/g, "\n");

export default function TextEditor({ saveRef, path, initial, crlf, active, readOnly, onDirty, onStatus }: Props) {
  const { fontSize } = useContext(PreferencesContext);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const disk = useRef(initial); // что лежит на диске
  const saved = useRef(normalize(initial)); // то же в представлении редактора
  const saving = useRef(false);
  const notify = useRef(onDirty);
  notify.current = onDirty;
  const [dirty, setDirtyState] = useState(false);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const language = languageFor(path);

  function setDirty(value: boolean) {
    setDirtyState(value);
    notify.current(value);
  }

  const differs = (state: EditorState) =>
    state.doc.length !== saved.current.length || state.doc.toString() !== saved.current;

  useEffect(() => {
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: saved.current,
        extensions: [
          basicSetup,
          EditorState.phrases.of({
            Find: "Найти", Replace: "Заменить", next: "Далее", previous: "Назад",
            all: "Все", "match case": "С учётом регистра", "by word": "Целые слова",
            regexp: "Регулярное выражение", replace: "Заменить", "replace all": "Заменить всё",
            close: "Закрыть", "Go to line": "К строке",
          }),
          keymap.of([indentWithTab]),
          indentUnit.of("\t"),
          EditorState.tabSize.of(4),
          EditorState.readOnly.of(!!readOnly),
          EditorView.contentAttributes.of({ "aria-label": path }),
          language.extension,
          editorLook,
          EditorView.updateListener.of((update) => {
            if (update.docChanged) setDirty(differs(update.state));
            if (update.docChanged || update.selectionSet) {
              const head = update.state.selection.main.head;
              const line = update.state.doc.lineAt(head);
              setCursor({ line: line.number, column: head - line.from + 1 });
            }
          }),
        ],
      }),
    });
    view.current = editor;
    return () => {
      editor.destroy();
      view.current = null;
    };
  }, []);

  useEffect(() => { view.current?.requestMeasure(); }, [fontSize]);

  // Внешнее изменение подхватываем, только если своих правок нет.
  useEffect(() => {
    const editor = view.current;
    if (!editor || initial === disk.current || differs(editor.state)) return;
    disk.current = initial;
    saved.current = normalize(initial);
    editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: saved.current } });
  }, [initial]);

  useImperativeHandle(saveRef, () => ({ save }));

  async function save() {
    const editor = view.current;
    if (!editor || readOnly || saving.current) return false;
    if (!differs(editor.state)) return true;
    saving.current = true;
    const value = editor.state.doc.toString();
    try {
      await invoke("write_text", { path, text: value, original: disk.current, crlf });
      disk.current = value;
      saved.current = value;
      setDirty(view.current ? differs(view.current.state) : false);
      onStatus(`Сохранено: ${path}`);
      return true;
    } catch (e) {
      onStatus(String(e), true);
      return false;
    } finally {
      saving.current = false;
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // e.code не зависит от раскладки: работает и на русской.
      if (active && (e.ctrlKey || e.metaKey) && e.code === "KeyS") {
        e.preventDefault();
        save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={host} style={{ fontSize }} className="min-h-0 flex-1 overflow-hidden" />
      <div className="frost-bar flex items-center gap-3 border-t border-line bg-panel px-3 py-1.5 text-xs text-muted">
        <span className="mr-auto">
          {readOnly ? "Только просмотр" : dirty ? <span className="text-accent">● Изменён</span> : "Сохранён"}
        </span>
        <span title={`${language.label} · UTF-8 · ${crlf ? "CRLF" : "LF"}`}>Строка {cursor.line}, столбец {cursor.column}</span>
        <button className="btn" title="Поиск по тексту (Ctrl+F)" onClick={() => view.current && openSearchPanel(view.current)}>
          <Search size={14} />Найти
        </button>
        {!readOnly && (
          <button onClick={save} disabled={!dirty} title="Сохранить изменения (Ctrl+S)" className="primary">
            <Save size={12} />Сохранить
          </button>
        )}
      </div>
    </div>
  );
}
