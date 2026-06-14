// Theme: light | dark only. Resolved theme written to <html data-theme>.
// Source of truth: server preferences (when authenticated). localStorage caches the choice
// so the very first paint isn't a flash.

export type Theme = "light" | "dark";

const THEME_KEY = "verakis.theme";

export function getTheme(): Theme {
  const stored = localStorage.getItem(THEME_KEY);
  if (stored === "light" || stored === "dark") return stored;
  return "dark";
}

/** Map any legacy/stale value (including "system") to a concrete Theme. Defaults to dark. */
export function normalizeTheme(value: unknown): Theme {
  return value === "light" ? "light" : "dark";
}

export function applyTheme(theme: Theme): void {
  const resolved: Theme = theme === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", resolved);
  localStorage.setItem(THEME_KEY, resolved);
}

export function cycleTheme(current: Theme): Theme {
  return current === "light" ? "dark" : "light";
}
