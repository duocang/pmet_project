export const THEME_KEY = 'pmet_theme';

// Runs in <head>, before the first paint: the saved choice, else the system's.
export const THEME_SCRIPT = `try{var t=localStorage.getItem('${THEME_KEY}')}catch(e){}
if(t?t==='dark':matchMedia('(prefers-color-scheme: dark)').matches)document.documentElement.classList.add('dark')`;
