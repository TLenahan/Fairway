import { useEffect, useRef } from 'react';

/** Keys typed into a form field belong to the field, not the shortcuts. */
const typing = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) &&
  !(target instanceof HTMLInputElement && target.type === 'range');

/**
 * A window-level shortcut handler. The handler returns true when it used the
 * key, which stops the browser doing its own thing with it (scrolling on
 * Space, nudging a focused slider on an arrow). Modified keys pass through so
 * the browser's own shortcuts keep working.
 */
export function useKeys(
  handler: (event: KeyboardEvent) => boolean,
  enabled = true,
): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!enabled) return;
    const listener = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (typing(event.target)) return;
      if (ref.current(event)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [enabled]);
}
