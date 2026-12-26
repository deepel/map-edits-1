import { useState } from 'react';
import { Modal } from './Modal';

export interface DialogField { key: string; label: string; value: string; multiline?: boolean }
export interface DialogRequest {
  title: string; message?: string; fields?: DialogField[]; confirmLabel?: string;
  resolve: (value: Record<string, string> | null) => void;
}
export function ActionDialog({ request, finish }: { request: DialogRequest; finish: (v: Record<string, string> | null) => void }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries((request.fields || []).map(f => [f.key, f.value])));
  return <Modal title={request.title} onClose={() => finish(null)}>
    <form dir="rtl" onSubmit={e => { e.preventDefault(); finish(values); }}>
      {request.message && <p className="dialogMessage">{request.message}</p>}
      {request.fields?.map(f => <label className="dialogField" key={f.key}>{f.label}
        {f.multiline ? <textarea value={values[f.key]} onChange={e => setValues(v => ({ ...v, [f.key]: e.target.value }))} />
          : <input value={values[f.key]} onChange={e => setValues(v => ({ ...v, [f.key]: e.target.value }))} />}
      </label>)}
      <div className="dialogActions"><button type="submit">{request.confirmLabel || 'تأیید'}</button><button type="button" onClick={() => finish(null)}>بستن</button></div>
    </form>
  </Modal>;
}
