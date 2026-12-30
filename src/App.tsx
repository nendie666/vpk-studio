import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ask, open, save } from "@tauri-apps/plugin-dialog";
import { Panel, PanelGroup, PanelResizeHandle, type ImperativePanelHandle } from "react-resizable-panels";
import { FolderOpen, Plus, RefreshCw } from "lucide-react";
import "./App.css";
import ActivityBar, { type View } from "./ActivityBar";
import EditorTabs, { removeTabs, type Bench, type Tab } from "./EditorTabs";
import FileTree, { type TreeNode } from "./FileTree";
import HotkeysPanel from "./HotkeysPanel";
import Preview, { type Selected } from "./Preview";
import QuickOpen from "./QuickOpen";
import ResourcePanel from "./ResourcePanel";
import StartScreen, { NewModDialog } from "./StartScreen";
import StatusBar, { type Build } from "./StatusBar";
import TitleBar from "./TitleBar";
import Toasts, { type Toast } from "./Toasts";

export type FileRow = { id: number; path: string; size: number; archive: number };
export type Archive = { path: string; base: string; count: number };
type Project = { root: string; name: string };
type Dota = { vpks: string[]; targets: string[] };

const RECENT_KEY = "recent-projects";
const isGamePak = (path: string) => /[\\/]dota[\\/]pak01_dir\.vpk$/i.test(path);
const isMod = (key: string) => key.startsWith("mod:");
const isVpk = (key: string) => key.startsWith("vpk:");

export function formatSize(n: number) {
  if (n < 1024) return `${n} Б`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} КБ`;
  return `${(n / 1024 ** 2).toFixed(1)} МБ`;
}

function loadRecent(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((p): p is string => typeof p === "string") : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [project, setProject] = useState<Project | null>(null);
  const [nodes, setNodes] = useState<TreeNode[]>([]);
  const [archive, setArchive] = useState<Archive | null>(null);
  const [bench, setBench] = useState<Bench>({ tabs: [], active: null });
  const [dirty, setDirtyState] = useState<Set<string>>(new Set());
  const [recent, setRecent] = useState(loadRecent);
  const [dota, setDota] = useState<Dota | null>(null);
  const [slot, setSlot] = useState("");
  const [view, setView] = useState<View>("explorer");
  const [collapsed, setCollapsed] = useState(false);
  const [palette, setPalette] = useState(false);
  const [naming, setNaming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loadingArchive, setLoadingArchive] = useState(false);
  const [build, setBuild] = useState<Build>({ kind: "idle", text: "Сборки не было" });
  const [status, setStatus] = useState({ text: "Готово", error: false });
  const [toasts, setToasts] = useState<Toast[]>([]);
  const dirtyRef = useRef(dirty);
  const toastId = useRef(0);
  const opening = useRef(false);
  const sidebar = useRef<ImperativePanelHandle>(null);
  const gamePak = dota?.vpks.find(isGamePak);
  const activeTab = bench.tabs.find((t) => t.key === bench.active);

  // ── Уведомления ────────────────────────────────────────────
  const info = (text: string) => setStatus({ text, error: false });
  function toast(title: string, detail?: string, error = false) {
    const id = ++toastId.current;
    setToasts((old) => [...old.slice(-3), { id, title, detail, error }]);
  }
  /** Строка состояния и всплывающее окно. Сообщения о процессе («…») не всплывают. */
  function report(text: string, error = false) {
    setStatus({ text, error });
    if (error) return toast("Не получилось", text, true);
    if (text.endsWith("…")) return;
    const split = text.indexOf(": ");
    if (split < 0) toast(text);
    else toast(text.slice(0, split), text.slice(split + 2));
  }
  const fail = (e: unknown) => report(String(e), true);

  // ── Вкладки и несохранённые изменения ──────────────────────
  function setDirty(key: string, value: boolean) {
    if (dirtyRef.current.has(key) === value) return;
    const next = new Set(dirtyRef.current);
    if (value) next.add(key);
    else next.delete(key);
    dirtyRef.current = next;
    setDirtyState(next);
  }

  async function confirmDrop(match: (key: string) => boolean) {
    const keys = [...dirtyRef.current].filter(match);
    if (keys.length === 0) return true;
    const names = keys.map((k) => k.split(/[/:]/).pop()).join(", ");
    return ask(`Несохранённые изменения пропадут: ${names}. Продолжить?`, { kind: "warning" });
  }

  function closeTabs(match: (key: string) => boolean) {
    [...dirtyRef.current].filter(match).forEach((key) => setDirty(key, false));
    setBench((b) => removeTabs(b, (t) => match(t.key)));
  }

  async function closeTab(key: string) {
    const match = (k: string) => k === key;
    if (await confirmDrop(match)) closeTabs(match);
  }

  async function discard(key: string) {
    if (!(await confirmDrop((k) => k === key))) return false;
    setDirty(key, false);
    return true;
  }

  function openTab(file: Selected) {
    const tab: Tab = { ...file, key: `${file.source}:${file.path}` };
    setBench((b) => ({
      tabs: b.tabs.some((t) => t.key === tab.key) ? b.tabs : [...b.tabs, tab],
      active: tab.key,
    }));
  }

  // ── Запуск и закрытие окна ─────────────────────────────────
  useEffect(() => {
    invoke<Dota>("detect_dota_vpk")
      .then((d) => {
        setDota(d);
        setSlot(d.targets.find((t) => /dota_russian[\\/]pak30_dir\.vpk$/i.test(t)) ?? d.targets[0] ?? "");
      })
      .catch((e) => {
        setDota({ vpks: [], targets: [] });
        fail(e);
      });
  }, []);

  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | undefined;
    getCurrentWindow()
      .onCloseRequested(async (event) => {
        if (dirtyRef.current.size === 0) return;
        if (!(await ask("Есть несохранённые изменения. Закрыть без сохранения?", { kind: "warning" })))
          event.preventDefault();
      })
      .then((unlisten) => (disposed ? unlisten() : (stop = unlisten)))
      .catch(fail);
    return () => {
      disposed = true;
      stop?.();
    };
  }, []);

  // ── Проект, архив, файлы ───────────────────────────────────
  // Использует только сеттеры и ref: его вызывает долгоживущий слушатель.
  async function refreshTree() {
    try {
      const list = await invoke<TreeNode[]>("project_tree");
      setNodes(list);
      const byPath = new Map(list.map((n) => [n.path, n]));
      setBench((b) => {
        const tabs = b.tabs.map((t) => {
          const node = t.source === "mod" ? byPath.get(t.path) : undefined;
          return node ? { ...t, size: node.size, version: node.mtime } : t;
        });
        // Удалённые с диска файлы закрываем, если в них нет правок.
        return removeTabs(
          { ...b, tabs },
          (t) => t.source === "mod" && !byPath.has(t.path) && !dirtyRef.current.has(t.key),
        );
      });
    } catch (e) {
      fail(e);
    }
  }

  useEffect(() => {
    if (!project) return;
    let timer: number | undefined;
    let disposed = false;
    let stop: (() => void) | undefined;
    listen("project-changed", () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(refreshTree, 250);
    })
      .then((unlisten) => {
        if (disposed) return unlisten();
        stop = unlisten;
        refreshTree();
      })
      .catch(fail);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      stop?.();
    };
  }, [project]);

  function showSidebar(next: View) {
    setView(next);
    sidebar.current?.expand();
  }

  async function enterProject(command: "open_project" | "create_project", args: Record<string, string>) {
    if (!(await confirmDrop(isMod))) return;
    try {
      const next = await invoke<Project>(command, args);
      closeTabs(isMod);
      setNodes([]);
      setProject(next);
      setNaming(false);
      setBuild({ kind: "idle", text: "Сборки не было" });
      showSidebar("explorer");
      setRecent((old) => {
        const list = [next.root, ...old.filter((p) => p !== next.root)].slice(0, 8);
        localStorage.setItem(RECENT_KEY, JSON.stringify(list));
        return list;
      });
      report(`${command === "create_project" ? "Мод создан" : "Проект открыт"}: ${next.root}`);
      if (!archive && gamePak) await openArchive(gamePak);
    } catch (e) {
      fail(e);
    }
  }

  async function pickProject() {
    try {
      const path = await open({ directory: true });
      if (path) await enterProject("open_project", { path });
    } catch (e) {
      fail(e);
    }
  }

  async function openArchive(known?: string) {
    if (opening.current) return;
    opening.current = true;
    try {
      const path = known ?? (await open({ filters: [{ name: "Valve VPK", extensions: ["vpk"] }] }));
      if (!path) return;
      if (path === archive?.path) return info("Архив уже открыт");
      if (!(await confirmDrop(isVpk))) return;
      setLoadingArchive(true);
      info("Читаю дерево файлов VPK…");
      const count = await invoke<number>("open_vpk", { path });
      const name = path.split(/[\\/]/).pop() ?? path;
      closeTabs(isVpk); // id записей относятся только к открытому архиву
      setArchive({ path, base: name.replace(/(_dir)?\.vpk$/i, ""), count });
      info("Архив открыт");
    } catch (e) {
      fail(e);
    } finally {
      opening.current = false;
      setLoadingArchive(false);
    }
  }

  function quickSearch() {
    setPalette(true);
    if (!archive && gamePak) openArchive(gamePak);
  }

  function openGame() {
    if (!gamePak && !archive) openArchive();
    else {
      showSidebar("search");
      quickSearch();
    }
  }

  const openVpkFile = (f: FileRow) => openTab({ ...f, source: "vpk", version: 0 });

  async function openModFile(node: TreeNode) {
    try {
      const id = await invoke<number>("project_file", { path: node.path });
      openTab({ source: "mod", id, path: node.path, size: node.size, version: node.mtime, archive: 0 });
    } catch (e) {
      fail(e);
    }
  }

  async function addToMod(file: FileRow) {
    setBusy(true);
    try {
      type Added = { path: string; exists: boolean };
      let added = await invoke<Added>("add_to_mod", { id: file.id, overwrite: false });
      if (added.exists) {
        const yes = await ask(`${added.path} уже есть в проекте. Заменить файлом из игры?`, { kind: "warning" });
        if (!yes) return;
        added = await invoke<Added>("add_to_mod", { id: file.id, overwrite: true });
      }
      report(`Взято в мод: ${added.path}`);
      await refreshTree();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function extract(file: FileRow) {
    try {
      const dest = await save({ defaultPath: file.path.split("/").pop() });
      if (!dest) return;
      setBusy(true);
      await invoke("extract_file", { id: file.id, dest });
      report(`Извлечено: ${dest}`);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function buildMod() {
    if (!project) return report("Сначала создайте мод или откройте его папку", true);
    try {
      let dest = slot;
      if (!dest) {
        const picked = await save({ defaultPath: "pak01_dir.vpk", filters: [{ name: "Valve VPK", extensions: ["vpk"] }] });
        if (!picked) return;
        dest = picked;
      } else if (!(await ask(`Записать мод в ${dest}? Существующий архив будет заменён.`, { kind: "warning" }))) {
        return;
      }
      if (dirtyRef.current.size > 0 && !(await ask("Есть несохранённые правки, они не попадут в архив. Собрать?", { kind: "warning" })))
        return;
      setBusy(true);
      setBuild({ kind: "building", text: "Сборка…" });
      try {
        const done = await invoke<{ count: number; size: number }>("build_mod", { dest });
        const file = dest.split(/[\\/]/).pop();
        const time = new Date().toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" });
        setBuild({ kind: "ok", text: `${file} собран в ${time}` });
        toast(`Собран ${file}`, `Файлов: ${done.count}, ${formatSize(done.size)}. ${dest}`);
      } catch (e) {
        setBuild({ kind: "error", text: "Ошибка сборки" });
        fail(e);
      } finally {
        setBusy(false);
      }
    } catch (e) {
      fail(e);
    }
  }

  // ── Панели и горячие клавиши ───────────────────────────────
  function selectView(next: View) {
    if (next === view && !collapsed) sidebar.current?.collapse();
    else showSidebar(next);
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      // e.code не зависит от раскладки: сочетания работают и на русской.
      if (e.code === "KeyS") return e.preventDefault(); // сохраняет активный TextEditor
      const actions: Record<string, () => unknown> = {
        KeyN: () => !busy && setNaming(true),
        KeyO: () => !busy && pickProject(),
        KeyB: () => !busy && buildMod(),
        KeyP: () => (palette ? setPalette(false) : quickSearch()),
        KeyW: () => bench.active && closeTab(bench.active),
        Backslash: () => (collapsed ? sidebar.current?.expand() : sidebar.current?.collapse()),
      };
      const action = actions[e.code];
      if (!action) return;
      e.preventDefault(); // не даём webview открыть печать или новое окно
      if (!e.repeat && !naming && (!palette || e.code === "KeyP")) action();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const volume = (file: Selected) =>
    file.source === "mod"
      ? "файл мода"
      : `${archive?.base}_${file.archive === 0x7fff ? "dir" : String(file.archive).padStart(3, "0")}.vpk`;

  const activePath = activeTab
    ? activeTab.source === "mod" && project
      ? `${project.root}/${activeTab.path}`.replace(/\\/g, "/")
      : activeTab.path
    : "";

  // Смонтированы активная вкладка и вкладки с правками, чтобы правки не терялись.
  const mounted = bench.tabs.filter((t) => t.key === bench.active || dirty.has(t.key));

  const resources = (title: string) => (
    <ResourcePanel
      title={title}
      archive={archive}
      gamePak={gamePak}
      busy={busy || loadingArchive}
      activeId={activeTab?.source === "vpk" ? activeTab.id : null}
      canAdd={!!project}
      onOpenArchive={openArchive}
      onSelect={openVpkFile}
      onAdd={addToMod}
      onError={fail}
    />
  );

  return (
    <div className="flex h-screen flex-col bg-ink font-sans text-[13px] text-slate-200">
      <TitleBar
        project={project}
        targets={dota?.targets ?? []}
        slot={slot}
        onSlot={setSlot}
        onSearch={quickSearch}
        onBuild={buildMod}
        building={build.kind === "building"}
        busy={busy}
        onError={fail}
      />

      <div className="flex min-h-0 flex-1">
        <ActivityBar current={collapsed ? null : view} onSelect={selectView} />
        <div className="min-w-0 flex-1">
          <PanelGroup direction="horizontal" autoSaveId="ide-main">
            <Panel
              ref={sidebar}
              collapsible
              collapsedSize={0}
              defaultSize={26}
              minSize={18}
              maxSize={50}
              onCollapse={() => setCollapsed(true)}
              onExpand={() => setCollapsed(false)}
              className="bg-panel"
            >
              {/* Панели остаются смонтированными: сохраняются поиск и раскрытые папки. */}
              <div className={view === "explorer" && !collapsed ? "h-full" : "hidden"}>
                <PanelGroup direction="vertical" autoSaveId="ide-side">
                  <Panel defaultSize={45} minSize={15}>
                    <div className="flex h-full flex-col">
                      <div className="flex items-center gap-2 px-3 py-1.5">
                        <span className="min-w-0 flex-1 truncate font-medium">Файлы мода</span>
                        <button onClick={() => setNaming(true)} disabled={busy} title="Создать мод (Ctrl+N)" aria-label="Создать мод" className="text-muted hover:text-slate-100">
                          <Plus size={14} />
                        </button>
                        <button onClick={pickProject} disabled={busy} title="Открыть папку мода (Ctrl+O)" aria-label="Открыть папку мода" className="text-muted hover:text-slate-100">
                          <FolderOpen size={14} />
                        </button>
                        {project && (
                          <button onClick={refreshTree} title="Обновить дерево" aria-label="Обновить дерево" className="text-muted hover:text-slate-100">
                            <RefreshCw size={13} />
                          </button>
                        )}
                      </div>
                      {project ? (
                        <FileTree
                          key={project.root}
                          nodes={nodes}
                          active={activeTab?.source === "mod" ? activeTab.path : null}
                          onOpen={openModFile}
                        />
                      ) : (
                        <p className="px-3 text-muted">Создайте мод или откройте его папку.</p>
                      )}
                    </div>
                  </Panel>
                  <PanelResizeHandle className="ide-handle h-px" />
                  <Panel minSize={20}>{resources("Ресурсы Dota 2")}</Panel>
                </PanelGroup>
              </div>
              <div className={view === "search" && !collapsed ? "h-full" : "hidden"}>{resources("Поиск по VPK")}</div>
              {view === "hotkeys" && !collapsed && <HotkeysPanel />}
            </Panel>
            <PanelResizeHandle className="ide-handle w-px" />
            <Panel minSize={40}>
              <div className="flex h-full flex-col">
                <EditorTabs
                  tabs={bench.tabs}
                  active={bench.active}
                  dirty={dirty}
                  onActivate={(key) => setBench((b) => ({ ...b, active: key }))}
                  onClose={closeTab}
                />
                <div className="relative min-h-0 flex-1">
                  {!activeTab && (
                    <div className="absolute inset-0">
                      <StartScreen
                        recent={recent}
                        dota={dota}
                        gamePak={gamePak}
                        busy={busy}
                        onCreate={() => setNaming(true)}
                        onOpenFolder={pickProject}
                        onOpenGame={openGame}
                        onOpenRecent={(path) => enterProject("open_project", { path })}
                      />
                    </div>
                  )}
                  {mounted.map((tab) => (
                    // invisible, а не hidden: редактор и 3D-сцена сохраняют свои размеры.
                    <div key={tab.key} className={`absolute inset-0 ${tab.key === bench.active ? "" : "invisible"}`}>
                      <Preview
                        active={tab.key === bench.active}
                        file={tab}
                        volume={volume(tab)}
                        busy={busy}
                        onExtract={() => extract(tab)}
                        onAdd={project && tab.source === "vpk" ? () => addToMod(tab) : undefined}
                        onDiscard={() => discard(tab.key)}
                        onDirty={(value) => setDirty(tab.key, value)}
                        onStatus={report}
                      />
                    </div>
                  ))}
                </div>
              </div>
            </Panel>
          </PanelGroup>
        </div>
      </div>

      <StatusBar
        dota={dota === null ? null : dota.vpks.length > 0}
        path={activePath}
        message={status.text}
        error={status.error}
        unsaved={dirty.size}
        vpkCount={archive?.count ?? null}
        build={build}
      />

      {palette && (
        <QuickOpen
          nodes={nodes}
          hasArchive={!!archive}
          loading={loadingArchive}
          canAdd={!!project}
          onOpenMod={openModFile}
          onOpenVpk={openVpkFile}
          onAdd={addToMod}
          onClose={() => setPalette(false)}
          onError={fail}
        />
      )}
      {naming && (
        <NewModDialog onCancel={() => setNaming(false)} onSubmit={(name) => enterProject("create_project", { name })} />
      )}
      <Toasts toasts={toasts} onDismiss={(id) => setToasts((old) => old.filter((t) => t.id !== id))} />
    </div>
  );
}
