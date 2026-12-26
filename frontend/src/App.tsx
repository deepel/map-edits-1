import React, { useEffect, useMemo, useRef, useState } from 'react';
import './styles.css';
import type { CommandState, EditorEntity, EditorProject, GeometryKind, Layer, WorldPt } from './types';
import { closeRing, entityWorldPoints, nowIso, pickColor, polygonAreaWorld, projectToWorld, uid, worldToLonLat } from './lib/geo';
import polygonClipping from 'polygon-clipping';
import { downloadBlob, exportProjectAsGeoJson, exportProjectAsZip, importDxfText, validateEditorEntity, validateProjectGeometry, type ImportReport } from './lib/io';
import { hasCorruptDraft, listVersionsAsync, loadDraft, loadDraftAsync, loadProjectsIndex, saveDraftAsync, saveVersionAsync, upsertProjectIndex, type SavedVersion } from './lib/storage';
import { draftProject, editEntities, editLayers, patchEntity, patchLayer, pushHistory, type HistoryState } from './lib/history';
import { moveVertex, flatVertexAddress } from './lib/vertexEdit';

import { TopBar } from './components/TopBar';
import { Ribbon } from './components/Ribbon';
import { Workspace } from './components/Workspace';
import { ActionDialog, type DialogRequest, type DialogField } from './components/ActionDialog';
import { LayersPanel } from './components/LayersPanel';
import { EditorDialogs } from './components/EditorDialogs';
import { CommandPanel } from './components/CommandPanel';
import { Viewport } from './components/Viewport';
import { QuickSelectDialog } from './components/QuickSelectDialog';
import { PropertiesPanel } from './components/PropertiesPanel';
import type { Tool } from './editorTypes';
import { commands, commandSuggestions, executeCommand, resolveCommand, shortcutCommand, type CommandContext } from './commands/registry';
import { promptKeyword } from './commands/prompt';
import { parseCoordinate } from './commands/coordinates';
import { applyOrtho } from './lib/ortho';
import { useEditorKeyboard } from './hooks/useEditorKeyboard';
import { entityHitFast, layerFlags, selectedBoxIds, snapPointFast, worldBBoxOfIds } from './lib/spatial';
import { applyQuickSelection, defaultQuickSelectCriteria, distinctPropertyKeys, quickSelectMatches, type QsAction, type QuickSelectCriteria } from './lib/quickSelect';
import { ViewportRenderer, type ViewState } from './lib/viewportRenderer';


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


function dist(a: WorldPt, b: WorldPt) { const dx=a[0]-b[0], dy=a[1]-b[1]; return Math.hypot(dx,dy); }
function formatCoord(n:number){ return Math.abs(n)>=1000 ? n.toFixed(2) : n.toFixed(5); }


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
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const [shopPointId, setShopPointId] = useState<string | null>(null);
  const [hoverSnap, setHoverSnap] = useState<{pt:WorldPt;label?:string}|null>(null);
  const [cmdText, setCmdText] = useState('');
  const [cmdFocus, setCmdFocus] = useState(false);
  const [cmdPick, setCmdPick] = useState(-1);
  const [cmdLog, setCmdLog] = useState<Array<{text:string;kind?:'err'|'ok'|'info'}>>([{text:'آماده. برای راهنما Help را ببینید یا دستور تایپ کنید.',kind:'info'}]);
  const [cmdTab, setCmdTab] = useState<'commands'|'history'|'active'>('commands');
  const [commandHistoryExpanded, setCommandHistoryExpanded] = useState(false);
  const [menuOpen, setMenuOpen] = useState<string | null>(null);
  const [modal, setModal] = useState<any>(null);
  const [dialog, setDialog] = useState<DialogRequest | null>(null);
  const dialogRef = useRef<DialogRequest | null>(null);
  function ask(title: string, message?: string, fields?: DialogField[], confirmLabel?: string): Promise<Record<string, string> | null> {
    if (dialogRef.current) return Promise.resolve(null);
    return new Promise(resolve => {
      const request = { title, message, fields, confirmLabel, resolve };
      dialogRef.current = request; setDialog(request);
    });
  }
  function finishDialog(value: Record<string, string> | null) {
    const request = dialogRef.current;
    dialogRef.current = null; setDialog(null); request?.resolve(value);
  }
  function notify(message: string) { void ask('پیام ویرایشگر', message, undefined, 'باشه'); }
  function askText(title: string, label: string, value = '') {
    return ask(title, undefined, [{ key: 'value', label, value }]);
  }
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
  const [viewportSize, setViewportSize] = useState({ w: 800, h: 600 });
  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const { width, height } = element.getBoundingClientRect();
      if (width > 0 && height > 0) setViewportSize({ w: width, h: height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const coordinatesRef = useRef<HTMLSpanElement | null>(null);
  const rendererRef = useRef<ViewportRenderer | null>(null);
  if (!rendererRef.current) rendererRef.current = new ViewportRenderer();
  const workerRef = useRef<Worker | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const cmdInputRef = useRef<HTMLInputElement | null>(null);
  const lastCommandRef = useRef('');
  const savedSnapRef = useRef({ snapVertex: true, snapEndpoint: true, snapEdge: false, snapIntersection: false });
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const dxfInputRef = useRef<HTMLInputElement | null>(null);
  const importModeRef = useRef<'geojson'|'dxf'|null>(null);

  const layersById = useMemo(() => new Map(project.layers.map(l => [l.id,l])), [project.layers]);
  const activeLayer = project.activeLayerId ? layersById.get(project.activeLayerId) : null;
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedEntities = useMemo(() => project.entities.filter(e => selectedSet.has(e.id)), [project.entities, selectedSet]);
  const cmdSuggestions = useMemo(() => commandSuggestions(cmdText), [cmdText]);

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
    if (activeCmd || tool !== 'select') { setActiveCmd(null); setTool('select'); setShopPointId(null); log('دستور لغو شد.'); setStatusMsg('لغو شد'); }
    else { setSelectedIds([]); }
  }

  function finishCommand(close = false) {
    if (!activeCmd) return;
    if (activeCmd.name === 'cutter') {
      if (activeCmd.points.length < 3) { log('برش باید حداقل ۳ نقطه بسته باشد.', 'err'); return; }
      const cutter = [...activeCmd.points, activeCmd.points[0]];
      setActiveCmd(null);
      setTool('select');
      splitWithCutter(cutter);
      return;
    }
    const pts = close && activeCmd.points.length > 1 ? [...activeCmd.points, activeCmd.points[0]] : activeCmd.points;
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
    setTool('select');
    setShopPointId(null);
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
    if (tool === 'point') { createEntityFromWorld('Point', [worldRaw]); setTool('select'); return; }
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
        setTool('select');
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
    if (coordinatesRef.current) coordinatesRef.current.textContent = `X,Y: ${formatCoord(worldRaw[0])}, ${formatCoord(worldRaw[1])}`;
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
      const idx = n.entities.findIndex(x => x.id === ent.id);
      n.entities = n.entities.slice();
      n.entities[idx] = { ...moveVertex(ent, vertexDrag.partIndex, vertexDrag.vertexIndex, ll), updatedAt: nowIso() };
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
        else if (JSON.stringify(before.coordinates) !== JSON.stringify(after.coordinates)) commit(d => patchEntity(d, before.id, { coordinates: after.coordinates }), 'ویرایش راس');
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

  useEditorKeyboard((e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = (target?.tagName || '').toLowerCase();
      const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || (target as any)?.isContentEditable;
      if (target === cmdInputRef.current && ['F2', 'F3', 'F7', 'F8'].includes(e.code) && !modal) {
        const shortcut = shortcutCommand(e);
        if (shortcut) { e.preventDefault(); invoke(shortcut.id); }
        return;
      }
      if (typing || (target?.closest('button, [role=tab], [role=menuitem]') && (e.key === 'Enter' || e.key === ' '))) return;
      if (modal) return;
      if (e.key === 'Escape') { e.preventDefault(); cancelCommand(); return; }
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (activeCmd) finishCommand(); else if (lastCommandRef.current) runCommand(lastCommandRef.current);
        else cmdInputRef.current?.focus();
        return;
      }
      const shortcut = shortcutCommand(e);
      if (shortcut) { e.preventDefault(); invoke(shortcut.id); return; }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1 && /[a-z]/i.test(e.key)) {
        e.preventDefault(); setCmdText(e.key.toUpperCase()); cmdInputRef.current?.focus();
      }
  });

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
  }, [project, view, selectedIds, viewportSize]);

  function updateProjectName(name: string) {
    const n = { ...projectRef.current, meta: { ...projectRef.current.meta, name, updatedAt: nowIso() } };
    projectRef.current = n; setProject(n); scheduleSave();
  }
  function updateProjectCrs(projectCrs: string) {
    const n = { ...projectRef.current, meta: { ...projectRef.current.meta, projectCrs, updatedAt: nowIso() } };
    projectRef.current = n; setProject(n); scheduleSave();
  }
  function saveIndex() {
    const { id, name, updatedAt } = projectRef.current.meta;
    upsertProjectIndex({ id, name, updatedAt });
  }
  function commandContext(): CommandContext {
    return { beginTool, fitAll, zoomToSelection, undo, redo, deleteSelected, quickSelect,
      showCommandHistory: () => { setCmdTab('commands'); setCommandHistoryExpanded(v => !v); },
      toggleObjectSnap: () => {
        const p = projectRef.current;
        const on = p.settings.snapVertex || p.settings.snapEndpoint || p.settings.snapEdge || p.settings.snapIntersection;
        if (on) savedSnapRef.current = { snapVertex: p.settings.snapVertex, snapEndpoint: p.settings.snapEndpoint, snapEdge: p.settings.snapEdge, snapIntersection: p.settings.snapIntersection };
        const n = { ...p, settings: { ...p.settings, ...(on ? { snapVertex: false, snapEndpoint: false, snapEdge: false, snapIntersection: false } : savedSnapRef.current) } };
        projectRef.current = n; setProject(n); scheduleSave();
      },
      startShopFromPoint, hideSelectedEntities, showHiddenEntities, endIsolation,
      doExportAll, openSaveVersion, log, duplicateSelected, moveSelectedVertices,
      splitSelectedPolygons, mergeSelectedPolygons, copyPropsFromFirst, newProject, openProjectFromDraft,
      triggerImportGeoJson, triggerImportDxf, saveDraftNow, doExportSelectedLayer, doExportSelectedEntities,
      doExportZip, toggleSetting, showValidation, addLayer,
      showVersions: () => setModal({ type: 'versions' }),
      showProjectSettings: () => setModal({ type: 'projectSettings' }),
      showHelp: () => setModal({ type: 'help' }), showAbout: () => setModal({ type: 'about' }),
      toggleVisibleExport: () => setVisibleOnlyExport(v => !v) };
  }

  function invoke(id: string) {
    if (executeCommand(id, commandContext())) {
      // Remember drawing commands for Enter/Space without repeating destructive actions.
      if (['draw.line', 'draw.polyline', 'draw.polygon', 'draw.rect', 'draw.circle', 'draw.point', 'select', 'pan'].includes(id)) {
        const command = commands.find(c => c.id === id);
        if (command) lastCommandRef.current = command.name;
      }
    }
  }
  function invokeTool(next: Tool) {
    const ids: Partial<Record<Tool, string>> = { select: 'select', pan: 'pan', point: 'draw.point',
      line: 'draw.line', polyline: 'draw.polyline', polygon: 'draw.polygon', rect: 'draw.rect', circle: 'draw.circle' };
    const id = ids[next];
    if (id) invoke(id); else beginTool(next);
  }

  function runCommand(raw: string) {
    const cmd = raw.trim();
    if (['line', 'polyline', 'polygon', 'rect', 'circle', 'point', 'cutter'].includes(tool)) {
      const point = parseCoordinate(cmd, activeCmd?.points.at(-1), activeCmd?.cursorWorld);
      if (point) { addPointAt(point); setCmdText(''); return; }
    }
    if (activeCmd) {
      const keyword = promptKeyword(cmd);
      if (keyword === 'undo') {
        setActiveCmd(current => current ? { ...current, points: current.points.slice(0, -1), cursorWorld: undefined } : current);
      } else if (keyword === 'close') finishCommand(true);
      else if (!cmd) finishCommand();
      else log('برای ادامه از Undo یا Close استفاده کنید.', 'err');
      setCmdText(''); return;
    }
    if (!cmd) { if (lastCommandRef.current) runCommand(lastCommandRef.current); return; }
    log(`> ${cmd}`);
    const command = resolveCommand(cmd);
    if (command) {
      if (['draw.line', 'draw.polyline', 'draw.polygon', 'draw.rect', 'draw.circle', 'draw.point', 'select', 'pan'].includes(command.id)) lastCommandRef.current = command.name;
      command.run(commandContext());
    }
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
      if (clone.dxfPolyline) clone.dxfPolyline = { ...clone.dxfPolyline, valid: false };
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
            const cand: EditorEntity = { ...e, id: uid('ent'), coordinates: fromWorldPoly(piece) as any, ...(e.dxfPolyline ? { dxfPolyline: { ...e.dxfPolyline, valid: false } } : {}), properties: { ...e.properties }, sourceId: undefined, createdAt: nowIso(), updatedAt: nowIso() };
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
  async function newProject() {
    if (!await ask('پروژه جدید', 'پروژه جدید ساخته شود؟ پیش‌نویس فعلی در ذخیره محلی باقی می‌ماند.')) return;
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
        const answer = await askText('مختصات DXF', 'CRS مبدا، مانند EPSG:32638 یا LOCAL', 'LOCAL');
        if (!answer) { setImportProgress(null); return; }
        const sourceCrs = answer.value || 'LOCAL';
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
    const answer = await ask('ذخیره نسخه', undefined, [
      { key: 'name', label: 'نام نسخه', value: `نسخه ${new Date().toLocaleString('fa-IR')}` },
      { key: 'description', label: 'توضیح نسخه (اختیاری)', value: '', multiline: true }
    ], 'ذخیره');
    const name = answer?.name.trim();
    if (!name) return;
    const description = answer?.description || '';
    const snapshot = { ...projectRef.current, meta: { ...projectRef.current.meta, updatedAt: nowIso() } };
    const v: SavedVersion = { id: uid('ver'), name, description, savedAt: nowIso(), project: snapshot };
    const res = await saveVersionAsync(snapshot.meta.id, v);
    if (!res.ok) { log(`ذخیره نسخه ناموفق بود: ${res.error}`, 'err'); notify(`ذخیره نسخه ناموفق بود. فضای ذخیره‌سازی محلی ممکن است پر باشد.\n${res.error || ''}`); return; }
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
    if (!res.ok) { log(`ذخیره پیش‌نویس ناموفق بود: ${res.error}`, 'err'); notify(`ذخیره پیش‌نویس ناموفق بود.\n${res.error || ''}`); return; }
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

  async function addLayer() {
    const answer = await askText('افزودن لایه', 'نام لایه جدید', `Layer ${project.layers.length + 1}`);
    const name = answer?.value.trim(); if (!name) return;
    commit(d => editLayers(d, arr => { arr.push({ id: uid('lyr'), name, color: pickColor(arr.length), visible: true, frozen: false, selectable: true, locked: false, kind: 'Mixed', parentId: null }); }), `ایجاد لایه ${name}`);
  }
  async function renameLayer(id: string) {
    const l = layersById.get(id); if (!l) return;
    const answer = await askText('تغییر نام لایه', 'نام جدید لایه', l.name);
    const name = answer?.value.trim(); if (!name || name === l.name) return;
    commit(d => patchLayer(d, id, { name }), `تغییر نام لایه به ${name}`);
  }
  async function deleteLayer(id: string) {
    const l = layersById.get(id); if (!l) return;
    if (!await ask('حذف لایه', `لایه «${l.name}» و موجودیت‌های آن از پروژه ویرایشگر حذف شود؟ داده مبدا تغییر نمی‌کند.`, undefined, 'حذف')) return;
    commit(d => { const ids = new Set<string>(); const collect = (lid: string) => { if (ids.has(lid)) return; ids.add(lid); d.layers.filter(x => x.parentId === lid).forEach(c => collect(c.id)); }; collect(id); editLayers(d, arr => { for (let i = arr.length - 1; i >= 0; i--) if (ids.has(arr[i].id)) arr.splice(i, 1); }); editEntities(d, arr => { for (let i = arr.length - 1; i >= 0; i--) if (ids.has(arr[i].layerId)) arr.splice(i, 1); }); if (d.activeLayerId && ids.has(d.activeLayerId)) d.activeLayerId = d.layers[0]?.id || null; }, `حذف لایه ${l.name}`); setSelectedIds([]);
  }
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
  async function addProperty(id: string) {
    const answer = await askText('افزودن ویژگی', 'نام ویژگی جدید');
    const key = answer?.value.trim();
    if (!key || selectedIdsRef.current.length !== 1 || selectedIdsRef.current[0] !== id) return;
    const entity = projectRef.current.entities.find(e => e.id === id);
    if (!entity || Object.prototype.hasOwnProperty.call(entity.properties, key)) {
      notify('این ویژگی از قبل وجود دارد.'); return;
    }
    updateEntityProp(id, key, '');
  }

  async function moveSelectedVertices() {
    if (selectedEntities.length !== 1) { log('برای ویرایش راس، دقیقاً یک مورد انتخاب کنید.', 'err'); return; }
    const e = selectedEntities[0]; const pts = entityWorldPoints(e, project.meta.projectCrs); const flat = pts.flat();
    const list = flat.map((p, i) => `${i}: ${formatCoord(p[0])}, ${formatCoord(p[1])}`).join('\n');
    const index = await ask('انتخاب رأس', list, [{ key: 'index', label: 'شماره رأس', value: '0' }]); if (!index) return;
    const idx = Number(index.index); if (!Number.isInteger(idx) || idx < 0 || idx >= flat.length) { notify('شماره رأس نامعتبر است.'); return; }
    const coords = await ask('ویرایش مختصات رأس', undefined, [
      { key: 'x', label: 'X', value: String(flat[idx][0]) }, { key: 'y', label: 'Y', value: String(flat[idx][1]) }
    ]); if (!coords) return;
    const nx = Number(coords.x), ny = Number(coords.y); if (!coords.x.trim() || !coords.y.trim() || !Number.isFinite(nx) || !Number.isFinite(ny)) { notify('مختصات نامعتبر است.'); return; }
    if (selectedIdsRef.current.length !== 1 || selectedIdsRef.current[0] !== e.id ||
      projectRef.current.entities.find(item => item.id === e.id) !== e) {
      notify('انتخاب یا هندسه تغییر کرده است. دوباره تلاش کنید.'); return;
    }
    const ll = worldToLonLat(nx, ny, project.meta.projectCrs);
    const address = flatVertexAddress(e, idx);
    if (!address) { log('شماره رأس نامعتبر است.', 'err'); return; }
    const candidate = moveVertex(e, address.partIndex, address.vertexIndex, ll);
    if (candidate === e) return;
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
  const { w: vpW, h: vpH } = viewportSize;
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
      <TopBar saveState={saveState} invoke={invoke} menuOpen={menuOpen} setMenuOpen={setMenuOpen} newProject={newProject} openProjectFromDraft={openProjectFromDraft} triggerImportGeoJson={triggerImportGeoJson} triggerImportDxf={triggerImportDxf} saveDraftNow={saveDraftNow} openSaveVersion={() => invoke('file.version')} setModal={setModal} doExportAll={() => invoke('output.geojson')} doExportSelectedLayer={doExportSelectedLayer} doExportSelectedEntities={doExportSelectedEntities} doExportZip={doExportZip} visibleOnlyExport={visibleOnlyExport} setVisibleOnlyExport={setVisibleOnlyExport} undo={() => invoke('history.undo')} redo={() => invoke('history.redo')} deleteSelected={() => invoke('modify.delete')} duplicateSelected={() => invoke('modify.copy')} copyPropsFromFirst={() => invoke('properties.copy')} fitAll={() => invoke('zoom.extents')} zoomToSelection={() => invoke('zoom.selection')} project={project} toggleSetting={toggleSetting} beginTool={invokeTool} moveSelectedVertices={() => invoke('modify.vertex')} splitSelectedPolygons={() => invoke('modify.split')} mergeSelectedPolygons={() => invoke('modify.merge')} quickSelect={() => invoke('select.quick')} hideSelectedEntities={(isolate) => invoke(isolate ? 'select.isolate' : 'select.hide')} showHiddenEntities={() => invoke('select.unhide')} endIsolation={() => invoke('select.endIsolation')} showValidation={showValidation} startShopFromPoint={() => invoke('bazaar.shopFromPoint')} />
      <Ribbon invoke={invoke} tool={tool} />
      <div className="documentTabs" dir="ltr"><span className="documentTab" dir="auto">{project.meta.name}</span><button onClick={() => invoke('file.new')} aria-label="پروژه جدید" title="پروژه جدید">+</button></div>
      <Workspace layers={
        <LayersPanel project={project} activeLayerName={activeLayerName} addLayer={addLayer} commit={commit} renameLayer={renameLayer} deleteLayer={deleteLayer} setLayerProp={setLayerProp} />} viewport={<Viewport viewportRef={viewportRef} canvasRef={canvasRef} panning={!!panning} panTool={tool === 'pan'}
          width={vpW} height={vpH} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
          onPointerLeave={() => { if (panning) setPanning(null); }} onDoubleClick={onDoubleClick} onWheel={handleWheel}
          header={<>          <div className="viewportTop">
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
</>} overlays={<>
              {renderVertexHandles()}
              {renderActiveCommand()}
              {renderSelectionBox()}
              {hoverSnap && (() => { const s = worldToScreen(hoverSnap.pt); return <g><circle cx={s.x} cy={s.y} r={6} fill="none" stroke="#9fe0ff" strokeWidth={1.2} /><line x1={s.x - 8} y1={s.y} x2={s.x + 8} y2={s.y} stroke="#9fe0ff" strokeWidth={1} /><line x1={s.x} y1={s.y - 8} x2={s.x} y2={s.y + 8} stroke="#9fe0ff" strokeWidth={1} /></g>; })()}
</>} hint={<>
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
</>} />} properties={<PropertiesPanel project={project} selectedOne={selectedOne} selectedEntities={selectedEntities} layersById={layersById} getSelectedId={() => selectedIdsRef.current.length === 1 ? selectedIdsRef.current[0] : null} updateEntityProp={updateEntityProp} moveSelectedVertices={moveSelectedVertices} updateProjectName={updateProjectName} updateProjectCrs={updateProjectCrs} saveIndex={saveIndex} addProperty={addProperty} />} />

      <CommandPanel cmdTab={cmdTab} setCmdTab={setCmdTab} cmdLog={cmdLog} opLog={opLog} tool={tool} activeCmd={activeCmd} project={project} cmdInputRef={cmdInputRef} cmdText={cmdText} setCmdText={setCmdText} cmdPick={cmdPick} setCmdPick={setCmdPick} cmdSuggestions={cmdSuggestions} cmdFocus={cmdFocus} setCmdFocus={setCmdFocus} runCommand={runCommand} cancel={cancelCommand} expanded={commandHistoryExpanded} />
      <div className="statusBar" dir="ltr">
        <span ref={coordinatesRef} title="Cursor coordinates">X,Y: -</span>
        <div className="statusAids">
          {([
            ['view.grid', 'Grid', 'gridVisible'], ['aids.ortho', 'Ortho', 'ortho'],
            ['aids.vertex', 'Vertex', 'snapVertex'], ['aids.endpoint', 'End', 'snapEndpoint'],
            ['aids.edge', 'Edge', 'snapEdge'], ['aids.intersection', 'Intersect', 'snapIntersection']
          ] as const).map(([id, label, key]) => <button key={id} aria-pressed={project.settings[key]} onClick={() => invoke(id)}>{label}</button>)}
        </div>
        <span title={statusMsg}>Selected: {selectedIds.length}</span>
        <span>CRS: {project.meta.projectCrs}</span>
        <span className="statusSave">{saveState === 'saved' ? 'Saved' : saveState}</span>
      </div>

      <input ref={importInputRef} type="file" accept=".geojson,.json,application/geo+json,application/json" style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; if (f) void handleImportFile(f, 'geojson'); }} />
      <input ref={dxfInputRef} type="file" accept=".dxf" style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; if (f) void handleImportFile(f, 'dxf'); }} />

      {modal?.type === 'quickSelect' && <QuickSelectDialog project={project} qsCriteria={qsCriteria} qsSet={qsSet} qsLayerColors={qsLayerColors} qsEntityColors={qsEntityColors} qsKeys={qsKeys} qsMatches={qsMatches} selectedIds={selectedIds} applyQuick={applyQuick} close={() => setModal(null)} />}
      <EditorDialogs confirmAction={ask} modal={modal} setModal={setModal} project={project} importProgress={importProgress} cancelImport={cancelImport} versions={versions} loadProjectById={loadProjectById} projectRef={projectRef} setProject={setProject} setSelectedIds={setSelectedIds} resetHistoryState={resetHistoryState} setIsolation={setIsolation} scheduleSave={scheduleSave} log={log} fitAll={fitAll} nowIso={nowIso} upsertProjectIndex={upsertProjectIndex} />
      {dialog && <ActionDialog request={dialog} finish={finishDialog} />}
    </div>
  );
}
