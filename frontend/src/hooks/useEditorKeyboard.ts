import { useEffect, useRef } from 'react';

/** Read the latest render's handlers without retaining stale editor state. */
export function useEditorKeyboard(handleKey: (event: KeyboardEvent) => void) {
  const current = useRef(handleKey);
  current.current = handleKey;
  useEffect(() => {
    const listener = (event: KeyboardEvent) => current.current(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);
}
