import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open, save } from "@tauri-apps/plugin-dialog";
import { Panel, PanelGroup, PanelResizeHandle, type ImperativePanelHandle } from "react-resizable-panels";
import { Box, FolderOpen, Plus, RefreshCw, Search } from "lucide-react";
import "./App.css";
import ActivityBar, { type View } from "./ActivityBar";
import { BundleCard, BundleTools, type Job, type BatchResult } from "./Bundles";
import type { Bundle } from "./heroes";
import EditorTabs, { removeTabs, type Bench, type Tab } from "./EditorTabs";
import FileTree, { type TreeNode } from "./FileTree";
import Settings, { type SettingsPage } from "./Settings";
import { isGamePak, PreferencesContext, usePreferences } from "./preferences";
import Preview, { type Selected } from "./Preview";
import QuickOpen from "./QuickOpen";
import ResourcePanel from "./ResourcePanel";
import StartScreen, { NewModDialog } from "./StartScreen";
import StatusBar, { type Build } from "./StatusBar";
import TitleBar from "./TitleBar";
import Toasts, { type Toast } from "./Toasts";
import { formatSize, type Archive, type FileRow, type ParticleEdit } from "./files";

import { useConfirmation, type SaveHandle } from "./Confirmation";
import type { Template } from "./templates";

type Project = { root: string; name: string };

const RECENT_KEY = "recent-projects";

const isMod = (key: string) => key.startsWith("mod:");
const isVpk = (key: string) => key.startsWith("vpk:");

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
  const settings = usePreferences();
  const { prefs, theme, dota, slot, setSlot } = settings;
  const [page, setPage] = useState<SettingsPage | null>(null);
  const showSettings = () => setPage("appearance");
  const [view, setView] = useState<View>("explorer");
  const [home, setHome] = useState(true);
  const [palette, setPalette] = useState(false);
  const [naming, setNaming] = useState(false);
  const [bundle, setBundle] = useState<Bundle | null>(null);
  const [pendingJob, setPendingJob] = useState<Job | null>(null);
  const [textureRequest, setTextureRequest] = useState<{ path: string } | null>(null);
  useEffect(() => { if (!naming) setPendingJob(null); }, [naming]);
  const confirm = useConfirmation();
  const savers = useRef(new Map<string, SaveHandle>());
  const [savingAll, setSavingAll] = useState(false);
  const savingRef = useRef(false);
  const [template, setTemplate] = useState<Template | null>(null);
  const [pendingCopy, setPendingCopy] = useState<(FileRow & { edit?: ParticleEdit }) | null>(null);
  const modal = !!page || naming || palette || !!confirm.dialog || savingAll;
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
  const originalPak = gamePak ?? (archive && isGamePak(archive.path) ? archive.path : undefined);
  const activeTab = bench.tabs.find((t) => t.key === bench.active);

  // ── Уведомления ────────────────────────────────────────────
  const info = (text: string) => setStatus({ text, error: false });
  function toast(title: string, detail?: string, error = false) {
    const id = ++toastId.current;
    setToasts((old) => [...old.filter((t) => t.error).slice(-3), { id, title, detail, error }]);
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

  async function confirmDrop(match: (key: string) => boolean, building = false) {
    const affected = [...dirtyRef.current].filter(match);
    if (!affected.length) return true;
    if (savingRef.current) return false;
    const choice = await confirm.ask({
      title: building ? "Сохранить перед сборкой?" : "Сохранить изменения?",
      detail: (building ? "В архив попадут только сохранённые файлы." : "Без сохранения правки в этих файлах пропадут.") +
        "\n\n" + affected.map((key) => key.slice(4)).join("\n"),
      skip: building ? "Собрать без правок" : "Не сохранять",
    });
    if (choice !== "save") return choice === "discard";
    savingRef.current = true;
    setSavingAll(true);
    try {
      for (const key of affected) {
        if (!dirtyRef.current.has(key)) continue;
        const editor = savers.current.get(key);
        if (!editor || !(await editor.save()) || dirtyRef.current.has(key)) return false;
      }
      return true;
    } catch (e) {
      fail(e);
      return false;
    } finally {
      savingRef.current = false;
      setSavingAll(false);
    }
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
    setBundle(null);
    setHome(false);
    const tab: Tab = { ...file, key: `${file.source}:${file.path}` };
    setBench((b) => ({
      tabs: b.tabs.some((t) => t.key === tab.key) ? b.tabs : [...b.tabs, tab],
      active: tab.key,
    }));
  }

  // ── Запуск и закрытие окна ─────────────────────────────────
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    invoke<string | null>("startup_vpk").then((path) => {
      if (!cancelled && path) {
        showSidebar("search");
        void openArchive(path);
      }
    }).catch((e) => !cancelled && fail(e));
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | undefined;
    if (!isTauri()) return;
    getCurrentWindow()
      .onCloseRequested(async (event) => {
        if (disposed) return;
        if (confirm.pending.current || savingRef.current || document.querySelector("dialog[open]")) {
          event.preventDefault();
          return;
        }
        if (!dirtyRef.current.size) return;
        event.preventDefault();
        if (await confirmDrop(() => true)) await getCurrentWindow().destroy().catch(fail);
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
      return list;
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
    setHome(false);
    setView(next);
    sidebar.current?.expand();
  }

  async function enterProject(command: "open_project" | "create_project", args: Record<string, string>) {
    if (busy || !(await confirmDrop(isMod))) return;
    setBusy(true);
    try {
      const next = command === "create_project" && prefs.projectsDir
        ? await invoke<Project>("create_project_in", { ...args, base: prefs.projectsDir })
        : await invoke<Project>(command, args);
      closeTabs(isMod);
      setNodes([]);
      setProject(next);
      setNaming(false);
      setBuild({ kind: "idle", text: "Сборки не было" });
      showSidebar(command === "create_project" ? "search" : "explorer");
      setRecent((old) => {
        const list = [next.root, ...old.filter((p) => p !== next.root)].slice(0, 8);
        localStorage.setItem(RECENT_KEY, JSON.stringify(list));
        return list;
      });
      report(`${command === "create_project" ? "Мод создан" : "Проект открыт"}: ${next.root}`);
      if (pendingJob && command === "create_project") await runBundle(pendingJob, next);
      if (pendingCopy && command === "create_project") {
        setPendingCopy(null);
        await addToMod(pendingCopy, true, pendingCopy.edit);
      } else if (!archive && gamePak) await openArchive(gamePak);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function pickProject() {
    try {
      const path = await open({ directory: true, defaultPath: prefs.projectsDir || undefined });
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
      info("Открываем ресурсы игры…");
      const count = await invoke<number>("open_vpk", { path });
      const name = path.split(/[\\/]/).pop() ?? path;
      closeTabs(isVpk); // id записей относятся только к открытому архиву
      setBundle(null);
      setTemplate(null);
      setArchive({ path, base: name.replace(/(_dir)?\.vpk$/i, ""), count });
      info("Архив открыт");
      return true;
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

  async function startTemplate(next: Template) {
    setBundle(null);
    showSidebar("search");
    if (!archive || (gamePak && archive.path !== gamePak)) {
      if (!(await openArchive(gamePak))) return;
    }
    setTemplate(next);
    setBench((old) => ({ ...old, active: null }));
  }

  function openGame() {
    setTemplate(null);
    showSidebar("search");
    if (!archive || (gamePak && isGamePak(archive.path) && archive.path !== gamePak)) openArchive(gamePak);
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

  async function restore(node: TreeNode) {
    if (!originalPak) return report("Для восстановления откройте pak01_dir.vpk из папки game/dota.", true);
    const key = `mod:${node.path}`;
    if (dirtyRef.current.has(key)) return report("Сначала сохраните или отмените правки в этом файле.", true);
    if (await confirm.ask({
      title: "Вернуть оригинал из Dota 2?",
      detail: `Файл в папке мода будет заменён исходной версией из игры.\n\n${node.path}`,
      action: "Вернуть оригинал",
    }) !== "save") return;
    setBusy(true);
    try {
      await invoke("restore_original", { game: originalPak, path: node.path });
      const reopen = bench.active === key;
      closeTabs((k) => k === key);
      const refreshed = (await refreshTree())?.find((n) => n.path === node.path);
      if (reopen && refreshed) await openModFile(refreshed);
      report(`Оригинал восстановлен: ${node.path}`);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function runBundle(job: Job, created?: Project): Promise<boolean> {
    const mod = created ?? project;
    if (!mod) {
      setPendingJob(job);
      setNaming(true);
      return false;
    }
    if (savingRef.current || (busy && !created)) return false;
    if (job.color && !created && await confirm.ask({
      title: job.recursive ? "Перекрасить эффект и его дочерние эффекты?" : "Перекрасить эффекты набора?",
      detail: "Все доступные RGB-цвета будут заменены выбранным цветом в моде «" + mod.name + "». Файлы с несохранёнными правками будут пропущены, кроме выбранного основного эффекта.",
      action: "Перекрасить",
    }) !== "save") return false;
    savingRef.current = true;
    setSavingAll(true);
    setBusy(true);
    info(job.color ? "Перекрашиваем эффекты…" : "Добавляем набор…");
    try {
      const protectedPaths = [...dirtyRef.current].filter(isMod).map(k => k.slice(4))
        .filter(p => !job.local || p !== job.paths[0]);
      const result = await invoke<BatchResult>("apply_bundle", { job: {
        ...job, recursive: !!job.recursive, local: !!job.local, root: mod.root,
        archive: archive?.path, game: gamePak, protected: protectedPaths,
      } });
      if (job.recursive && result.written) {
        const key = (job.local ? "mod:" : "vpk:") + job.paths[0];
        setDirty(key,false);
        if (!job.local) closeTabs(k => k === key);
      }
      await refreshTree();
      const summary = `Сохранено ${result.written} · Пропущено ${result.skipped} · Ошибок ${result.failed}`;
      info(summary);
      toast(job.color ? "Перекраска эффектов" : "Копирование набора", [summary, ...result.errors].join("\n"), !!result.failed);
      return result.written > 0;
    } catch (e) {
      fail(e);
      return false;
    } finally {
      savingRef.current = false;
      setSavingAll(false);
      setBusy(false);
    }
  }

  async function showChild(path: string) {
    const target = path.replace(/\.vpcf$/i, ".vpcf_c").toLowerCase();
    const local = nodes.find((n) => n.path.toLowerCase() === target);
    if (local) return openModFile(local);
    if (!archive && (!gamePak || !(await openArchive(gamePak)))) return report("Откройте архив игры", true);
    try {
      const result = await invoke<{ files: FileRow[] }>("search_files", { query: target });
      const row = result.files.find((r) => r.path.toLowerCase() === target);
      if (row) openVpkFile(row);
      else report("Дочерний эффект не найден в открытом архиве", true);
    } catch (e) { fail(e); }
  }

  async function addToMod(file: FileRow, created = false, edit?: ParticleEdit) {
    if (!project && !created) {
      setPendingCopy({ ...file, edit });
      setNaming(true);
      return;
    }
    setBusy(true);
    try {
      type Added = { path: string; exists: boolean };
      const copy = (overwrite: boolean) => edit
        ? invoke<Added>("save_particle", { id: file.id, ...edit, overwrite })
        : invoke<Added>("add_to_mod", { id: file.id, overwrite });
      let added = await copy(false);
      if (added.exists) {
        if (dirtyRef.current.has(`mod:${added.path}`)) {
          return report("Сначала сохраните или отмените правки в копии мода.", true);
        }
        if (await confirm.ask({ title: "Заменить файл мода?", detail: `${added.path} уже есть в моде. Заменить его ${edit ? "перекрашенным эффектом" : "копией из архива"}?`, action: "Заменить" }) !== "save") return;
        added = await copy(true);
        closeTabs((k) => k === `mod:${added.path}`);
      }
      if (edit) closeTabs((k) => k === `vpk:${added.path}`);
      report(`${edit ? "Эффект сохранён в мод" : "Добавлено в мод"}: ${added.path}`);
      const tree = await refreshTree();
      const node = tree?.find((n) => n.path === added.path);
      showSidebar("explorer");
      if (node) await openModFile(node);
      return true;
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
        dest = /\.vpk$/i.test(picked) ? picked : `${picked}.vpk`;
      } else if (await confirm.ask({ title: "Собрать мод в игру?", detail: `Существующий архив будет заменён.\n\n${dest}`, action: "Собрать" }) !== "save") {
        return;
      }
      if (!(await confirmDrop(isMod, true))) return;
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
  function togglePanel() {
    if (home) setHome(false);
    else if (sidebar.current?.isCollapsed()) sidebar.current.expand();
    else sidebar.current?.collapse();
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (page) {
        if ((e.ctrlKey || e.metaKey) && !e.altKey) e.preventDefault();
        return;
      }
      if (document.querySelector("dialog[open]")) return;
      if (confirm.dialog || savingAll) {
        if (e.key === "Escape") confirm.cancel();
        if (e.ctrlKey || e.metaKey) e.preventDefault();
        return;
      }
      if (e.key === "Escape" && modal) {
        setPendingCopy(null);
        setPalette(false);
        setNaming(false);
        return;
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      // e.code не зависит от раскладки: сочетания работают и на русской.
      if (e.code === "KeyS") return e.preventDefault(); // сохраняет активный редактор
      const actions: Record<string, () => unknown> = {
        KeyN: () => !busy && setNaming(true),
        KeyO: () => !busy && pickProject(),
        KeyB: () => !busy && buildMod(),
        KeyE: () => !busy && openGame(),
        KeyP: () => (palette ? setPalette(false) : quickSearch()),
        KeyW: () => !home && bench.active && closeTab(bench.active),
        Backslash: togglePanel,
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

  const canReturn = !!(project || archive || bench.tabs.length);
  const working = busy || loadingArchive;

  return (
    <PreferencesContext.Provider value={prefs}>
    <BundleTools.Provider value={{ run: runBundle, archive: archive?.path, game: gamePak,
      localTextures: nodes.filter(n => n.path.endsWith(".vtex_c")).map(n => n.path),
      texture: path => { setTextureRequest({path}); void showChild(path); } }}>
    <div className="studio relative isolate h-screen font-sans text-[13px] text-slate-200"
      data-theme={theme} data-motion={prefs.animations ? "on" : "off"}
      data-snow={theme === "winter" && prefs.animations && prefs.snow}>
      <div className="flex h-full flex-col" inert={modal}>
        <TitleBar
          home={home}
          canReturn={canReturn}
          onHome={() => setHome(true)}
          onReturn={() => setHome(false)}
          onPanel={togglePanel}
          onSettings={showSettings}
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

        {home && (
          <StartScreen onTemplate={startTemplate} recent={recent} detecting={!dota} gamePak={gamePak} archive={archive?.path} busy={working}
            onCreate={() => setNaming(true)} onOpenFolder={pickProject} onOpenGame={openGame}
            onOpenRecent={(path) => enterProject("open_project", { path })} />
        )}
        {/* Сохраняем размеры редакторов и состояние панелей при переходе на главную. */}
        <div inert={home} className={`min-h-0 flex-1 p-2.5 ${home ? "invisible absolute inset-x-0 top-[52px] bottom-8" : "enter"}`}>
          <PanelGroup direction="horizontal" autoSaveId="ide-main">
            <Panel ref={sidebar} collapsible collapsedSize={0} defaultSize={27} minSize={23} maxSize={50}>
              <aside className="glass flex h-full flex-col overflow-hidden">
                <ActivityBar current={view} onSelect={showSidebar} />
                <div className={view === "explorer" ? "enter flex min-h-0 flex-1 flex-col" : "hidden"}>
                  <div className="flex items-center px-2 pb-2">
                    <span className="min-w-0 flex-1 truncate pl-2 font-semibold" title={project?.root}>{project?.name ?? "Файлы мода"}</span>
                    <button onClick={() => setNaming(true)} disabled={busy} title="Создать мод (Ctrl+N)" aria-label="Создать мод" className="icon-btn"><Plus size={16} /></button>
                    <button onClick={pickProject} disabled={busy} title="Открыть папку мода (Ctrl+O)" aria-label="Открыть папку мода" className="icon-btn"><FolderOpen size={16} /></button>
                    {project && <button onClick={refreshTree} title="Обновить файлы" aria-label="Обновить файлы" className="icon-btn"><RefreshCw size={14} /></button>}
                  </div>
                  {project ? (
                    <FileTree onRestore={restore} busy={working} key={project.root} nodes={nodes} active={activeTab?.source === "mod" ? activeTab.path : null}
                      onOpen={openModFile} onBrowse={openGame} />
                  ) : (
                    <div className="space-y-3 px-4 text-muted">
                      <p>Откройте папку или создайте мод, чтобы редактировать копии файлов игры.</p>
                      <button className="btn" onClick={() => setNaming(true)}>Создать мод</button>
                    </div>
                  )}
                </div>
                <div className={view === "search" ? "enter min-h-0 flex-1" : "hidden"}>
                  <ResourcePanel key={template?.title ?? "all"} template={template} onClearTemplate={() => setTemplate(null)} archive={archive} gamePak={gamePak} busy={working} loading={loadingArchive}
                    selectedBundle={bundle?.title} onBundle={(next) => {
                      setBundle(next);
                      if (next) setBench(b => ({ ...b, active: null }));
                    }}
                    activeId={activeTab?.source === "vpk" ? activeTab.id : null} canAdd={!!project || !!template}
                    onOpenArchive={openArchive} onSelect={openVpkFile} onAdd={addToMod} onError={fail} />
                </div>
              </aside>
            </Panel>
            <PanelResizeHandle className="ide-handle w-2.5" />
            <Panel minSize={40}>
              <div className="glass flex h-full flex-col overflow-hidden">
                <EditorTabs
                  tabs={bench.tabs}
                  active={bench.active}
                  dirty={dirty}
                  onActivate={(key) => { setBundle(null); if (key === null) setHome(true); else setBench((b) => ({ ...b, active: key })); }}
                  onClose={closeTab}
                />
                <div className="relative min-h-0 flex-1">
                  {!activeTab && bundle && <BundleCard key={bundle.title} bundle={bundle} busy={working} onFile={openVpkFile} />}
                  {!activeTab && !bundle && (
                    <div className="enter absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
                      <span className="glass mb-2 p-4 text-accent-hover"><Box size={32} strokeWidth={1.4} /></span>
                      <h2 className="text-xl font-semibold">{template?.title ?? (project ? "Что хотите изменить?" : "Ресурсы Dota 2")}</h2>
                      <p className="max-w-sm text-sm leading-relaxed text-muted">
                        {template ? `${template.hint}. Выберите файл слева и добавьте его в мод.` : project ? "Откройте файл мода или найдите ресурс игры и нажмите «Добавить в мод». Оригинал останется в игре."
                          : "Выберите файл слева для просмотра. Чтобы изменить текст или сохранить копию в моде, создайте мод."}
                      </p>
                      <div className="mt-2 flex gap-2">
                        {!project && <button className="primary" onClick={() => setNaming(true)}><Plus size={15} />Создать мод</button>}
                        <button className={project ? "primary" : "btn"} disabled={working} onClick={archive || gamePak ? quickSearch : openGame}>
                          <Search size={15} />{archive || gamePak ? "Найти файл" : "Выбрать архив игры"}
                        </button>
                      </div>
                    </div>
                  )}
                  {mounted.map((tab) => (
                    // invisible, а не hidden: редактор и 3D-сцена сохраняют свои размеры.
                    <div key={tab.key} className={`absolute inset-0 ${tab.key === bench.active ? "enter" : "invisible"}`}>
                      <Preview
                        textureRequest={textureRequest?.path.toLowerCase() === tab.path.toLowerCase() ? textureRequest : null}
                        onTextureOpened={() => setTextureRequest(null)}
                        active={!home && !modal && tab.key === bench.active}
                        modRoot={tab.source === "mod" ? project?.root : undefined}
                        gamePak={originalPak}
                        saveRef={(handle) => {
                          if (handle) savers.current.set(tab.key, handle);
                          else savers.current.delete(tab.key);
                        }}
                        onCreate={!project ? () => { setPendingCopy(tab); setNaming(true); } : undefined}
                        file={tab}
                        volume={volume(tab)}
                        busy={working}
                        onParticleSave={async (edit) => (await addToMod(tab, false, edit)) === true}
                        onChild={showChild}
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

        {!home && <StatusBar
          dota={dota === null ? null : !!gamePak || !!(archive && isGamePak(archive.path))}
          path={activePath}
          message={status.text}
          error={status.error}
          unsaved={dirty.size}
          vpkCount={archive?.count ?? null}
          build={build}
        />}
      </div>
      {page && <Settings model={settings} initial={page} onClose={() => setPage(null)} />}

      {palette && (
        <QuickOpen
          nodes={nodes}
          hasArchive={!!archive}
          loading={loadingArchive}
          canAdd={!!project && !working}
          onBrowse={() => { setPalette(false); openGame(); }}
          onOpenMod={openModFile}
          onOpenVpk={openVpkFile}
          onAdd={addToMod}
          onClose={() => setPalette(false)}
          onError={fail}
        />
      )}
      {naming && !confirm.dialog && (
        <NewModDialog directory={prefs.projectsDir} copying={!!pendingCopy} onCancel={() => { setPendingCopy(null); setNaming(false); }} onSubmit={(name) => enterProject("create_project", { name })} />
      )}
      {confirm.dialog}
      <Toasts toasts={toasts} onDismiss={(id) => setToasts((old) => old.filter((t) => t.id !== id))} />
    </div>
    </BundleTools.Provider>
    </PreferencesContext.Provider>
  );
}
