import { useEffect, useRef } from 'react';

/**
 * On a narrow screen a side box sits below its view, out of sight. When `focus`
 * turns to something (a gene, a pair), scroll the box into view.
 */
export function useShowOnPhone<T extends HTMLElement>(focus: unknown) {
  const box = useRef<T>(null);
  useEffect(() => {
    if (focus && window.innerWidth < 1024) box.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [focus]);
  return box;
}
