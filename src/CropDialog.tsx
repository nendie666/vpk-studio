import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { Check, X } from "lucide-react";

type Props = {
  photo: ImageBitmap;
  width: number;
  height: number;
  checker: CSSProperties;
  onApply: (pixels: ImageData) => void;
  onCancel: () => void;
};

export default function CropDialog({ photo, width, height, checker, onCancel, onApply }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const [fill, setFill] = useState(true);
  const [scale, setScale] = useState(100);
  const factor = (fill ? Math.max : Math.min)(width / photo.width, height / photo.height) * scale / 100;
  const w = photo.width * factor, h = photo.height * factor;

  function draw(canvas: HTMLCanvasElement, ratio: number) {
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.scale(canvas.width / width, canvas.height / height);
    ctx.drawImage(photo, (width - w) / 2, (height - h) / 2, w, h);
    return ctx;
  }

  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useLayoutEffect(() => {
    draw(preview.current!, Math.min(800 / width, 560 / height));
  }, [w, h]);

  return (
    <dialog ref={dialog} onCancel={onCancel} aria-label="Подгонка изображения"
      className="modal m-auto w-[510px] max-h-[92vh] p-5 text-slate-200 backdrop:bg-black/65 backdrop:backdrop-blur-sm">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-lg font-semibold">Подогнать фото</h2>
        <span className="ml-auto mr-2 text-muted">{width} × {height} px</span>
        <button className="icon-btn" onClick={onCancel} aria-label="Закрыть"><X size={17} /></button>
      </div>
      <canvas ref={preview} className="mx-auto max-h-[39vh] max-w-full rounded-lg border border-line" style={checker} />
      <div className="my-4 grid grid-cols-2 gap-2">
        <button className="btn" aria-pressed={fill} onClick={() => { setFill(true); setScale(100); }}>Заполнить по центру</button>
        <button className="btn" aria-pressed={!fill} onClick={() => { setFill(false); setScale(100); }}>Вписать целиком</button>
      </div>
      <label className="flex items-center gap-3">
        Масштаб
        <input type="range" min={50} max={300} step={1} value={scale} onChange={(e) => setScale(Number(e.target.value))} className="min-w-0 flex-1 accent-accent" />
        <span className="w-12 text-right tabular-nums">{scale}%</span>
      </label>
      <p className="mt-2 text-xs text-muted">Края за рамкой обрежутся. Пустые области останутся прозрачными.</p>
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn" onClick={onCancel}>Отмена</button>
        <button className="primary" onClick={() => {
          const ctx = draw(document.createElement("canvas"), 1);
          onApply(ctx.getImageData(0, 0, width, height));
        }}><Check size={15} />Применить</button>
      </div>
    </dialog>
  );
}
