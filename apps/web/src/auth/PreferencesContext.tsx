// Server-backed user preferences. Loaded on authenticated mount; PATCH on every change.
// Theme + sidebar collapsed are the only fields today.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { api } from "../api/client";
import { applyTheme, getTheme, normalizeTheme } from "../theme";
import type { Theme } from "../theme";
import { useAuth } from "./AuthContext";

interface PreferencesContextValue {
  theme: Theme;
  sidebarCollapsed: boolean;
  setTheme: (theme: Theme) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  loaded: boolean;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useAuth();
  const [theme, setThemeState] = useState<Theme>(() => getTheme());
  const [sidebarCollapsed, setSidebarCollapsedState] = useState<boolean>(false);
  const [loaded, setLoaded] = useState(false);

  // Apply theme on every change.
  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  // Load from server once authenticated.
  useEffect(() => {
    if (!isAuthenticated) {
      setLoaded(false);
      return;
    }
    let canceled = false;
    api
      .getPreferences()
      .then((prefs) => {
        if (canceled) return;
        const normalized = normalizeTheme(prefs.theme);
        setThemeState(normalized);
        setSidebarCollapsedState(prefs.sidebarCollapsed);
        setLoaded(true);
        // If we coerced a stale "system" value, persist the correction.
        if ((prefs.theme as unknown) !== normalized) {
          api.updatePreferences({ theme: normalized }).catch(() => {});
        }
      })
      .catch(() => {
        if (!canceled) setLoaded(true);
      });
    return () => {
      canceled = true;
    };
  }, [isAuthenticated]);

  const persist = useCallback(
    (patch: { theme?: Theme; sidebarCollapsed?: boolean }) => {
      if (!isAuthenticated) return;
      api.updatePreferences(patch).catch(() => {
        // Non-fatal; local state remains.
      });
    },
    [isAuthenticated],
  );

  const setTheme = useCallback(
    (next: Theme) => {
      setThemeState(next);
      persist({ theme: next });
    },
    [persist],
  );

  const setSidebarCollapsed = useCallback(
    (next: boolean) => {
      setSidebarCollapsedState(next);
      persist({ sidebarCollapsed: next });
    },
    [persist],
  );

  const value = useMemo<PreferencesContextValue>(
    () => ({ theme, sidebarCollapsed, setTheme, setSidebarCollapsed, loaded }),
    [theme, sidebarCollapsed, setTheme, setSidebarCollapsed, loaded],
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): PreferencesContextValue {
  const ctx = useContext(PreferencesContext);
  if (!ctx) throw new Error("usePreferences must be used within PreferencesProvider");
  return ctx;
}
