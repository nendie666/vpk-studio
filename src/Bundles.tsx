import { createContext, useContext, useState } from "react";
import { ChevronRight, FolderPlus, Layers, Palette } from "lucide-react";
import { formatSize, type FileRow } from "./files";
import { groups, type Bundle } from "./heroes";

export type Job = { paths: string[]; color?: number[]; recursive?: boolean; crc?: number; local?: boolean };
export type BatchResult = { written: number; skipped: number; failed: number; errors: string[] };
export const BundleTools = createContext<{
  run: (job: Job) => Promise<boolean>;
  texture: (path: string) => void;
  localTextures: string[];
  archive?: string;
  game?: string;
} | null>(null);
export const toRgb = (value: string) => [1,3,5].map(i => parseInt(value.slice(i,i+2),16));

function Category({ label, files, onFile }: { label: string; files: FileRow[]; onFile: (f: FileRow) => void }) {
  const [limit,setLimit] = useState(60);
  if (!files.length) return <div className="flex justify-between px-3 py-2 text-muted">{label}<span>0</span></div>;
  return <details className="group rounded-xl bg-white/4 p-3">
    <summary className="flex items-center gap-2 font-medium">
      <ChevronRight size={15} className="transition-transform group-open:rotate-90" />{label}
      <span className="ml-auto text-accent-hover">{files.length}</span>
    </summary>
    {files.slice(0,limit).map(f => <button key={f.id} title={f.path} className="mt-1 flex w-full items-center gap-2 rounded-lg p-2 text-left text-xs hover:bg-white/5" onClick={() => onFile(f)}>
      <span className="truncate">{f.path.split("/").pop()}</span><span className="ml-auto shrink-0 text-muted">{formatSize(f.size)}</span>
    </button>)}
    {limit < files.length && <button className="btn mt-2" onClick={() => setLimit(limit+60)}>Показать ещё</button>}
  </details>;
}

export function BundleCard({ bundle, busy, onFile }: { bundle: Bundle; busy: boolean; onFile: (f: FileRow) => void }) {
  const {run} = useContext(BundleTools)!;
  const [color,setColor] = useState("#458aff");
  const effects = bundle.files.filter(f => f.path.endsWith(".vpcf_c"));
  return <div className="enter h-full overflow-auto p-5">
    <section className="glass mx-auto max-w-3xl space-y-4 p-5">
      <div className="flex items-center gap-2 text-xs text-accent-hover"><Layers size={17} />Наборы · Герои и скиллы</div>
      <h2 className="text-xl font-semibold">{bundle.title}</h2>
      <p className="text-muted">{bundle.files.length} файлов · {formatSize(bundle.files.reduce((n,f) => n+f.size,0))}</p>
      <button className="primary" disabled={busy} onClick={() => run({paths:bundle.files.map(f => f.path)})}><FolderPlus size={16}/>Добавить весь набор в мод</button>
      <div className="flex flex-wrap items-center gap-2">
        <input type="color" aria-label="Цвет эффектов" className="h-8 w-10 cursor-pointer" value={color} onChange={e => setColor(e.target.value)} />
        {["#458aff","#9958ff","#ff514d","#ffd144","#3bde96"].map(c => <button key={c} title={c} aria-label={c}
          className={"size-5 rounded-full "+(color===c?"ring-2 ring-white":"")} style={{background:c}} onClick={() => setColor(c)} />)}
        <button className="btn" disabled={!effects.length || busy} onClick={() => run({paths:effects.map(f => f.path),color:toRgb(color)})}><Palette size={15}/>Перекрасить все эффекты набора</button>
      </div>
      <p className="text-xs leading-5 text-muted">Копирование сохранит существующие файлы мода. Перекраска изменит доступные RGB-цвета. Оригиналы в архиве останутся без изменений.</p>
      <div className="space-y-2">{groups.map(([ext,label]) => <Category key={ext} label={label} files={bundle.files.filter(f => f.path.endsWith("."+ext))} onFile={onFile} />)}</div>
    </section>
  </div>;
}
