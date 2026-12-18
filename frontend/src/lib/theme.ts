import { preferenceStorage } from "./preferenceStorage";
/**
 * CrateMind Theme Manager (Night Void ⇄ Solar Void)
 *
 * Persists user preference under "cratemind-theme" in preferenceStorage.
 * Sets `data-theme="light" | "dark"` and toggles .dark / .light classes on <html>.
 * Zero re-render required for CSS token switching; React components subscribe via `useTheme`.
 */
import { useEffect, useState } from "react";

export type Theme = "dark" | "light";
/** What the owner chose: a theme, or «Σύστημα», which follows the system's light or dark appearance (since 2026-12-10). */
export type ThemeChoice = Theme | "system";

export const THEME_STORAGE_KEY = "cratemind-theme";
// Solid browser-owned window controls and the PWA's matching edge patches.
export const BROWSER_THEME_COLORS: Record<Theme, string> = { dark: "#141518", light: "#f2f3f6" };
const listeners = new Set<(t: Theme) => void>();

const DARK_QUERY = "(prefers-color-scheme: dark)";
/** The system's appearance; dark where it cannot be read. */
export function systemTheme(): Theme {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "dark";
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

/** The stored choice; anything else reads as "dark", the default. */
export function getThemeChoice(): ThemeChoice {
  if (typeof window === "undefined") return "dark";
  try {
    const val = preferenceStorage.getItem(THEME_STORAGE_KEY);
    if (val === "light" || val === "dark" || val === "system") return val;
  } catch {
    /* ignore */
  }
  return "dark";
}

/** The theme in force: the choice, or the system's appearance for «Σύστημα». */
export function getTheme(): Theme {
  const choice = getThemeChoice();
  return choice === "system" ? systemTheme() : choice;
}

let followingSystem = false;
/** Once, at start (main.tsx): while «Σύστημα» is chosen, a change of the system's appearance is applied at once. */
export function followSystemTheme(): void {
  if (followingSystem || typeof window === "undefined" || typeof window.matchMedia !== "function") return;
  followingSystem = true;
  window.matchMedia(DARK_QUERY).addEventListener("change", () => {
    if (getThemeChoice() !== "system") return;
    const theme = systemTheme();
    applyTheme(theme);
    listeners.forEach((fn) => fn(theme));
  });
}

export function applyTheme(theme: Theme): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.setAttribute("data-theme", theme);
  const color = BROWSER_THEME_COLORS[theme];
  root.style.setProperty("--cm-browser-theme-color", color);
  let themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!themeColor) {
    themeColor = document.createElement("meta");
    themeColor.name = "theme-color";
    document.head.append(themeColor);
  }
  themeColor.content = color;
  if (theme === "dark") {
    root.classList.add("dark");
    root.classList.remove("light");
  } else {
    root.classList.add("light");
    root.classList.remove("dark");
  }
}

export function setTheme(theme: Theme): void {
  setThemeChoice(theme);
}

/** Stores the choice and applies the theme it gives; every `useTheme` and `useThemeChoice` follows. */
export function setThemeChoice(choice: ThemeChoice): void {
  const theme = choice === "system" ? systemTheme() : choice;
  applyTheme(theme);
  try {
    preferenceStorage.setItem(THEME_STORAGE_KEY, choice);
  } catch {
    /* ignore */
  }
  listeners.forEach((fn) => fn(theme));
}

/**
 * Store a choice with a circular reveal from (x, y) where View Transitions exist; instant otherwise, under reduced
 * motion (OS or the in-app data-reduce-motion) and when the theme in force stays the same («Σύστημα» on a dark system). `flush` commits React's re-render inside the transition
 * (the caller passes react-dom's flushSync, which keeps this module free of react-dom). CSS: styles/shell.css.
 */
export function setThemeAnimated(choice: ThemeChoice, x: number, y: number, flush: (fn: () => void) => void): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const start = (document as Document & { startViewTransition?: (cb: () => void) => unknown }).startViewTransition?.bind(document);
  const reduce = root.hasAttribute("data-reduce-motion")
    || (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const theme = choice === "system" ? systemTheme() : choice;
  if (!start || reduce || theme === getTheme()) { setThemeChoice(choice); return; }
  root.style.setProperty("--cm-vt-x", `${x}px`);
  root.style.setProperty("--cm-vt-y", `${y}px`);
  start(() => { flush(() => setThemeChoice(choice)); });
}

/** React hook to read and change active theme. */
export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setLocalTheme] = useState<Theme>(getTheme);

  useEffect(() => {
    const fn = (t: Theme) => setLocalTheme(t);
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }, []);

  return [theme, setTheme];
}

/** The stored choice («Σύστημα» included), for the theme switch. */
export function useThemeChoice(): [ThemeChoice, (choice: ThemeChoice) => void] {
  const [choice, setLocalChoice] = useState<ThemeChoice>(getThemeChoice);
  useEffect(() => {
    const fn = () => setLocalChoice(getThemeChoice());
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }, []);
  return [choice, setThemeChoice];
}
