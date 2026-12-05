/**
 * The result last looked at, with its view (/tasks/<id>?view=genes), kept for this tab, so
 * that "Results" in the navigation goes back to it rather than to an empty search.
 */
const KEY = 'pmet-last-result';

export const rememberResult = (path: string) => {
  try {
    sessionStorage.setItem(KEY, path);
  } catch {
    /* storage refused: the link simply goes to the search */
  }
};

export const lastResult = (): string | null => {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
};
