import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type WheelEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";

type Tool = "brush" | "picker" | "eraser";
type Point = { x: number; y: number };
type Props = {
  id: number;
  name: string;
  checker: CSSProperties;
  /** Вкладка на переднем плане: скрытый редактор не перехватывает клавиатуру. */
  active: boolean;
  onDirty: (dirty: boolean) => void;
  onStatus: (text: string, error?: boolean) => void;
};

const TOOLS: [Tool, string][] = [["brush", "Кисть"], ["picker", "Пипетка"], ["eraser", "Ластик"]];
const PALETTE = ["#000000", "#ffffff", "#e53935", "#fb8c00", "#fdd835", "#43a047", "#1e88e5", "#8e24aa"];
const BUTTON = "rounded-md border border-line px-2 py-0.5 hover:bg-card disabled:opacity-40";

const clone = (d: ImageData) => new ImageData(new Uint8ClampedArray(d.data), d.width, d.height);

export default function Editor({ id, name, checker, active, onDirty, onStatus }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  // Источник правды — ImageData: canvas умножает цвет на альфу и портит RGB под прозрачностью.
  const image = useRef<ImageData | null>(null);
  const original = useRef<ImageData | null>(null);
  const past = useRef<ImageData[]>([]);
  const drag = useRef<(Point & { pan: boolean }) | null>(null);
  const space = useRef(false);
  const [ready, setReady] = useState(false);
  const [undoCount, setUndoCount] = useState(0);
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 });
  const [tool, setTool] = useState<Tool>("brush");
  const [brush, setBrush] = useState(8);
  const [color, setColor] = useState("#e53935");

  function show(data: ImageData) {
    image.current = data;
    canvas.current?.getContext("2d")?.putImageData(data, 0, 0);
  }

  useEffect(() => {
    let stale = false;
    invoke<ArrayBuffer>("load_rgba", { id })
      .then((buffer) => {
        const node = canvas.current;
        const frame = box.current;
        if (stale || !node || !frame) return;
        const head = new DataView(buffer);
        const w = head.getUint32(0, true);
        const h = head.getUint32(4, true);
        const data = new ImageData(new Uint8ClampedArray(buffer.slice(8)), w, h);
        node.width = w;
        node.height = h;
        original.current = clone(data);
        show(data);
        const zoom = Math.min(8, (frame.clientWidth - 24) / w, (frame.clientHeight - 24) / h);
        setView({ zoom, x: (frame.clientWidth - w * zoom) / 2, y: (frame.clientHeight - h * zoom) / 2 });
        setReady(true);
      })
      .catch((e) => !stale && onStatus(String(e), true));
    return () => {
      stale = true;
    };
  }, [id]);

  function snapshot() {
    const data = image.current;
    if (!data) return;
    // До 20 шагов, но не больше ~400 МБ на крупных текстурах.
    const limit = Math.max(5, Math.min(20, Math.floor(4e8 / data.data.length)));
    past.current = [...past.current, clone(data)].slice(-limit);
    setUndoCount(past.current.length);
    onDirty(true);
  }

  function undo() {
    const previous = past.current.pop();
    if (!previous) return;
    show(previous);
    setUndoCount(past.current.length);
    onDirty(true);
  }

  function reset() {
    if (!original.current) return;
    snapshot(); // сброс тоже можно отменить
    show(clone(original.current));
    onDirty(false);
  }

  useEffect(() => {
    const typing = (t: EventTarget | null) => t instanceof HTMLInputElement && t.type === "text";
    const down = (e: KeyboardEvent) => {
      if (!active || typing(e.target)) return;
      if (e.code === "Space") {
        e.preventDefault();
        space.current = true;
      }
      // e.code не зависит от раскладки клавиатуры.
      if ((e.ctrlKey || e.metaKey) && e.code === "KeyZ") {
        e.preventDefault();
        undo();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space") space.current = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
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
    if (!ready) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (e.button === 1 || (e.button === 0 && space.current)) {
      drag.current = { pan: true, x: e.clientX, y: e.clientY };
    } else if (e.button === 0) {
      const point = toPixel(e);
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
    const rect = box.current!.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
    setView((v) => {
      const zoom = Math.min(64, Math.max(0.05, v.zoom * factor));
      const k = zoom / v.zoom;
      return { zoom, x: mx - (mx - v.x) * k, y: my - (my - v.y) * k };
    });
  }

  async function saveAs(command: "save_png" | "save_as_vtex", ext: string) {
    const img = image.current;
    if (!img) return;
    try {
      const stem = name.replace(/\.[^.]+$/, "");
      const dest = await save({ defaultPath: `${stem}.${ext}`, filters: [{ name: ext, extensions: [ext] }] });
      if (!dest) return;
      // Сырые RGBA без PNG из canvas: пиксели доходят до Rust без потерь.
      await invoke(command, new Uint8Array(img.data.buffer), {
        headers: {
          dest: encodeURIComponent(dest),
          width: String(img.width),
          height: String(img.height),
          id: String(id),
        },
      });
      onDirty(false);
      onStatus(`Сохранено: ${dest}`);
    } catch (e) {
      onStatus(String(e), true);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-panel p-2">
        {TOOLS.map(([key, label]) => (
          <button key={key} onClick={() => setTool(key)} className={`${BUTTON} ${tool === key ? "border-accent/60 bg-card text-white" : ""}`}>
            {label}
          </button>
        ))}
        <label className="flex items-center gap-1">
          <input type="range" min={1} max={64} value={brush} onChange={(e) => setBrush(Number(e.target.value))} className="w-24 accent-accent" />
          <span className="w-10 tabular-nums">{brush} px</span>
        </label>
        <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="Цвет кисти" className="h-6 w-8" />
        {PALETTE.map((c) => (
          <button key={c} onClick={() => setColor(c)} aria-label={c} style={{ background: c }} className="h-4 w-4 rounded-sm border border-white/20" />
        ))}
        <button className={BUTTON} onClick={undo} disabled={!undoCount} title="Ctrl+Z">Отменить</button>
        <button className={BUTTON} onClick={reset} disabled={!ready}>Сбросить</button>
        <button className={BUTTON} onClick={() => saveAs("save_png", "png")} disabled={!ready}>Сохранить PNG</button>
        <button className={BUTTON} onClick={() => saveAs("save_as_vtex", "vtex_c")} disabled={!ready}>Сохранить как .vtex_c</button>
        <span className="ml-auto tabular-nums text-muted">{Math.round(view.zoom * 100)}%</span>
      </div>

      <div
        ref={box}
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onWheel={wheel}
        className="relative min-h-0 flex-1 touch-none overflow-hidden"
        style={{ ...checker, cursor: tool === "picker" ? "copy" : "crosshair" }}
      >
        <canvas
          ref={canvas}
          className="absolute left-0 top-0 max-w-none origin-top-left"
          style={{
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
            imageRendering: view.zoom >= 4 ? "pixelated" : "auto",
          }}
        />
      </div>
    </div>
  );
}
