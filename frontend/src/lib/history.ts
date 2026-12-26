import type { EditorEntity, EditorProject, Layer } from '../types';
import { nowIso } from './geo';

/** Structural-sharing draft helpers: copy only the arrays actually modified so undo snapshots share entity objects. */
export function draftProject(prev: EditorProject): EditorProject {
  return {
    ...prev,
    meta: { ...prev.meta, updatedAt: nowIso() },
    layers: prev.layers,
    entities: prev.entities,
    activeLayerId: prev.activeLayerId,
    settings: { ...prev.settings }
  };
}

export function editEntities(d: EditorProject, fn: (arr: EditorEntity[]) => void): void {
  const copy = d.entities.slice();
  fn(copy);
  d.entities = copy;
}

export function editLayers(d: EditorProject, fn: (arr: Layer[]) => void): void {
  const copy = d.layers.slice();
  fn(copy);
  d.layers = copy;
}

export function patchEntity(d: EditorProject, id: string, patch: Partial<EditorEntity>): void {
  editEntities(d, arr => {
    const i = arr.findIndex(e => e.id === id);
    if (i >= 0) {
      const old = arr[i];
      arr[i] = { ...old, ...patch, ...(patch.coordinates && patch.coordinates !== old.coordinates && old.dxfPolyline ? { dxfPolyline: { ...old.dxfPolyline, valid: false } } : {}), updatedAt: nowIso() };
    }
  });
}

export function patchLayer(d: EditorProject, id: string, patch: Partial<Layer>): void {
  editLayers(d, arr => {
    const i = arr.findIndex(l => l.id === id);
    if (i >= 0) arr[i] = { ...arr[i], ...patch };
  });
}

export interface HistoryState { past: EditorProject[]; future: EditorProject[]; dropped: number }

const MAX_STEPS = 40;
const MAX_BYTES = 120 * 1024 * 1024; // rough budget for shared snapshots

function estimateEntryBytes(p: EditorProject): number {
  // Only count unique entity objects roughly; shared references are cheap.
  return p.entities.length * 96 + p.layers.length * 256;
}

export function pushHistory(h: HistoryState, snapshot: EditorProject): HistoryState {
  let past = [...h.past, snapshot];
  let dropped = h.dropped;
  while (past.length > MAX_STEPS) { past.shift(); dropped++; }
  let bytes = past.reduce((s, p) => s + estimateEntryBytes(p), 0);
  while (past.length > 2 && bytes > MAX_BYTES) {
    const removed = past.shift()!;
    bytes -= estimateEntryBytes(removed);
    dropped++;
  }
  return { past, future: [], dropped };
}
