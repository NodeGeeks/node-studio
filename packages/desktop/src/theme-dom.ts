import { useEffect, useState } from 'react';
import { resolveTheme, type ResolvedTheme, type ThemeChoice } from './theme';

const themeEvent = 'nodestudio-theme';

export function systemPrefersDark(): boolean {
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function readResolvedTheme(): ResolvedTheme {
  const value = document.documentElement.dataset['resolvedTheme'];
  return value === 'light' ? 'light' : 'dark';
}

export function applyResolvedTheme(choice: ThemeChoice, systemDark = systemPrefersDark()): ResolvedTheme {
  const resolved = resolveTheme(choice, systemDark);
  const root = document.documentElement;
  root.dataset['themeChoice'] = choice;
  root.dataset['resolvedTheme'] = resolved;
  root.style.colorScheme = resolved;
  window.dispatchEvent(new Event(themeEvent));
  return resolved;
}

export function subscribeResolvedTheme(handler: (resolved: ResolvedTheme) => void): () => void {
  const onChange = () => handler(readResolvedTheme());
  window.addEventListener(themeEvent, onChange);
  return () => window.removeEventListener(themeEvent, onChange);
}

export function useResolvedTheme(): ResolvedTheme {
  const [resolved, setResolved] = useState<ResolvedTheme>(() =>
    typeof document === 'undefined' ? 'dark' : readResolvedTheme(),
  );
  useEffect(() => subscribeResolvedTheme(setResolved), []);
  return resolved;
}
