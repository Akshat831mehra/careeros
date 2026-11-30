"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  isThemePreference,
  THEME_STORAGE_KEY,
  type ResolvedTheme,
  type ThemePreference,
} from "@/lib/theme";

type ThemeContextValue = {
  theme: ThemePreference;
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: ThemePreference) => void;
};

type ThemeState = { preference: ThemePreference; resolved: ResolvedTheme };

const ThemeContext = createContext<ThemeContextValue | null>(null);

function preferredSystemTheme(): ResolvedTheme {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function readStoredTheme(): ThemePreference {
  if (typeof window === "undefined") return "system";
  try {
    const value = localStorage.getItem(THEME_STORAGE_KEY);
    return isThemePreference(value) ? value : "system";
  } catch {
    // Storage can be unavailable in privacy modes; system theme still works.
    return "system";
  }
}

function resolvePreference(preference: ThemePreference): ResolvedTheme {
  if (typeof window === "undefined") return "light";
  return preference === "system" ? preferredSystemTheme() : preference;
}

function applyTheme(preference: ThemePreference): ResolvedTheme {
  const resolved = resolvePreference(preference);
  document.documentElement.classList.toggle("dark", resolved === "dark");
  document.documentElement.style.colorScheme = resolved;
  return resolved;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ThemeState>(() => {
    const preference = readStoredTheme();
    return { preference, resolved: resolvePreference(preference) };
  });
  const themeRef = useRef(state.preference);

  useEffect(() => {
    // The server head script already applied this class before hydration;
    // re-applying keeps it correct after client-side navigations.
    applyTheme(themeRef.current);

    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onSystemChange = () => {
      if (themeRef.current === "system") setState({ preference: "system", resolved: applyTheme("system") });
    };
    const onStorageChange = (event: StorageEvent) => {
      if (event.key !== THEME_STORAGE_KEY) return;
      const next = isThemePreference(event.newValue) ? event.newValue : "system";
      themeRef.current = next;
      setState({ preference: next, resolved: applyTheme(next) });
    };

    media.addEventListener("change", onSystemChange);
    window.addEventListener("storage", onStorageChange);
    return () => {
      media.removeEventListener("change", onSystemChange);
      window.removeEventListener("storage", onStorageChange);
    };
  }, []);

  const setTheme = useCallback((next: ThemePreference) => {
    themeRef.current = next;
    setState({ preference: next, resolved: applyTheme(next) });
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Keep the in-memory theme even when storage is unavailable.
    }
  }, []);

  const value = useMemo(
    () => ({ theme: state.preference, resolvedTheme: state.resolved, setTheme }),
    [state, setTheme],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme must be used inside ThemeProvider");
  return context;
}
