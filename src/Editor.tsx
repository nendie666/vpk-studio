import CropDialog from "./CropDialog";
import type { SaveRef } from "./Confirmation";
import { useImperativeHandle, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type WheelEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useContext } from "react";
import { PreferencesContext } from "./preferences";
import { Brush, Columns2, Eraser, Grid2X2, ImagePlus, Maximize, Pipette, RotateCcw, Save, Undo2, type LucideIcon } from "lucide-react";
import { save } from "@tauri-apps/plugin-dialog";

type Tool = "brush" | "picker" | "eraser";
type Point = { x: number; y: number };
type Props = {
  id: number;
  name: string;
  defaultPath?: string;
  saveRef: SaveRef;
  path: string;
  gamePak?: string;
  checker: CSSProperties;
  /** Вкладка на переднем плане: скрытый редактор не перехватывает клавиатуру. */
  active: boolean;
  onDirty: (dirty: boolean) => void;
  onStatus: (text: string, error?: boolean) => void;
};

const TOOLS: [Tool, string, LucideIcon][] = [["brush", "Кисть", Brush], ["picker", "Пипетка", Pipette], ["eraser", "Ластик", Eraser]];
const PALETTE = ["#000000", "#ffffff", "#e53935", "#fb8c00", "#fdd835", "#43a047", "#1e88e5", "#8e24aa"];
const MIN_GRID = 5;
type View = Point & { zoom: number };

function zoomAt(view: View, zoom: number, x: number, y: number) {
  const scale = zoom / view.zoom;
  return { zoom, x: x - (x - view.x) * scale, y: y - (y - view.y) * scale };
}

// Рисуем только видимую часть сетки в координатах экрана. Исходные пиксели не меняются.
function PixelGrid({ view, width, height }: { view: View; width: number; height: number }) {
  const overlay = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const node = overlay.current!;
    const ctx = node.getContext("2d")!;
    function draw() {
      const ratio = window.devicePixelRatio || 1;
      const w = node.clientWidth, h = node.clientHeight;
      if (node.width !== Math.round(w * ratio)) node.width = Math.round(w * ratio);
      if (node.height !== Math.round(h * ratio)) node.height = Math.round(h * ratio);
      ctx.clearRect(0, 0, node.width, node.height);
      const { x, y, zoom } = view;
      const right = x + width * zoom, bottom = y + height * zoom;
      const snap = (n: number) => Math.round(n * ratio) + 0.5;
      ctx.beginPath();
      for (let i = Math.max(1, Math.ceil(-x / zoom)); i < width && x + i * zoom < w; i++) {
        const px = snap(x + i * zoom);
        ctx.moveTo(px, y * ratio);
        ctx.lineTo(px, bottom * ratio);
      }
      for (let j = Math.max(1, Math.ceil(-y / zoom)); j < height && y + j * zoom < h; j++) {
        const py = snap(y + j * zoom);
        ctx.moveTo(x * ratio, py);
        ctx.lineTo(right * ratio, py);
      }
      ctx.strokeStyle = "rgba(255,255,255,.26)";
      ctx.shadowColor = "rgba(0,0,0,.7)";
      ctx.shadowOffsetX = ctx.shadowOffsetY = 1;
      ctx.stroke();
    }
    const observer = new ResizeObserver(draw);
    observer.observe(node);
    draw();
    return () => observer.disconnect();
  }, [view, width, height]);
  return <canvas aria-hidden ref={overlay} className="pointer-events-none absolute inset-0 h-full w-full" />;
}

const clone = (d: ImageData) => new ImageData(new Uint8ClampedArray(d.data), d.width, d.height);

function decodePixels(buffer: ArrayBuffer) {
  const head = new DataView(buffer);
  return new ImageData(new Uint8ClampedArray(buffer.slice(8)), head.getUint32(0, true), head.getUint32(4, true));
}

export default function Editor({ id, name, defaultPath, gamePak, path, saveRef, checker, active, onDirty, onStatus }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  // Источник правды — ImageData: canvas умножает цвет на альфу и портит RGB под прозрачностью.
  const image = useRef<ImageData | null>(null);
  const original = useRef<ImageData | null>(null);
  const past = useRef<{ data: ImageData; revision: number }[]>([]);
  const revision = useRef(0);
  const saved = useRef(0);
  const sequence = useRef(0);
  const picker = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<ImageBitmap | null>(null);
  const [held, setHeld] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [fromGame, setFromGame] = useState(false);
  const comparison = useRef<HTMLCanvasElement>(null);
  const comparing = held || pinned;
  const direct = !!defaultPath && /\.vtex_c$/i.test(name);
  const { grid: defaultGrid } = useContext(PreferencesContext);
  const [grid, setGrid] = useState(defaultGrid);
  useEffect(() => setGrid(defaultGrid), [defaultGrid]);
  const [processing, setProcessing] = useState(false);
  const drag = useRef<(Point & { pan: boolean }) | null>(null);
  const space = useRef(false);
  const [ready, setReady] = useState(false);
  const [undoCount, setUndoCount] = useState(0);
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 });
  const [tool, setTool] = useState<Tool>("brush");
  const [brush, setBrush] = useState(8);
  const [color, setColor] = useState("#f05d48");

  function show(data: ImageData) {
    image.current = data;
    canvas.current?.getContext("2d")?.putImageData(data, 0, 0);
  }

  function fit() {
    const frame = box.current, img = image.current;
    if (!frame || !img) return;
    const { width, height } = img;
    const zoom = Math.max(.01, Math.min(8, (frame.clientWidth - 32) / width, (frame.clientHeight - 32) / height));
    setView({ zoom, x: (frame.clientWidth - width * zoom) / 2, y: (frame.clientHeight - height * zoom) / 2 });
  }

  // Сохраняем центр видимой области при изменении ширины панели и окна.
  useEffect(() => {
    if (!ready) return;
    const frame = box.current!;
    let width = frame.clientWidth, height = frame.clientHeight;
    const observer = new ResizeObserver(() => {
      const dx = (frame.clientWidth - width) / 2;
      const dy = (frame.clientHeight - height) / 2;
      width = frame.clientWidth;
      height = frame.clientHeight;
      if (dx || dy) setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
    });
    observer.observe(frame);
    return () => observer.disconnect();
  }, [ready]);

  function toggleGrid() {
    const frame = box.current;
    if (!grid && frame && view.zoom < MIN_GRID) {
      setView(zoomAt(view, 8, frame.clientWidth / 2, frame.clientHeight / 2));
    }
    setGrid(!grid);
  }

  useEffect(() => {
    let stale = false;
    invoke<ArrayBuffer>("load_rgba", { id })
      .then((buffer) => {
        const node = canvas.current;
        const frame = box.current;
        if (stale || !node || !frame) return;
        const data = decodePixels(buffer);
        node.width = data.width;
        node.height = data.height;
        original.current = clone(data);
        show(data);
        fit();
        setReady(true);
      })
      .catch((e) => !stale && onStatus(String(e), true));
    return () => {
      stale = true;
    };
  }, [id]);

  useEffect(() => {
    if (!ready || !original.current || !comparison.current) return;
    let stale = false;
    const node = comparison.current;
    const draw = (source: ImageData) => {
      node.width = source.width;
      node.height = source.height;
      node.getContext("2d")?.putImageData(source, 0, 0);
    };
    draw(original.current);
    setFromGame(false);
    if (gamePak && direct) {
      invoke<ArrayBuffer>("original_rgba", { game: gamePak, path }).then((bytes) => {
        if (stale) return;
        draw(decodePixels(bytes));
        setFromGame(true);
      }).catch(() => { /* У авторских файлов может не быть пары в игре. */ });
    }
    return () => { stale = true; };
  }, [ready, gamePak, path, direct]);

  useEffect(() => () => photo?.close(), [photo]);

  function snapshot() {
    const data = image.current;
    if (!data) return;
    // До 20 шагов, но не больше ~400 МБ на крупных текстурах.
    const limit = Math.max(1, Math.min(20, Math.floor(4e8 / data.data.length)));
    past.current = [...past.current, { data: clone(data), revision: revision.current }].slice(-limit);
    revision.current = ++sequence.current;
    setUndoCount(past.current.length);
    onDirty(true);
  }

  function undo() {
    const previous = past.current.pop();
    if (!previous) return;
    show(previous.data);
    revision.current = previous.revision;
    setUndoCount(past.current.length);
    onDirty(revision.current !== saved.current);
  }

  function reset() {
    if (!original.current) return;
    snapshot(); // сброс тоже можно отменить
    show(clone(original.current));
    revision.current = 0;
    onDirty(saved.current !== 0);
  }

  async function replacePhoto(file: File) {
    const img = image.current;
    if (!img || processing) return;
    if (!/\.(png|jpe?g|webp)$/i.test(file.name)) {
      onStatus("Выберите изображение PNG, JPG или WebP.", true);
      return;
    }
    setProcessing(true);
    try {
      const bitmap = await createImageBitmap(file);
      if (!canvas.current || img !== image.current) bitmap.close();
      else setPhoto(bitmap);
    } catch {
      if (canvas.current) onStatus("Не удалось открыть изображение. Проверьте файл PNG, JPG или WebP.", true);
    } finally {
      setProcessing(false);
    }
  }

  useEffect(() => {
    if (!active) { space.current = false; drag.current = null; setHeld(false); }
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('input:not([type="range"]):not([type="color"]), textarea, select, [contenteditable=true]');
    const down = (e: KeyboardEvent) => {
      if (!active || !ready || processing || photo || typing(e.target) || drag.current || e.altKey || e.shiftKey) return;
      if (!e.ctrlKey && !e.metaKey && e.code === "KeyB") {
        e.preventDefault();
        setHeld(true);
        return;
      }
      if (!e.ctrlKey && !e.metaKey && e.code === "KeyG" && !e.repeat) {
        e.preventDefault();
        toggleGrid();
      }
      if ((e.ctrlKey || e.metaKey) && e.code === "KeyS" && !e.repeat) {
        e.preventDefault();
        saveAs("save_as_vtex", "vtex_c");
      }
      if (e.code === "Space" && !(e.target instanceof HTMLButtonElement && e.target.matches(":focus-visible"))) {
        e.preventDefault();
        space.current = true;
      }
      // e.code не зависит от раскладки клавиатуры.
      if (!comparing && (e.ctrlKey || e.metaKey) && e.code === "KeyZ") {
        e.preventDefault();
        undo();
      }
    };
    const release = () => { setHeld(false); space.current = false; drag.current = null; };
    const up = (e: KeyboardEvent) => {
      if (e.code === "KeyB") setHeld(false);
      if (e.code === "Space") space.current = false;
    };
    window.addEventListener("blur", release);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("blur", release);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  });

  function toPixel(e: { clientX: number; clientY: number }): Point {
    const rect = box.current!.getBoundingClientRect();
    return { x: (e.clientX - rect.left - view.x) / view.zoom, y: (e.clientY - rect.top - view.y) / view.zoom };
  }

  function paint(from: Point, to: Point) {
    const img = image.current;
    if (!img) return;
    const { data, width, height } = img;
    const r = brush / 2;
    const rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / Math.max(1, r / 2)));
    for (let s = 0; s <= steps; s++) {
      const x = from.x + ((to.x - from.x) * s) / steps;
      const y = from.y + ((to.y - from.y) * s) / steps;
      // Нечётная кисть центрируется в пикселе, чётная — на стыке.
      const cx = brush % 2 ? Math.floor(x) + 0.5 : Math.round(x);
      const cy = brush % 2 ? Math.floor(y) + 0.5 : Math.round(y);
      for (let py = Math.max(0, Math.floor(cy - r)); py < Math.min(height, Math.ceil(cy + r)); py++) {
        for (let px = Math.max(0, Math.floor(cx - r)); px < Math.min(width, Math.ceil(cx + r)); px++) {
          if ((px + 0.5 - cx) ** 2 + (py + 0.5 - cy) ** 2 > r * r) continue;
          const i = (py * width + px) * 4;
          if (tool === "eraser") data[i + 3] = 0;
          else data.set([rgb[0], rgb[1], rgb[2], 255], i);
        }
      }
    }
    // Перерисовываем только затронутый прямоугольник.
    canvas.current?.getContext("2d")?.putImageData(
      img, 0, 0,
      Math.floor(Math.min(from.x, to.x)) - brush, Math.floor(Math.min(from.y, to.y)) - brush,
      Math.ceil(Math.abs(to.x - from.x)) + brush * 2 + 1, Math.ceil(Math.abs(to.y - from.y)) + brush * 2 + 1,
    );
  }

  function pick({ x, y }: Point) {
    const img = image.current;
    if (!img || x < 0 || y < 0 || x >= img.width || y >= img.height) return;
    const i = (Math.floor(y) * img.width + Math.floor(x)) * 4;
    const hex = Array.from(img.data.slice(i, i + 3), (v) => v.toString(16).padStart(2, "0"));
    setColor(`#${hex.join("")}`);
    setTool("brush");
  }

  function pointerDown(e: PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur();
    if (!ready || processing) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (e.button === 1 || (e.button === 0 && space.current)) {
      drag.current = { pan: true, x: e.clientX, y: e.clientY };
    } else if (e.button === 0) {
      if (comparing) return;
      const point = toPixel(e);
      if (point.x < 0 || point.y < 0 || point.x >= canvas.current!.width || point.y >= canvas.current!.height) return;
      if (tool === "picker") return pick(point);
      snapshot();
      drag.current = { pan: false, ...point };
      paint(point, point);
    }
  }

  function pointerMove(e: PointerEvent) {
    const last = drag.current;
    if (!last) return;
    if (last.pan) {
      const dx = e.clientX - last.x;
      const dy = e.clientY - last.y;
      setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
      drag.current = { pan: true, x: e.clientX, y: e.clientY };
    } else {
      const point = toPixel(e);
      paint(last, point);
      drag.current = { pan: false, ...point };
    }
  }

  function wheel(e: WheelEvent) {
    if (drag.current) return;
    const rect = box.current!.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
    setView((v) => {
      const zoom = Math.min(64, Math.max(0.05, v.zoom * factor));
      return zoomAt(v, zoom, mx, my);
    });
  }

  useImperativeHandle(saveRef, () => ({ save: () => saveAs("save_as_vtex", "vtex_c") }));

  async function saveAs(command: "save_png" | "save_as_vtex", ext: string) {
    const img = image.current;
    if (!img || processing || photo) return false;
    setProcessing(true);
    try {
      const stem = name.replace(/\.[^.]+$/, "");
      const suggested = defaultPath?.toLowerCase().endsWith(`.${ext}`) ? defaultPath : `${stem}.${ext}`;
      const inMod = direct && command === "save_as_vtex";
      const dest = inMod ? defaultPath : await save({ defaultPath: suggested, filters: [{ name: ext, extensions: [ext] }] });
      if (!dest) return false;
      // Сырые RGBA без PNG из canvas: пиксели доходят до Rust без потерь.
      await invoke(command, new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength), {
        headers: {
          dest: encodeURIComponent(dest),
          width: String(img.width),
          height: String(img.height),
          id: String(id),
        },
      });
      if (!canvas.current) return false;
      if (command === "save_as_vtex" || !direct) {
        saved.current = revision.current;
        onDirty(false);
      }
      onStatus(inMod ? "Сохранено в мод" : `Сохранено: ${dest}`);
      return true;
    } catch (e) {
      onStatus(String(e), true);
      return false;
    } finally {
      setProcessing(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {photo && image.current && (
        <CropDialog photo={photo} width={image.current.width} height={image.current.height} checker={checker}
          onCancel={() => setPhoto(null)} onApply={(pixels) => {
            snapshot();
            show(pixels);
            setPinned(false);
            setPhoto(null);
            onStatus(`Фото заменено: ${pixels.width} × ${pixels.height} пикс. Отменить — Ctrl+Z`);
          }} />
      )}
      <fieldset disabled={!ready || processing} className="frost-bar flex flex-wrap items-center gap-1.5 border-b border-line bg-panel p-2">
        <input ref={picker} type="file" hidden accept=".png,.jpg,.jpeg,.webp" onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) replacePhoto(file);
        }} />
        <button className="btn" disabled={comparing} onClick={() => picker.current?.click()} title="Подогнать PNG, JPG или WebP под размер текстуры">
          <ImagePlus size={16} />Заменить фото
        </button>
        <button className="icon-btn" onClick={undo} disabled={!undoCount || comparing} title="Отменить последнее действие (Ctrl+Z)" aria-label="Отменить"><Undo2 size={16} /></button>
        <button className="icon-btn" onClick={reset} disabled={comparing} title="Вернуть исходное изображение" aria-label="Сбросить"><RotateCcw size={15} /></button>
        <button className="btn" onClick={toggleGrid} aria-pressed={grid} title="Пиксельная сетка (G) · видна от 500%">
          <Grid2X2 size={15} />Сетка <kbd className="text-muted">G</kbd>
        </button>
        <button className="btn" aria-pressed={comparing} title="Сравнить с оригиналом (удерживайте B)" onClick={() => setPinned(!pinned)}>
          <Columns2 size={15} />Было / Стало
        </button>
        <button className="btn ml-auto" onClick={() => saveAs("save_png", "png")} title="Сохранить картинку в PNG">Сохранить PNG</button>
        <button className="primary" onClick={() => saveAs("save_as_vtex", "vtex_c")} title="Сохранить текстуру Dota 2 (Ctrl+S)"><Save size={15} />{direct ? "Сохранить" : "Сохранить .vtex_c"}</button>
      </fieldset>
      <div className="frost-bar flex flex-wrap items-center gap-1 border-b border-line px-2 py-1.5">
        {TOOLS.map(([key, label, Icon]) => (
          <button key={key} onClick={() => setTool(key)} title={label} aria-label={label} aria-pressed={tool === key} className="icon-btn"><Icon size={16} /></button>
        ))}
        <label className="mx-2 flex items-center gap-2 text-xs">
          <input type="range" min={1} max={64} aria-label="Размер кисти" value={brush} onChange={(e) => setBrush(Number(e.target.value))} className="w-20 accent-accent" />
          <span className="w-9 tabular-nums">{brush} px</span>
        </label>
        <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="Цвет кисти" title="Выбрать цвет" className="mr-1 h-7 w-8 cursor-pointer" />
        {PALETTE.map((c) => (
          <button key={c} onClick={() => setColor(c)} aria-label={c} title={c} style={{ background: c }}
            className={`size-4 rounded-full border border-white/30 ${color === c ? "ring-1 ring-white ring-offset-1 ring-offset-ink" : ""}`} />
        ))}
      </div>
      <div
        ref={box}
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={() => (drag.current = null)}
        onLostPointerCapture={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onWheel={wheel}
        className="relative min-h-0 flex-1 touch-none overflow-hidden"
        style={{ ...checker, cursor: tool === "picker" ? "copy" : "crosshair" }}
      >
        <canvas
          ref={canvas}
          className="absolute left-0 top-0 max-w-none origin-top-left"
          style={{
            opacity: comparing ? 0 : 1,
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
            imageRendering: view.zoom >= 4 ? "pixelated" : "auto",
          }}
        />
        <canvas ref={comparison} aria-hidden className="pointer-events-none absolute left-0 top-0 max-w-none origin-top-left"
          style={{ opacity: comparing ? 1 : 0, width: image.current?.width, height: image.current?.height,
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
            imageRendering: view.zoom >= 4 ? "pixelated" : "auto" }} />
        {comparing && <span className="glass pointer-events-none absolute top-3 left-3 bg-ink/80 px-3 py-1.5">
          Было · {fromGame ? "Оригинал Dota 2" : "При открытии"}
        </span>}
        {!comparing && grid && view.zoom >= MIN_GRID && image.current && (
          <PixelGrid view={view} width={image.current.width} height={image.current.height} />
        )}
      </div>
      <div className="flex items-center gap-3 border-t border-line bg-panel px-3 text-xs text-muted">
        {image.current && <span>{image.current.width} × {image.current.height} px</span>}
        <span className="min-w-0 flex-1 truncate text-center">
          {processing ? "Обработка…" : grid && view.zoom < MIN_GRID ? "Для сетки увеличьте масштаб до 500%" : "Колесо — масштаб · Пробел и мышь — перемещение"}
        </span>
        <button className="flex items-center gap-2 py-2 tabular-nums hover:text-white" title="Вписать в окно" onClick={fit}>
          {Math.round(view.zoom * 100)}% <Maximize size={13} />
        </button>
      </div>
    </div>
  );
}
