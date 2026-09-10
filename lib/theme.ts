export const THEMES = [
  'grove',
  'midnight',
  'forest',
  'lavender',
  'minimal',
] as const;
export type Theme = (typeof THEMES)[number];
export const isTheme = (value: unknown): value is Theme =>
  THEMES.includes(value as Theme);

// The account owns the preference; this cache also styles the sign-in screen
// and avoids a flash of the default palette before React loads.
export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.classList.toggle(
    'dark',
    theme === 'grove' || theme === 'midnight',
  );
  try {
    localStorage.setItem('grove-theme', theme);
  } catch {}
}

export const themeScript = `try{var t=localStorage.getItem('grove-theme');if(${JSON.stringify(THEMES)}.includes(t)){document.documentElement.dataset.theme=t;document.documentElement.classList.toggle('dark',t==='grove'||t==='midnight')}}catch(e){}`;
