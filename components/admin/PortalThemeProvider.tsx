"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Moon, Sun } from "lucide-react";

export type PortalTheme = "light" | "dark";
export type PortalThemeStorageKey =
  | "meeshaai_admin_theme"
  | "meeshaai_ops_theme";

interface PortalThemeContextValue {
  theme: PortalTheme;
  isDark: boolean;
  toggleTheme: () => void;
  setTheme: (next: PortalTheme) => void;
}

const PortalThemeContext = createContext<PortalThemeContextValue | null>(null);

interface PortalThemeProviderProps {
  storageKey: PortalThemeStorageKey;
  children: React.ReactNode;
}

/**
 * Provides an independently persisted Light/Dark theme scope for `/mshsuper`
 * (`meeshaai_admin_theme`) or `/ops` (`meeshaai_ops_theme`).
 *
 * Defaults to `"light"` on SSR and initial client render to avoid hydration
 * mismatches, then syncs any saved `"light" | "dark"` preference from
 * `localStorage` via `queueMicrotask`.
 */
export function PortalThemeProvider({
  storageKey,
  children,
}: PortalThemeProviderProps) {
  const [theme, setThemeState] = useState<PortalTheme>("light");

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        const stored = window.localStorage.getItem(storageKey);
        if (stored === "light" || stored === "dark") {
          setThemeState(stored);
        }
      } catch {
        // Ignore storage read restrictions (e.g. private browsing / quota disabled)
      }
    });
    return () => {
      active = false;
    };
  }, [storageKey]);

  const setTheme = useCallback(
    (next: PortalTheme) => {
      setThemeState(next);
      try {
        window.localStorage.setItem(storageKey, next);
      } catch {
        // Ignore storage write errors
      }
    },
    [storageKey]
  );

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next: PortalTheme = prev === "dark" ? "light" : "dark";
      try {
        window.localStorage.setItem(storageKey, next);
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
  }, [storageKey]);

  const value = useMemo<PortalThemeContextValue>(
    () => ({
      theme,
      isDark: theme === "dark",
      toggleTheme,
      setTheme,
    }),
    [theme, toggleTheme, setTheme]
  );

  return (
    <PortalThemeContext.Provider value={value}>
      <div
        data-portal-theme={theme}
        style={{ colorScheme: theme }}
        className="min-h-screen"
      >
        {children}
      </div>
    </PortalThemeContext.Provider>
  );
}

/**
 * Accesses the active portal theme state and controls inside a `PortalThemeProvider`.
 */
export function usePortalTheme(): PortalThemeContextValue {
  const ctx = useContext(PortalThemeContext);
  if (!ctx) {
    throw new Error("usePortalTheme must be used within a PortalThemeProvider");
  }
  return ctx;
}

interface PortalThemeToggleProps {
  className?: string;
}

/**
 * Accessible Light / Dark theme toggle button for Admin (`/mshsuper`) and
 * Kitchen OPS (`/ops`) headers.
 */
export function PortalThemeToggle({ className = "" }: PortalThemeToggleProps) {
  const { isDark, toggleTheme } = usePortalTheme();
  const label = isDark ? "Switch to light mode" : "Switch to dark mode";

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={label}
      title={label}
      aria-pressed={isDark}
      className={`inline-flex items-center justify-center gap-1.5 min-h-9 min-w-9 px-2.5 sm:px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer bg-white hover:bg-slate-50 border-slate-200 text-slate-700 shadow-2xs dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-slate-200 ${className}`}
    >
      {isDark ? (
        <Sun className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
      ) : (
        <Moon className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
      )}
      <span className="hidden sm:inline">{isDark ? "Light" : "Dark"}</span>
    </button>
  );
}
