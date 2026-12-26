import { useRef, useState } from 'react';
import { finishPropertyEdit, propertyText } from './lib/propertyEdit';

export function PropertyInput({ targetId, value, getSelectedId, onCommit }: {
  targetId: string; value: unknown; getSelectedId: () => string | null; onCommit: (value: unknown) => void;
}) {
  const [draft, setDraft] = useState(propertyText(value));
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const editingRef = useRef(false);
  function finish(cancelled = false) {
    if (!editingRef.current) return;
    editingRef.current = false;
    const result = finishPropertyEdit(targetId, getSelectedId(), value, draft, cancelled);
    setEditing(false);
    if ('error' in result && result.error) setError(result.error);
    else { setError(''); if (result.changed) onCommit(result.value); }
    setDraft(propertyText(result.value));
  }
  return <div>
    <input value={editing ? draft : error ? draft : propertyText(value)}
      aria-invalid={!!error} onFocus={() => { editingRef.current = true; setEditing(true); setDraft(propertyText(value)); setError(''); }}
      onChange={e => setDraft(e.target.value)} onBlur={() => finish()}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault(); e.stopPropagation(); finish(e.key === 'Escape'); e.currentTarget.blur();
        }
      }} />
    {error && <span role="alert">{error}</span>}
  </div>;
}
