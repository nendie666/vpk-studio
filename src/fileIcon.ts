import { Box, File, FileCode, FileImage, FileText, Sparkles, Volume2 } from "lucide-react";

/** Иконка и приглушённый цвет по типу файла: общие для дерева, вкладок и поиска. */
export function fileIcon(name: string) {
  if (/\.(vtex_c|png|jpe?g|tga|psd)$/i.test(name)) return { Icon: FileImage, color: "prism-texture text-[#8ea6bd]" };
  if (/\.(vmdl_c|fbx|dmx)$/i.test(name)) return { Icon: Box, color: "prism-model text-[#c2a77d]" };
  if (/\.vpcf(_c)?$/i.test(name)) return { Icon: Sparkles, color: "prism-effect text-[#a99bbd]" };
  if (/\.(vsnd_c|wav|mp3)$/i.test(name)) return { Icon: Volume2, color: "prism-sound text-[#8fb3a0]" };
  if (/\.(lua|js|css|xml|json)$/i.test(name)) return { Icon: FileCode, color: "text-[#9cc3e6]" };
  if (/\.(txt|kv3?|vdf|cfg|vmt)$/i.test(name)) return { Icon: FileText, color: "text-slate-300" };
  return { Icon: File, color: "text-muted" };
}
