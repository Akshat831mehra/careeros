export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "theme";

/**
 * Runs from the server-rendered document head, before hydration, so the
 * correct color scheme is applied without a flash. This must stay a plain
 * string: rendering it from a React client component makes React 19 warn that
 * component-rendered <script> tags are never executed during hydration.
 */
export const THEME_INIT_SCRIPT = `(()=>{try{var p=localStorage.getItem('${THEME_STORAGE_KEY}')||'system';var d=p==='dark'||(p==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);document.documentElement.style.colorScheme=d?'dark':'light'}catch(e){}})();`;

export function isThemePreference(value: string | null | undefined): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}
