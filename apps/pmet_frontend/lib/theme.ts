import { useEffect } from 'react';
import { create } from 'zustand';
import { THEME_KEY } from './theme-script';

const useStore = create<{ dark: boolean }>(() => ({ dark: false }));

/** Whether the dark theme is on. False until the page has mounted. */
export function useDark(): boolean {
  const dark = useStore((s) => s.dark);
  useEffect(() => {
    useStore.setState({ dark: document.documentElement.classList.contains('dark') });
  }, []);
  return dark;
}

export function toggleTheme() {
  const dark = document.documentElement.classList.toggle('dark');
  useStore.setState({ dark });
  try {
    window.localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light');
  } catch {
    // Storage is blocked: the choice lasts until the page is closed.
  }
}
