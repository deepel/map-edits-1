import type { EditorProject } from '../types';

const DRAFT_KEY = 'tbe:draft:';
const VERSIONS_KEY = 'tbe:versions:';
const PROJECTS_KEY = 'tbe:projects';
const SMALL_LIMIT = 1_500_000; // ~1.5 MB; larger projects go to IndexedDB
const IDB_NAME = 'tabriz-map-editor';
const DB_VERSION = 1;

function safeParse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try { return JSON.parse(raw) as T; } catch { return null; }
}

function isProjectLike(v: any): v is EditorProject {
  return !!v && typeof v === 'object' && v.meta && typeof v.meta.id === 'string' && Array.isArray(v.layers) && Array.isArray(v.entities) && v.settings;
}

// ---------- IndexedDB for large editor-owned drafts & versions ----------
function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('drafts')) db.createObjectStore('drafts');
        if (!db.objectStoreNames.contains('versions')) db.createObjectStore('versions');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

async function idbGet<T>(store: string, key: string): Promise<T | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(store, 'readonly');
      const req = tx.objectStore(store).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    } catch { db.close(); resolve(null); }
  });
}

async function idbPut<T>(store: string, key: string, value: T): Promise<{ ok: boolean; error?: string }> {
  const db = await openDb();
  if (!db) return { ok: false, error: 'IndexedDB در دسترس نیست.' };
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).put(value, key);
      tx.oncomplete = () => { db.close(); resolve({ ok: true }); };
      tx.onerror = () => { db.close(); resolve({ ok: false, error: tx.error?.message || 'خطای نوشتن IndexedDB' }); };
      tx.onabort = () => { db.close(); resolve({ ok: false, error: tx.error?.message || 'لغو نوشتن IndexedDB (فضا ممکن است پر باشد)' }); };
    } catch (e: any) { db.close(); resolve({ ok: false, error: e?.message || String(e) }); }
  });
}

// ---------- projects index ----------
export function loadProjectsIndex(): Array<{ id: string; name: string; updatedAt: string }> {
  const list = safeParse<Array<{ id: string; name: string; updatedAt: string }>>(localStorage.getItem(PROJECTS_KEY));
  if (!Array.isArray(list)) return [];
  return list.filter(x => x && typeof x.id === 'string');
}

export function saveProjectsIndex(list: Array<{ id: string; name: string; updatedAt: string }>): { ok: boolean; error?: string } {
  try {
    localStorage.setItem(PROJECTS_KEY, JSON.stringify(list));
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: e?.message || String(e) };
  }
}

export function upsertProjectIndex(meta: { id: string; name: string; updatedAt: string }) {
  const list = loadProjectsIndex().filter(p => p.id !== meta.id);
  list.unshift(meta);
  return saveProjectsIndex(list);
}

// ---------- drafts ----------
export function saveDraft(project: EditorProject): { ok: boolean; error?: string } {
  try {
    const raw = JSON.stringify(project);
    localStorage.setItem(DRAFT_KEY + project.meta.id, raw);
    const idx = upsertProjectIndex({ id: project.meta.id, name: project.meta.name, updatedAt: project.meta.updatedAt });
    if (!idx.ok) return idx;
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: e?.message || String(e) };
  }
}

/** Offloads large drafts to IndexedDB; keeps small drafts in localStorage without deleting existing data. */
export async function saveDraftAsync(project: EditorProject): Promise<{ ok: boolean; error?: string; store?: string }> {
  let raw: string;
  try { raw = JSON.stringify(project); } catch (e: any) { return { ok: false, error: e?.message || String(e) }; }
  const idx = upsertProjectIndex({ id: project.meta.id, name: project.meta.name, updatedAt: project.meta.updatedAt });
  if (!idx.ok) return idx;
  if (raw.length <= SMALL_LIMIT) {
    try {
      localStorage.setItem(DRAFT_KEY + project.meta.id, raw);
      return { ok: true, store: 'localStorage' };
    } catch (e: any) {
      const r = await idbPut('drafts', project.meta.id, project);
      return r.ok ? { ...r, store: 'indexeddb' } : { ok: false, error: `ذخیره محلی ناموفق: ${e?.message || e}؛ ${r.error || ''}` };
    }
  }
  const r = await idbPut('drafts', project.meta.id, project);
  return r.ok ? { ...r, store: 'indexeddb' } : { ok: false, error: `ذخیره پروژه بزرگ ناموفق (داده در حافظه باقی است): ${r.error || ''}` };
}

export function loadDraft(projectId: string): EditorProject | null {
  try {
    const parsed = safeParse<any>(localStorage.getItem(DRAFT_KEY + projectId));
    return isProjectLike(parsed) ? parsed : null;
  } catch { return null; }
}

export async function loadDraftAsync(projectId: string): Promise<EditorProject | null> {
  const [local, large] = await Promise.all([Promise.resolve(loadDraft(projectId)), idbGet<EditorProject>('drafts', projectId)]);
  if (isProjectLike(local) && isProjectLike(large)) {
    return (large.meta.updatedAt || '') > (local.meta.updatedAt || '') ? large : local;
  }
  return isProjectLike(large) ? large : local;
}

export function hasCorruptDraft(projectId: string): boolean {
  const raw = localStorage.getItem(DRAFT_KEY + projectId);
  if (!raw) return false;
  const parsed = safeParse<any>(raw);
  return !isProjectLike(parsed);
}

// ---------- named versions ----------
export interface SavedVersion { id: string; name: string; description?: string; savedAt: string; project: EditorProject }

export function listVersions(projectId: string): SavedVersion[] {
  const list = safeParse<SavedVersion[]>(localStorage.getItem(VERSIONS_KEY + projectId));
  if (!Array.isArray(list)) return [];
  return list.filter(v => v && typeof v.id === 'string' && isProjectLike(v.project));
}

export function saveVersion(projectId: string, v: SavedVersion): { ok: boolean; error?: string } {
  const list = listVersions(projectId);
  const next = [v, ...list.filter(x => x.id !== v.id)];
  try {
    localStorage.setItem(VERSIONS_KEY + projectId, JSON.stringify(next));
    return { ok: true };
  } catch (e: any) {
    // do not overwrite existing stored versions (we didn't write)
    return { ok: false, error: e?.message || String(e) };
  }
}

export async function listVersionsAsync(projectId: string): Promise<SavedVersion[]> {
  const local = listVersions(projectId);
  const large = await idbGet<SavedVersion[]>('versions', projectId);
  const merged = [...local, ...(Array.isArray(large) ? large : [])].filter(v => v && typeof v.id === 'string' && isProjectLike(v.project));
  const seen = new Set<string>();
  return merged.filter(v => { if (seen.has(v.id)) return false; seen.add(v.id); return true; })
    .sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
}

export async function saveVersionAsync(projectId: string, v: SavedVersion): Promise<{ ok: boolean; error?: string; store?: string }> {
  let raw = '';
  try { raw = JSON.stringify(v); } catch (e: any) { return { ok: false, error: e?.message || String(e) }; }
  if (raw.length <= SMALL_LIMIT) {
    const res = saveVersion(projectId, v);
    return res.ok ? { ...res, store: 'localStorage' } : res;
  }
  const list = await listVersionsAsync(projectId);
  const next = [v, ...list.filter(x => x.id !== v.id)];
  const res = await idbPut('versions', projectId, next);
  return res.ok ? { ...res, store: 'indexeddb' } : { ok: false, error: `ذخیره نسخه ناموفق (نسخه‌های موجود دست‌نخورده ماندند): ${res.error || ''}` };
}
