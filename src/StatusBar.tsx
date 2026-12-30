import { Loader2 } from "lucide-react";

export type Build = { kind: "idle" | "building" | "ok" | "error"; text: string };

type Props = {
  dota: boolean | null;
  path: string;
  message: string;
  error: boolean;
  unsaved: number;
  vpkCount: number | null;
  build: Build;
};

export default function StatusBar({ dota, path, message, error, unsaved, vpkCount, build }: Props) {
  return (
    <footer className="flex h-8 shrink-0 items-center gap-4 border-t border-line bg-ink/50 px-4 text-xs text-muted">
      <span className="flex shrink-0 items-center gap-1.5">
        <span className={`h-2 w-2 rounded-full ${dota ? "bg-ok" : "bg-slate-600"}`} />
        {dota === null ? "Поиск Dota 2…" : dota ? "Dota 2 найдена" : "Dota 2 не найдена"}
      </span>
      <span className="selectable min-w-0 flex-1 truncate" title={path}>{path}</span>
      <span role="status" className={`max-w-[30%] truncate ${error ? "text-accent" : ""}`} title={message}>{message}</span>
      {unsaved > 0 && <span className="shrink-0 text-accent">не сохранено: {unsaved}</span>}
      {vpkCount !== null && <span className="shrink-0 tabular-nums">В архиве {vpkCount.toLocaleString("ru")}</span>}
      {build.kind !== "idle" && <span
        className={`flex shrink-0 items-center gap-1.5 ${build.kind === "ok" ? "text-ok" : build.kind === "error" ? "text-accent" : ""}`}
      >
        {build.kind === "building" && <Loader2 size={11} className="animate-spin" />}
        {build.text}
      </span>}
    </footer>
  );
}
