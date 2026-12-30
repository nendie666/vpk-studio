import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { Box, Copy, Download, FilePlus2, ImageDown, Loader2, Pencil } from "lucide-react";
import { formatSize, type FileRow } from "./App";
import TextEditor from "./TextEditor";
import Editor from "./Editor";
import ModelView from "./ModelView";

type Data = { crc: number } & (
  | { kind: "text"; text: string }
  | { kind: "image"; url: string }
  | { kind: "texture"; url: string | null; info: string; note: string | null }
  | { kind: "binary"; note: string | null }
  | { kind: "model" }
);
type Source = { text: string; crlf: boolean };

/** Файл из VPK игры или из папки мода. version меняется вместе с файлом на диске. */
export type Selected = FileRow & { source: "vpk" | "mod"; version: number };

type Props = {
  file: Selected;
  volume: string;
  busy: boolean;
  active: boolean;
  onAdd?: () => void;
  onExtract: () => void;
  onStatus: (text: string, error?: boolean) => void;
  onDirty: (dirty: boolean) => void;
  onDiscard: () => Promise<boolean>;
};

const BUTTON =
  "flex shrink-0 items-center gap-1.5 rounded-md border border-line px-2.5 py-1 hover:bg-card disabled:opacity-40";
const CHECKER = {
  backgroundImage: "conic-gradient(#181f29 25%, #131820 0 50%, #181f29 0 75%, #131820 0)",
  backgroundSize: "20px 20px",
};

export default function Preview({ file, volume, busy, active, onAdd, onExtract, onStatus, onDirty, onDiscard }: Props) {
  const [editing, setEditing] = useState(false);
  const [wireframe, setWireframe] = useState(false);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  // Модели и изображения с диска не считаем текстом.
  const textCandidate = file.source === "mod" && !/\.(vtex_c|vmdl_c|png|jpe?g)$/i.test(file.path);
  // undefined: ещё читаем; null: редактировать как текст нельзя.
  const [source, setSource] = useState<Source | null | undefined>(textCandidate ? undefined : null);
  const textDirty = useRef(false);
  const name = file.path.split("/").pop() ?? file.path;

  useEffect(() => {
    let stale = false;
    setError("");
    invoke<Data>("preview_file", { id: file.id })
      .then((d) => !stale && setData(d))
      .catch((e) => !stale && setError(String(e)));
    return () => {
      stale = true;
    };
  }, [file.id, file.version]);

  useEffect(() => {
    if (!textCandidate) return;
    let stale = false;
    invoke<Source | null>("read_text", { path: file.path })
      // Несохранённые правки не выбрасываем, даже если файл перестал читаться как текст.
      .then((next) => !stale && setSource((old) => next ?? (textDirty.current ? old : null)))
      .catch((e) => {
        if (stale) return;
        setSource((old) => old ?? null);
        onStatus(String(e), true);
      });
    return () => {
      stale = true;
    };
  }, [file.id, file.version]);

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      onStatus("Текст скопирован");
    } catch (e) {
      onStatus(String(e), true);
    }
  }

  async function exportPng() {
    try {
      const dest = await save({
        defaultPath: name.replace(/\.vtex_c$/i, ".png"),
        filters: [{ name: "PNG", extensions: ["png"] }],
      });
      if (!dest) return;
      onStatus("Экспортирую PNG…");
      await invoke("export_png", { id: file.id, dest });
      onStatus(`Экспортировано: ${dest}`);
    } catch (e) {
      onStatus(String(e), true);
    }
  }

  const imageUrl = data?.kind === "image" || data?.kind === "texture" ? data.url : null;
  const asText = !!source;
  const readOnlyText = data?.kind === "text" && source === null ? data.text : null;
  const showCard = !asText && (error !== "" || data?.kind === "binary" || (data?.kind === "texture" && !data.url));
  const note = error || (data?.kind === "binary" || data?.kind === "texture" ? data.note : null);
  const editable =
    (data?.kind === "texture" && !!data.url) || (data?.kind === "image" && /\.(png|jpe?g)$/i.test(name));

  async function toggleEditor() {
    if (editing && !(await onDiscard())) return;
    setEditing(!editing);
  }

  return (
    <section className="flex h-full min-w-0 flex-col bg-ink">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-1.5">
        <span className="min-w-40 flex-1 truncate font-mono text-[11px] text-muted" title={file.path}>
          {file.path.split("/").join("  ›  ")}
        </span>
        <span className="font-mono text-[11px] text-muted">{formatSize(file.size)} · {volume}</span>
        {readOnlyText !== null && (
          <button className={BUTTON} onClick={() => copy(readOnlyText)}><Copy size={13} />Копировать</button>
        )}
        {data?.kind === "texture" && data.url && !editing && (
          <button className={BUTTON} onClick={exportPng}><ImageDown size={13} />В PNG</button>
        )}
        {data?.kind === "model" && !error && (
          <button className={BUTTON} onClick={() => setWireframe(!wireframe)} aria-pressed={wireframe}>
            <Box size={13} />{wireframe ? "Сплошной" : "Сетка"}
          </button>
        )}
        {editable && (
          <button className={BUTTON} onClick={toggleEditor}>
            <Pencil size={13} />{editing ? "Выйти из редактора" : "Редактировать"}
          </button>
        )}
        {file.source === "vpk" && (
          <button className={BUTTON} onClick={onExtract} disabled={busy}><Download size={13} />Извлечь</button>
        )}
        {onAdd && (
          <button
            onClick={onAdd}
            disabled={busy}
            className="flex items-center gap-1.5 rounded-md bg-accent px-2.5 py-1 font-medium text-ink hover:bg-accent-hover disabled:opacity-40"
          >
            <FilePlus2 size={13} />Взять в мод
          </button>
        )}
      </div>

      {source && (
        <TextEditor
          active={active}
          path={file.path}
          initial={source.text}
          crlf={source.crlf}
          onDirty={(value) => {
            textDirty.current = value;
            onDirty(value);
          }}
          onStatus={onStatus}
        />
      )}
      {readOnlyText !== null && (
        <TextEditor readOnly active={active} path={file.path} initial={readOnlyText} crlf={false} onDirty={onDirty} onStatus={onStatus} />
      )}
      {!asText && ((!data && !error) || source === undefined) && (
        <Loader2 size={18} aria-label="Загрузка" className="m-auto animate-spin text-muted" />
      )}

      {data?.kind === "model" && !error && <ModelView id={file.id} wireframe={wireframe} onError={setError} />}

      {editing && (
        <Editor id={file.id} name={name} checker={CHECKER} active={active} onDirty={onDirty} onStatus={onStatus} />
      )}

      {imageUrl && !editing && (
        <div className="flex min-h-0 flex-1 items-center justify-center p-4" style={CHECKER}>
          <img src={imageUrl} alt={name} className="max-h-full max-w-full object-contain" />
        </div>
      )}
      {data?.kind === "texture" && data.url && !editing && (
        <p className="border-t border-line bg-panel px-3 py-1.5 font-mono text-[11px] text-muted">{data.info}</p>
      )}

      {showCard && (
        <div className="min-h-0 flex-1 overflow-auto p-6">
          <div className="selectable max-w-xl rounded-lg border border-line bg-card p-5">
            <h2 className="mb-3 break-all text-base font-semibold">{name}</h2>
            {note && <p className="mb-3 text-accent">{note}</p>}
            {data?.kind === "texture" && <p className="mb-3">{data.info}</p>}
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 break-all">
              <dt className="text-muted">Путь</dt>
              <dd>{file.path}</dd>
              <dt className="text-muted">Размер</dt>
              <dd>{file.size.toLocaleString("ru")} байт</dd>
              <dt className="text-muted">Том</dt>
              <dd>{volume}</dd>
              <dt className="text-muted">CRC32</dt>
              <dd className="font-mono">
                {data ? data.crc.toString(16).padStart(8, "0").toUpperCase() : "недоступно"}
              </dd>
            </dl>
          </div>
        </div>
      )}
    </section>
  );
}
