import type { MotifResult } from './pmetFile';

/**
 * A result file opened from this computer (/tasks/local). It stays in memory only:
 * a reload forgets it, as it never left the browser.
 */
let local: { name: string; rows: MotifResult[] } | null = null;

export const getLocalResult = () => local;
export const setLocalResult = (name: string, rows: MotifResult[]) => {
  local = { name, rows };
};
