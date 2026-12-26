import { useEffect, useRef } from 'react';
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    const focusables = () => Array.from(dialog?.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])') || []).filter(el => !el.hasAttribute('disabled'));
    const firstField = dialog?.querySelector<HTMLElement>('input:not([readonly]), textarea, select');
    (firstField || focusables()[0])?.focus();
    if (firstField instanceof HTMLInputElement) firstField.select();
    const onKey = (e: KeyboardEvent) => {
      const overlays = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (overlays[overlays.length - 1] !== dialog?.parentElement) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCloseRef.current(); return; }
      if (e.key !== 'Tab') return;
      const list = focusables();
      if (list.length === 0) { e.preventDefault(); return; }
      const first = list[0], last = list[list.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('keydown', onKey, true); previous?.focus?.(); };
  }, []);
  return (
    <div className="modalOverlay" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" ref={dialogRef}>
        <div className="modalHeader">
          <div className="modalTitle">{title}</div>
          <button className="miniBtn" onClick={onClose} aria-label="بستن">×</button>
        </div>
        <div className="modalBody">{children}</div>
      </div>
    </div>
  );
}
