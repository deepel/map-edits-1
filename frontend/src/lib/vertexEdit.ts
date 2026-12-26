import type { EditorEntity } from '../types';

export function moveVertex(entity: EditorEntity, partIndex: number, vertexIndex: number, point: number[]): EditorEntity {
  if (!Number.isInteger(partIndex) || !Number.isInteger(vertexIndex) || partIndex < 0 || vertexIndex < 0 || point.length < 2 || !point.slice(0, 2).every(Number.isFinite)) return entity;
  let coordinates: EditorEntity['coordinates'];
  const p = [point[0], point[1]];
  const same = (v: number[]) => v[0] === p[0] && v[1] === p[1];
  const replace = (ring: number[][], i: number): number[][] | null => {
    if (i >= ring.length) return null;
    if (same(ring[i])) return ring;
    const next = ring.slice();
    const closed = ring.length > 1 && ring[0][0] === ring.at(-1)![0] && ring[0][1] === ring.at(-1)![1];
    next[i] = p;
    if (closed && i === 0) next[next.length - 1] = p.slice();
    if (closed && i === next.length - 1) next[0] = p.slice();
    return next;
  };
  if (entity.kind === 'Point') {
    if (partIndex || vertexIndex) return entity;
    if (same(entity.coordinates as number[])) return entity;
    coordinates = p;
  } else if (entity.kind === 'LineString') {
    if (partIndex) return entity;
    const next = replace(entity.coordinates as number[][], vertexIndex);
    if (!next || next === entity.coordinates) return entity;
    coordinates = next;
  } else if (entity.kind === 'Polygon') {
    const rings = entity.coordinates as number[][][];
    if (!rings[partIndex]) return entity;
    const next = replace(rings[partIndex], vertexIndex);
    if (!next || next === rings[partIndex]) return entity;
    const copy = rings.slice(); copy[partIndex] = next; coordinates = copy;
  } else {
    const polys = entity.coordinates as number[][][][];
    let remaining = partIndex;
    let found = false;
    const copy = polys.slice();
    for (let i = 0; i < polys.length; i++) {
      if (remaining < polys[i].length) {
        const next = replace(polys[i][remaining], vertexIndex);
        if (!next || next === polys[i][remaining]) return entity;
        copy[i] = polys[i].slice(); copy[i][remaining] = next; found = true; break;
      }
      remaining -= polys[i].length;
    }
    if (!found) return entity;
    coordinates = copy;
  }
  return { ...entity, coordinates, ...(entity.dxfPolyline ? { dxfPolyline: { ...entity.dxfPolyline, valid: false } } : {}) };
}

export function flatVertexAddress(entity: EditorEntity, index: number): { partIndex: number; vertexIndex: number } | null {
  if (!Number.isInteger(index) || index < 0) return null;
  const lengths = entity.kind === 'Point' ? [1] : entity.kind === 'LineString' ? [(entity.coordinates as number[][]).length]
    : entity.kind === 'Polygon' ? (entity.coordinates as number[][][]).map(r => r.length)
    : (entity.coordinates as number[][][][]).flatMap(poly => poly.map(r => r.length));
  for (let partIndex = 0; partIndex < lengths.length; partIndex++) {
    if (index < lengths[partIndex]) return { partIndex, vertexIndex: index };
    index -= lengths[partIndex];
  }
  return null;
}
