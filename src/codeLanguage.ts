import { HighlightStyle, StreamLanguage, syntaxHighlighting, type StringStream } from "@codemirror/language";
import { css } from "@codemirror/lang-css";
import { json } from "@codemirror/lang-json";
import { lua } from "@codemirror/legacy-modes/mode/lua";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

type State = { key: boolean; comment: boolean; heredoc: boolean };

/**
 * KeyValues (KV, KV3, VDF, .txt Dota) и .cfg.
 * pairs: ключ и значение чередуются; в cfg ключ только первое слово строки.
 */
function keyValues(pairs: boolean) {
  return StreamLanguage.define<State>({
    startState: () => ({ key: true, comment: false, heredoc: false }),
    token(stream: StringStream, state: State) {
      if (state.comment) {
        if (stream.match(/^.*?\*\//)) state.comment = false;
        else stream.skipToEnd();
        return "comment";
      }
      if (state.heredoc) {
        if (stream.match(/^.*?"""/)) state.heredoc = false;
        else stream.skipToEnd();
        return "string";
      }
      if (stream.sol()) state.key = true;
      if (stream.eatSpace()) return null;
      if (stream.match("//")) {
        stream.skipToEnd();
        return "comment";
      }
      if (stream.match("/*")) {
        state.comment = true;
        return "comment";
      }
      if (stream.match(/^<!--.*?-->/)) return "comment";
      if (stream.match('"""')) {
        state.heredoc = true;
        return "string";
      }
      if (stream.match(/^[{}[\]]/)) {
        state.key = true;
        return "brace";
      }
      if (stream.match(/^[=,]/)) {
        state.key = stream.current() === ",";
        return "operator";
      }
      if (stream.match(/^"(?:\\.|[^"\\])*"?/) || stream.match(/^[^\s{}[\]=,"]+/)) {
        const isKey = state.key;
        state.key = pairs && !isKey;
        if (isKey) return "propertyName";
        const value = stream.current().replace(/^"|"$/g, "");
        if (/^-?\d+(\.\d+)?$/.test(value)) return "number";
        return /^(true|false|null)$/.test(value) ? "bool" : "string";
      }
      stream.next();
      return null;
    },
    languageData: { commentTokens: { line: "//", block: { open: "/*", close: "*/" } } },
  });
}

export function languageFor(path: string) {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  if (ext === "lua") return { label: "Lua", extension: StreamLanguage.define(lua) };
  if (ext === "json") return { label: "JSON", extension: json() };
  if (ext === "css") return { label: "CSS", extension: css() };
  if (ext === "cfg") return { label: "Config", extension: keyValues(false) };
  if (["kv", "kv3", "vdf", "txt", "vmt", "vpcf", "vsndevts", "res", "gi"].includes(ext))
    return { label: "KeyValues", extension: keyValues(true) };
  return { label: "Текст", extension: [] };
}

const highlight = HighlightStyle.define([
  { tag: t.propertyName, color: "#9cc3e6" },
  { tag: t.string, color: "#d9a58b" },
  { tag: t.number, color: "#b5cea8" },
  { tag: [t.bool, t.atom, t.null, t.keyword], color: "#c4a7e7" },
  { tag: t.comment, color: "#8d99ad", fontStyle: "italic" },
  { tag: [t.brace, t.punctuation, t.operator], color: "#8793a6" },
  { tag: [t.function(t.variableName), t.className], color: "#e2c08d" },
]);

const theme = EditorView.theme(
  {
    "&": { height: "100%", backgroundColor: "#080a0f66", color: "#e3e7ef", fontSize: "inherit" },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": { fontFamily: "var(--font-mono)", fontSize: "inherit", lineHeight: "1.63" },
    ".cm-gutters": { backgroundColor: "#12151d", color: "#8791a1", border: "none" },
    ".cm-activeLine": { backgroundColor: "rgb(255 255 255 / 0.035)" },
    ".cm-activeLineGutter": { backgroundColor: "transparent", color: "#d5dce8" },
    ".cm-cursor": { borderLeftColor: "var(--color-accent)", borderLeftWidth: "2px" },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
      { backgroundColor: "#2b3a52" },
    ".cm-panels": { backgroundColor: "#131820", color: "#d5dce8" },
    ".cm-panels.cm-panels-bottom": { borderTop: "1px solid rgb(255 255 255 / 0.08)" },
    ".cm-textfield": { borderRadius: "6px", backgroundColor: "#0d1117", border: "1px solid rgb(255 255 255 / 0.12)" },
    ".cm-button": { borderRadius: "6px", backgroundImage: "none", backgroundColor: "#181f29", border: "1px solid rgb(255 255 255 / 0.12)" },
  },
  { dark: true },
);

export const editorLook = [theme, syntaxHighlighting(highlight)];
