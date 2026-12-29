export type ThemeChoice = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const themeChoices: readonly ThemeChoice[] = ['light', 'dark', 'system'];

export function isThemeChoice(value: unknown): value is ThemeChoice {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function parseThemeChoice(value: unknown): ThemeChoice {
  return isThemeChoice(value) ? value : 'system';
}

export function resolveTheme(choice: ThemeChoice, systemDark: boolean): ResolvedTheme {
  if (choice === 'light' || choice === 'dark') return choice;
  return systemDark ? 'dark' : 'light';
}

export function windowBackground(resolved: ResolvedTheme): string {
  return resolved === 'light' ? '#f6f1e8' : '#14120f';
}

export function layerBedRgb(resolved: ResolvedTheme): { r: number; g: number; b: number } {
  return resolved === 'light' ? { r: 236, g: 228, b: 216 } : { r: 20, g: 18, b: 15 };
}

export function layerBedStroke(resolved: ResolvedTheme): { r: number; g: number; b: number } {
  return resolved === 'light' ? { r: 140, g: 120, b: 90 } : { r: 90, g: 78, b: 58 };
}

export function modelToolpathColor(resolved: ResolvedTheme, kinematics?: string): string {
  if (kinematics === 'LASER') return resolved === 'light' ? '#9a4034' : '#ff6b4a';
  return resolved === 'light' ? '#3f5c00' : '#d6ff4a';
}

export function supportToolpathColor(resolved: ResolvedTheme): string {
  return resolved === 'light' ? '#0b6a86' : '#5ec8ff';
}

export function themeChoiceLabel(choice: ThemeChoice): string {
  if (choice === 'light') return 'Light';
  if (choice === 'dark') return 'Dark';
  return 'System default';
}

/** Read a Linux desktop theme when Electron cannot see the session bus. */
export function linuxPrefersDark(colorScheme: string, gtkTheme: string): boolean | null {
  const scheme = colorScheme.replace(/'/g, '').trim().toLowerCase();
  if (scheme === 'prefer-dark' || scheme === 'dark') return true;
  if (scheme === 'prefer-light' || scheme === 'light') return false;
  const gtk = gtkTheme.replace(/'/g, '').trim().toLowerCase();
  if (!gtk) return null;
  if (gtk.includes('dark')) return true;
  return false;
}
