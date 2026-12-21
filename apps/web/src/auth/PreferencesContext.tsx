// Server-backed user preferences. Loaded on authenticated mount; PATCH on every change.
// Keep sidebar state across devices.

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
import { useAuth } from "./AuthContext";

interface PreferencesContextValue {
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  loaded: boolean;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useAuth();
  const [sidebarCollapsed, setSidebarCollapsedState] = useState<boolean>(false);
  const [loaded, setLoaded] = useState(false);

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
        setSidebarCollapsedState(prefs.sidebarCollapsed);
        setLoaded(true);

      })
      .catch(() => {
        if (!canceled) setLoaded(true);
      });
    return () => {
      canceled = true;
    };
  }, [isAuthenticated]);

  const persist = useCallback(
    (patch: { sidebarCollapsed?: boolean }) => {
      if (!isAuthenticated) return;
      api.updatePreferences(patch).catch(() => {
        // Non-fatal; local state remains.
      });
    },
    [isAuthenticated],
  );

  const setSidebarCollapsed = useCallback(
    (next: boolean) => {
      setSidebarCollapsedState(next);
      persist({ sidebarCollapsed: next });
    },
    [persist],
  );

  const value = useMemo<PreferencesContextValue>(
    () => ({ sidebarCollapsed, setSidebarCollapsed, loaded }),
    [sidebarCollapsed, setSidebarCollapsed, loaded],
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): PreferencesContextValue {
  const ctx = useContext(PreferencesContext);
  if (!ctx) throw new Error("usePreferences must be used within PreferencesProvider");
  return ctx;
}
