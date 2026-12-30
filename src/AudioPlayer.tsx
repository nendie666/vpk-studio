import { useEffect, useImperativeHandle, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AudioLines, Loader2, Pause, Play, RefreshCw, Save, Volume2, VolumeX } from "lucide-react";
import type { SaveRef } from "./Confirmation";

type Props = {
  id: number;
  name: string;
  version: number;
  active: boolean;
  inMod: boolean;
  saveRef: SaveRef;
  onDirty: (dirty: boolean) => void;
  onStatus: (text: string, error?: boolean) => void;
};

const limit = 96 * 1024 * 1024;
const rate = 44100;

async function convert(file: File, mp3: boolean) {
  if (!file.size || file.size > limit || !/\.(mp3|wav)$/i.test(file.name)) throw Error("Выберите MP3 или WAV до 96 МБ.");
  const source = await file.arrayBuffer();
  const wav = new Uint8Array(source, 0, Math.min(4, source.byteLength));
  const isWave = String.fromCharCode(...wav) === "RIFF";
  const isMp3 = String.fromCharCode(...wav.slice(0, 3)) === "ID3" || (wav[0] === 255 && (wav[1] & 224) === 224);
  if (!isWave && !isMp3) throw Error("Не удалось распознать формат аудио.");
  const decoded = await new OfflineAudioContext(2, 1, rate).decodeAudioData(source.slice(0));
  const channels = decoded.numberOfChannels;
  if (channels > 2 || !decoded.length || decoded.length * channels * 2 > limit - 176)
    throw Error("Выберите более короткий звук с одним или двумя каналами.");
  if (mp3 && isMp3) return { bytes: new Uint8Array(source), channels };
  const planes = Array.from({ length: channels }, (_, ch) => decoded.getChannelData(ch));
  const sample = (x: number) => Math.round(Math.max(-1, Math.min(1, x)) * (x < 0 ? 32768 : 32767));
  if (mp3) {
    const { Mp3Encoder } = await import("@breezystack/lamejs");
    const encoder = new Mp3Encoder(channels, rate, 192);
    const chunks: BlobPart[] = [];
    for (let i = 0; i < decoded.length; i += 1152) {
      const [left, right] = planes.map((plane) => Int16Array.from(plane.subarray(i, i + 1152), sample));
      chunks.push(new Uint8Array(encoder.encodeBuffer(left, right)));
      if (i % (1152 * 128) === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    chunks.push(new Uint8Array(encoder.flush()));
    return { bytes: new Uint8Array(await new Blob(chunks).arrayBuffer()), channels };
  }
  const pcm = new Int16Array(decoded.length * channels);
  for (let i = 0; i < decoded.length; i++) {
    for (let c = 0; c < channels; c++) pcm[i * channels + c] = sample(planes[c][i]);
  }
  return { bytes: new Uint8Array(pcm.buffer), channels };
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export default function AudioPlayer({ id, name, version, inMod, active, saveRef, onDirty, onStatus }: Props) {
  const player = useRef<HTMLAudioElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(.65);

  useEffect(() => {
    const node = player.current!;
    let stale = false, url = "";
    setReady(false);
    setError("");
    setPosition(0);
    setDuration(0);
    async function load() {
      let blob: Blob;
      if (file) blob = file;
      else {
        const bytes = await invoke<ArrayBuffer>("load_audio", { id });
        const riff = new DataView(bytes).getUint32(0) === 0x52494646;
        blob = new Blob([bytes], { type: riff ? "audio/wav" : "audio/mpeg" });
      }
      if (!stale) {
        url = URL.createObjectURL(blob);
        node.src = url;
      }
    }
    load().catch((e) => !stale && setError(String(e)));
    return () => {
      stale = true;
      node.pause();
      node.removeAttribute("src");
      node.load();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, file, version]);

  useEffect(() => { if (!active) player.current?.pause(); }, [active]);
  useEffect(() => { player.current!.volume = volume; }, [volume]);

  function select(next: File | null) {
    player.current?.pause();
    setFile(next);
    onDirty(!!next);
  }

  async function saveSound() {
    if (!file || saving || !inMod) return false;
    setSaving(true);
    try {
      const { bytes, channels } = await convert(file, /\.mp3$/i.test(name));
      if (!player.current) return false;
      await invoke("replace_audio", bytes, { headers: { id: String(id), channels: String(channels) } });
      select(null);
      onStatus("Сохранено в мод");
      return true;
    } catch (e) {
      onStatus(String(e), true);
      return false;
    } finally {
      setSaving(false);
    }
  }

  useImperativeHandle(saveRef, () => ({ save: saveSound }));
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (active && file && (e.ctrlKey || e.metaKey) && e.code === "KeyS" && !e.repeat) {
        e.preventDefault();
        void saveSound();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  return (
    <div className="flex min-h-0 flex-1 overflow-auto p-5">
      <div className="glass enter m-auto w-full max-w-[500px] min-w-0 rounded-2xl bg-white/3 p-6">
        <audio ref={player} preload="metadata"
          onLoadedMetadata={(e) => {
            const seconds = e.currentTarget.duration;
            setDuration(Number.isFinite(seconds) ? seconds : 0);
            setReady(true);
          }}
          onTimeUpdate={(e) => setPosition(e.currentTarget.currentTime)}
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
          onError={() => setError("Не удалось воспроизвести звук. Проверьте формат файла.")} />
        <div className="mb-5 flex items-center gap-4">
          <span className="glass bg-accent/10 p-3 text-accent-hover"><AudioLines size={30} /></span>
          <div className="min-w-0">
            <p className="mb-1 text-xs text-muted">{file ? "Новый звук · предпросмотр" : inMod ? "Звук мода" : "Звук из архива"}</p>
            <h2 className="truncate text-base font-semibold" title={file?.name ?? name}>{file?.name ?? name}</h2>
          </div>
        </div>
        {error && <p className="mb-3 break-words text-accent-hover">{error}</p>}
        <input aria-label="Позиция" className="w-full accent-accent" type="range" min="0" max={duration} step=".01"
          disabled={!duration} value={position} onChange={(e) => { player.current!.currentTime = Number(e.target.value); }} />
        <div className="mt-2 flex items-center gap-3">
          <button className="primary size-10 rounded-full p-0" disabled={!ready || !!error} aria-label={playing ? "Пауза" : "Воспроизвести"}
            onClick={() => playing ? player.current?.pause() : player.current?.play().catch((e) => onStatus(String(e), true))}>
            {!ready && !error ? <Loader2 className="animate-spin" size={18} /> : playing ? <Pause size={18} /> : <Play size={18} />}
          </button>
          <span className="mr-auto text-xs tabular-nums">{clock(position)} / {clock(duration)}</span>
          {volume ? <Volume2 size={16} /> : <VolumeX size={16} />}
          <input aria-label="Громкость" type="range" min="0" max="1" step=".01" className="w-24 accent-accent"
            value={volume} onChange={(e) => setVolume(Number(e.target.value))} />
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-line pt-4">
          {inMod ? <>
            <input ref={input} hidden type="file" accept=".mp3,.wav" onChange={(e) => {
              const next = e.target.files?.[0];
              e.target.value = "";
              if (next && next.size <= limit) select(next);
              else if (next) onStatus("Выберите файл меньше 96 МБ.", true);
            }} />
            <button disabled={saving} className="btn" onClick={() => input.current?.click()}><RefreshCw size={14} />Заменить звук (MP3 / WAV)</button>
            {file && <>
              <button disabled={saving} className="btn" onClick={() => select(null)}>Отмена</button>
              <button disabled={saving || !!error} className="primary" onClick={saveSound}><Save size={14} />{saving ? "Запись…" : "Сохранить"}</button>
            </>}
          </> : <p className="text-muted">Добавьте звук в мод, чтобы заменить его своим MP3 или WAV.</p>}
        </div>
      </div>
    </div>
  );
}
