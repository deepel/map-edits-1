import proj4 from 'proj4';
import type { EditorEntity, GeometryKind, LngLat, WorldPt } from '../types';

export const WGS84 = 'EPSG:4326';

const UTM: Record<number, string> = {
  32637: '+proj=utm +zone=37 +datum=WGS84 +units=m +no_defs',
  32638: '+proj=utm +zone=38 +datum=WGS84 +units=m +no_defs',
  32639: '+proj=utm +zone=39 +datum=WGS84 +units=m +no_defs',
  32640: '+proj=utm +zone=40 +datum=WGS84 +units=m +no_defs',
  32641: '+proj=utm +zone=41 +datum=WGS84 +units=m +no_defs'
};
for (const [code, def] of Object.entries(UTM)) {
  if (!proj4.defs(`EPSG:${code}`)) proj4.defs(`EPSG:${code}`, def);
}

const projCache = new Map<string, any>();
const transformCache = new Map<string, ((c: number[]) => number[]) | null>();

export function ensureDef(code: string, def?: string) {
  if (def) { proj4.defs(code, def); projCache.delete(code); transformCache.clear(); return; }
  if (proj4.defs(code)) return;
  const m = code.match(/EPSG:(\d+)/);
  if (m) {
    const n = Number(m[1]);
    if (UTM[n]) { proj4.defs(code, UTM[n]); projCache.delete(code); transformCache.clear(); }
  }
}

function getProj(code: string): any {
  let p = projCache.get(code);
  if (!p) { p = (proj4 as any)(code); projCache.set(code, p); }
  return p;
}

/** Cached coordinate transformer; avoids re-parsing CRS definitions on every vertex. */
export function makeCoordinateTransform(from: string, to: string): (c: number[]) => number[] {
  const key = `${from}=>${to}`;
  if (transformCache.has(key)) return transformCache.get(key)!;
  ensureDef(from); ensureDef(to);
  const identity = (c: number[]) => [c[0], c[1]];
  const fn: (c: number[]) => number[] =
    from === to || from === 'LOCAL' || to === 'LOCAL' || !proj4.defs(from) || !proj4.defs(to)
      ? identity
      : (() => { const a = getProj(from), b = getProj(to); return (c: number[]) => (proj4 as any)(a, b, c) as number[]; })();
  transformCache.set(key, fn);
  return fn;
}

export function utmZoneForLonLat(lon: number, lat: number): string {
  const zone = Math.max(1, Math.min(60, Math.floor((lon + 180) / 6) + 1));
  return `EPSG:${lat >= 0 ? 32600 + zone : 32700 + zone}`;
}

export function projectToWorld(lon: number, lat: number, projectCrs: string): WorldPt {
  if (projectCrs === WGS84 || projectCrs === 'LOCAL') return [lon, lat];
  const [x, y] = makeCoordinateTransform(WGS84, projectCrs)([lon, lat]);
  return [x, y];
}

export function worldToLonLat(x: number, y: number, projectCrs: string): LngLat {
  if (projectCrs === WGS84 || projectCrs === 'LOCAL') return [x, y];
  const [lon, lat] = makeCoordinateTransform(projectCrs, WGS84)([x, y]);
  return [lon, lat];
}

export function detectCrsFromGeoJson(gj: any): string {
  const name = gj?.crs?.properties?.name;
  if (typeof name === 'string') {
    const m = name.match(/EPSG::?(\d+)/i);
    if (m) return `EPSG:${m[1]}`;
  }
  return WGS84;
}

export function looksLikeLonLat(x: number, y: number): boolean {
  return Math.abs(x) <= 180 && Math.abs(y) <= 90;
}

export function looksLikeMetric(x: number, y: number): boolean {
  return Math.abs(x) > 180 || Math.abs(y) > 90;
}

export function uid(prefix = 'e'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function nowIso(): string { return new Date().toISOString(); }

export function entityWorldPoints(entity: EditorEntity, projectCrs: string): WorldPt[][] {
  const toW = (c: number[]) => projectToWorld(c[0], c[1], projectCrs);
  if (entity.kind === 'Point') {
    const c = entity.coordinates as number[];
    return [[toW(c)]];
  }
  if (entity.kind === 'LineString') {
    return [(entity.coordinates as number[][]).map(toW)];
  }
  if (entity.kind === 'Polygon') {
    const rings = entity.coordinates as number[][][];
    return rings.map((ring) => ring.map(toW));
  }
  // MultiPolygon
  const polys = entity.coordinates as unknown as number[][][][];
  return polys.flatMap((poly) => poly.map((ring) => ring.map(toW)));
}

export function bboxOfEntities(entities: EditorEntity[], projectCrs: string): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let found = false;
  for (const e of entities) {
    for (const part of entityWorldPoints(e, projectCrs)) {
      for (const [x, y] of part) {
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        found = true;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  return found ? { minX, minY, maxX, maxY } : null;
}

export function centroidOfWorldPoints(pts: WorldPt[]): WorldPt {
  if (pts.length === 0) return [0, 0];
  let x = 0, y = 0;
  for (const p of pts) { x += p[0]; y += p[1]; }
  return [x / pts.length, y / pts.length];
}

export function polygonAreaWorld(ring: WorldPt[]): number {
  let area = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    area += (ring[j][0] * ring[i][1]) - (ring[i][0] * ring[j][1]);
  }
  return Math.abs(area / 2);
}

export function isClosedRing(ring: number[][]): boolean {
  if (ring.length < 2) return false;
  const a = ring[0], b = ring[ring.length - 1];
  return Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
}

export function closeRing(ring: number[][]): number[][] {
  if (ring.length === 0) return ring;
  if (isClosedRing(ring)) return ring;
  return [...ring, [...ring[0]]];
}

export function ensurePolygonRings(coords: number[][]): number[][][] {
  const ring = closeRing(coords.map((c) => [c[0], c[1]]));
  return [ring];
}

export function geomKindFromGeoJson(type: string): GeometryKind | null {
  if (type === 'Point' || type === 'MultiPoint') return 'Point';
  if (type === 'LineString' || type === 'MultiLineString') return 'LineString';
  if (type === 'Polygon' || type === 'MultiPolygon') return 'Polygon';
  return null;
}

export function normalizeImportedGeometry(type: string, coordinates: any): { kind: GeometryKind; coordinates: any }[] {
  switch (type) {
    case 'Point':
      return [{ kind: 'Point', coordinates: coordinates as number[] }];
    case 'MultiPoint':
      return (coordinates as number[][]).map((c) => ({ kind: 'Point', coordinates: c }));
    case 'LineString':
      return [{ kind: 'LineString', coordinates: coordinates as number[][] }];
    case 'MultiLineString':
      return (coordinates as number[][][]).map((line) => ({ kind: 'LineString', coordinates: line }));
    case 'Polygon':
      return [{ kind: 'Polygon', coordinates: coordinates as number[][][] }];
    case 'MultiPolygon':
      return (coordinates as number[][][][]).map((poly) => ({ kind: 'Polygon', coordinates: poly }));
    default:
      return [];
  }
}

export function toGeoJsonGeometry(entity: EditorEntity): any {
  if (entity.kind === 'Point') return { type: 'Point', coordinates: entity.coordinates as number[] };
  if (entity.kind === 'LineString') return { type: 'LineString', coordinates: entity.coordinates as number[][] };
  if (entity.kind === 'Polygon') return { type: 'Polygon', coordinates: entity.coordinates as number[][][] };
  return { type: 'MultiPolygon', coordinates: entity.coordinates as unknown as number[][][][] } as any;
}



const PALETTE = ['#4aa3a1','#7aa36f','#c29a5b','#9a86c7','#5f8fcf','#cf7a7a','#6fb0c9','#b59a7a','#7fbf9a','#b07fa0'];
export function pickColor(i: number): string { return PALETTE[i % PALETTE.length]; }


