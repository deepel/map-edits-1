import React, { useEffect, useMemo, useRef, useState } from 'react';
import './styles.css';
import type { CommandState, EditorEntity, EditorProject, GeometryKind, Layer, WorldPt } from './types';
import { closeRing, entityWorldPoints, nowIso, pickColor, polygonAreaWorld, projectToWorld, uid, worldToLonLat } from './lib/geo';
import polygonClipping from 'polygon-clipping';
import { downloadBlob, exportProjectAsGeoJson, exportProjectAsZip, importDxfText, validateEditorEntity, validateProjectGeometry, type ImportReport } from './lib/io';
import { hasCorruptDraft, listVersionsAsync, loadDraft, loadDraftAsync, loadProjectsIndex, saveDraftAsync, saveVersionAsync, upsertProjectIndex, type SavedVersion } from './lib/storage';
import { draftProject, editEntities, editLayers, patchEntity, patchLayer, pushHistory, type HistoryState } from './lib/history';
import { entityHitFast, layerFlags, selectedBoxIds, snapPointFast, worldBBoxOfIds } from './lib/spatial';
import { applyQuickSelection, defaultQuickSelectCriteria, distinctPropertyKeys, quickSelectMatches, type QsAction, type QuickSelectCriteria } from './lib/quickSelect';
import { ViewportRenderer, type ViewState } from './lib/viewportRenderer';

type Tool = 'select' | 'pan' | 'point' | 'line' | 'polyline' | 'polygon' | 'rect' | 'circle' | 'cutter';

function emptyProject(): EditorProject {
  const layerId = uid('lyr');
  return {
    meta: { id: uid('prj'), name: 'پروژه جدید', createdAt: nowIso(), updatedAt: nowIso(), projectCrs: 'EPSG:32638' },
    layers: [{ id: layerId, name: 'Layer 1', color: '#4aa3a1', visible: true, frozen: false, selectable: true, locked: false, kind: 'Mixed', parentId: null }],
    entities: [],
    activeLayerId: layerId,
    settings: { gridVisible: true, axesVisible: true, snapVertex: true, snapEndpoint: true, snapEdge: false, snapIntersection: false, ortho: false }
  };
}

const CMD_ALIASES: Record<string,string> = { v:'select', select:'select', p:'polyline', pline:'polyline', polyline:'polyline', l:'line', line:'line', point:'point', rect:'rect', rectangle:'rect', circle:'circle', m:'pan', pan:'pan', zoom:'zoom', z:'zoom', 'zoom extents':'zoomextents', ze:'zoomextents', undo:'undo', redo:'redo', delete:'delete', export:'export', save:'save', qs:'qselect', qselect:'qselect', hide:'hide', isolate:'isolate', unhide:'unhide', 'end isolation':'endisolation', endisolate:'endisolation', endiso:'endisolation' };
const CMD_SUGGESTIONS = ['LINE', 'POLYLINE', 'POLYGON', 'POINT', 'RECT', 'CIRCLE', 'SELECT', 'QSELECT', 'HIDE', 'ISOLATE', 'UNHIDE', 'END ISOLATION', 'PAN', 'ZOOM EXTENTS', 'UNDO', 'REDO', 'DELETE', 'EXPORT', 'SAVE'];

function dist(a: WorldPt, b: WorldPt) { const dx=a[0]-b[0], dy=a[1]-b[1]; return Math.hypot(dx,dy); }
function formatCoord(n:number){ return Math.abs(n)>=1000 ? n.toFixed(2) : n.toFixed(5); }
function applyOrtho(prev: WorldPt | undefined, next: WorldPt, enabled: boolean): WorldPt {
  if (!enabled || !prev) return next;
  const dx = Math.abs(next[0]-prev[0]);
  const dy = Math.abs(next[1]-prev[1]);
  if (dx === 0 && dy === 0) return next;
  return dx >= dy ? [next[0], prev[1]] : [prev[0], next[1]];
}

export default function App() {
  const [project, setProject] = useState<EditorProject>(() => {
    const idx = loadProjectsIndex();
    if (idx[0]) { const d = loadDraft(idx[0].id); if (d) return d; }
    return emptyProject();
  });
  const projectRef = useRef(project);
  useEffect(()=>{ projectRef.current = project; }, [project]);

  const [view, setView] = useState<ViewState>({ cx: 0, cy: 0, zoom: 1 });
  const [tool, setTool] = useState<Tool>('select');
  const [activeCmd, setActiveCmd] = useState<CommandState | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [shopPointId, setShopPointId] = useState<string | null>(null);
  const [hoverSnap, setHoverSnap] = useState<{pt:WorldPt;label?:string}|null>(null);
  const [cmdText, setCmdText] = useState('');
  const [cmdFocus, setCmdFocus] = useState(false);
  const [cmdPick, setCmdPick] = useState(-1);
  const [cmdLog, setCmdLog] = useState<Array<{text:string;kind?:'err'|'ok'|'info'}>>([{text:'آماده. برای راهنما Help را ببینید یا دستور تایپ کنید.',kind:'info'}]);
  const [cmdTab, setCmdTab] = useState<'commands'|'history'|'active'>('commands');
  const [menuOpen, setMenuOpen] = useState<string | null>(null);
  const [modal, setModal] = useState<any>(null);
  const [history, setHistory] = useState<HistoryState>({past:[],future:[],dropped:0});
  const historyRef = useRef<HistoryState>(history);
  const [versions, setVersions] = useState<SavedVersion[]>([]);
  const [saveState, setSaveState] = useState<'saved'|'unsaved'|'saving'|'failed'>('saved');
  const [importProgress, setImportProgress] = useState<{phase:string;done:number;total:number;entityCount:number;skipped:number}|null>(null);
  const [isolation, setIsolation] = useState<{previousHidden: Array<[string, boolean]>} | null>(null);
  const [visibleOnlyExport, setVisibleOnlyExport] = useState(false);
  const [qsCriteria, setQsCriteria] = useState<QuickSelectCriteria>(defaultQuickSelectCriteria);
  const [opLog, setOpLog] = useState<Array<{at:string;label:string}>>([]);
  const [statusMsg, setStatusMsg] = useState('آماده');
  const [dragSel, setDragSel] = useState<{start:WorldPt; current:WorldPt; mode:'window'|'cross'}|null>(null);
  const [panning, setPanning] = useState<{sx:number;sy:number;vcx:number;vcy:number} | null>(null);
  const [vertexDrag, setVertexDrag] = useState<{entityId:string; partIndex:number; vertexIndex:number; startWorld:WorldPt; original:EditorEntity} | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<ViewportRenderer | null>(null);
  if (!rendererRef.current) rendererRef.current = new ViewportRenderer();
  const workerRef = useRef<Worker | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const cmdInputRef = useRef<HTMLInputElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const dxfInputRef = useRef<HTMLInputElement | null>(null);
  const importModeRef = useRef<'geojson'|'dxf'|null>(null);

  const layersById = useMemo(() => new Map(project.layers.map(l => [l.id,l])), [project.layers]);
  const activeLayer = project.activeLayerId ? layersById.get(project.activeLayerId) : null;
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedEntities = useMemo(() => project.entities.filter(e => selectedSet.has(e.id)), [project.entities, selectedSet]);
  const cmdSuggestions = useMemo(() => {
    const q = cmdText.trim().toLowerCase();
    if (!q) return CMD_SUGGESTIONS;
    return CMD_SUGGESTIONS.filter(c => c.toLowerCase().startsWith(q) || c.toLowerCase().includes(q));
  }, [cmdText]);

  function log(text:string, kind?:'err'|'ok'|'info') { setCmdLog(l => [...l.slice(-300), {text, kind}]); }
  function op(label:string) { setOpLog(l => [{at:new Date().toLocaleTimeString('fa-IR'), label}, ...l].slice(0,200)); }
  function applyHistory(h: HistoryState) { historyRef.current = h; setHistory(h); }

  function scheduleSave(immediate = false) {
    if (saveTimerRef.current !== null) { window.clearTimeout(saveTimerRef.current); saveTimerRef.current = null; }
    setSaveState('unsaved');
    const run = async () => {
      setSaveState('saving');
      const res = await saveDraftAsync(projectRef.current);
      setSaveState(res.ok ? 'saved' : 'failed');
      if (!res.ok) log(`ذخیره ناموفق (داده در حافظه باقی است): ${res.error}`, 'err');
    };
    if (immediate) void run();
    else saveTimerRef.current = window.setTimeout(() => { saveTimerRef.current = null; void run(); }, 600);
  }

  function commit(mutator: (draft: EditorProject) => void, label: string) {
    const prev = projectRef.current;
    const next = draftProject(prev);
    mutator(next);
    projectRef.current = next;
    setProject(next);
    applyHistory(pushHistory(historyRef.current, prev));
    scheduleSave();
    op(label);
    log(label, 'ok');
  }

  function undo() {
    const cur = projectRef.current;
    const h = historyRef.current;
    if (h.past.length === 0) { log('چیزی برای Undo نیست.', 'err'); return; }
    const prev = h.past[h.past.length - 1];
    const n = { ...prev, meta: { ...prev.meta, updatedAt: nowIso() } };
    projectRef.current = n; setProject(n); scheduleSave();
    applyHistory({ past: h.past.slice(0, -1), future: [cur, ...h.future].slice(0, 40), dropped: h.dropped });
    setSelectedIds([]); setActiveCmd(null); setVertexDrag(null);
    if (h.dropped > 0) log(`Undo انجام شد. (${h.dropped} قدیمی‌ترین مرحله به‌دلیل محدودیت حافظه حذف شد)`, 'ok');
    else log('Undo انجام شد.', 'ok');
    op('Undo');
  }
  function redo() {
    const cur = projectRef.current;
    const h = historyRef.current;
    if (h.future.length === 0) { log('چیزی برای Redo نیست.', 'err'); return; }
    const next = h.future[0];
    const n = { ...next, meta: { ...next.meta, updatedAt: nowIso() } };
    projectRef.current = n; setProject(n); scheduleSave();
    applyHistory({ past: [...h.past, cur].slice(-40), future: h.future.slice(1), dropped: h.dropped });
    setSelectedIds([]); setActiveCmd(null); setVertexDrag(null);
    log('Redo انجام شد.', 'ok'); op('Redo');
  }

  function screenToWorld(sx:number, sy:number): WorldPt {
    const el = viewportRef.current; if (!el) return [0,0];
    const r = el.getBoundingClientRect();
    const x = (sx - r.left - r.width/2) / view.zoom + view.cx;
    const y = (r.height/2 - (sy - r.top)) / view.zoom + view.cy;
    return [x,y];
  }

  function visibleIds(pr: EditorProject): string[] {
    const r = rendererRef.current!;
    r.cache.ensure(pr.meta.projectCrs, pr.entities);
    const flags = layerFlags(pr.layers);
    return pr.entities.filter(e => !e.hidden && flags.get(e.layerId)?.visible).map(e => e.id);
  }

  function fitAll() {
    const pr = projectRef.current;
    const r = rendererRef.current!;
    r.cache.ensure(pr.meta.projectCrs, pr.entities);
    const bb = worldBBoxOfIds(visibleIds(pr), r.cache);
    const el = viewportRef.current;
    if (!bb || !el) { log('چیزی برای نمایش نیست.', 'err'); return; }
    const rect = el.getBoundingClientRect();
    const pad = 40;
    const w = Math.max(1, bb.maxX - bb.minX);
    const h = Math.max(1, bb.maxY - bb.minY);
    const zx = (rect.width - pad*2) / w;
    const zy = (rect.height - pad*2) / h;
    const zoom = Math.max(0.0001, Math.min(zx, zy));
    setView({ cx: (bb.minX+bb.maxX)/2, cy: (bb.minY+bb.maxY)/2, zoom: Math.min(zoom, 5000) });
    log('Zoom Extents انجام شد.', 'ok');
  }
  function zoomToSelection() {
    const pr = projectRef.current;
    const r = rendererRef.current!;
    r.cache.ensure(pr.meta.projectCrs, pr.entities);
    const bb = worldBBoxOfIds(selectedIds, r.cache);
    const el = viewportRef.current;
    if (!bb || !el) { log('موردی انتخاب نشده است.', 'err'); return; }
    const rect = el.getBoundingClientRect(); const pad=60;
    const w=Math.max(1,bb.maxX-bb.minX), h=Math.max(1,bb.maxY-bb.minY);
    const zoom = Math.min((rect.width-pad*2)/w, (rect.height-pad*2)/h);
    setView({ cx:(bb.minX+bb.maxX)/2, cy:(bb.minY+bb.maxY)/2, zoom: Math.max(0.0001, Math.min(zoom, 5000)) });
  }


  function pickSnap(world: WorldPt): { pt: WorldPt; label?: string } {
    const pr = projectRef.current;
    const r = rendererRef.current!;
    r.update(pr);
    const el = viewportRef.current; const rect = el?.getBoundingClientRect();
    const tol = rect ? 10 / view.zoom : 5 / view.zoom;
    return snapPointFast(world, r.snappable, r.cache, r.snapIndex, tol, pr.settings);
  }

  function beginTool(next: Tool) {
    setShopPointId(null);
    setTool(next);
    setActiveCmd(null);
    setDragSel(null);
    const names: Record<Tool, string> = { select: 'انتخاب', pan: 'جابجایی (Pan)', point: 'نقطه', line: 'خط', polyline: 'پلی‌لاین', polygon: 'پلیگون', rect: 'مستطیل', circle: 'دایره', cutter: 'برش پلیگون (Cutter)' };
    setStatusMsg(`ابزار: ${names[next]}`);
    log(`ابزار فعال: ${names[next]}`);
  }

  function cancelCommand() {
    setShopPointId(null);
    if (vertexDrag) {
      const n = draftProject(projectRef.current);
      editEntities(n, arr => {
        const idx = arr.findIndex(e => e.id === vertexDrag.entityId);
        if (idx >= 0) arr[idx] = vertexDrag.original;
      });
      projectRef.current = n; setProject(n);
      setVertexDrag(null);
      log('ویرایش راس لغو شد.');
      return;
    }
    if (activeCmd) { setActiveCmd(null); log('دستور لغو شد.'); setStatusMsg('لغو شد'); }
    else { setSelectedIds([]); }
  }

  function finishCommand() {
    if (!activeCmd) return;
    if (activeCmd.name === 'cutter') {
      if (activeCmd.points.length < 3) { log('برش باید حداقل ۳ نقطه بسته باشد.', 'err'); return; }
      const cutter = [...activeCmd.points, activeCmd.points[0]];
      setActiveCmd(null);
      setTool('select');
      splitWithCutter(cutter);
      return;
    }
    const pts = activeCmd.points;
    if (activeCmd.name === 'line') {
      if (pts.length < 2) { log('برای خط حداقل ۲ نقطه لازم است.', 'err'); return; }
      createEntityFromWorld('LineString', pts);
    } else if (activeCmd.name === 'polyline') {
      if (pts.length < 2) { log('برای پلی‌لاین حداقل ۲ نقطه لازم است.', 'err'); return; }
      createEntityFromWorld('LineString', pts);
    } else if (activeCmd.name === 'polygon') {
      if (pts.length < 3) { log('برای پلیگون حداقل ۳ نقطه لازم است.', 'err'); return; }
      const area = polygonAreaWorld(pts);
      if (area <= 0.000001) { log('پلیگون مساحت معتبر ندارد.', 'err'); return; }
      createEntityFromWorld('Polygon', pts);
    }
    setActiveCmd(null);
  }

  function createEntityFromWorld(kind: GeometryKind, worldPts: WorldPt[]) {
    const pr = projectRef.current; const layerId = pr.activeLayerId || pr.layers[0]?.id;
    if (!layerId) { log('لایه فعالی وجود ندارد.', 'err'); return; }
    const layer = pr.layers.find(l => l.id === layerId);
    if (layer?.locked || layer?.frozen) { log('لایه فعال قفل یا فریز است.', 'err'); return; }
    let coords: any;
    if (kind === 'Point') coords = worldToLonLat(worldPts[0][0], worldPts[0][1], pr.meta.projectCrs);
    else if (kind === 'LineString') coords = worldPts.map(p => worldToLonLat(p[0], p[1], pr.meta.projectCrs));
    else coords = [closeRing(worldPts.map(p => worldToLonLat(p[0], p[1], pr.meta.projectCrs)))];
    let properties: Record<string, unknown> = { name: '' };
    if (kind === 'Polygon' && shopPointId) {
      const source = pr.entities.find(e => e.id === shopPointId && e.kind === 'Point');
      if (!source || source.properties.floor !== 'ground_floor') { log('نقطه همکف معتبر پیدا نشد.', 'err'); return; }
      const p = source.properties;
      properties = {
        shop_id: crypto.randomUUID(), shop_name: p.shop_name ?? '', activity: p.activity ?? '',
        activity_other: p.activity_other ?? '', building_condition: p.building_condition ?? '',
        floor: 'ground_floor', instagram_status: p.instagram_status ?? 'not_checked', phone: p.phone ?? '',
        surveyed: true, surveyor_id: p.created_by ?? null, surveyed_at: p.created_at ?? null,
        survey_lat: null, survey_lon: null
      };
    }
    const ent: EditorEntity = { id: uid('ent'), layerId, kind, coordinates: coords, properties, createdAt: nowIso(), updatedAt: nowIso() };
    commit(d => editEntities(d, arr => { arr.push(ent); }), `ایجاد ${kind}`);
    setSelectedIds([ent.id]);
    setShopPointId(null);
  }

  function startShopFromPoint() {
    const point = project.entities.find(e => selectedIds.includes(e.id));
    if (selectedIds.length !== 1 || !point || point.kind !== 'Point' || point.properties.floor !== 'ground_floor') {
      log('یک نقطه با طبقه همکف انتخاب کنید.', 'err'); return;
    }
    const target = project.layers.find(l => l.id === project.activeLayerId);
    if (!target || target.locked || target.frozen || !target.visible) { log('ابتدا لایه مقصد مغازه‌ها را فعال و قابل ویرایش کنید.', 'err'); return; }
    beginTool('polygon');
    setShopPointId(point.id);
    log('مرز مغازه را رسم کنید؛ Enter یا Space برای ساخت پلیگون و انتقال اطلاعات نقطه.');
  }

  function addPointAt(worldRaw: WorldPt) {
    if (tool === 'point') { createEntityFromWorld('Point', [worldRaw]); return; }
    if (tool === 'cutter') {
      const pr = projectRef.current;
      setActiveCmd(cmd => {
        const prev = cmd && cmd.name === 'cutter' ? cmd.points[cmd.points.length - 1] : undefined;
        const world = applyOrtho(prev, worldRaw, pr.settings.ortho);
        if (!cmd || cmd.name !== 'cutter') return { name: 'cutter', phase: 'drawing', points: [world] };
        return { ...cmd, points: [...cmd.points, world] };
      });
      return;
    }
    if (tool === 'line' || tool === 'polyline' || tool === 'polygon' || tool === 'rect' || tool === 'circle') {
      const name = tool;
      const pr = projectRef.current;
      if (name === 'rect' || name === 'circle') {
        const current = activeCmd && activeCmd.name === name ? activeCmd : null;
        if (!current) {
          setActiveCmd({ name, phase: 'drawing', points: [worldRaw] });
          return;
        }
        const pts = [...current.points, worldRaw];
        const pr2 = projectRef.current;
        const layerId = pr2.activeLayerId || pr2.layers[0]?.id;
        if (!layerId) { log('لایه فعالی وجود ندارد.', 'err'); setActiveCmd(null); return; }
        const layer = pr2.layers.find(l => l.id === layerId);
        if (layer?.locked || layer?.frozen) { log('لایه فعال قفل یا فریز است.', 'err'); setActiveCmd(null); return; }
        let worldPts: WorldPt[] = pts;
        if (name === 'rect') { const [a, b] = pts; worldPts = [a, [b[0], a[1]], b, [a[0], b[1]], a]; }
        else { const [c, p] = pts; const r = dist(c, p); worldPts = []; for (let i = 0; i < 64; i++) { const a = (i / 64) * Math.PI * 2; worldPts.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]); } worldPts.push([...worldPts[0]]); }
        const coords: any = [closeRing(worldPts.map(p => worldToLonLat(p[0], p[1], pr2.meta.projectCrs)))];
        const ent: EditorEntity = { id: uid('ent'), layerId, kind: 'Polygon', coordinates: coords, properties: { name: '' }, createdAt: nowIso(), updatedAt: nowIso() };
        commit(d => editEntities(d, arr => { arr.push(ent); }), `ایجاد ${name}`);
        setSelectedIds([ent.id]);
        setActiveCmd(null);
        return;
      }
      setActiveCmd(cmd => {
        const prev = cmd && cmd.name === name ? cmd.points[cmd.points.length - 1] : undefined;
        const world = applyOrtho(prev, worldRaw, pr.settings.ortho);
        if (!cmd || cmd.name !== name) return { name, phase: 'drawing', points: [world] };
        return { ...cmd, points: [...cmd.points, world] };
      });
    }
  }

  function handleWheel(e: React.WheelEvent) {
    e.preventDefault();
    e.stopPropagation();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const mouseWorld = screenToWorld(e.clientX, e.clientY);
    setView(v => {
      const nextZoom = Math.min(50000, Math.max(0.00005, v.zoom * factor));
      const el = viewportRef.current; if (!el) return { ...v, zoom: nextZoom };
      const r = el.getBoundingClientRect();
      const sx = e.clientX - r.left - r.width / 2;
      const sy = r.height / 2 - (e.clientY - r.top);
      const cx = mouseWorld[0] - sx / nextZoom;
      const cy = mouseWorld[1] - sy / nextZoom;
      return { cx, cy, zoom: nextZoom };
    });
  }

  function hitVertex(world: WorldPt): { entityId: string; partIndex: number; vertexIndex: number } | null {
    const pr = projectRef.current;
    const r = rendererRef.current!;
    r.update(pr);
    const tol = 8 / view.zoom;
    const flags = layerFlags(pr.layers);
    for (const id of [...selectedIds].reverse()) {
      const e = pr.entities.find(x => x.id === id); if (!e) continue;
      const layer = flags.get(e.layerId); if (!layer || layer.locked || layer.frozen || !layer.selectable) continue;
      const g = r.cache.get(id); if (!g) continue;
      for (let pi = 0; pi < g.parts.length; pi++) {
        const part = g.parts[pi];
        for (let vi = 0; vi < part.length; vi++) {
          if (Math.abs(part[vi][0] - world[0]) <= tol && Math.abs(part[vi][1] - world[1]) <= tol && dist(part[vi], world) <= tol)
            return { entityId: e.id, partIndex: pi, vertexIndex: vi };
        }
      }
    }
    return null;
  }

  function onPointerDown(e: React.PointerEvent) {
    if (e.button === 1) { e.preventDefault(); setPanning({ sx: e.clientX, sy: e.clientY, vcx: view.cx, vcy: view.cy }); return; }
    if (e.button !== 0) return;
    const worldRaw = screenToWorld(e.clientX, e.clientY);
    const snapped = (tool === 'select' || tool === 'pan') ? { pt: worldRaw } : pickSnap(worldRaw);
    const world = snapped.pt;
    if (tool === 'pan') { setPanning({ sx: e.clientX, sy: e.clientY, vcx: view.cx, vcy: view.cy }); return; }
    if (tool === 'select') {
      const vhit = hitVertex(worldRaw);
      if (vhit) {
        const ent = projectRef.current.entities.find(x => x.id === vhit.entityId);
        if (ent) { setVertexDrag({ ...vhit, startWorld: worldRaw, original: { ...ent, coordinates: ent.coordinates } }); return; }
      }
      const tol = 8 / view.zoom;
      const pr = projectRef.current;
      const r = rendererRef.current!;
      r.update(pr);
      const flags = layerFlags(pr.layers);
      const cand = r.index.query({ minX: world[0] - tol, maxX: world[0] + tol, minY: world[1] - tol, maxY: world[1] + tol });
      const order = new Map(pr.entities.map((ent, i) => [ent.id, i]));
      let top: EditorEntity | null = null;
      for (const idx of cand) {
        const id = r.ids[idx]; if (!id) continue;
        const ent = pr.entities[order.get(id) ?? -1]; if (!ent) continue;
        const l = flags.get(ent.layerId);
        if (!l || !l.visible || !l.selectable || l.frozen) continue;
        if (entityHitFast(id, world, tol, ent.kind, r.cache)) {
          if (!top || (order.get(id) ?? 0) > (order.get(top.id) ?? 0)) top = ent;
        }
      }
      if (top) {
        const hitId = (top as EditorEntity).id;
        setSelectedIds(prev => e.shiftKey ? (prev.includes(hitId) ? prev.filter(id => id !== hitId) : [...prev, hitId]) : [hitId]);
        setStatusMsg(`انتخاب: ${hitId.slice(-6)}`);
      } else {
        setDragSel({ start: world, current: world, mode: 'window' });
        if (!e.shiftKey) setSelectedIds([]);
      }
      return;
    }
    addPointAt(world);
  }

  const pointerRafRef = useRef<{ raf: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  function onPointerMove(e: React.PointerEvent) {
    const clientX = e.clientX, clientY = e.clientY;
    const worldRaw = screenToWorld(clientX, clientY);
    if (panning) {
      const dx = clientX - panning.sx;
      const dy = clientY - panning.sy;
      setView(v => ({ ...v, cx: panning.vcx - dx / v.zoom, cy: panning.vcy + dy / v.zoom }));
      return;
    }
    if (vertexDrag) {
      const n = draftProject(projectRef.current);
      const ent = n.entities.find(x => x.id === vertexDrag.entityId);
      if (!ent) return;
      const layer = n.layers.find(l => l.id === ent.layerId);
      if (layer?.locked || layer?.frozen) return;
      const ll = worldToLonLat(worldRaw[0], worldRaw[1], n.meta.projectCrs);
      if (ent.kind === 'Point') ent.coordinates = [ll[0], ll[1]];
      else if (ent.kind === 'LineString') { const arr = (ent.coordinates as number[][]).slice(); arr[vertexDrag.vertexIndex] = [ll[0], ll[1]]; ent.coordinates = arr; }
      else if (ent.kind === 'Polygon') {
        const rings = (ent.coordinates as number[][][]).map(r => r.slice());
        let k = vertexDrag.vertexIndex;
        for (const ring of rings) { if (k < ring.length) { ring[k] = [ll[0], ll[1]]; if (k === 0) ring[ring.length - 1] = [ll[0], ll[1]]; if (k === ring.length - 1) ring[0] = [ll[0], ll[1]]; break; } k -= ring.length; }
        ent.coordinates = rings;
      }
      ent.updatedAt = nowIso();
      projectRef.current = n; setProject(n);
      return;
    }
    // Throttle snap + preview to one update per animation frame; setTimeout fallback
    // keeps hover/preview responsive when rAF is throttled (background/hidden tabs).
    if (pointerRafRef.current !== null) {
      cancelAnimationFrame(pointerRafRef.current.raf);
      clearTimeout(pointerRafRef.current.timer);
      pointerRafRef.current = null;
    }
    const run = () => {
      pointerRafRef.current = null;
      const snapped = (tool === 'select' || tool === 'pan') ? { pt: worldRaw } : pickSnap(worldRaw);
      setHoverSnap(snapped.label ? snapped : null);
      if (dragSel) setDragSel(ds => ds ? { ...ds, current: worldRaw, mode: (worldRaw[0] >= ds.start[0] ? 'window' : 'cross') } : null);
      if (activeCmd) {
        const prev = activeCmd.points[activeCmd.points.length - 1];
        const use = (tool === 'select' || tool === 'pan') ? worldRaw : applyOrtho(prev, snapped.pt, projectRef.current.settings.ortho);
        setActiveCmd(cmd => cmd ? { ...cmd, cursorWorld: use } : cmd);
      }
    };
    const handle = { raf: 0, timer: setTimeout(() => { if (pointerRafRef.current === handle) run(); }, 32) };
    handle.raf = requestAnimationFrame(() => {
      if (pointerRafRef.current !== handle) return;
      clearTimeout(handle.timer);
      run();
    });
    pointerRafRef.current = handle;
  }

  function onPointerUp(e: React.PointerEvent) {
    if (panning) { setPanning(null); return; }
    if (vertexDrag) {
      const before = vertexDrag.original;
      const after = projectRef.current.entities.find(x => x.id === vertexDrag.entityId);
      if (after) {
        const issues = validateEditorEntity(after, projectRef.current.meta.projectCrs);
        // Revert synchronously (structural sharing) before commit so the undo snapshot is the pre-drag state.
        const reverted = draftProject(projectRef.current);
        editEntities(reverted, arr => { const idx = arr.findIndex(x => x.id === before.id); if (idx >= 0) arr[idx] = before; });
        projectRef.current = reverted;
        setProject(reverted);
        if (issues.length > 0) { log(`ویرایش راس رد شد: ${issues.join('؛ ')}`, 'err'); }
        else commit(d => patchEntity(d, before.id, { coordinates: after.coordinates }), 'ویرایش راس');
      }
      setVertexDrag(null);
      return;
    }
    if (dragSel) {
      const a = dragSel.start, b = dragSel.current;
      const box = { minX: Math.min(a[0], b[0]), maxX: Math.max(a[0], b[0]), minY: Math.min(a[1], b[1]), maxY: Math.max(a[1], b[1]) };
      const mode = (b[0] >= a[0]) ? 'window' : 'cross';
      const pr = projectRef.current;
      const r = rendererRef.current!;
      r.update(pr);
      const flags = layerFlags(pr.layers);
      const layerByEntity = new Map(pr.entities.map(x => [x.id, flags.get(x.layerId)]));
      const ids = selectedBoxIds(box, r.ids, r.index, r.cache, mode, id => {
        const l = layerByEntity.get(id);
        return !!l && l.visible && l.selectable && !l.frozen && !l.locked;
      });
      setSelectedIds(prev => e.shiftKey ? Array.from(new Set([...prev, ...ids])) : ids);
      log(mode === 'window' ? `انتخاب پنجره‌ای: ${ids.length} مورد` : `انتخاب متقاطع: ${ids.length} مورد`);
      setDragSel(null);
    }
  }

  function onDoubleClick() {
    if (tool === 'polyline' || tool === 'polygon' || tool === 'line' || tool === 'cutter') finishCommand();
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = (target?.tagName || '').toLowerCase();
      const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || (target as any)?.isContentEditable;
      if (typing) { if (e.key === 'Escape') { (target as HTMLElement)?.blur?.(); } return; }
      if (modal) return;
      if (e.key === 'Escape') { e.preventDefault(); cancelCommand(); return; }
      if (e.key === 'Enter' || (e.key === ' ' && activeCmd)) { e.preventDefault(); finishCommand(); return; }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); undo(); return; }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y')) { e.preventDefault(); redo(); return; }
      if (e.key === 'Delete') { e.preventDefault(); deleteSelected(); return; }
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'v') beginTool('select');
        else if (k === 'p') beginTool('polyline');
        else if (k === 'l') beginTool('line');
        else if (k === 'm') beginTool('pan');
        else if (k === 'g') { const p = projectRef.current; const n = { ...p, settings: { ...p.settings, gridVisible: !p.settings.gridVisible } }; projectRef.current = n; setProject(n); scheduleSave(); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeCmd, selectedIds, vertexDrag, modal]);

  useEffect(() => {
    const el = viewportRef.current; if (!el) return;
    const handler = (ev: WheelEvent) => { ev.preventDefault(); };
    el.addEventListener('wheel', handler, { passive: false });
    return () => el.removeEventListener('wheel', handler);
  }, []);

  // Async IndexedDB recovery: upgrade initial localStorage draft if a newer large draft exists.
  useEffect(() => {
    const idx = loadProjectsIndex();
    if (idx[0] && hasCorruptDraft(idx[0].id)) {
      log('پیش‌نویس ذخیره‌شده قبلی خراب بود و بارگذاری نشد. می‌توانید پروژه جدید بسازید یا نسخه ذخیره‌شده را بازیابی کنید.', 'err');
    }
    void (async () => {
      const id = projectRef.current.meta.id;
      const large = await loadDraftAsync(id);
      if (large && large.entities.length > projectRef.current.entities.length && (large.meta.updatedAt || '') > (projectRef.current.meta.updatedAt || '')) {
        projectRef.current = large; setProject(large);
        log('پیش‌نویس بزرگ‌تر از IndexedDB بازیابی شد.', 'ok');
        setTimeout(() => fitAll(), 50);
      }
      setVersions(await listVersionsAsync(id));
    })();
    return () => { if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current); };
  }, []);

  useEffect(() => { void listVersionsAsync(project.meta.id).then(setVersions); }, [project.meta.id]);

  // Static canvas redraw on document/view/selection changes; cursor-only state never triggers it.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas) rendererRef.current!.render(canvas, project, view, selectedIds);
  }, [project, view, selectedIds]);

  function runCommand(raw: string) {
    const cmd = raw.trim();
    if (!cmd) return;
    log(`> ${cmd}`);
    const norm = cmd.toLowerCase();
    const alias = CMD_ALIASES[norm] || CMD_ALIASES[norm.split(/\s+/)[0]];
    if (alias === 'select') beginTool('select');
    else if (alias === 'polyline') beginTool('polyline');
    else if (alias === 'line') beginTool('line');
    else if (alias === 'point') beginTool('point');
    else if (alias === 'rect') beginTool('rect');
    else if (alias === 'circle') beginTool('circle');
    else if (alias === 'pan') beginTool('pan');
    else if (alias === 'zoom') { log('از چرخ ماوس برای زوم یا از ZOOM EXTENTS استفاده کنید.'); }
    else if (alias === 'zoomextents' || norm === 'zoom extents' || norm === 'ze') fitAll();
    else if (alias === 'undo') undo();
    else if (alias === 'redo') redo();
    else if (alias === 'delete') deleteSelected();
    else if (alias === 'qselect') quickSelect();
    else if (norm === 'shopfrompoint' || norm === 'shop from point') startShopFromPoint();
    else if (alias === 'hide') hideSelectedEntities();
    else if (alias === 'isolate') hideSelectedEntities(true);
    else if (alias === 'unhide') showHiddenEntities();
    else if (alias === 'endisolation') endIsolation();
    else if (alias === 'export') doExportAll();
    else if (alias === 'save') openSaveVersion();
    else { log(`دستور شناخته نشد: ${cmd}`, 'err'); }
    setCmdText('');
  }

  function deleteSelected() {
    if (selectedIds.length === 0) { log('موردی انتخاب نشده است.', 'err'); return; }
    const count = selectedIds.length;
    const del = new Set(selectedIds);
    commit(d => editEntities(d, arr => { for (let i = arr.length - 1; i >= 0; i--) if (del.has(arr[i].id)) arr.splice(i, 1); }), `حذف ${count} مورد`);
    setSelectedIds([]);
  }
  function duplicateSelected() {
    if (selectedIds.length === 0) { log('موردی انتخاب نشده است.', 'err'); return; }
    const sel = project.entities.filter(e => selectedIds.includes(e.id));
    const offset = 5 / view.zoom;
    const clones: EditorEntity[] = sel.map(e => {
      const clone = JSON.parse(JSON.stringify(e)) as EditorEntity;
      clone.id = uid('ent'); clone.createdAt = nowIso(); clone.updatedAt = nowIso();
      clone.sourceId = undefined; clone.properties = { ...clone.properties };
      const shift = (c: number[]) => { const w = projectToWorld(c[0], c[1], project.meta.projectCrs); const ll = worldToLonLat(w[0] + offset, w[1] + offset, project.meta.projectCrs); return [ll[0], ll[1]]; };
      if (clone.kind === 'Point') clone.coordinates = shift(clone.coordinates as number[]);
      else if (clone.kind === 'LineString') clone.coordinates = (clone.coordinates as number[][]).map(shift);
      else if (clone.kind === 'Polygon') clone.coordinates = (clone.coordinates as number[][][]).map(r => r.map(shift));
      else clone.coordinates = ((clone.coordinates as any) as number[][][][]).map((poly: any) => poly.map((r: any) => r.map(shift)));
      return clone;
    });
    commit(d => editEntities(d, arr => { arr.push(...clones); }), `کپی ${clones.length} مورد`);
    setSelectedIds(clones.map(c => c.id));
  }
  function copyPropsFromFirst() {
    if (selectedIds.length < 2) { log('حداقل دو مورد انتخاب کنید (اولی مبدا).', 'err'); return; }
    const source = project.entities.find(e => e.id === selectedIds[0]);
    if (!source) return;
    const props = { ...source.properties };
    const ids = new Set(selectedIds);
    commit(d => editEntities(d, arr => { for (let i = 0; i < arr.length; i++) if (ids.has(arr[i].id) && arr[i].id !== source.id) arr[i] = { ...arr[i], properties: { ...arr[i].properties, ...props }, updatedAt: nowIso() }; }), 'کپی ویژگی‌ها');
  }

  function mergeSelectedPolygons() {
    const sel = project.entities.filter(e => selectedIds.includes(e.id) && (e.kind === 'Polygon' || e.kind === 'MultiPolygon'));
    if (sel.length < 2) { log('برای ادغام حداقل دو پلیگون انتخاب کنید.', 'err'); return; }
    try {
      // Work in projected world coordinates for geometric correctness, then convert back.
      const toWorldPoly = (poly: number[][][]) => poly.map(ring => ring.map(c => projectToWorld(c[0], c[1], project.meta.projectCrs)));
      const fromWorldPoly = (poly: number[][][]) => poly.map(ring => closeRing(ring.map(c => worldToLonLat(c[0], c[1], project.meta.projectCrs))));
      const worldPolys: number[][][][] = [];
      for (const e of sel) {
        if (e.kind === 'Polygon') worldPolys.push(toWorldPoly(e.coordinates as number[][][]));
        else for (const p of (e.coordinates as unknown as number[][][][])) worldPolys.push(toWorldPoly(p));
      }
      // union all
      let unioned: any = worldPolys[0];
      for (let i = 1; i < worldPolys.length; i++) {
        unioned = polygonClipping.union(unioned as any, worldPolys[i] as any);
      }
      // unioned is MultiPolygon (array of polygons)
      const resultPolys: number[][][][] = (unioned as number[][][][]).map(fromWorldPoly);
      if (!resultPolys.length) { log('نتیجه ادغام معتبر نیست.', 'err'); return; }
      // validate
      for (const poly of resultPolys) {
        const outer = poly[0];
        if (!outer || outer.length < 4) { log('نتیجه ادغام حلقه نامعتبر دارد.', 'err'); return; }
        const area = polygonAreaWorld(outer.map(c => projectToWorld(c[0], c[1], project.meta.projectCrs)));
        if (!(area > 0.000001)) { log('نتیجه ادغام مساحت نامعتبر دارد.', 'err'); return; }
      }
      const merged: EditorEntity = {
        id: uid('ent'),
        layerId: sel[0].layerId,
        kind: resultPolys.length === 1 ? 'Polygon' : 'MultiPolygon',
        coordinates: (resultPolys.length === 1 ? resultPolys[0] : resultPolys) as any,
        properties: { name: '', merged_from: sel.map(s => s.sourceId || s.id).join(',') },
        sourceFile: sel[0].sourceFile,
        createdAt: nowIso(),
        updatedAt: nowIso()
      };
      const del = new Set(selectedIds);
      commit(d => editEntities(d, arr => { for (let i = arr.length - 1; i >= 0; i--) if (del.has(arr[i].id)) arr.splice(i, 1); arr.push(merged); }), `ادغام ${sel.length} پلیگون (union)`);
      setSelectedIds([merged.id]);
      setModal({ type: 'mergeInfo', sources: sel, result: merged, unionedParts: resultPolys.length });
    } catch (err: any) {
      log(`ادغام انجام نشد: ${err?.message || err}`, 'err');
    }
  }

  function splitWithCutter(cutter: WorldPt[]) {
    const sel = project.entities.filter(e => selectedIds.includes(e.id) && (e.kind === 'Polygon' || e.kind === 'MultiPolygon'));
    if (sel.length === 0) { log('یک پلیگون برای تقسیم انتخاب کنید.', 'err'); return; }
    if (cutter.length < 3) { log('برش باید حداقل ۳ نقطه بسته باشد.', 'err'); return; }
    try {
      const crs = project.meta.projectCrs;
      const cutterPoly = [closeRing(cutter.map(c => worldToLonLat(c[0], c[1], crs))).map(c => projectToWorld(c[0], c[1], crs))];
      const newEnts: EditorEntity[] = [];
      const toWorldPoly = (poly: number[][][]) => poly.map(r => r.map(c => projectToWorld(c[0], c[1], crs)));
      const fromWorldPoly = (poly: number[][][]) => poly.map(r => closeRing(r.map(c => worldToLonLat(c[0], c[1], crs))));
      for (const e of sel) {
        const polys: number[][][][] = e.kind === 'Polygon' ? [toWorldPoly(e.coordinates as number[][][])] : (e.coordinates as unknown as number[][][][]).map(toWorldPoly);
        for (const poly of polys) {
          const pieces = [...polygonClipping.difference(poly as any, cutterPoly as any), ...polygonClipping.intersection(poly as any, cutterPoly as any)] as number[][][][];
          for (const piece of pieces) {
            const outer = piece[0];
            if (!outer || outer.length < 4) continue;
            const area = polygonAreaWorld(outer as WorldPt[]);
            if (!(area > 0.000001)) continue;
            const cand: EditorEntity = { ...e, id: uid('ent'), coordinates: fromWorldPoly(piece) as any, properties: { ...e.properties }, sourceId: undefined, createdAt: nowIso(), updatedAt: nowIso() };
            if (validateEditorEntity(cand, crs).length > 0) continue;
            newEnts.push(cand);
          }
        }
      }
      const removedOriginals = newEnts.length > 0;
      if (!removedOriginals) { log('برش نتیجه معتبری نداد؛ پروژه تغییر نکرد.', 'err'); return; }
      const del = new Set(selectedIds);
      commit(d => editEntities(d, arr => { if (removedOriginals) for (let i = arr.length - 1; i >= 0; i--) if (del.has(arr[i].id)) arr.splice(i, 1); arr.push(...newEnts); }), `تقسیم با برش (${newEnts.length} قطعه)`);
      setSelectedIds(newEnts.map(e => e.id));
      setModal({ type: 'splitInfo', count: newEnts.length, sources: sel });
    } catch (err: any) {
      log(`تقسیم انجام نشد: ${err?.message || err}`, 'err');
    }
  }

  function splitSelectedPolygons() {
    const sel = project.entities.filter(e => selectedIds.includes(e.id) && (e.kind === 'Polygon' || e.kind === 'MultiPolygon'));
    if (sel.length === 0) { log('یک پلیگون برای تقسیم انتخاب کنید.', 'err'); return; }
    beginTool('cutter');
    setActiveCmd({ name: 'cutter', phase: 'drawing', points: [] });
    log('برش را ترسیم کنید: حداقل ۳ نقطه (پلیگون برش)، سپس Enter/Space یا دوبار کلیک برای اجرا، Esc برای لغو.');
  }

  function resetHistoryState() { applyHistory({ past: [], future: [], dropped: 0 }); }
  function newProject() {
    if (!confirm('پروژه جدید ساخته شود؟ پیش‌نویس فعلی در ذخیره محلی باقی می‌ماند.')) return;
    const p = emptyProject();
    projectRef.current = p; setProject(p); setSelectedIds([]); resetHistoryState(); setOpLog([]); setActiveCmd(null); setIsolation(null);
    scheduleSave(true);
    setView({ cx: 0, cy: 0, zoom: 1 }); log('پروژه جدید ایجاد شد.', 'ok');
  }
  function openProjectFromDraft() { setModal({ type: 'openProject', list: loadProjectsIndex() }); }
  async function loadProjectById(id: string) {
    const d = await loadDraftAsync(id); if (!d) { log('پیش‌نویس پروژه پیدا نشد یا خراب است.', 'err'); return; }
    projectRef.current = d; setProject(d); setSelectedIds([]); resetHistoryState(); setOpLog([]); setIsolation(null);
    setModal(null); log(`پروژه «${d.meta.name}» باز شد.`, 'ok'); setTimeout(() => fitAll(), 50);
  }
  function triggerImportGeoJson() { importModeRef.current = 'geojson'; importInputRef.current?.click(); }
  function triggerImportDxf() { importModeRef.current = 'dxf'; dxfInputRef.current?.click(); }
  function cancelImport() { workerRef.current?.postMessage({ type: 'cancel' }); }

  async function handleImportFile(file: File, kind: 'geojson' | 'dxf') {
    const pr = projectRef.current;
    const crsRef = { value: pr.meta.projectCrs };
    setImportProgress({ phase: 'خواندن فایل', done: 0, total: 100, entityCount: 0, skipped: 0 });
    let cancelled = false;
    try {
      let result: any = null;
      if (kind === 'dxf') {
        const sourceCrs = prompt('CRS مبدا DXF را وارد کنید (مثلاً EPSG:32638) یا برای مختصات محلی LOCAL بنویسید:', 'LOCAL') || 'LOCAL';
        const text = await file.text();
        result = importDxfText(text, file.name, crsRef, sourceCrs.trim() || 'LOCAL');
      } else {
        const buffer = await file.arrayBuffer();
        const worker = new Worker(new URL('./lib/import.worker.ts', import.meta.url), { type: 'module' });
        workerRef.current = worker;
        result = await new Promise((resolve, reject) => {
          worker.onmessage = (ev: MessageEvent<any>) => {
            const m = ev.data;
            if (m.type === 'progress') setImportProgress({ phase: m.phase === 'parse' ? 'تجزیه JSON' : 'نرمال‌سازی عارضه‌ها', done: m.done, total: m.total || 1, entityCount: m.entityCount, skipped: m.skipped });
            else if (m.type === 'cancelled') { cancelled = true; resolve(null); }
            else if (m.type === 'done') { crsRef.value = m.projectCrs; resolve(m.result); }
            else if (m.type === 'error') reject(new Error(m.message));
          };
          worker.onerror = (err) => reject(new Error(err?.message || 'خطای_workers'));
          worker.postMessage({ type: 'geojson', buffer, filename: file.name, projectCrs: crsRef.value }, [buffer]);
        });
      }
      if (cancelled || !result) { log('ورود فایل لغو شد؛ پروژه تغییر نکرد.', 'ok'); setImportProgress(null); return; }
      const { entities, layers, report } = result;
      setImportProgress(null);
      if (entities.length === 0) {
        log(`ورود انجام نشد: هیچ عارضه معتبری وارد نشد. ${report.errors[0] || ''}`, 'err');
        setModal({ type: 'importReport', report });
        return;
      }
      commit(d => {
        editLayers(d, arr => { arr.push(...layers); });
        editEntities(d, arr => { arr.push(...entities); });
        if (crsRef.value) d.meta.projectCrs = crsRef.value;
        if (!d.activeLayerId && layers.length) d.activeLayerId = layers[layers.length - 1].id;
      }, `Import ${file.name} (${entities.length} موجودیت)`);
      setModal({ type: 'importReport', report });
      setTimeout(() => fitAll(), 50);
    } catch (err: any) {
      setImportProgress(null);
      log(`خطا در import: ${err?.message || err}`, 'err');
      setModal({ type: 'importReport', report: { filename: file.name, entityCount: 0, byType: {}, layers: [], skipped: 0, errors: [String(err?.message || err)], coordinateInterpretation: '-', sourceCrs: '-' } as ImportReport });
    } finally {
      workerRef.current?.terminate(); workerRef.current = null;
      if (importInputRef.current) importInputRef.current.value = '';
      if (dxfInputRef.current) dxfInputRef.current.value = '';
      importModeRef.current = null;
    }
  }

  async function openSaveVersion() {
    const name = prompt('نام نسخه:', `نسخه ${new Date().toLocaleString('fa-IR')}`);
    if (!name) return;
    const description = prompt('توضیح نسخه (اختیاری):', '') || '';
    const snapshot = { ...projectRef.current, meta: { ...projectRef.current.meta, updatedAt: nowIso() } };
    const v: SavedVersion = { id: uid('ver'), name, description, savedAt: nowIso(), project: snapshot };
    const res = await saveVersionAsync(snapshot.meta.id, v);
    if (!res.ok) { log(`ذخیره نسخه ناموفق بود: ${res.error}`, 'err'); alert(`ذخیره نسخه ناموفق بود. فضای ذخیره‌سازی محلی ممکن است پر باشد.\n${res.error || ''}`); return; }
    setVersions(await listVersionsAsync(snapshot.meta.id));
    const dres = await saveDraftAsync(snapshot);
    if (!dres.ok) log(`هشدار ذخیره پیش‌نویس: ${dres.error}`, 'err');
    log(`نسخه «${name}» ذخیره شد (${res.store}).`, 'ok'); op(`ذخیره نسخه: ${name}`);
    setModal({ type: 'versions' });
  }
  async function saveDraftNow() {
    const p = { ...projectRef.current, meta: { ...projectRef.current.meta, updatedAt: nowIso() } };
    projectRef.current = p; setProject(p);
    const res = await saveDraftAsync(p);
    if (!res.ok) { log(`ذخیره پیش‌نویس ناموفق بود: ${res.error}`, 'err'); alert(`ذخیره پیش‌نویس ناموفق بود.\n${res.error || ''}`); return; }
    log(`پیش‌نویس ذخیره شد (${res.store}).`, 'ok'); op('ذخیره پیش‌نویس');
  }
  function safeName(s: string) { return (s || 'export').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'export'; }
  function collectLayerAndChildren(id: string): string[] { const out = [id]; for (const l of projectRef.current.layers) if (l.parentId === id) out.push(...collectLayerAndChildren(l.id)); return out; }
  function guardExport(): boolean {
    const errors = validateProjectGeometry(projectRef.current);
    if (errors.length > 0) {
      log(`خروجی متوقف شد: ${errors.length} هندسه نامعتبر یافت شد.`, 'err');
      setModal({ type: 'validation', errors });
      return false;
    }
    return true;
  }
  function showValidation() {
    const errors = validateProjectGeometry(projectRef.current);
    if (errors.length === 0) { setModal({ type: 'validation', errors: [] }); log('اعتبارسنجی هندسه: همه موجودیت‌ها معتبرند.', 'ok'); }
    else { setModal({ type: 'validation', errors }); log(`اعتبارسنجی هندسه: ${errors.length} مورد نامعتبر یافت شد.`, 'err'); }
  }
  function doExportAll() { if (!guardExport()) return; const gj = exportProjectAsGeoJson(projectRef.current, null, null, visibleOnlyExport); downloadBlob(new Blob([gj], { type: 'application/geo+json' }), `${safeName(projectRef.current.meta.name)}.geojson`); log(`خروجی GeoJSON کل پروژه دانلود شد${visibleOnlyExport ? ' (فقط قابل‌مشاهده)' : ''}.`, 'ok'); }
  function doExportSelectedLayer() { const id = projectRef.current.activeLayerId; if (!id) { log('لایه فعال انتخاب نشده.', 'err'); return; } if (!guardExport()) return; const ids = collectLayerAndChildren(id); const gj = exportProjectAsGeoJson(projectRef.current, ids, null, visibleOnlyExport); const l = layersById.get(id); downloadBlob(new Blob([gj], { type: 'application/geo+json' }), `${safeName(l?.name || 'layer')}.geojson`); log('خروجی لایه دانلود شد.', 'ok'); }
  function doExportSelectedEntities() { if (selectedIds.length === 0) { log('موردی انتخاب نشده.', 'err'); return; } if (!guardExport()) return; const gj = exportProjectAsGeoJson(projectRef.current, null, selectedIds, visibleOnlyExport); downloadBlob(new Blob([gj], { type: 'application/geo+json' }), `${safeName(projectRef.current.meta.name)}-selection.geojson`); log('خروجی موارد انتخاب‌شده دانلود شد.', 'ok'); }
  async function doExportZip() { if (!guardExport()) return; const blob = await exportProjectAsZip(projectRef.current, null, visibleOnlyExport); downloadBlob(blob, `${safeName(projectRef.current.meta.name)}.zip`); log('خروجی ZIP دانلود شد.', 'ok'); }

  function addLayer() { const name = prompt('نام لایه جدید:', `Layer ${project.layers.length + 1}`); if (!name) return; commit(d => editLayers(d, arr => { arr.push({ id: uid('lyr'), name, color: pickColor(arr.length), visible: true, frozen: false, selectable: true, locked: false, kind: 'Mixed', parentId: null }); }), `ایجاد لایه ${name}`); }
  function renameLayer(id: string) { const l = layersById.get(id); if (!l) return; const name = prompt('نام جدید لایه:', l.name); if (!name) return; commit(d => patchLayer(d, id, { name }), `تغییر نام لایه به ${name}`); }
  function deleteLayer(id: string) { const l = layersById.get(id); if (!l) return; if (!confirm(`لایه «${l.name}» و موجودیت‌های آن از پروژه ویرایشگر حذف شود؟ (داده مبدا تغییر نمی‌کند)`)) return; commit(d => { const ids = new Set<string>(); const collect = (lid: string) => { ids.add(lid); d.layers.filter(x => x.parentId === lid).forEach(c => collect(c.id)); }; collect(id); editLayers(d, arr => { for (let i = arr.length - 1; i >= 0; i--) if (ids.has(arr[i].id)) arr.splice(i, 1); }); editEntities(d, arr => { for (let i = arr.length - 1; i >= 0; i--) if (ids.has(arr[i].layerId)) arr.splice(i, 1); }); if (d.activeLayerId && ids.has(d.activeLayerId)) d.activeLayerId = d.layers[0]?.id || null; }, `حذف لایه ${l.name}`); setSelectedIds([]); }
  function setLayerProp(id: string, patch: Partial<Layer>) { commit(d => patchLayer(d, id, patch), 'تغییر تنظیم لایه'); }

  function quickSelect() { setQsCriteria(defaultQuickSelectCriteria()); setModal({ type: 'quickSelect' }); }
  function applyQuick(action: QsAction) {
    const matches = quickSelectMatches(projectRef.current, qsCriteria, selectedIds);
    const next = applyQuickSelection(selectedIds, matches, action);
    setSelectedIds(next);
    const label = action === 'replace' ? 'جایگزینی' : action === 'add' ? 'افزودن' : 'حذف';
    log(`Quick Select (${label}): ${matches.length} تطابق، مجموع انتخاب ${next.length} مورد.`, 'ok');
    setModal(null);
  }
  function hideSelectedEntities(isolate = false) {
    if (!selectedIds.length) { log('ابتدا عارضه‌ای انتخاب کنید.', 'err'); return; }
    const sel = new Set(selectedIds);
    if (isolate) {
      if (isolation) endIsolation(false);
      const previousHidden: Array<[string, boolean]> = projectRef.current.entities.map(e => [e.id, !!e.hidden]);
      setIsolation({ previousHidden });
    }
    commit(d => editEntities(d, arr => { for (let i = 0; i < arr.length; i++) {
      const shouldHide = isolate ? !sel.has(arr[i].id) : sel.has(arr[i].id);
      if (shouldHide && !arr[i].hidden) arr[i] = { ...arr[i], hidden: true };
    } }), isolate ? `Isolate (${selectedIds.length} مورد)` : `مخفی کردن ${selectedIds.length} مورد`);
  }
  function endIsolation(logIt = true) {
    if (!isolation) { if (logIt) log('ایزولیشن فعالی وجود ندارد.', 'err'); return; }
    const map = new Map(isolation.previousHidden);
    commit(d => editEntities(d, arr => { for (let i = 0; i < arr.length; i++) { const prev = map.get(arr[i].id); if (prev !== undefined && !!arr[i].hidden !== prev) arr[i] = { ...arr[i], hidden: prev }; } }), 'پایان ایزولیشن (بازیابی وضعیت قبلی)');
    setIsolation(null);
  }
  function showHiddenEntities() {
    if (!project.entities.some(e => e.hidden)) { log('عارضه مخفی‌ای وجود ندارد.', 'err'); return; }
    commit(d => editEntities(d, arr => { for (let i = 0; i < arr.length; i++) if (arr[i].hidden) arr[i] = { ...arr[i], hidden: false }; }), 'نمایش همه عارضه‌ها');
    setIsolation(null);
  }
  function updateEntityProp(entityId: string, key: string, value: any) { commit(d => patchEntity(d, entityId, { properties: { ...(d.entities.find(x => x.id === entityId)?.properties || {}), [key]: value } }), `ویرایش ویژگی ${key}`); }
  function updateEntityName(entityId: string, name: string) { updateEntityProp(entityId, 'name', name); }

  function moveSelectedVertices() {
    if (selectedEntities.length !== 1) { log('برای ویرایش راس، دقیقاً یک مورد انتخاب کنید.', 'err'); return; }
    const e = selectedEntities[0]; const pts = entityWorldPoints(e, project.meta.projectCrs); const flat = pts.flat();
    const list = flat.map((p, i) => `${i}: ${formatCoord(p[0])}, ${formatCoord(p[1])}`).join('\n');
    const idxStr = prompt(`شماره راس را انتخاب کنید:\n${list}\n\nشماره:`, '0'); if (idxStr == null) return;
    const idx = Number(idxStr); if (!Number.isFinite(idx) || idx < 0 || idx >= flat.length) { log('شماره راس نامعتبر.', 'err'); return; }
    const xStr = prompt('X جدید (world):', String(flat[idx][0])); if (xStr == null) return;
    const yStr = prompt('Y جدید (world):', String(flat[idx][1])); if (yStr == null) return;
    const nx = Number(xStr), ny = Number(yStr); if (!Number.isFinite(nx) || !Number.isFinite(ny)) { log('مختصات نامعتبر.', 'err'); return; }
    const ll = worldToLonLat(nx, ny, project.meta.projectCrs);
    const candidate: EditorEntity = JSON.parse(JSON.stringify(e));
    if (candidate.kind === 'Point') candidate.coordinates = [ll[0], ll[1]];
    else if (candidate.kind === 'LineString') { const arr = [...(candidate.coordinates as number[][])]; arr[idx] = [ll[0], ll[1]]; candidate.coordinates = arr; }
    else if (candidate.kind === 'Polygon') { const rings = JSON.parse(JSON.stringify(candidate.coordinates)); let k = idx; for (const ring of rings) { if (k < ring.length) { ring[k] = [ll[0], ll[1]]; if (k === 0) ring[ring.length - 1] = [ll[0], ll[1]]; if (k === ring.length - 1) ring[0] = [ll[0], ll[1]]; break; } k -= ring.length; } candidate.coordinates = rings; }
    const issues = validateEditorEntity(candidate, project.meta.projectCrs);
    if (issues.length > 0) { log(`ویرایش راس رد شد: ${issues.join('؛ ')}`, 'err'); return; }
    commit(d => patchEntity(d, e.id, { coordinates: candidate.coordinates }), 'ویرایش راس (عددی)');
  }

  const worldToScreen = (pt: WorldPt) => {
    const el = viewportRef.current; const r = el?.getBoundingClientRect(); const w = r?.width || 1; const h = r?.height || 1;
    return { x: (pt[0] - view.cx) * view.zoom + w / 2, y: h / 2 - (pt[1] - view.cy) * view.zoom };
  };
  const screenSize = () => { const r = viewportRef.current?.getBoundingClientRect(); return { w: r?.width || 800, h: r?.height || 600 }; };

  function renderActiveCommand() {
    if (!activeCmd || activeCmd.points.length === 0) return null;
    const pts = [...activeCmd.points, ...(activeCmd.cursorWorld ? [activeCmd.cursorWorld] : [])];
    const d = pts.map((pt, i) => { const s = worldToScreen(pt); return `${i === 0 ? 'M' : 'L'} ${s.x} ${s.y}`; }).join(' ');
    const last = pts[pts.length - 1];
    const ls = last ? worldToScreen(last) : null;
    return <g>
      <path d={d} stroke="#7fd7ff" strokeWidth={1.5} fill="none" strokeDasharray="6 4" />
      {pts.map((p, i) => { const s = worldToScreen(p); return <circle key={i} cx={s.x} cy={s.y} r={3} fill="#7fd7ff" />; })}
      {ls && hoverSnap?.label && <text x={ls.x + 10} y={ls.y - 10} fill="#9fe0ff" fontSize="12">{hoverSnap.label}</text>}
    </g>;
  }

  function renderSelectionBox() {
    if (!dragSel) return null;
    const a = worldToScreen(dragSel.start); const b = worldToScreen(dragSel.current);
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.abs(a.x - b.x), h = Math.abs(a.y - b.y);
    const crossing = dragSel.current[0] < dragSel.start[0];
    return <rect x={x} y={y} width={w} height={h} fill={crossing ? 'rgba(120,200,120,0.08)' : 'rgba(120,170,255,0.08)'} stroke={crossing ? '#7fd38a' : '#7fb6ff'} strokeDasharray={crossing ? '5 4' : undefined} />;
  }

  function renderVertexHandles() {
    if (selectedIds.length !== 1) return null;
    const ent = project.entities.find(e => e.id === selectedIds[0]);
    if (!ent) return null;
    const layer = layersById.get(ent.layerId);
    if (!layer || layer.locked || layer.frozen) return null;
    const parts = rendererRef.current!.cache.get(ent.id)?.parts || entityWorldPoints(ent, project.meta.projectCrs);
    const handles: React.ReactNode[] = [];
    parts.forEach((part, pi) => part.forEach((pt, vi) => {
      const s = worldToScreen(pt);
      handles.push(<rect key={`vh-${pi}-${vi}`} x={s.x - 4} y={s.y - 4} width={8} height={8} fill="#111" stroke="#ffd36a" strokeWidth={1.2} />);
    }));
    return <g>{handles}</g>;
  }

  const selectedOne = selectedEntities.length === 1 ? selectedEntities[0] : null;
  const activeLayerName = activeLayer?.name || '-';
  const mouseWorld = hoverSnap?.pt || null;
  const { w: vpW, h: vpH } = screenSize();
  const cursorWorld = activeCmd?.cursorWorld || null;
  const pointerLabel = cursorWorld ? `${formatCoord(cursorWorld[0])}, ${formatCoord(cursorWorld[1])}` : '-';
  const hiddenCount = useMemo(() => { let n = 0; for (const e of project.entities) if (e.hidden) n++; return n; }, [project.entities]);

  function toggleSetting(key: keyof EditorProject['settings']) {
    const p = projectRef.current;
    const n = { ...p, settings: { ...p.settings, [key]: !(p.settings as any)[key] } };
    projectRef.current = n; setProject(n); scheduleSave();
  }
  const qsMatches = useMemo(() => quickSelectMatches(project, qsCriteria, selectedIds), [project, qsCriteria, selectedIds]);
  const qsKeys = useMemo(() => distinctPropertyKeys(project.entities), [project.entities]);
  const qsLayerColors = useMemo(() => Array.from(new Set(project.layers.map(l => l.color.toLowerCase()))).sort(), [project.layers]);
  const qsEntityColors = useMemo(() => {
    const set = new Set<string>();
    for (const e of project.entities) { const c = e.properties?.color; if (typeof c === 'string' && c.trim()) set.add(c.trim().toLowerCase()); }
    return Array.from(set).sort();
  }, [project.entities]);
  const qsSet = (patch: Partial<QuickSelectCriteria>) => setQsCriteria(c => ({ ...c, ...patch }));

  return (
    <div className="app">
      <div className="topbar">
        <div className="brand">ویرایشگر نقشه بازار تبریز <span className="brandSub">Standalone 2D CAD</span></div>
        <div className="menus">
          {[
            { id: 'file', label: 'File', items: [
              { label: 'پروژه جدید', onClick: newProject },
              { label: 'باز کردن پروژه...', onClick: openProjectFromDraft },
              { label: 'Import GeoJSON...', onClick: triggerImportGeoJson },
              { label: 'Import DXF...', onClick: triggerImportDxf },
              { label: 'ذخیره پیش‌نویس', onClick: saveDraftNow },
              { label: 'ذخیره نسخه...', onClick: openSaveVersion },
              { label: 'نسخه‌ها...', onClick: () => setModal({ type: 'versions' }) },
              { label: 'خروجی GeoJSON (کل پروژه)', onClick: doExportAll },
              { label: 'خروجی GeoJSON (لایه فعال)', onClick: doExportSelectedLayer },
              { label: 'خروجی GeoJSON (انتخاب)', onClick: doExportSelectedEntities },
              { label: 'خروجی ZIP', onClick: () => { void doExportZip(); } },
              { label: `Export Visible Only: ${visibleOnlyExport ? 'روشن' : 'خاموش (پیش‌فرض: شامل پنهان‌شده‌ها)'}`, onClick: () => setVisibleOnlyExport(v => !v) },
            ] },
            { id: 'edit', label: 'Edit', items: [
              { label: 'Undo (Ctrl+Z)', onClick: undo },
              { label: 'Redo (Ctrl+Y)', onClick: redo },
              { label: 'Delete', onClick: deleteSelected },
              { label: 'Duplicate', onClick: duplicateSelected },
              { label: 'Copy Properties', onClick: copyPropsFromFirst },
            ] },
            { id: 'view', label: 'View', items: [
              { label: 'Zoom Extents', onClick: fitAll },
              { label: 'Zoom Selection', onClick: zoomToSelection },
              { label: `Grid: ${project.settings.gridVisible ? 'روشن' : 'خاموش'}`, onClick: () => toggleSetting('gridVisible') },
            ] },
            { id: 'draw', label: 'Draw', items: [
              { label: 'Point', onClick: () => beginTool('point') },
              { label: 'Line (L)', onClick: () => beginTool('line') },
              { label: 'Polyline (P)', onClick: () => beginTool('polyline') },
              { label: 'Polygon', onClick: () => beginTool('polygon') },
              { label: 'Rectangle', onClick: () => beginTool('rect') },
              { label: 'Circle', onClick: () => beginTool('circle') },
            ] },
            { id: 'modify', label: 'Modify', items: [
              { label: 'ویرایش راس (عددی)', onClick: moveSelectedVertices },
              { label: 'Split Polygon (ترسیم برش)', onClick: splitSelectedPolygons },
              { label: 'Merge Polygons (گروه‌بندی)', onClick: mergeSelectedPolygons },
            ] },
            { id: 'tools', label: 'Tools', items: [
              { label: `Ortho: ${project.settings.ortho ? 'روشن' : 'خاموش'}`, onClick: () => toggleSetting('ortho') },
              { label: `Snap Vertex: ${project.settings.snapVertex ? 'روشن' : 'خاموش'}`, onClick: () => toggleSetting('snapVertex') },
              { label: `Snap Endpoint: ${project.settings.snapEndpoint ? 'روشن' : 'خاموش'}`, onClick: () => toggleSetting('snapEndpoint') },
              { label: `Snap Edge: ${project.settings.snapEdge ? 'روشن' : 'خاموش'}`, onClick: () => toggleSetting('snapEdge') },
              { label: `Snap Intersection: ${project.settings.snapIntersection ? 'روشن' : 'خاموش'}`, onClick: () => toggleSetting('snapIntersection') },
              { label: 'Quick Select (QS)...', onClick: quickSelect },
              { label: 'Hide Selected (HIDE)', onClick: () => hideSelectedEntities() },
              { label: 'Isolate Selected (ISOLATE)', onClick: () => hideSelectedEntities(true) },
              { label: 'Unhide All (UNHIDE)', onClick: showHiddenEntities },
              { label: 'End Isolation (END ISOLATION)', onClick: () => endIsolation() },
              { label: 'اعتبارسنجی هندسه', onClick: showValidation },
              { label: 'تنظیمات پروژه...', onClick: () => setModal({ type: 'projectSettings' }) },
            ] },
            { id: 'help', label: 'Help', items: [
              { label: 'راهنما / میانبرها', onClick: () => setModal({ type: 'help' }) },
              { label: 'درباره', onClick: () => setModal({ type: 'about' }) },
            ] },
          ].map(menu => (
            <div key={menu.id} className={`menu ${menuOpen === menu.id ? 'open' : ''}`}>
              <button className="menuBtn" aria-haspopup="menu" aria-expanded={menuOpen === menu.id} onClick={() => setMenuOpen(menuOpen === menu.id ? null : menu.id)}>{menu.label}</button>
              {menuOpen === menu.id && <div className="menuDrop" role="menu">{menu.items.map((it, idx) => <button key={idx} role="menuitem" className="menuItem" onClick={() => { setMenuOpen(null); it.onClick(); }}>{it.label}</button>)}</div>}
            </div>
          ))}
        </div>
        <div className="topActions">
          <button className="btn" onClick={undo} title="Undo (Ctrl+Z)" aria-label="Undo">Undo</button>
          <button className="btn" onClick={redo} title="Redo (Ctrl+Y)" aria-label="Redo">Redo</button>
          <button className="btn" onClick={saveDraftNow} title="ذخیره پیش‌نویس" aria-label="ذخیره پیش‌نویس">ذخیره</button>
        </div>
      </div>
      {menuOpen && <div className="menuBackdrop" onClick={() => setMenuOpen(null)} />}

      <div className="toolbar">
        <div className="toolGroup">
          <button className={`toolBtn ${tool === 'select' ? 'active' : ''}`} onClick={() => beginTool('select')} title="انتخاب (V)" aria-label="انتخاب">Select</button>
          <button className={`toolBtn ${tool === 'pan' ? 'active' : ''}`} onClick={() => beginTool('pan')} title="جابجایی (M / دکمه وسط ماوس)" aria-label="جابجایی">Pan</button>
          <button className="toolBtn" onClick={fitAll} title="نمایش همه (Zoom Extents)" aria-label="Zoom Extents">Zoom Extents</button>
          <button className="toolBtn" onClick={zoomToSelection} title="زوم روی انتخاب" aria-label="Zoom Selection">Zoom Sel</button>
        </div>
        <div className="toolGroup">
          <button className={`toolBtn ${tool === 'point' ? 'active' : ''}`} onClick={() => beginTool('point')} title="نقطه" aria-label="نقطه">Point</button>
          <button className={`toolBtn ${tool === 'line' ? 'active' : ''}`} onClick={() => beginTool('line')} title="خط (L)" aria-label="خط">Line</button>
          <button className={`toolBtn ${tool === 'polyline' ? 'active' : ''}`} onClick={() => beginTool('polyline')} title="پلی‌لاین (P)" aria-label="پلی‌لاین">Polyline</button>
          <button className={`toolBtn ${tool === 'polygon' ? 'active' : ''}`} onClick={() => beginTool('polygon')} title="پلیگون" aria-label="پلیگون">Polygon</button>
          <button className={`toolBtn ${tool === 'rect' ? 'active' : ''}`} onClick={() => beginTool('rect')} title="مستطیل" aria-label="مستطیل">Rect</button>
          <button className={`toolBtn ${tool === 'circle' ? 'active' : ''}`} onClick={() => beginTool('circle')} title="دایره" aria-label="دایره">Circle</button>
        </div>
        <div className="toolGroup">
          <button className="toolBtn" onClick={duplicateSelected} title="کپی" aria-label="کپی">Copy</button>
          <button className="toolBtn" onClick={deleteSelected} title="حذف (Delete)" aria-label="حذف">Delete</button>
          <button className="toolBtn" onClick={moveSelectedVertices} title="ویرایش عددی راس" aria-label="ویرایش عددی راس">Edit Vertex</button>
          <button className="toolBtn" onClick={splitSelectedPolygons} title="تقسیم پلیگون با برش، بر اساس پلیگون رسم‌شده" aria-label="تقسیم پلیگون">Split</button>
          <button className="toolBtn" onClick={mergeSelectedPolygons} title="ادغام پلیگون‌ها (گروه‌بندی MultiPolygon)" aria-label="ادغام پلیگون">Merge</button>
        </div>
        <div className="toolGroup">
          <label className="toggle"><input type="checkbox" checked={project.settings.ortho} onChange={() => toggleSetting('ortho')} /> Ortho</label>
          <label className="toggle"><input type="checkbox" checked={project.settings.snapVertex} onChange={() => toggleSetting('snapVertex')} /> Snap V</label>
          <label className="toggle"><input type="checkbox" checked={project.settings.snapEndpoint} onChange={() => toggleSetting('snapEndpoint')} /> Snap End</label>
          <label className="toggle"><input type="checkbox" checked={project.settings.snapEdge} onChange={() => toggleSetting('snapEdge')} /> Snap Edge</label>
          <label className="toggle"><input type="checkbox" checked={project.settings.snapIntersection} onChange={() => toggleSetting('snapIntersection')} /> Snap Int</label>
        </div>
        <div className="toolGroup">
          <button className="toolBtn" onClick={quickSelect} title="Quick Select (QS)" aria-label="Quick Select">Quick Select</button>
          <button className="toolBtn" onClick={startShopFromPoint} title="انتخاب نقطه همکف و رسم مرز مغازه">مغازه از نقطه</button>
          <button className="toolBtn" onClick={() => hideSelectedEntities()} title="مخفی کردن انتخاب (HIDE)" aria-label="Hide Selected">Hide</button>
          <button className="toolBtn" onClick={() => hideSelectedEntities(true)} title="ایزولیشن انتخاب (ISOLATE)" aria-label="Isolate Selected">Isolate</button>
          <button className="toolBtn" onClick={showHiddenEntities} title="نمایش همه عارضه‌ها (UNHIDE)" aria-label="Unhide All">Unhide</button>
          {isolation && <button className="toolBtn accentBtn" onClick={() => endIsolation()} title="پایان ایزولیشن و بازیابی وضعیت قبلی" aria-label="End Isolation">End Isolation</button>}
        </div>
      </div>

      <div className="main">
        <aside className="leftPanel">
          <div className="panelHeader">
            <div className="panelTitle">لایه‌ها</div>
            <div className="panelActions">
              <button className="miniBtn" onClick={addLayer} aria-label="افزودن لایه" title="افزودن لایه">+</button>
            </div>
          </div>
          <div className="layerList">
            {project.layers.filter(l => !l.parentId).map(layer => (
              <div key={layer.id} className="layerGroup">
                <LayerRow layer={layer} active={project.activeLayerId === layer.id} onActivate={() => { commit(d => { d.activeLayerId = layer.id; }, `لایه فعال: ${layer.name}`); }} onRename={() => renameLayer(layer.id)} onDelete={() => deleteLayer(layer.id)} onToggle={(patch) => setLayerProp(layer.id, patch)} />
                {project.layers.filter(c => c.parentId === layer.id).map(child => (
                  <div key={child.id} className="layerChild">
                    <LayerRow layer={child} active={project.activeLayerId === child.id} onActivate={() => { commit(d => { d.activeLayerId = child.id; }, `لایه فعال: ${child.name}`); }} onRename={() => renameLayer(child.id)} onDelete={() => deleteLayer(child.id)} onToggle={(patch) => setLayerProp(child.id, patch)} />
                  </div>
                ))}
              </div>
            ))}
          </div>
          <div className="panelFooter">
            <div className="muted">لایه فعال: <strong>{activeLayerName}</strong></div>
            <div className="muted small">نکته: لایه قفل/فریز/غیرفعال برای انتخاب در نظر گرفته نمی‌شود.</div>
            <div className="muted small">انتخاب: کشیدن از چپ به راست = Window (کاملاً داخل)، از راست به چپ = Crossing (برخورد).</div>
          </div>
        </aside>

        <section className="viewportWrap">
          <div className="viewportTop">
            <div className="viewportTitle">Viewport</div>
            <div className="viewportMeta">
              <span>CRS: {project.meta.projectCrs}</span>
              <span>Zoom: {view.zoom.toFixed(3)}</span>
              <span>Cursor: {pointerLabel}</span>
              {project.settings.ortho && <span className="badge">ORTHO</span>}
              {hoverSnap?.label && <span className="badge">SNAP: {hoverSnap.label}</span>}
              {dragSel && <span className="badge">{dragSel.mode === 'window' ? 'Window' : 'Crossing'}</span>}
              {hiddenCount > 0 && <span className="badge warn">{hiddenCount} مخفی</span>}
              {isolation && <span className="badge warn">ISOLATED</span>}
              <span className={`badge saveBadge ${saveState}`}>{saveState === 'saved' ? 'ذخیره‌شده' : saveState === 'saving' ? 'در حال ذخیره...' : saveState === 'unsaved' ? 'ذخیره نشده' : 'خطای ذخیره'}</span>
            </div>
          </div>
          <div
            className={`viewport ${tool === 'pan' || panning ? 'panning' : ''}`}
            ref={viewportRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={() => { if (panning) setPanning(null); }}
            onDoubleClick={onDoubleClick}
            onWheel={handleWheel}
            tabIndex={0}
            aria-label="نمای نقشه"
          >
            <canvas className="viewportCanvas" ref={canvasRef} aria-hidden="true" />
            <svg className="viewportSvg" width={vpW} height={vpH} viewBox={`0 0 ${vpW} ${vpH}`}>
              {renderVertexHandles()}
              {renderActiveCommand()}
              {renderSelectionBox()}
              {hoverSnap && (() => { const s = worldToScreen(hoverSnap.pt); return <g><circle cx={s.x} cy={s.y} r={6} fill="none" stroke="#9fe0ff" strokeWidth={1.2} /><line x1={s.x - 8} y1={s.y} x2={s.x + 8} y2={s.y} stroke="#9fe0ff" strokeWidth={1} /><line x1={s.x} y1={s.y - 8} x2={s.x} y2={s.y + 8} stroke="#9fe0ff" strokeWidth={1} /></g>; })()}
            </svg>
            <div className="viewportHint">
              {tool === 'select' && 'انتخاب: کلیک / کشیدن پنجره. Shift برای افزودن/حذف. drag روی راس برای ویرایش.'}
              {tool === 'pan' && 'جابجایی: drag کنید (یا دکمه وسط ماوس).'}
              {tool === 'line' && 'خط: کلیک برای نقاط، Enter/Space برای پایان، Esc برای لغو.'}
              {tool === 'polyline' && 'پلی‌لاین: کلیک برای نقاط، دوبار کلیک یا Enter برای پایان.'}
              {tool === 'polygon' && 'پلیگون: کلیک برای رئوس، دوبار کلیک یا Enter برای پایان.'}
              {tool === 'point' && 'نقطه: کلیک برای درج.'}
              {tool === 'rect' && 'مستطیل: دو نقطه گوشه.'}
              {tool === 'circle' && 'دایره: مرکز سپس شعاع.'}
              {tool === 'cutter' && 'برش پلیگون: حداقل ۳ نقطه ترسیم کنید، Enter/Space یا دوبار کلیک برای اجرا، Esc لغو.'}
              {activeCmd?.name === 'cutter' && <span className="badge">CUTTER: {activeCmd.points.length} نقطه</span>}
            </div>
          </div>
        </section>

        <aside className="rightPanel">
          <div className="panelHeader"><div className="panelTitle">Properties</div></div>
          <div className="propsBody">
            <div className="propRow"><label>نام پروژه</label><input value={project.meta.name} onChange={e => { const name = e.target.value; const n = { ...projectRef.current, meta: { ...projectRef.current.meta, name, updatedAt: nowIso() } }; projectRef.current = n; setProject(n); scheduleSave(); }} onBlur={() => { upsertProjectIndex({ id: projectRef.current.meta.id, name: projectRef.current.meta.name, updatedAt: projectRef.current.meta.updatedAt }); }} /></div>
            <div className="propRow"><label>CRS پروژه</label><input value={project.meta.projectCrs} onChange={e => { const v = e.target.value; const n = { ...projectRef.current, meta: { ...projectRef.current.meta, projectCrs: v, updatedAt: nowIso() } }; projectRef.current = n; setProject(n); scheduleSave(); }} /></div>
            <div className="divider" />
            {!selectedOne && selectedEntities.length === 0 && <div className="muted">موردی انتخاب نشده است.</div>}
            {selectedEntities.length > 1 && <div className="muted">{selectedEntities.length} مورد انتخاب شده است.</div>}
            {selectedOne && (
              <>
                <div className="propRow"><label>ID</label><input value={selectedOne.sourceId || selectedOne.id} readOnly /></div>
                <div className="propRow"><label>نوع</label><input value={selectedOne.kind} readOnly /></div>
                <div className="propRow"><label>لایه</label><input value={layersById.get(selectedOne.layerId)?.name || selectedOne.layerId} readOnly /></div>
                <div className="propRow"><label>نام</label><input value={String(selectedOne.properties?.name ?? '')} onChange={e => updateEntityName(selectedOne.id, e.target.value)} /></div>
                <div className="propRow"><label>source_id</label><input value={selectedOne.sourceId || ''} readOnly /></div>
                <div className="propRow"><label>source_file</label><input value={selectedOne.sourceFile || ''} readOnly /></div>
                <div className="divider" />
                <div className="sectionTitle">ویژگی‌ها</div>
                <div className="propList">
                  {Object.entries(selectedOne.properties || {}).map(([k, v]) => (
                    <div className="propRow" key={k}>
                      <label>{k}</label>
                      <input value={typeof v === 'object' ? JSON.stringify(v) : String(v ?? '')} onChange={e => updateEntityProp(selectedOne.id, k, e.target.value)} />
                    </div>
                  ))}
                  {Object.keys(selectedOne.properties || {}).length === 0 && <div className="muted small">ویژگی‌ای ندارد.</div>}
                </div>
                <button className="btn smallBtn" onClick={() => { const key = prompt('نام ویژگی جدید:'); if (!key) return; updateEntityProp(selectedOne.id, key, ''); }}>+ افزودن ویژگی</button>
                <div className="divider" />
                <div className="sectionTitle">ویرایش هندسه</div>
                <button className="btn smallBtn" onClick={moveSelectedVertices}>ویرایش عددی راس...</button>
                <div className="muted small">برای ویرایش تعاملی: ابزار Select را فعال کنید و راس را بکشید.</div>
              </>
            )}
          </div>
        </aside>
      </div>

      <div className="bottomPanel">
        <div className="cmdTabs">
          <button className={`cmdTab ${cmdTab === 'commands' ? 'active' : ''}`} onClick={() => setCmdTab('commands')}>Command</button>
          <button className={`cmdTab ${cmdTab === 'history' ? 'active' : ''}`} onClick={() => setCmdTab('history')}>History</button>
          <button className={`cmdTab ${cmdTab === 'active' ? 'active' : ''}`} onClick={() => setCmdTab('active')}>Active</button>
        </div>
        <div className="cmdBody">
          <div className="cmdLog" aria-live="polite">
            {cmdTab === 'commands' && cmdLog.slice(-120).map((l, i) => <div key={i} className={`cmdLine ${l.kind || ''}`}>{l.text}</div>)}
            {cmdTab === 'history' && opLog.slice(0, 120).map((l, i) => <div key={i} className="cmdLine"><span className="muted">{l.at}</span> {l.label}</div>)}
            {cmdTab === 'active' && <div className="cmdLine">ابزار: {tool} | دستور فعال: {activeCmd?.name || '-'} | نقاط: {activeCmd?.points.length || 0} | Ortho: {project.settings.ortho ? 'ON' : 'OFF'}</div>}
          </div>
          <div className="cmdInputRow">
            <span className="cmdPrompt">Command:</span>
            <div className="cmdInputWrap">
              <input ref={cmdInputRef} className="cmdInput" value={cmdText}
                onChange={e => { setCmdText(e.target.value); setCmdPick(-1); }}
                onFocus={() => setCmdFocus(true)} onBlur={() => setTimeout(() => setCmdFocus(false), 120)}
                onKeyDown={e => {
                  if (e.key === 'ArrowDown' && cmdSuggestions.length) { e.preventDefault(); setCmdPick(i => (i + 1) % cmdSuggestions.length); return; }
                  if (e.key === 'ArrowUp' && cmdSuggestions.length) { e.preventDefault(); setCmdPick(i => i <= 0 ? cmdSuggestions.length - 1 : i - 1); return; }
                  if (e.key === 'Tab' && cmdSuggestions.length) { e.preventDefault(); setCmdText(cmdSuggestions[Math.max(0, cmdPick)]); setCmdPick(-1); return; }
                  if (e.key === 'Enter') { e.preventDefault(); const name = cmdPick >= 0 ? cmdSuggestions[cmdPick] : cmdText; runCommand(name); setCmdPick(-1); return; }
                  if (e.key === 'Escape') { setCmdPick(-1); }
                }}
                placeholder="مثال: LINE, POLYLINE, ZOOM EXTENTS, UNDO..." aria-label="خط فرمان" aria-autocomplete="list" aria-expanded={cmdFocus && cmdSuggestions.length > 0} aria-controls="cmd-suggest" />
              {cmdFocus && cmdSuggestions.length > 0 && (
                <div className="cmdSuggest" id="cmd-suggest" role="listbox" aria-label="پیشنهاد دستورات">
                  {cmdSuggestions.map((name, i) => (
                    <button key={name} type="button" role="option" aria-selected={i === cmdPick} className={`cmdSuggestItem ${i === cmdPick ? 'active' : ''}`}
                      onMouseDown={e => { e.preventDefault(); setCmdText(name); setCmdPick(-1); cmdInputRef.current?.focus(); }}>
                      {name}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button className="btn smallBtn" onClick={() => runCommand(cmdText)}>اجرا</button>
          </div>
          <div className="cmdHints muted small">
            میانبرها: V انتخاب، L خط، P پلی‌لاین، M جابجایی، G گرید، Ctrl+Z Undo، Ctrl+Y Redo، Delete حذف، Enter/Space پایان، Esc لغو. دستورات: LINE, POLYLINE, POLYGON, RECT, CIRCLE, QSELECT (QS), HIDE, ISOLATE, UNHIDE, END ISOLATION, ZOOM EXTENTS, UNDO, REDO, DELETE, EXPORT, SAVE
          </div>
        </div>
      </div>

      <div className="statusBar">
        <span>حالت: {statusMsg}</span>
        <span>ابزار: {tool}</span>
        <span>لایه فعال: {activeLayerName}</span>
        <span>انتخاب: {selectedIds.length}</span>
        <span>Snap: {[project.settings.snapVertex ? 'Vertex' : null, project.settings.snapEndpoint ? 'Endpoint' : null, project.settings.snapEdge ? 'Edge' : null, project.settings.snapIntersection ? 'Intersection' : null].filter(Boolean).join(', ') || 'Off'}</span>
        <span>Ortho: {project.settings.ortho ? 'On' : 'Off'}</span>
        <span>CRS: {project.meta.projectCrs}</span>
        <span>مخفی: {hiddenCount}</span>
        <span>ذخیره: {saveState === 'saved' ? 'OK' : saveState}</span>
        <span>تاریخچه: {history.past.length}/{history.future.length}</span>
      </div>

      <input ref={importInputRef} type="file" accept=".geojson,.json,application/geo+json,application/json" style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; if (f) void handleImportFile(f, 'geojson'); }} />
      <input ref={dxfInputRef} type="file" accept=".dxf" style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; if (f) void handleImportFile(f, 'dxf'); }} />

      {importProgress && (
        <div className="modalOverlay" role="dialog" aria-modal="true" aria-label="در حال واردسازی فایل">
          <div className="modal" style={{ maxWidth: 460 }}>
            <div className="modalHeader"><div className="modalTitle">واردسازی فایل ({importProgress.phase})</div></div>
            <div className="modalBody">
              <div className="progressBar"><div className="progressFill" style={{ width: `${Math.min(100, Math.round((importProgress.done / Math.max(1, importProgress.total)) * 100))}%` }} /></div>
              <div className="muted small" style={{ marginTop: 8 }}>{importProgress.done.toLocaleString('fa-IR')} / {importProgress.total.toLocaleString('fa-IR')} — {importProgress.entityCount.toLocaleString('fa-IR')} موجودیت، {importProgress.skipped.toLocaleString('fa-IR')} رد شده</div>
              <div className="rowActions" style={{ marginTop: 14 }}><button className="btn" onClick={cancelImport}>لغو (بدون تغییر در پروژه)</button></div>
            </div>
          </div>
        </div>
      )}

      {modal?.type === 'quickSelect' && (
        <Modal title="Quick Select — فیلتر انتخاب" onClose={() => setModal(null)}>
          <div className="qsGrid">
            <div className="propRow"><label>نوع عارضه</label><select aria-label="نوع عارضه" value={qsCriteria.entityType} onChange={e => qsSet({ entityType: e.target.value as QuickSelectCriteria['entityType'] })}>
              <option value="all">همه (All)</option><option value="Point">Point</option><option value="LineString">LineString</option><option value="Polygon">Polygon</option><option value="MultiPolygon">MultiPolygon</option>
            </select></div>
            <div className="propRow"><label>لایه</label><select aria-label="لایه" value={qsCriteria.layerId} onChange={e => qsSet({ layerId: e.target.value })}>
              <option value="all">همه لایه‌ها</option>{project.layers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select></div>
            <div className="propRow"><label>محدوده لایه</label><select aria-label="محدوده لایه" value={qsCriteria.layerScope} onChange={e => qsSet({ layerScope: e.target.value as 'visible' | 'all' })}>
              <option value="visible">فقط لایه‌های قابل‌مشاهده</option><option value="all">همه لایه‌ها (حتی مخفی)</option>
            </select></div>
            <div className="propRow"><label>محدوده موجودیت</label><select aria-label="محدوده موجودیت" value={qsCriteria.scope} onChange={e => qsSet({ scope: e.target.value as 'all' | 'selection' })}>
              <option value="all">کل پروژه</option><option value="selection">انتخاب فعلی</option>
            </select></div>
            <div className="propRow"><label>رنگ</label><select aria-label="منبع رنگ" value={qsCriteria.colorMode} onChange={e => qsSet({ colorMode: e.target.value as QuickSelectCriteria['colorMode'], color: '' })}>
              <option value="any">هر رنگی</option><option value="layer">رنگ لایه (ByLayer)</option><option value="entity">رنگ عارضه (properties.color)</option>
            </select></div>
            {qsCriteria.colorMode !== 'any' && <div className="propRow"><label>مقدار رنگ</label><select aria-label="مقدار رنگ" value={qsCriteria.color} onChange={e => qsSet({ color: e.target.value })}>
              <option value="">انتخاب رنگ...</option>
              {(qsCriteria.colorMode === 'layer' ? qsLayerColors : qsEntityColors).map(c => <option key={c} value={c}>{c}</option>)}
            </select></div>}
            <div className="propRow"><label>کلید ویژگی</label><input aria-label="کلید ویژگی" list="qs-keys" value={qsCriteria.propertyKey} placeholder="خالی = بدون فیلتر ویژگی" onChange={e => qsSet({ propertyKey: e.target.value })} />
              <datalist id="qs-keys">{qsKeys.map(k => <option key={k} value={k} />)}</datalist></div>
            <div className="propRow"><label>عملگر / مقدار</label><div className="qsInline">
              <select aria-label="عملگر ویژگی" value={qsCriteria.propertyOperator} onChange={e => qsSet({ propertyOperator: e.target.value as QuickSelectCriteria['propertyOperator'] })}>
                <option value="contains">شامل</option><option value="=">برابر (=)</option><option value="!=">مخالف (!=)</option><option value=">">بزرگتر (&gt;)</option><option value="<">کوچکتر (&lt;)</option>
              </select>
              <input aria-label="مقدار ویژگی" value={qsCriteria.propertyValue} placeholder="مقدار" onChange={e => qsSet({ propertyValue: e.target.value })} />
            </div></div>
            <label className="toggle qsCheck"><input type="checkbox" checked={qsCriteria.includeHidden} onChange={e => qsSet({ includeHidden: e.target.checked })} /> شامل عارضه‌های مخفی</label>
          </div>
          <div className="qsMatchCount" aria-live="polite">تطابق: <strong>{qsMatches.length.toLocaleString('fa-IR')}</strong> مورد | انتخاب فعلی: {selectedIds.length.toLocaleString('fa-IR')} مورد</div>
          <div className="rowActions">
            <button className="btn" onClick={() => applyQuick('replace')}>Replace (جایگزین)</button>
            <button className="btn" onClick={() => applyQuick('add')}>Add (افزودن)</button>
            <button className="btn" onClick={() => applyQuick('remove')}>Remove (حذف از انتخاب)</button>
            <button className="btn" onClick={() => setModal(null)}>لغو</button>
          </div>
        </Modal>
      )}

      {modal?.type === 'importReport' && (
        <Modal title="گزارش ورود فایل" onClose={() => setModal(null)}>
          <div className="report">
            <div><strong>فایل:</strong> {modal.report.filename}</div>
            <div><strong>تعداد موجودیت واردشده:</strong> {modal.report.entityCount}</div>
            <div><strong>نوع‌ها:</strong> {Object.entries(modal.report.byType).map(([k, v]) => `${k}: ${v}`).join(' | ') || '-'}</div>
            <div><strong>لایه‌ها:</strong> {modal.report.layers.join(', ') || '-'}</div>
            <div><strong>رد شده:</strong> {modal.report.skipped}</div>
            <div><strong>CRS مبدا:</strong> {modal.report.sourceCrs}</div>
            <div><strong>تفسیر مختصات:</strong> {modal.report.coordinateInterpretation}</div>
            {modal.report.errors?.length > 0 && <div className="reportErrors"><strong>هشدار/خطا:</strong><ul>{modal.report.errors.slice(0, 50).map((e: string, i: number) => <li key={i}>{e}</li>)}</ul></div>}
          </div>
        </Modal>
      )}

      {modal?.type === 'validation' && (
        <Modal title={modal.errors?.length ? 'اعتبارسنجی هندسه: خطاها' : 'اعتبارسنجی هندسه'} onClose={() => setModal(null)}>
          {modal.errors?.length ? (
            <div className="report">
              <div><strong>{modal.errors.length} مورد نامعتبر یافت شد. خروجی تا اصلاح این موارد متوقف می‌شود.</strong></div>
              <div className="reportErrors"><ul>{modal.errors.slice(0, 50).map((e: string, i: number) => <li key={i}>{e}</li>)}</ul></div>
            </div>
          ) : <p>همه موجودیت‌های پروژه از نظر مختصات، بسته‌بودن حلقه، مساحت و خودبرخورد معتبرند.</p>}
        </Modal>
      )}

      {modal?.type === 'versions' && (
        <Modal title="نسخه‌های ذخیره‌شده" onClose={() => setModal(null)}>
          <div className="list">
            {versions.length === 0 && <div className="muted">نسخه‌ای ذخیره نشده است.</div>}
            {versions.map(v => (
              <div key={v.id} className="listRow">
                <div>
                  <div><strong>{v.name}</strong></div>
                  <div className="muted small">{new Date(v.savedAt).toLocaleString('fa-IR')} {v.description ? `— ${v.description}` : ''}</div>
                </div>
                <div className="rowActions">
                  <button className="btn smallBtn" onClick={() => { if (!confirm('این نسخه بازیابی شود؟ وضعیت فعلی جایگزین می‌شود.')) return; const restored = { ...v.project, meta: { ...v.project.meta, updatedAt: nowIso() } }; projectRef.current = restored; setProject(restored); setSelectedIds([]); resetHistoryState(); setIsolation(null); scheduleSave(true); setModal(null); log(`نسخه «${v.name}» بازیابی شد.`, 'ok'); setTimeout(() => fitAll(), 50); }}>بازیابی</button>
                </div>
              </div>
            ))}
          </div>
        </Modal>
      )}

      {modal?.type === 'openProject' && (
        <Modal title="باز کردن پروژه" onClose={() => setModal(null)}>
          <div className="list">
            {(modal.list || []).length === 0 && <div className="muted">پروژه ذخیره‌شده‌ای پیدا نشد.</div>}
            {(modal.list || []).map((p: any) => (
              <div key={p.id} className="listRow">
                <div>
                  <div><strong>{p.name}</strong></div>
                  <div className="muted small">{p.id} — {p.updatedAt ? new Date(p.updatedAt).toLocaleString('fa-IR') : ''}</div>
                </div>
                <div className="rowActions">
                  <button className="btn smallBtn" onClick={() => loadProjectById(p.id)}>باز کردن</button>
                </div>
              </div>
            ))}
          </div>
        </Modal>
      )}

      {modal?.type === 'projectSettings' && (
        <Modal title="تنظیمات پروژه" onClose={() => setModal(null)}>
          <div className="propRow"><label>نام پروژه</label><input value={project.meta.name} onChange={e => { const name = e.target.value; const n = { ...projectRef.current, meta: { ...projectRef.current.meta, name } }; projectRef.current = n; setProject(n); }} /></div>
          <div className="propRow"><label>CRS پروژه</label><input value={project.meta.projectCrs} onChange={e => { const v = e.target.value; const n = { ...projectRef.current, meta: { ...projectRef.current.meta, projectCrs: v } }; projectRef.current = n; setProject(n); }} /></div>
          <p className="muted small">CRS روی واردسازی/نمایش مختصات متریک اثر می‌گذارد. برای داده‌های UTM تبریز معمولاً EPSG:32638 مناسب است. LOCAL برای مختصات محلی.</p>
          <div className="rowActions"><button className="btn" onClick={() => { upsertProjectIndex({ id: projectRef.current.meta.id, name: projectRef.current.meta.name, updatedAt: projectRef.current.meta.updatedAt }); scheduleSave(true); setModal(null); }}>ذخیره</button></div>
        </Modal>
      )}

      {modal?.type === 'help' && (
        <Modal title="راهنما" onClose={() => setModal(null)}>
          <div className="helpText">
            <p><strong>هدف:</strong> این ابزار ویرایشگر مستقل نقشه 2D برای پروژه بازار تبریز است و به سامانه برداشت متصل نمی‌شود.</p>
            <p><strong>میانبرها:</strong> V انتخاب، L خط، P پلی‌لاین، M جابجایی، G گرید، Ctrl+Z Undo، Ctrl+Y Redo، Delete حذف، Enter/Space پایان رسم، Esc لغو.</p>
            <p><strong>Import:</strong> GeoJSON/JSON (FeatureCollection، Feature، Geometry، آرایه Featureها) و DXF (LINE/LWPOLYLINE/POLYLINE/CIRCLE/ARC).</p>
            <p><strong>ذخیره:</strong> پیش‌نویس محلی (autosave) جدا از «ذخیره نسخه» است.</p>
            <p><strong>ویرایش هندسه:</strong> تقسیم پلیگون با ترسیم پلیگون برش (Cutter) و ادغام با عملیات union هندسی انجام می‌شود. اگر پلیگون‌ها جدا باشند نتیجه MultiPolygon خواهد بود.</p>
            <p><strong>Quick Select (QS):</strong> فیلتر بر اساس نوع، لایه، رنگ ByLayer/عارضه، کلید/مقدار ویژگی و محدوده انتخاب یا کل پروژه، با عملیات Replace/Add/Remove و شمارش زنده تطابق.</p>
            <p><strong>Hide / Isolate:</strong> مخفی‌سازی و ایزولیشن در Undo/Redo برگشت‌پذیرند. به‌طور پیش‌فرض موجودیت‌های مخفی در خروجی‌ها حفظ می‌شوند؛ گزینه «Export Visible Only» در منوی File برای حذف آن‌ها از خروجی است.</p>
            <p><strong>متن/UTF-8:</strong> رابط فارسی با نمایش صحیح و بدون تحریف کاراکترها است.</p>
            <p><strong>محدودیت‌ها:</strong> خروجی DXF و فرمت DWG پشتیبانی نمی‌شوند؛ خروجی‌ها GeoJSON و ZIP هستند. واردسازی GeoJSON در Worker پس‌زمینه و لغوپذیر است و پیش‌نویس‌های بزرگ در IndexedDB ذخیره می‌شوند.</p>
          </div>
        </Modal>
      )}

      {modal?.type === 'about' && (
        <Modal title="درباره" onClose={() => setModal(null)}>
          <div className="helpText">
            <p>ویرایشگر مستقل نقشه بازار تبریز (Standalone 2D CAD MVP)</p>
            <p className="muted">داده‌ها به‌صورت محلی در مرورگر ذخیره می‌شوند. هیچ داده‌ای به سامانه برداشت ارسال نمی‌شود.</p>
          </div>
        </Modal>
      )}

      {modal?.type === 'splitInfo' && (
        <Modal title="تقسیم انجام شد" onClose={() => setModal(null)}>
          <p>پلیگون با پلیگون برش به {modal.count} قطعه تقسیم شد و هر قطعه شناسه ویرایشگر جدیدی گرفت.</p>
        </Modal>
      )}
      {modal?.type === 'mergeInfo' && (
        <Modal title="ادغام انجام شد" onClose={() => setModal(null)}>
          <p>{modal.sources?.length || 0} پلیگون ادغام شدند. تعداد قطعه نتیجه: {modal.unionedParts || 1}.</p>
          {(modal.unionedParts || 1) > 1 && <p className="muted small">نتیجه چندقطعه‌ای (MultiPolygon) است؛ ممکن است پلیگون‌ها جدا از هم بوده باشند.</p>}
        </Modal>
      )}
    </div>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    const focusables = () => Array.from(dialog?.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])') || []).filter(el => !el.hasAttribute('disabled'));
    focusables()[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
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

function LayerRow({ layer, active, onActivate, onRename, onDelete, onToggle }: { layer: Layer; active: boolean; onActivate: () => void; onRename: () => void; onDelete: () => void; onToggle: (patch: Partial<Layer>) => void }) {
  return (
    <div className={`layerRow ${active ? 'active' : ''}`}>
      <button className="layerName" onClick={onActivate} title="فعال کردن لایه">{layer.name}</button>
      <div className="layerMeta" style={{ color: layer.color }}>■</div>
      <input type="color" value={layer.color} aria-label={`رنگ لایه ${layer.name}`} title="رنگ لایه" onClick={e=>e.stopPropagation()} onChange={e=>onToggle({color:e.target.value})} style={{width:22,height:22,padding:1,border:0,background:'transparent',cursor:'pointer'}} />
      <button className={`iconBtn ${layer.visible ? '' : 'off'}`} onClick={() => onToggle({ visible: !layer.visible })} aria-label={layer.visible ? 'مخفی کردن لایه' : 'نمایش لایه'} title={layer.visible ? 'مخفی کردن' : 'نمایش'}>{layer.visible ? '👁' : '🚫'}</button>
      <button className={`iconBtn ${layer.frozen ? 'off' : ''}`} onClick={() => onToggle({ frozen: !layer.frozen })} aria-label={layer.frozen ? 'رفع فریز لایه' : 'فریز لایه'} title={layer.frozen ? 'رفع فریز' : 'فریز'}>❄</button>
      <button className={`iconBtn ${layer.locked ? 'off' : ''}`} onClick={() => onToggle({ locked: !layer.locked })} aria-label={layer.locked ? 'باز کردن قفل لایه' : 'قفل کردن لایه'} title={layer.locked ? 'باز کردن قفل' : 'قفل'}>🔒</button>
      <button className={`iconBtn ${layer.selectable ? '' : 'off'}`} onClick={() => onToggle({ selectable: !layer.selectable })} aria-label={layer.selectable ? 'غیرفعال کردن انتخاب لایه' : 'فعال کردن انتخاب لایه'} title={layer.selectable ? 'قابل انتخاب' : 'غیرقابل انتخاب'}>⌖</button>
      <button className="iconBtn" onClick={onRename} aria-label="تغییر نام لایه" title="تغییر نام">✎</button>
      <button className="iconBtn danger" onClick={onDelete} aria-label="حذف لایه" title="حذف">🗑</button>
    </div>
  );
}
