import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { Box, Copy, Download, FilePlus2, ImageDown, Loader2, Pencil } from "lucide-react";
import { formatSize, type FileRow, type ParticleEdit } from "./files";
import type { SaveRef } from "./Confirmation";
import AudioPlayer from "./AudioPlayer";
import Editor from "./Editor";

const TextEditor = lazy(() => import("./TextEditor"));
const ParticleView = lazy(() => import("./ParticleView"));
const ModelView = lazy(() => import("./ModelView"));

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
  textureRequest: { path: string } | null;
  onTextureOpened: () => void;
  file: Selected;
  volume: string;
  busy: boolean;
  active: boolean;
  gamePak?: string;
  saveRef: SaveRef;
  modRoot?: string;
  onCreate?: () => void;
  onAdd?: () => void;
  onParticleSave: (edit: ParticleEdit) => Promise<boolean>;
  onChild: (path: string) => void;
  onExtract: () => void;
  onStatus: (text: string, error?: boolean) => void;
  onDirty: (dirty: boolean) => void;
  onDiscard: () => Promise<boolean>;
};

const BUTTON = "btn";
const CHECKER = {
  backgroundImage: "conic-gradient(#161923 25%, #10131b 0 50%, #161923 0 75%, #10131b 0)",
  backgroundSize: "20px 20px",
};

export default function Preview({ file, textureRequest, onTextureOpened, onParticleSave, onChild, volume, modRoot, gamePak, saveRef, onCreate, busy, active, onAdd, onExtract, onStatus, onDirty, onDiscard }: Props) {
  const [editing, setEditing] = useState(false);
  const [wireframe, setWireframe] = useState(false);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  // Модели и изображения с диска не считаем текстом.
  const sound = /\.(vsnd_c|wav|mp3)$/i.test(file.path);
  const particle = /\.vpcf_c$/i.test(file.path);
  const textCandidate = !particle && !sound && file.source === "mod" && !/\.(vtex_c|vmdl_c|png|jpe?g)$/i.test(file.path);
  // undefined: ещё читаем; null: редактировать как текст нельзя.
  const [source, setSource] = useState<Source | null | undefined>(textCandidate ? undefined : null);
  const textDirty = useRef(false);
  const name = file.path.split("/").pop() ?? file.path;

  useEffect(() => {
    // У текстов проекта уже есть read_text. Не упаковываем их повторно в VPK.
    if (particle || sound || (textCandidate && source !== null)) return;
    let stale = false;
    setError("");
    invoke<Data>("preview_file", { id: file.id })
      .then((d) => !stale && setData(d))
      .catch((e) => !stale && setError(String(e)));
    return () => {
      stale = true;
    };
  }, [file.id, file.version, particle, sound, textCandidate, source === null]);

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

  useEffect(() => {
    if (!active || !textureRequest || (!data && !error)) return;
    if (editable) setEditing(true);
    onTextureOpened();
  }, [active, textureRequest, data, error, editable]);

  async function toggleEditor() {
    if (editing && !(await onDiscard())) return;
    setEditing(!editing);
  }

  return (
    <section className="flex h-full min-w-0 flex-col bg-ink/35">
      <div className="frost-bar flex flex-wrap items-center gap-2 border-b border-line px-3 py-1.5">
        <span className="rounded-md bg-white/5 px-2 py-1 text-xs text-slate-300" title={volume}>
          {file.source === "mod" ? "Мод" : "Игра"}
        </span>
        <span className="min-w-24 flex-1 truncate font-medium" title={file.path}>{name}</span>
        <span className="text-xs text-muted" title={volume}>{formatSize(file.size)}</span>
        {readOnlyText !== null && (
          <button className={BUTTON} onClick={() => copy(readOnlyText)}><Copy size={13} />Копировать</button>
        )}
        {data?.kind === "texture" && data.url && !editing && (
          <button className={BUTTON} onClick={exportPng}><ImageDown size={13} />Скачать PNG</button>
        )}
        {data?.kind === "model" && !error && (
          <button className={BUTTON} onClick={() => setWireframe(!wireframe)} aria-pressed={wireframe}>
            <Box size={13} />{wireframe ? "Сплошной" : "Сетка"}
          </button>
        )}
        {editable && (
          <button className={editing || onAdd ? BUTTON : "primary"} onClick={toggleEditor} title={editing ? "Вернуться к просмотру" : "Рисовать или заменить картинку"}>
            <Pencil size={13} />{editing ? "Выйти из редактора" : "Редактировать"}
          </button>
        )}
        {file.source === "vpk" && (
          <button className={BUTTON} onClick={onExtract} disabled={busy}><Download size={13} />Скачать файл</button>
        )}
        {onCreate && !particle && !editing && <button className="btn" onClick={onCreate} title="Создайте мод, чтобы добавить в него файл игры">Создать мод и добавить</button>}
        {onAdd && !particle && !editing && (
          <button
            onClick={onAdd}
            disabled={busy}
            title="Скопировать оригинал в папку мода и открыть копию" className="primary"
          >
            <FilePlus2 size={13} />Добавить в мод
          </button>
        )}
      </div>

      <Suspense fallback={<Loader2 size={20} className="m-auto animate-spin text-muted" />}>
        {source && (
          <TextEditor
            saveRef={saveRef}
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
        {sound && <AudioPlayer id={file.id} name={name} active={active} version={file.version} inMod={file.source === "mod"}
          saveRef={saveRef} onDirty={onDirty} onStatus={onStatus} />}
        {particle && <ParticleView path={file.path} id={file.id} active={active} version={file.version} inMod={file.source === "mod"}
          onSaveCopy={onParticleSave} onCopy={onAdd ?? onCreate} onChild={onChild} busy={busy} saveRef={saveRef} onDirty={onDirty} onStatus={onStatus} />}
        {!particle && !sound && !asText && ((!data && !error) || source === undefined) && (
          <Loader2 size={18} aria-label="Загрузка" className="m-auto animate-spin text-muted" />
        )}

        {data?.kind === "model" && !error && <ModelView path={file.path} id={file.id} wireframe={wireframe} onError={setError} />}

      </Suspense>
      {editing && (
        <Editor path={file.path} gamePak={gamePak} saveRef={saveRef} defaultPath={modRoot ? `${modRoot}/${file.path}`.replace(/\\/g, "/") : undefined} id={file.id} name={name} checker={CHECKER} active={active} onDirty={onDirty} onStatus={onStatus} />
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
          <div className="glass selectable mx-auto mt-8 max-w-xl rounded-2xl p-6">
            <h2 className="mb-3 break-all text-base font-semibold">{name}</h2>
            <p className="mb-3 text-muted">Предпросмотр недоступен.{file.source === "vpk" && " Вы можете скачать исходный файл."}</p>
            {note && <p className="mb-3 text-accent-hover">{note}</p>}
            <details><summary className="mb-3">Сведения о файле</summary>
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
            </dl></details>
          </div>
        </div>
      )}
    </section>
  );
}
