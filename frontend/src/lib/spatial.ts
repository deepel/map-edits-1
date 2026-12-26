import type { EditorEntity, EditorProject, Layer, WorldPt } from '../types';
import { makeCoordinateTransform, projectToWorld, worldToLonLat } from './geo';

export interface BBox { minX: number; minY: number; maxX: number; maxY: number }

export interface CachedGeometry {
  id: string;
  ref: EditorEntity;
  crs: string;
  parts: WorldPt[][];
  bbox: BBox;
  vertexCount: number;
}

function computeCached(e: EditorEntity, crs: string, toWorld?: (c: number[]) => number[]): CachedGeometry {
  const proj = toWorld || makeCoordinateTransform('EPSG:4326', crs);
  let parts: WorldPt[][];
  if (e.kind === 'Point') {
    const c = e.coordinates as number[];
    parts = [[proj(c) as WorldPt]];
  } else if (e.kind === 'LineString') {
    const arr = e.coordinates as number[][];
    parts = [arr.map(proj) as WorldPt[]];
  } else if (e.kind === 'Polygon') {
    const rings = e.coordinates as number[][][];
    parts = rings.map(ring => ring.map(proj) as WorldPt[]);
  } else {
    const polys = e.coordinates as unknown as number[][][][];
    parts = [];
    for (const poly of polys) for (const ring of poly) parts.push(ring.map(proj) as WorldPt[]);
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, vertexCount = 0;
  for (const part of parts) for (const p of part) {
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
    vertexCount++;
  }
  if (!Number.isFinite(minX)) { minX = 0; minY = 0; maxX = 0; maxY = 0; }
  return { id: e.id, ref: e, crs, parts, bbox: { minX, minY, maxX, maxY }, vertexCount };
}

/** Lazily cached projected geometry, invalidated by structural-sharing object identity or CRS change. */
export class GeometryCache {
  private map = new Map<string, CachedGeometry>();
  private crs = '';
  private lastEntities: EditorEntity[] | null = null;

  ensure(crs: string, entities: EditorEntity[]): void {
    if (crs === this.crs && entities === this.lastEntities) return;
    if (crs !== this.crs) { this.map.clear(); this.crs = crs; }
    const toWorld = makeCoordinateTransform('EPSG:4326', crs);
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      const c = this.map.get(e.id);
      if (!c || c.ref !== e) this.map.set(e.id, computeCached(e, crs, toWorld));
    }
    this.lastEntities = entities;
  }

  get(id: string): CachedGeometry | undefined { return this.map.get(id); }
  clear() { this.map.clear(); this.crs = ''; this.lastEntities = null; }
  get size() { return this.map.size; }
}

export function bboxIntersects(a: BBox, b: BBox): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}
export function bboxContains(outer: BBox, inner: BBox): boolean {
  return inner.minX >= outer.minX && inner.maxX <= outer.maxX && inner.minY >= outer.minY && inner.maxY <= outer.maxY;
}
export function expandBBox(b: BBox, pad: number): BBox {
  return { minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad };
}

interface Seg {
  a: WorldPt; b: WorldPt; minX: number; maxX: number; minY: number; maxY: number; entityId: string;
}

/** Uniform-grid spatial index over entity bounding boxes, plus a segment grid for intersection snapping. */
export class SpatialIndex {
  private cells = new Map<string, number[]>();
  private large: number[] = [];
  private bboxes: BBox[] = [];
  private cellSize = 1;
  private segCells = new Map<string, Seg[]>();
  private largeSegs: Seg[] = [];
  private segCellSize = 1;
  private buildVersion = 0;
  private segBuiltVersion = -1;

  build(ids: string[], cache: GeometryCache, extent?: BBox | null): void {
    this.cells.clear();
    this.large = [];
    this.buildVersion++;
    this.bboxes = new Array(ids.length);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < ids.length; i++) {
      const g = cache.get(ids[i]);
      const b = g ? g.bbox : { minX: 0, minY: 0, maxX: 0, maxY: 0 };
      this.bboxes[i] = b;
      if (b.minX < minX) minX = b.minX;
      if (b.minY < minY) minY = b.minY;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.maxY > maxY) maxY = b.maxY;
    }
    const span = extent ? Math.max(extent.maxX - extent.minX, extent.maxY - extent.minY) : Math.max(maxX - minX, maxY - minY, 1);
    // Target ~64 entities per cell (grid 64x64 across extent).
    this.cellSize = Math.max(1e-9, span / 64);
    const inv = 1 / this.cellSize;
    this.segCellSize = this.cellSize;
    for (let i = 0; i < ids.length; i++) {
      const b = this.bboxes[i];
      const c0 = Math.floor(b.minX * inv), c1 = Math.floor(b.maxX * inv);
      const r0 = Math.floor(b.minY * inv), r1 = Math.floor(b.maxY * inv);
      if ((c1 - c0 + 1) * (r1 - r0 + 1) > 64) { this.large.push(i); continue; }
      for (let c = c0; c <= c1; c++) for (let r = r0; r <= r1; r++) {
        const k = c + ',' + r;
        let arr = this.cells.get(k);
        if (!arr) { arr = []; this.cells.set(k, arr); }
        arr.push(i);
      }
    }
  }

  query(b: BBox): number[] {
    if (this.bboxes.length === 0) return [];
    const out = new Set<number>(this.large);
    const inv = 1 / this.cellSize;
    const c0 = Math.floor(b.minX * inv), c1 = Math.floor(b.maxX * inv);
    const r0 = Math.floor(b.minY * inv), r1 = Math.floor(b.maxY * inv);
    if ((c1 - c0 + 1) * (r1 - r0 + 1) > 16384) {
      return this.bboxes.flatMap((box, i) => bboxIntersects(box, b) ? [i] : []);
    }
    for (let c = c0; c <= c1; c++) for (let r = r0; r <= r1; r++) {
      const arr = this.cells.get(c + ',' + r);
      if (arr) for (let i = 0; i < arr.length; i++) out.add(arr[i]);
    }
    return Array.from(out);
  }

  bboxOf(index: number): BBox { return this.bboxes[index]; }

  /** Segment grid built lazily, only when intersection snapping is enabled. */
  segmentsNear(b: BBox, ids: string[], cache: GeometryCache): Seg[] {
    if (this.segBuiltVersion !== this.buildVersion) {
      this.segCells.clear();
      this.largeSegs = [];
      this.segBuiltVersion = this.buildVersion;
      const inv = 1 / this.segCellSize;
      for (const id of ids) {
        const g = cache.get(id);
        if (!g) continue;
        for (const part of g.parts) {
          for (let i = 1; i < part.length; i++) {
            const a = part[i - 1], c = part[i];
            if (a[0] === c[0] && a[1] === c[1]) continue;
            const s: Seg = { a, b: c, minX: Math.min(a[0], c[0]), maxX: Math.max(a[0], c[0]), minY: Math.min(a[1], c[1]), maxY: Math.max(a[1], c[1]), entityId: id };
            const x0 = Math.floor(s.minX * inv), x1 = Math.floor(s.maxX * inv);
            const y0 = Math.floor(s.minY * inv), y1 = Math.floor(s.maxY * inv);
            if ((x1 - x0 + 1) * (y1 - y0 + 1) > 256) { this.largeSegs.push(s); continue; }
            for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
              const k = x + ',' + y;
              let list = this.segCells.get(k);
              if (!list) { list = []; this.segCells.set(k, list); }
              list.push(s);
            }
          }
        }
      }
    }
    const inv = 1 / this.segCellSize;
    const x0 = Math.floor(b.minX * inv), x1 = Math.floor(b.maxX * inv);
    const y0 = Math.floor(b.minY * inv), y1 = Math.floor(b.maxY * inv);
    const out: Seg[] = [];
    const seen = new Set<Seg>();
    for (const s of this.largeSegs) if (!seen.has(s)) { seen.add(s); out.push(s); }
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const list = this.segCells.get(x + ',' + y);
      if (list) for (const s of list) if (!seen.has(s)) { seen.add(s); out.push(s); }
    }
    return out;
  }
}

function dist2(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx, dy = ay - by;
  return dx * dx + dy * dy;
}

function segIntersection(s1: Seg, s2: Seg): WorldPt | null {
  const p1 = s1.a, p2 = s1.b, p3 = s2.a, p4 = s2.b;
  const d = (p1[0] - p2[0]) * (p3[1] - p4[1]) - (p1[1] - p2[1]) * (p3[0] - p4[0]);
  if (Math.abs(d) < 1e-9) return null;
  const t = ((p1[0] - p3[0]) * (p3[1] - p4[1]) - (p1[1] - p3[1]) * (p3[0] - p4[0])) / d;
  const u = -((p1[0] - p2[0]) * (p1[1] - p3[1]) - (p1[1] - p2[1]) * (p1[0] - p3[0])) / d;
  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return [p1[0] + t * (p2[0] - p1[0]), p1[1] + t * (p2[1] - p1[1])];
  return null;
}

/** Fast snapping over cached world coords + spatial candidates. */
export function snapPointFast(
  world: WorldPt, ids: string[], cache: GeometryCache, index: SpatialIndex, tol: number,
  settings: EditorProject['settings']
): { pt: WorldPt; label?: string } {
  const tol2 = tol * tol;
  let best: { pt: WorldPt; d2: number; label: string } | null = null;
  const consider = (x: number, y: number, label: string, priority = 0) => {
    const d2 = dist2(x, y, world[0], world[1]);
    if (d2 <= tol2 && (!best || d2 * (1 + priority * 0.001) < best.d2)) best = { pt: [x, y], d2, label };
  };
  const cand = index.query({ minX: world[0] - tol, maxX: world[0] + tol, minY: world[1] - tol, maxY: world[1] + tol });
  const v = settings.snapVertex, ep = settings.snapEndpoint, ed = settings.snapEdge;
  if (v || ep || ed) {
    for (let k = 0; k < cand.length; k++) {
      const g = cache.get(ids[cand[k]]);
      if (!g) continue;
      for (const part of g.parts) {
        const n = part.length;
        for (let i = 0; i < n; i++) {
          const p = part[i];
          if ((v || ep) && Math.abs(p[0] - world[0]) <= tol && Math.abs(p[1] - world[1]) <= tol) {
            if (v) consider(p[0], p[1], 'vertex', 1);
            if (ep && (i === 0 || i === n - 1)) consider(p[0], p[1], 'endpoint', 2);
          }
          if (ed && i > 0) {
            const a = part[i - 1], dx = p[0] - a[0], dy = p[1] - a[1], len2 = dx * dx + dy * dy;
            if (len2 > 0 &&
                world[0] >= Math.min(a[0], p[0]) - tol && world[0] <= Math.max(a[0], p[0]) + tol &&
                world[1] >= Math.min(a[1], p[1]) - tol && world[1] <= Math.max(a[1], p[1]) + tol) {
              let t = ((world[0] - a[0]) * dx + (world[1] - a[1]) * dy) / len2;
              t = Math.max(0, Math.min(1, t));
              consider(a[0] + t * dx, a[1] + t * dy, 'edge');
            }
          }
        }
      }
    }
  }
  if (settings.snapIntersection) {
    const segs = index.segmentsNear({ minX: world[0] - tol, maxX: world[0] + tol, minY: world[1] - tol, maxY: world[1] + tol }, ids, cache);
    const cap = Math.min(segs.length, 120);
    for (let i = 0; i < cap; i++) for (let j = i + 1; j < cap; j++) {
      if (segs[i].entityId === segs[j].entityId) continue;
      if (!bboxIntersects(expandBBox({ minX: segs[i].minX, minY: segs[i].minY, maxX: segs[i].maxX, maxY: segs[i].maxY }, tol),
                          { minX: segs[j].minX, minY: segs[j].minY, maxX: segs[j].maxX, maxY: segs[j].maxY })) continue;
      const hit = segIntersection(segs[i], segs[j]);
      if (hit) consider(hit[0], hit[1], 'intersection', 3);
    }
  }
  return best ? { pt: (best as any).pt, label: (best as any).label } : { pt: world };
}

function pointToSegDist2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
  if (len2 === 0) return dist2(px, py, ax, ay);
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return dist2(px, py, ax + t * dx, ay + t * dy);
}
function pointInRing(px: number, py: number, ring: WorldPt[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / ((yj - yi) || 1e-12) + xi)) inside = !inside;
  }
  return inside;
}
export function entityHitFast(id: string, world: WorldPt, tol: number, kind: EditorEntity['kind'], cache: GeometryCache): boolean {
  const g = cache.get(id);
  if (!g) return false;
  const tol2 = tol * tol;
  for (const part of g.parts) {
    if (kind === 'Point') {
      for (const p of part) if (dist2(p[0], p[1], world[0], world[1]) <= tol2) return true;
    } else {
      for (let i = 1; i < part.length; i++) {
        if (pointToSegDist2(world[0], world[1], part[i - 1][0], part[i - 1][1], part[i][0], part[i][1]) <= tol2) return true;
      }
      if (kind !== 'LineString' && part.length >= 3 && pointInRing(world[0], world[1], part)) return true;
    }
  }
  return false;
}

/** Douglas-Peucker simplification in screen space for display only; never mutates document geometry. */
export function simplifyScreen(part: WorldPt[], toScreen: (p: WorldPt) => { x: number; y: number }, sqTol: number): { x: number; y: number }[] {
  const n = part.length;
  if (n < 3) return part.map(toScreen);
  const pts = new Array<{ x: number; y: number }>(n);
  for (let i = 0; i < n; i++) pts[i] = toScreen(part[i]);
  const keep = new Uint8Array(n);
  keep[0] = 1; keep[n - 1] = 1;
  const stack: Array<[number, number]> = [[0, n - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    if (e - s <= 1) continue;
    const ax = pts[s].x, ay = pts[s].y, bx = pts[e].x, by = pts[e].y;
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    let maxD = -1, idx = -1;
    for (let i = s + 1; i < e; i++) {
      const px = pts[i].x, py = pts[i].y;
      let d2: number;
      if (len2 === 0) d2 = (px - ax) * (px - ax) + (py - ay) * (py - ay);
      else {
        let t = ((px - ax) * dx + (py - ay) * dy) / len2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = px - (ax + t * dx), ey = py - (ay + t * dy);
        d2 = ex * ex + ey * ey;
      }
      if (d2 > maxD) { maxD = d2; idx = i; }
    }
    if (maxD > sqTol && idx >= 0) { keep[idx] = 1; stack.push([s, idx], [idx, e]); }
  }
  const out: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[i]);
  return out;
}

export function layerFlags(layers: Layer[]): Map<string, Layer> {
  return new Map(layers.map(l => [l.id, l]));
}

export function selectedBoxIds(
  box: BBox, ids: string[], index: SpatialIndex, cache: GeometryCache,
  mode: 'window' | 'cross', selectable: (id: string) => boolean
): string[] {
  const out: string[] = [];
  for (const idx of index.query(box)) {
    const id = ids[idx];
    if (!selectable(id)) continue;
    const g = cache.get(id);
    if (!g) continue;
    const b = g.bbox;
    if (mode === 'window' && !bboxContains(box, b)) continue;
    if (mode === 'cross' && !bboxIntersects(box, b)) continue;
    // exact vertex check for window/cross near edges
    let match = false;
    for (const part of g.parts) {
      if (mode === 'window') {
        for (const p of part) if (p[0] < box.minX || p[0] > box.maxX || p[1] < box.minY || p[1] > box.maxY) { match = false; break; }
        match = true;
      } else {
        for (const p of part) if (p[0] >= box.minX && p[0] <= box.maxX && p[1] >= box.minY && p[1] <= box.maxY) { match = true; break; }
        if (!match && bboxIntersects(box, b)) match = true; // bbox-level crossing
      }
      if (match) break;
    }
    if (match) out.push(id);
  }
  return out;
}

export function worldBBoxOfIds(ids: string[], cache: GeometryCache): BBox | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const id of ids) {
    const g = cache.get(id);
    if (!g) continue;
    const b = g.bbox;
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

export function worldToLonLatCached(x: number, y: number, crs: string): [number, number] {
  return worldToLonLat(x, y, crs);
}
