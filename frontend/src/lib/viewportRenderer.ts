import type { EditorEntity, EditorProject, Layer, WorldPt } from '../types';
import { GeometryCache, SpatialIndex, simplifyScreen, type BBox } from './spatial';

export interface ViewState { cx: number; cy: number; zoom: number }

interface LayerStyle { color: string; visible: boolean; locked: boolean; selectable: boolean; frozen: boolean }

/** Canvas-based static map renderer: cached projected coords, spatial culling, screen-space LOD, batched strokes. */
export class ViewportRenderer {
  readonly cache = new GeometryCache();
  readonly index = new SpatialIndex();
  readonly snapIndex = new SpatialIndex();
  ids: string[] = [];
  private snappableIds: string[] = [];
  private layerKey = '';
  private lastCrs = '';
  private lastEntities: EditorEntity[] | null = null;

  private sync(project: EditorProject): Map<string, LayerStyle> {
    const crs = project.meta.projectCrs;
    const layers = new Map<string, LayerStyle>();
    let layerSig = '';
    for (const l of project.layers) {
      layers.set(l.id, { color: l.color, visible: l.visible, locked: l.locked, selectable: l.selectable, frozen: l.frozen });
      layerSig += `${l.id}:${l.color}:${l.visible ? 1 : 0}:${l.locked ? 1 : 0}:${l.selectable ? 1 : 0}:${l.frozen ? 1 : 0};`;
    }
    this.cache.ensure(crs, project.entities);
    const needIndex = crs !== this.lastCrs || project.entities !== this.lastEntities || layerSig !== this.layerKey;
    this.layerKey = layerSig;
    this.lastCrs = crs;
    this.lastEntities = project.entities;
    if (needIndex) {
      const visibleIds: string[] = [];
      const snappable: string[] = [];
      for (const e of project.entities) {
        const l = layers.get(e.layerId);
        if (!e.hidden && l?.visible) visibleIds.push(e.id);
        if (!e.hidden && l && l.visible && !l.frozen && l.selectable) snappable.push(e.id);
      }
      this.ids = visibleIds;
      this.snappableIds = snappable;
      this.index.build(visibleIds, this.cache);
      this.snapIndex.build(snappable, this.cache);
    }
    return layers;
  }

  get snappable(): string[] { return this.snappableIds; }
  get layersSignature(): string { return this.layerKey; }

  /** Keeps cache, spatial index and snappable list in sync without painting. */
  update(project: EditorProject): void { this.sync(project); }

  render(canvas: HTMLCanvasElement, project: EditorProject, view: ViewState, selectedIds: string[]): void {
    const layers = this.sync(project);
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width)), h = Math.max(1, Math.round(rect.height));
    const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#212830';
    ctx.fillRect(0, 0, w, h);

    const toScreen = (p: WorldPt) => ({ x: (p[0] - view.cx) * view.zoom + w / 2, y: h / 2 - (p[1] - view.cy) * view.zoom });
    if (project.settings.gridVisible) this.drawGrid(ctx, w, h, view, toScreen, project.settings.axesVisible);
    const halfW = w / 2 / view.zoom, halfH = h / 2 / view.zoom;
    const vp: BBox = { minX: view.cx - halfW, maxX: view.cx + halfW, minY: view.cy - halfH, maxY: view.cy + halfH };
    const candidates = this.index.query(vp);
    const sqTol = 0.36; // 0.6 px screen-space error for display LOD only
    const selected = new Set(selectedIds);
    const entById = new Map<string, EditorEntity>();
    for (let i = 0; i < project.entities.length; i++) entById.set(project.entities[i].id, project.entities[i]);
    const byColor = new Map<string, { stroke: string; fill: string; entities: Array<{ e: EditorEntity; parts: WorldPt[][]; locked: boolean }> }>();

    for (const idx of candidates) {
      const id = this.ids[idx];
      if (!id) continue;
      const e = entById.get(id);
      if (!e || e.hidden) continue;
      const l = layers.get(e.layerId);
      if (!l || !l.visible) continue;
      const g = this.cache.get(id);
      if (!g) continue;
      const color = l.color || '#99ccbb';
      let bucket = byColor.get(color);
      if (!bucket) { bucket = { stroke: color, fill: color + '22', entities: [] }; byColor.set(color, bucket); }
      bucket.entities.push({ e, parts: g.parts, locked: l.locked });
    }

    for (const bucket of byColor.values()) {
      ctx.save();
      ctx.strokeStyle = bucket.stroke;
      ctx.lineWidth = 1.4;
      ctx.fillStyle = bucket.fill;
      for (const ent of bucket.entities) {
        ctx.globalAlpha = ent.locked ? 0.7 : 1;
        const kind = ent.e.kind;
        if (kind === 'Point') {
          ctx.fillStyle = bucket.stroke;
          for (const part of ent.parts) for (const p of part) {
            const s = toScreen(p);
            if (s.x < -6 || s.x > w + 6 || s.y < -6 || s.y > h + 6) continue;
            ctx.beginPath(); ctx.arc(s.x, s.y, 3.5, 0, Math.PI * 2); ctx.fill();
          }
          ctx.fillStyle = bucket.fill;
        } else {
          ctx.beginPath();
          for (const part of ent.parts) {
            const pts = simplifyScreen(part, toScreen, sqTol);
            for (let i = 0; i < pts.length; i++) {
              if (i === 0) ctx.moveTo(pts[i].x, pts[i].y); else ctx.lineTo(pts[i].x, pts[i].y);
            }
            if (kind !== 'LineString' && pts.length >= 3) ctx.closePath();
          }
          if (kind !== 'LineString') ctx.fill();
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // Selection highlight drawn distinctly from ByLayer colors.
    ctx.save();
    ctx.strokeStyle = '#ffd36a';
    ctx.fillStyle = 'rgba(255,211,106,0.12)';
    ctx.lineWidth = 2;
    for (const id of selectedIds) {
      if (!selected.has(id)) continue;
      const ent = entById.get(id);
      const g = this.cache.get(id);
      if (!ent || !g || ent.hidden || !layers.get(ent.layerId)?.visible) continue;
      if (ent.kind === 'Point') {
        for (const part of g.parts) for (const p of part) {
          const s = toScreen(p);
          ctx.beginPath(); ctx.arc(s.x, s.y, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        }
      } else {
        ctx.beginPath();
        for (const part of g.parts) {
          const pts = simplifyScreen(part, toScreen, 0.09);
          for (let i = 0; i < pts.length; i++) if (i === 0) ctx.moveTo(pts[i].x, pts[i].y); else ctx.lineTo(pts[i].x, pts[i].y);
          if (ent.kind !== 'LineString' && pts.length >= 3) ctx.closePath();
        }
        if (ent.kind !== 'LineString') ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawGrid(ctx: CanvasRenderingContext2D, w: number, h: number, view: ViewState, toScreen: (p: WorldPt) => { x: number; y: number }, axes: boolean) {
    const targetPx = 80;
    const raw = targetPx / view.zoom;
    const pow = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-9))));
    let step = pow;
    for (const s of [1, 2, 5, 10]) { if (s * pow >= raw) { step = s * pow; break; } }
    const left = view.cx - w / 2 / view.zoom, right = view.cx + w / 2 / view.zoom;
    const bottom = view.cy - h / 2 / view.zoom, top = view.cy + h / 2 / view.zoom;
    const maxLines = 400;
    ctx.lineWidth = 0.7;
    let count = 0;
    for (let x = Math.floor(left / step) * step; x <= right && count++ < maxLines; x += step) {
      const sx = toScreen([x, 0]).x;
      const major = Math.abs((x / step) % 5) < 0.001;
      ctx.strokeStyle = major ? '#3d4957' : '#303b47';
      ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, h); ctx.stroke();
    }
    count = 0;
    for (let y = Math.floor(bottom / step) * step; y <= top && count++ < maxLines; y += step) {
      const sy = toScreen([0, y]).y;
      const major = Math.abs((y / step) % 5) < 0.001;
      ctx.strokeStyle = major ? '#3d4957' : '#303b47';
      ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(w, sy); ctx.stroke();
    }
    if (axes) {
      const o = toScreen([0, 0]);
      ctx.strokeStyle = '#607589'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(o.x, 0); ctx.lineTo(o.x, h); ctx.moveTo(0, o.y); ctx.lineTo(w, o.y); ctx.stroke();
    }
  }
}
