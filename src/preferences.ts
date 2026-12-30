import { createContext, useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";

export const themes = {
  auto: "Авто (Зимняя до 5 января)",
  winter: "Зимняя (Ледяная)",
  prism: "4-в-1 (Google Prism)",
  material: "Material 3",
};
export type Theme = keyof typeof themes;
export type Installation = { vpks: string[]; targets: string[] };
export const isGamePak = (path: string) => /[\\/]dota[\\/]pak01_dir\.vpk$/i.test(path);
export const defaults = {
  theme: "auto" as Theme, snow: true, animations: true,
  gameDir: "", projectsDir: "", slot: "auto", fontSize: 13.5, grid: false,
};
export type Preferences = typeof defaults;
export const PreferencesContext = createContext(defaults);
const storageKey = "vpk-studio.preferences.v1";

function loadPreferences(): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
    const result = { ...defaults };
    for (const key of Object.keys(defaults) as (keyof Preferences)[]) {
      if (typeof saved[key] === typeof defaults[key]) Object.assign(result, { [key]: saved[key] });
    }
    if (saved.theme === "glass") result.theme = "prism";
    if (!Object.prototype.hasOwnProperty.call(themes, result.theme)) result.theme = "auto";
    if (!(result.fontSize >= 10 && result.fontSize <= 28)) result.fontSize = defaults.fontSize;
    return result;
  } catch {
    return defaults;
  }
}

export function seasonalTheme(date: Date): "winter" | "prism" {
  const month = date.getMonth();
  return month === 11 || (month === 0 && date.getDate() <= 5) ? "winter" : "prism";
}

function useAppearance(theme: Theme) {
  const [season, setSeason] = useState(() => seasonalTheme(new Date()));
  useEffect(() => {
    let timer: number;
    function refresh() {
      const now = new Date();
      setSeason(seasonalTheme(now));
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      window.clearTimeout(timer);
      timer = window.setTimeout(refresh, midnight.getTime() - now.getTime());
    }
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  return theme === "auto" ? season : theme;
}

async function detect(path: string): Promise<Installation> {
  if (!isTauri()) return { vpks: [], targets: [] };
  return path ? invoke<Installation>("detect_dota_folder", { path }) : invoke<Installation>("detect_dota_vpk");
}

export function usePreferences() {
  const [prefs, setPrefs] = useState(loadPreferences);
  const [error, setError] = useState("");
  const theme = useAppearance(prefs.theme);
  const [dota, setDota] = useState<Installation | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [gameError, setGameError] = useState("");
  const targets = dota?.targets ?? [];
  const recommended = targets.find((t) => /dota_russian[\\/]pak30_dir\.vpk$/i.test(t)) ?? targets[0] ?? "";
  const preferred = prefs.slot === "auto" ? recommended : targets.includes(prefs.slot) ? prefs.slot : "";

  useEffect(() => {
    let cancelled = false;
    detect(prefs.gameDir).then((result) => {
      if (!cancelled) setDota(result);
    }).catch((e) => {
      if (cancelled) return;
      setGameError(String(e));
      setDota({ vpks: [], targets: [] });
    });
    return () => { cancelled = true; };
  }, []);

  function update(patch: Partial<Preferences>) {
    const next = { ...prefs, ...patch };
    if (patch.slot !== undefined || patch.gameDir !== undefined) setSelected(null);
    setPrefs(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setError("");
    } catch {
      setError("Хранилище недоступно. Изменения действуют до выхода из программы.");
    }
  }

  async function changeGame(path: string) {
    // Проверяем папку до изменения настроек. Ошибка не сбрасывает рабочую установку.
    const result = await detect(path);
    setGameError("");
    if (path === prefs.gameDir) {
      setDota(result);
      return;
    }
    setDota(result);
    update({ gameDir: path, slot: prefs.slot === "" ? "" : "auto" });
  }

  return { prefs, theme, update, error, dota, gameError, changeGame,
    slot: selected ?? preferred, setSlot: setSelected, recommended };
}
export type SettingsModel = ReturnType<typeof usePreferences>;
