import { useContext, useEffect, useImperativeHandle, useRef, useState } from "react";
import { BundleTools } from "./Bundles";
import { invoke } from "@tauri-apps/api/core";
import { Braces, Crosshair, Pause, Pipette, Play, RotateCcw, Save, Sparkles, Undo2 } from "lucide-react";
import type { SaveRef } from "./Confirmation";
import type { ParticleEdit } from "./files";
import { makeScene, type Particle } from "./particleScene";

type Props = {
  path: string;
  id: number; active: boolean; busy: boolean; inMod: boolean; version: number;
  saveRef: SaveRef; onDirty: (v: boolean) => void; onStatus: (text: string, error?: boolean) => void;
  onCopy?: () => void;
  onSaveCopy: (patch: ParticleEdit) => Promise<boolean>; onChild: (path: string) => void;
};
const presets = ["#ff4239", "#ff963d", "#ffdb45", "#47e899", "#45d9ff", "#3479ff", "#974bff", "#ff5ab2", "#ffffff"];
const hex = (rgb: number[]) => "#" + rgb.map(c => c.toString(16).padStart(2, "0")).join("");
const rgb = (color: string) => [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));

function Stage({ effect, colors, active }: { effect: Particle; colors: string[]; active: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<ReturnType<typeof makeScene> | null>(null);
  const [paused, pause] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    try {
      const current = makeScene(host.current!, effect);
      scene.current = current;
      return () => { current.dispose(); scene.current = null; };
    } catch { setError("WebGL недоступен. Параметры и палитра остаются доступны."); }
  }, [effect]);
  useEffect(() => { scene.current?.update(active, paused, colors); }, [active, paused, colors, effect]);
  return <div className="relative min-h-0 flex-1 overflow-hidden bg-[radial-gradient(ellipse_at_center,#19202e,#07090f_76%)]">
    <div ref={host} className="absolute inset-0 cursor-grab active:cursor-grabbing" />
    {error && <p className="absolute inset-8 text-muted">{error}</p>}
    <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center gap-1">
      <button className="btn bg-ink/80" onClick={() => pause(!paused)}>{paused ? <Play size={14} /> : <Pause size={14} />}{paused ? "Продолжить" : "Пауза"}</button>
      <button className="icon-btn bg-ink/80" title="Запустить сначала" onClick={() => { scene.current?.restart(); pause(false); }}><RotateCcw size={15} /></button>
      <button className="icon-btn bg-ink/80" title="Вернуть исходный ракурс" onClick={() => scene.current?.reset()}><Crosshair size={15} /></button>
      <span className="ml-auto rounded-lg bg-ink/75 p-1.5 text-[11px] text-muted">Мышь · ракурс и масштаб</span>
    </div>
  </div>;
}

export default function ParticleView({ path, id, active, busy, inMod, version, saveRef, onDirty, onStatus, onSaveCopy, onCopy, onChild }: Props) {
  const { run } = useContext(BundleTools)!;
  const [familyColor, setFamilyColor] = useState("#458aff");
  const [revision, setRevision] = useState(0);
  const [effect, setEffect] = useState<Particle>();
  const [error, setError] = useState("");
  const [code, setCode] = useState(false);
  const [colors, setColors] = useState<string[]>([]);
  const [target, setTarget] = useState(-1);
  const Picker = (window as Window & { EyeDropper?: new () => { open: (options: { signal: AbortSignal }) => Promise<{ sRGBHex: string }> } }).EyeDropper;
  const [sampling, setSampling] = useState(false);
  const picker = useRef<AbortController | null>(null);
  useEffect(() => () => picker.current?.abort(), []);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const dirty = !!effect && effect.colors.some((c, i) => hex(c.rgb) !== colors[i]);
  const editable = !!effect?.editable && !!colors.length;

  useEffect(() => {
    if (dirty || saving) return;
    let stale = false;
    invoke<Particle>("load_particle", { id }).then(next => {
      if (stale) return;
      setError("");
      setEffect(next);
      setColors(next.colors.map(c => hex(c.rgb)));
      setTarget(-1);
    }).catch(e => { if (!stale) setError(String(e)); });
    return () => { stale = true; };
  }, [id, version, dirty, saving, revision]);

  function apply(next: string[]) {
    setColors(next);
    onDirty(!!effect && effect.colors.some((c, i) => hex(c.rgb) !== next[i]));
  }
  function paint(value: string) {
    setFamilyColor(value);
    apply(colors.map((old, i) => target < 0 || target === i ? value : old));
  }
  async function sample() {
    if (!Picker) return;
    const controller = new AbortController();
    picker.current = controller;
    setSampling(true);
    try {
      const result = await new Picker().open({ signal: controller.signal });
      if (!controller.signal.aborted) paint(result.sRGBHex.toLowerCase());
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) onStatus("Пипетка недоступна. Выберите цвет из палитры.", true);
    } finally { setSampling(false); }
  }
  async function save() {
    if (!effect || pending.current || !editable) return false;
    if (inMod && !dirty) return true;
    setSaving(true);
    pending.current = true;
    try {
      const patch = { crc: effect.crc, colors: colors.map(rgb) };
      if (!inMod) return await onSaveCopy(patch);
      await invoke("save_particle", { id, ...patch, overwrite: true });
      onDirty(false);
      setEffect(undefined);
      onStatus("Эффект сохранён в мод");
      return true;
    } catch (e) {
      onStatus(String(e), true);
      return false;
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }
  useImperativeHandle(saveRef, () => ({ save }));
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (active && !busy && (e.ctrlKey || e.metaKey) && e.code === "KeyS") {
        e.preventDefault();
        if (!e.repeat) void save();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  if (error) return <p className="selectable m-auto max-w-md p-6 text-muted">{error}</p>;
  if (!effect) return <p className="m-auto text-muted">Читаем параметры эффекта…</p>;
  const selected = editable ? colors[Math.max(0, target)] : undefined;
  async function recolorFamily() {
    if (!effect || pending.current) return;
    pending.current = true;
    try {
      const ok = await run({ paths: [path], recursive: true, local: inMod, crc: effect.crc,
        color: rgb(selected ?? familyColor) });
      if (ok && inMod) {
        onDirty(false);
        setEffect(undefined);
        setColors([]);
        setRevision(v => v + 1);
      }
    } finally { pending.current = false; }
  }
  return <>
    <div className="frost-bar flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
      <strong className="mr-auto flex items-center gap-2"><Sparkles size={16} className="text-accent-hover" />Particle Studio</strong>
      <button className="btn" aria-pressed={code} onClick={() => setCode(!code)}><Braces size={15} />{code ? "Вернуться в 3D" : "KV3 v" + effect.version}</button>
      {!editable && onCopy ? <button className="primary" disabled={busy} onClick={onCopy}>Добавить в мод</button> :
      <button className="primary" title="Сохранить в мод (Ctrl+S)" onClick={save} disabled={!editable || saving || busy || (inMod && !dirty)}><Save size={15} />{saving ? "Сохранение…" : "Сохранить в мод"}</button>}
    </div>
    <div className="flex min-h-0 flex-1">
      <div className={code ? "hidden" : "flex min-w-0 flex-1 flex-col"}>
        <Stage effect={effect} colors={colors} active={active && !code} />
        <p className="border-t border-line px-3 py-2 text-[11px] text-muted">Приближённый вид по параметрам KV3. Игровые материалы и дочерние эффекты могут менять результат.</p>
      </div>
      {code && <div className="flex min-w-0 flex-1 flex-col">
        <p className="bg-white/5 px-4 py-2 text-xs text-muted">Структура файла на диске{dirty && " · палитра ещё не сохранена"}</p>
        <pre className="selectable min-h-0 flex-1 overflow-auto p-4 font-mono text-xs leading-5">{effect.text}</pre>
      </div>}
      <aside className="w-[clamp(222px,24%,290px)] shrink-0 space-y-4 overflow-auto border-l border-line bg-panel p-3 text-xs">
        <div className="flex items-center justify-between"><strong className="text-sm">Палитра</strong>
          <button className="icon-btn" title="Сбросить цвета" disabled={!dirty || saving} onClick={() => apply(effect.colors.map(c => hex(c.rgb)))}><Undo2 size={15} /></button>
        </div>
        {editable ? <fieldset className="min-w-0 space-y-3" disabled={saving || busy || sampling}>
          <select className="field h-8 w-full" aria-label="Какие цвета заменить" value={target} onChange={(e) => setTarget(Number(e.target.value))}>
            <option value={-1}>Все цвета ({colors.length})</option>
            {effect.colors.map((c, i) => <option key={i} value={i}>{i+1} · {c.field}</option>)}
          </select>
          <div className="flex items-center gap-1"><label className="relative flex flex-1 cursor-pointer items-center gap-2 rounded-lg border border-line bg-white/5 p-2 focus-within:ring-1 focus-within:ring-accent">
            <span className="size-6 rounded-md border border-white/20" style={{ background: selected }} />
            <span className="font-mono">{selected?.toUpperCase()}</span>
            <input type="color" aria-label="Выбрать цвет" className="absolute inset-0 h-full w-full cursor-pointer opacity-0" value={selected} onChange={e => paint(e.target.value)} />
          </label>
          {Picker && <button className="icon-btn" title="Пипетка · взять цвет с экрана" onClick={sample}><Pipette size={15} /></button>}</div>
          <div className="grid grid-cols-5 gap-2">
            {presets.map(c => <button key={c} title={c} aria-label={c} style={{ background: c }} onClick={() => paint(c)}
              className="h-6 rounded-lg border border-white/15 hover:ring-2 hover:ring-white/70" />)}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {colors.map((c,i) => <button key={i} title={effect.colors[i].field + " · " + c} style={{ background: c }}
              className={"size-5 rounded-full border border-white/25 " + (i === target ? "ring-2 ring-accent" : "")} onClick={() => setTarget(i)}/>)}
          </div>
        </fieldset> : <p className="leading-5 text-muted">{colors.length ? "Этот вариант KV3 доступен только для чтения." : "В этом файле нет явных RGB-цветов. Проверьте дочерние эффекты или материал."}</p>}
        <dl className="space-y-2 border-t border-line pt-3">
          {([["Скорость", effect.speed], ["Радиус", effect.radius], ["Частиц в секунду", effect.rate], ["Время жизни, с", effect.lifetime]] as const).map(([label, n]) =>
            <div key={label} className="flex justify-between"><dt className="text-muted">{label}</dt><dd>{n === null ? "—" : +n.toFixed(2)}</dd></div>)}
        </dl>
        {([["Эмиттеры", effect.emitters], ["Рендереры", effect.renderers]] as const).map(([label,list]) =>
          <section key={label}><h3 className="mb-1.5 font-semibold">{label} · {list.length}</h3>
            {list.map((name,i) => <p key={i} className="selectable break-all py-0.5 font-mono text-[11px] text-muted">{name}</p>)}</section>)}
        {!!effect.children.length && <section><h3 className="mb-2 font-semibold">Дочерние эффекты</h3>
          <label className="mb-2 flex items-center gap-2">
            <input type="color" value={selected ?? familyColor} aria-label="Цвет всего эффекта" onChange={e => editable ? paint(e.target.value) : setFamilyColor(e.target.value)} />
            {(selected ?? familyColor).toUpperCase()}
          </label>
          <button className="primary mb-2 w-full" disabled={saving || busy} onClick={recolorFamily}>Перекрасить вместе с дочерними эффектами</button>
          {effect.children.map((path,i) => <button key={i} className="block w-full truncate py-1 text-left text-accent-hover hover:underline" title={path} onClick={() => onChild(path)}>{path.split("/").pop()}</button>)}
        </section>}
      </aside>
    </div>
  </>;
}
