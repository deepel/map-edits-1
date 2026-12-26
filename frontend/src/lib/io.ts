import JSZip from 'jszip';
import { tessellatePolyline } from './dxfPolyline';
import type { EditorEntity, EditorProject, GeometryKind, Layer } from '../types';
import { closeRing, detectCrsFromGeoJson, ensureDef, looksLikeLonLat, looksLikeMetric, makeCoordinateTransform, normalizeImportedGeometry, nowIso, projectToWorld, toGeoJsonGeometry, uid, utmZoneForLonLat, WGS84, worldToLonLat } from './geo';

export interface ImportReport {
  filename: string;
  entityCount: number;
  byType: Record<string, number>;
  layers: string[];
  skipped: number;
  errors: string[];
  coordinateInterpretation: string;
  sourceCrs: string;
}

function asNumber(v: any): number | null {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function finiteCoords(coords: any): boolean {
  if (Array.isArray(coords)) {
    if (coords.length >= 2 && typeof coords[0] === 'number' && typeof coords[1] === 'number') {
      return coords.every((n) => typeof n === 'number' && Number.isFinite(n));
    }
    return coords.every(finiteCoords);
  }
  return false;
}

function sampleCoord(coords: any): number[] | null {
  if (Array.isArray(coords)) {
    if (coords.length >= 2 && typeof coords[0] === 'number' && typeof coords[1] === 'number') return coords as number[];
    for (const c of coords) { const s = sampleCoord(c); if (s) return s; }
  }
  return null;
}
function mapCoords(coords: any, fn: (c: number[]) => number[]): any {
  if (Array.isArray(coords)) {
    if (coords.length >= 2 && typeof coords[0] === 'number' && typeof coords[1] === 'number') return fn(coords as number[]);
    return coords.map((c) => mapCoords(c, fn));
  }
  return coords;
}

const PALETTE = ['#4aa3a1', '#7aa36f', '#c29a5b', '#9a86c7', '#5f8fcf', '#cf7a7a', '#6fb0c9', '#b59a7a', '#7fbf9a', '#b07fa0'];
export function pickColor(i: number): string { return PALETTE[i % PALETTE.length]; }

// Reusable validation for edited/exported geometry (canonical WGS84 in editor entities).
export function validateEditorEntity(e: EditorEntity, projectCrs: string): string[] {
  const issues: string[] = [];
  const crs = projectCrs || 'EPSG:32638';
  const isCoord = (c: any) => Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]);
  const checkRing = (ring: any): void => {
    if (!Array.isArray(ring) || ring.length < 4 || !ring.every(isCoord)) {
      issues.push('حلقه پلیگون معتبر نیست (حداقل ۴ نقطه بسته و مختصات عددی لازم است).');
      return;
    }
    const world = (ring as number[][]).map(c => projectToWorld(c[0], c[1], crs));
    if (!(ringArea2D(world) > 1e-6)) issues.push('مساحت پلیگون صفر یا نامعتبر است.');
    if (ringSelfIntersects(world)) issues.push('حلقه پلیگون خودبرخورد دارد.');
  };
  if (e.kind === 'Point') {
    if (!isCoord(e.coordinates)) issues.push('مختصات نقطه معتبر نیست.');
  } else if (e.kind === 'LineString') {
    const line = e.coordinates as any;
    if (!Array.isArray(line) || line.length < 2 || !line.every(isCoord)) issues.push('خط باید حداقل ۲ نقطه با مختصات عددی داشته باشد.');
  } else if (e.kind === 'Polygon') {
    const rings = e.coordinates as any;
    if (!Array.isArray(rings) || rings.length === 0) issues.push('پلیگون حلقه ندارد.');
    else for (const ring of rings) checkRing(ring);
  } else if (e.kind === 'MultiPolygon') {
    const polys = e.coordinates as any;
    if (!Array.isArray(polys) || polys.length === 0) issues.push('MultiPolygon پلیگون ندارد.');
    else for (const poly of polys) {
      if (!Array.isArray(poly) || poly.length === 0) { issues.push('یکی از پلیگون‌های MultiPolygon خالی است.'); continue; }
      for (const ring of poly) checkRing(ring);
    }
  } else {
    issues.push(`نوع هندسه ناشناخته: ${String((e as any).kind)}`);
  }
  return issues;
}

export function validateProjectGeometry(project: EditorProject): string[] {
  const layerNames = new Map(project.layers.map(l => [l.id, l.name]));
  const errors: string[] = [];
  for (const e of project.entities) {
    const issues = validateEditorEntity(e, project.meta.projectCrs);
    if (issues.length) errors.push(`${layerNames.get(e.layerId) || '؟'}/${e.id.slice(-6)}: ${issues.join('؛ ')}`);
  }
  return errors;
}

function ringArea2D(ring: number[][]): number {
  let area = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    area += (ring[j][0] * ring[i][1]) - (ring[i][0] * ring[j][1]);
  }
  return Math.abs(area / 2);
}

function segmentsIntersect(a: number[], b: number[], c: number[], d: number[]): boolean {
  // Proper intersection excluding shared endpoints
  const o = (p: number[], q: number[], r: number[]) => {
    const v = (q[1] - p[1]) * (r[0] - q[0]) - (q[0] - p[0]) * (r[1] - q[1]);
    if (Math.abs(v) < 1e-12) return 0;
    return v > 0 ? 1 : 2;
  };
  const onSeg = (p: number[], q: number[], r: number[]) => q[0] <= Math.max(p[0], r[0]) + 1e-12 && q[0] + 1e-12 >= Math.min(p[0], r[0]) && q[1] <= Math.max(p[1], r[1]) + 1e-12 && q[1] + 1e-12 >= Math.min(p[1], r[1]);
  const o1 = o(a, b, c), o2 = o(a, b, d), o3 = o(c, d, a), o4 = o(c, d, b);
  if (o1 !== o2 && o3 !== o4) {
    // exclude endpoint-touch
    const eps = 1e-9;
    const same = (p: number[], q: number[]) => Math.abs(p[0] - q[0]) < eps && Math.abs(p[1] - q[1]) < eps;
    if (same(a, c) || same(a, d) || same(b, c) || same(b, d)) return false;
    return true;
  }
  // collinear overlap (rare) - treat as invalid for ring self-intersection
  if (o1 === 0 && onSeg(a, c, b) && !((Math.abs(c[0]-a[0])<1e-9&&Math.abs(c[1]-a[1])<1e-9) || (Math.abs(c[0]-b[0])<1e-9&&Math.abs(c[1]-b[1])<1e-9))) return true;
  if (o2 === 0 && onSeg(a, d, b) && !((Math.abs(d[0]-a[0])<1e-9&&Math.abs(d[1]-a[1])<1e-9) || (Math.abs(d[0]-b[0])<1e-9&&Math.abs(d[1]-b[1])<1e-9))) return true;
  if (o3 === 0 && onSeg(c, a, d) && !((Math.abs(a[0]-c[0])<1e-9&&Math.abs(a[1]-c[1])<1e-9) || (Math.abs(a[0]-d[0])<1e-9&&Math.abs(a[1]-d[1])<1e-9))) return true;
  if (o4 === 0 && onSeg(c, b, d) && !((Math.abs(b[0]-c[0])<1e-9&&Math.abs(b[1]-c[1])<1e-9) || (Math.abs(b[0]-d[0])<1e-9&&Math.abs(b[1]-d[1])<1e-9))) return true;
  return false;
}

function ringSelfIntersects(ring: number[][]): boolean {
  // ring is closed [first == last]
  const n = ring.length - 1; // actual edges
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      // skip adjacent edges and first/last adjacency
      if (Math.abs(i - j) <= 1) continue;
      if (i === 0 && j === n - 1) continue;
      if (segmentsIntersect(ring[i], ring[i + 1], ring[j], ring[j + 1])) return true;
    }
  }
  return false;
}

function normalizeRootToFeatures(gj: any): { features: any[]; note?: string } {
  if (!gj || typeof gj !== 'object') throw new Error('ساختار JSON معتبر نیست.');
  if (gj.type === 'FeatureCollection') {
    if (!Array.isArray(gj.features)) throw new Error('FeatureCollection باید آرایه features داشته باشد.');
    return { features: gj.features };
  }
  if (gj.type === 'Feature') {
    return { features: [gj], note: 'ورودی یک Feature تکی بود (به FeatureCollection تبدیل شد).' };
  }
  if (typeof gj.type === 'string' && gj.coordinates !== undefined) {
    // raw geometry
    return { features: [{ type: 'Feature', properties: {}, geometry: gj }], note: 'ورودی یک Geometry خام بود (به Feature تبدیل شد).' };
  }
  if (Array.isArray(gj)) {
    // array of features or geometries
    const features: any[] = [];
    for (const item of gj) {
      if (item && item.type === 'Feature') features.push(item);
      else if (item && typeof item.type === 'string' && item.coordinates !== undefined) features.push({ type: 'Feature', properties: {}, geometry: item });
      else throw new Error('آرایه ورودی باید شامل Feature یا Geometry معتبر باشد.');
    }
    return { features, note: 'ورودی آرایه‌ای از Feature/Geometry بود.' };
  }
  throw new Error('ساختار ریشه GeoJSON پشتیبانی نمی‌شود. ساختارهای مجاز: FeatureCollection، Feature، Geometry، یا آرایه Featureها.');
}

export interface GeoJsonImportResult { entities: EditorEntity[]; layers: Layer[]; report: ImportReport }
export interface ImportProgress { done: number; total: number; entityCount: number; skipped: number }

/** Chunked generator so both the synchronous API and the Web Worker share one normalization path. */
export function* importGeoJsonSteps(text: string, filename: string, projectCrsRef: { value: string }, chunkSize = 2000): Generator<ImportProgress, GeoJsonImportResult, void> {
  let gj: any;
  try { gj = JSON.parse(text); } catch { throw new Error('فایل GeoJSON معتبر نیست (JSON قابل خواندن نیست).'); }
  const { features, note } = normalizeRootToFeatures(gj);

  const sourceCrs = detectCrsFromGeoJson(gj);
  ensureDef(sourceCrs);
  const byType: Record<string, number> = {};
  const errors: string[] = [];
  if (note) errors.push(note);
  const entities: EditorEntity[] = [];
  const layerNames = new Map<string, Layer>();
  let skipped = 0;
  let detectedProjectCrs: string | null = null;
  let assumedMetricCrs = false;
  let metricWarningAdded = false;
  const addError = (msg: string) => { if (errors.length < 200) errors.push(msg); };

  for (let i = 0; i < features.length; i++) {
    const f: any = features[i];
    const stamp = nowIso();
    if (!f || f.type !== 'Feature') { skipped++; addError(`ردیف ${i + 1}: Feature معتبر نیست.`); continue; }
    const geom = f.geometry;
    if (!geom || typeof geom.type !== 'string') { skipped++; addError(`ردیف ${i + 1}: هندسه ندارد.`); continue; }
    const parts = normalizeImportedGeometry(geom.type, geom.coordinates);
    if (parts.length === 0) { skipped++; addError(`ردیف ${i + 1}: نوع هندسه پشتیبانی نمی‌شود (${geom.type}).`); continue; }
    for (const part of parts) {
      if (!finiteCoords(part.coordinates)) { skipped++; addError(`ردیف ${i + 1}: مختصات نامعتبر یا غیرعدد.`); continue; }
      let coordsWgs84: any = part.coordinates;
      let actualSource = sourceCrs;
      const sample = sampleCoord(part.coordinates);
      if (sample) {
        if (sourceCrs === WGS84 && looksLikeMetric(sample[0], sample[1])) {
          actualSource = 'EPSG:32638';
          ensureDef(actualSource);
          assumedMetricCrs = true;
          if (!metricWarningAdded) {
            metricWarningAdded = true;
            addError('CRS اعلام نشده اما مختصات متریک به نظر می‌رسد؛ موقتاً EPSG:32638 فرض شد (در صورت نیاز CRS مبدا را اصلاح کنید).');
          }
        }
        if (actualSource !== WGS84) {
          ensureDef(actualSource);
          const toWgs = makeCoordinateTransform(actualSource, WGS84);
          coordsWgs84 = mapCoords(part.coordinates, (c) => {
            const [lon, lat] = toWgs(c);
            return [lon, lat, ...c.slice(2)];
          });
        } else if (!looksLikeLonLat(sample[0], sample[1])) {
          addError(`ردیف ${i + 1}: مختصات خارج از دامنه WGS84 است.`);
        }
        if (!detectedProjectCrs) {
          const s = sampleCoord(coordsWgs84);
          if (s && looksLikeLonLat(s[0], s[1])) detectedProjectCrs = utmZoneForLonLat(s[0], s[1]);
        }
      }

      if (part.kind === 'LineString') {
        const line = coordsWgs84 as number[][];
        if (line.length < 2) { skipped++; addError(`ردیف ${i + 1}: خط باید حداقل ۲ نقطه داشته باشد.`); continue; }
        const clean = line.filter((p, idx) => idx === 0 || Math.abs(p[0] - line[idx - 1][0]) > 1e-12 || Math.abs(p[1] - line[idx - 1][1]) > 1e-12);
        if (clean.length < 2) { skipped++; addError(`ردیف ${i + 1}: خط پس از حذف نقاط تکراری معتبر نیست.`); continue; }
        coordsWgs84 = clean;
      }
      if (part.kind === 'Polygon') {
        coordsWgs84 = (coordsWgs84 as number[][][]).map((ring) => closeRing(ring.map((c) => [c[0], c[1]])));
        const outer = coordsWgs84[0];
        if (!outer || outer.length < 4) { skipped++; addError(`ردیف ${i + 1}: حلقه پلیگون معتبر نیست.`); continue; }
        const checkCrs = actualSource === 'LOCAL' ? 'LOCAL' : (detectedProjectCrs || projectCrsRef.value || 'EPSG:32638');
        let areaOk = true;
        let selfInt = false;
        try {
          const ringWorld = (outer as number[][]).map((c) => projectToWorld(c[0], c[1], checkCrs));
          if (!(ringArea2D(ringWorld) > 1e-6)) areaOk = false;
          else selfInt = ringSelfIntersects(ringWorld);
        } catch { /* if projection fails, skip checks */ }
        if (!areaOk) { skipped++; addError(`ردیف ${i + 1}: مساحت پلیگون صفر یا نامعتبر است.`); continue; }
        if (selfInt) { skipped++; addError(`ردیف ${i + 1}: حلقه پلیگون خودبرخورد دارد.`); continue; }
      }
      if (part.kind === 'Point') {
        const c = coordsWgs84 as number[];
        if (!Array.isArray(c) || c.length < 2) { skipped++; addError(`ردیف ${i + 1}: نقطه معتبر نیست.`); continue; }
      }

      byType[part.kind] = (byType[part.kind] || 0) + 1;
      const props = (f.properties && typeof f.properties === 'object') ? { ...f.properties } : {};
      const layerName = String(props.layer || props.Layer || props.LAYER || props.layer_name || filename.replace(/\.[^.]+$/, ''));
      if (!layerNames.has(layerName)) {
        layerNames.set(layerName, {
          id: uid('lyr'), name: layerName, color: pickColor(layerNames.size),
          visible: true, frozen: false, selectable: true, locked: false, kind: part.kind, sourceFile: filename
        });
      }
      const layer = layerNames.get(layerName)!;
      if (layer.kind && layer.kind !== part.kind) layer.kind = 'Mixed';
      const sourceId = props.shop_id ?? props.id ?? props.fid ?? props.ID ?? f.id;
      entities.push({
        id: uid('ent'),
        layerId: layer.id,
        kind: part.kind,
        coordinates: coordsWgs84,
        properties: props,
        sourceId: sourceId != null ? String(sourceId) : undefined,
        sourceFile: filename,
        sourceCrs: actualSource,
        createdAt: stamp,
        updatedAt: stamp
      });
    }
    if ((i + 1) % chunkSize === 0) yield { done: i + 1, total: features.length, entityCount: entities.length, skipped };
  }

  if (entities.length === 0) {
    throw new Error('هیچ عارضه معتبری وارد نشد.' + (errors.length ? ('\n' + errors.slice(0, 8).join('\n')) : ''));
  }

  const isWgs84Project = (v: string) => v === WGS84 || v === 'WGS84';
  if (detectedProjectCrs && (isWgs84Project(projectCrsRef.value) || !projectCrsRef.value)) projectCrsRef.value = detectedProjectCrs;
  if (assumedMetricCrs && (isWgs84Project(projectCrsRef.value) || !projectCrsRef.value)) projectCrsRef.value = 'EPSG:32638';

  const layers = Array.from(layerNames.values());
  const group: Layer = { id: uid('grp'), name: filename, color: '#8aa0b5', visible: true, frozen: false, selectable: true, locked: false, kind: 'Mixed', sourceFile: filename, parentId: null };
  for (const l of layers) l.parentId = group.id;

  return {
    entities,
    layers: [group, ...layers],
    report: {
      filename,
      entityCount: entities.length,
      byType,
      layers: layers.map((l) => l.name),
      skipped,
      errors,
      coordinateInterpretation: sourceCrs === WGS84 ? 'WGS84 (lon/lat)' : `${sourceCrs} → WGS84`,
      sourceCrs: assumedMetricCrs ? `${sourceCrs} (فرض: EPSG:32638 برای مختصات متریک بدون CRS)` : sourceCrs
    }
  };
}

export function importGeoJsonText(text: string, filename: string, projectCrsRef: { value: string }): GeoJsonImportResult {
  const gen = importGeoJsonSteps(text, filename, projectCrsRef);
  let step = gen.next();
  while (!step.done) step = gen.next();
  return step.value;
}

// ---------- DXF (minimal) ----------
function parseDxfPairs(text: string): Array<{ code: number; value: string }> {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const pairs: Array<{ code: number; value: string }> = [];
  for (let i = 0; i < lines.length - 1; i += 2) {
    const code = parseInt(lines[i].trim(), 10);
    if (!Number.isFinite(code)) continue;
    pairs.push({ code, value: lines[i + 1].trim() });
  }
  return pairs;
}

export function importDxfText(text: string, filename: string, projectCrsRef: { value: string }, sourceCrs: string): { entities: EditorEntity[]; layers: Layer[]; report: ImportReport } {
  const pairs = parseDxfPairs(text);
  const entities: EditorEntity[] = [];
  const byType: Record<string, number> = {};
  const errors: string[] = [];
  let skipped = 0;
  const layerNames = new Map<string, Layer>();
  const normalizedSourceCrs = (sourceCrs || 'LOCAL').trim().toUpperCase() === 'LOCAL' ? 'LOCAL' : sourceCrs.trim();

  let inEntities = false;
  let i = 0;
  const get = (idx: number) => pairs[idx];
  while (i < pairs.length) {
    const p = get(i);
    if (p.code === 0 && p.value === 'SECTION') {
      const n = get(i + 1);
      inEntities = !!(n && n.code === 2 && n.value === 'ENTITIES');
      i += 2; continue;
    }
    if (inEntities && p.code === 0 && p.value === 'ENDSEC') { inEntities = false; i++; continue; }
    if (inEntities && p.code === 0) {
      const etype = p.value;
      const ep: Array<{ code: number; value: string }> = [];
      let j = i + 1;
      while (j < pairs.length && pairs[j].code !== 0) { ep.push(pairs[j]); j++; }
      if (etype === 'POLYLINE') {
        const flags = Number(ep.find(p => p.code === 70)?.value || 0);
        const vertices: Array<Array<{ code: number; value: string }>> = [];
        while (j < pairs.length && pairs[j].code === 0 && pairs[j].value === 'VERTEX') {
          let end = j + 1;
          while (end < pairs.length && pairs[end].code !== 0) end++;
          vertices.push(pairs.slice(j + 1, end));
          j = end;
        }
        const hasSeqend = j < pairs.length && pairs[j].code === 0 && pairs[j].value === 'SEQEND';
        if (hasSeqend) {
          j++;
          while (j < pairs.length && pairs[j].code !== 0) j++;
        }
        const mesh = (flags & (16 | 64 | 8)) !== 0 || vertices.some(v => (Number(v.find(p => p.code === 70)?.value || 0) & (64 | 128 | 32)) !== 0);
        if (mesh || !hasSeqend || vertices.length < 2) {
          skipped++;
          byType['unsupported:POLYLINE'] = (byType['unsupported:POLYLINE'] || 0) + 1;
          errors.push(mesh ? 'POLYLINE 3D/mesh/polyface پشتیبانی نمی‌شود.' : 'POLYLINE ناقص یا بدون VERTEX/SEQEND است.');
        } else {
          try {
            const out = dxfEntityToEditor('POLYLINE', [...ep.filter(p => p.code !== 10 && p.code !== 20 && p.code !== 42), ...vertices.flat()], filename, normalizedSourceCrs, layerNames, projectCrsRef);
            if (out && out !== 'unsupported') { entities.push(out); byType[out.kind] = (byType[out.kind] || 0) + 1; }
            else { skipped++; errors.push('POLYLINE نامعتبر است.'); }
          } catch (e: any) { skipped++; errors.push('POLYLINE: ' + (e?.message || 'خطا')); }
        }
        i = j; continue;
      }
      try {
        const out = dxfEntityToEditor(etype, ep, filename, normalizedSourceCrs, layerNames, projectCrsRef);
        if (out === 'unsupported') { skipped++; byType[`unsupported:${etype}`] = (byType[`unsupported:${etype}`] || 0) + 1; errors.push(`موجودیت ${etype} پشتیبانی نمی‌شود و رد شد.`); }
        else if (out) { entities.push(out); byType[out.kind] = (byType[out.kind] || 0) + 1; }
        else { skipped++; errors.push(`${etype}: موجودیت نامعتبر یا ناقص است.`); }
      } catch (e: any) {
        skipped++; errors.push(`${etype}: ${e?.message || 'خطا'}`);
      }
      i = j; continue;
    }
    i++;
  }

  if (entities.length === 0) {
    throw new Error('هیچ موجودیت پشتیبانی‌شده‌ای در DXF پیدا نشد.' + (errors.length ? ('\n' + errors.slice(0, 8).join('\n')) : ''));
  }

  const layers = Array.from(layerNames.values());
  const group: Layer = { id: uid('grp'), name: filename, color: '#8aa0b5', visible: true, frozen: false, selectable: true, locked: false, kind: 'Mixed', sourceFile: filename, parentId: null };
  for (const l of layers) l.parentId = group.id;

  return {
    entities,
    layers: [group, ...layers],
    report: {
      filename,
      entityCount: entities.length,
      byType,
      layers: layers.map((l) => l.name),
      skipped,
      errors,
      coordinateInterpretation: normalizedSourceCrs === 'LOCAL' ? 'مختصات محلی/بدون مرجع (LOCAL)' : `${normalizedSourceCrs} → WGS84`,
      sourceCrs: normalizedSourceCrs
    }
  };
}

function getLayerName(ep: Array<{ code: number; value: string }>, fallback: string): string {
  const p = ep.find((x) => x.code === 8);
  return p?.value || fallback;
}
function ensureLayer(layerNames: Map<string, Layer>, name: string, filename: string, kind: GeometryKind): Layer {
  if (!layerNames.has(name)) {
    layerNames.set(name, { id: uid('lyr'), name, color: pickColor(layerNames.size), visible: true, frozen: false, selectable: true, locked: false, kind, sourceFile: filename });
  }
  const l = layerNames.get(name)!;
  if (l.kind && l.kind !== kind) l.kind = 'Mixed';
  return l;
}
function coordToWgs84(x: number, y: number, sourceCrs: string, projectCrsRef: { value: string }): number[] {
  if (sourceCrs === 'LOCAL') {
    if (projectCrsRef.value === WGS84 || projectCrsRef.value === 'WGS84') projectCrsRef.value = 'LOCAL';
    return [x, y];
  }
  const [lon, lat] = makeCoordinateTransform(sourceCrs, WGS84)([x, y]);
  if ((projectCrsRef.value === WGS84 || projectCrsRef.value === 'WGS84') && looksLikeLonLat(lon, lat)) projectCrsRef.value = utmZoneForLonLat(lon, lat);
  return [lon, lat];
}

function dxfEntityToEditor(etype: string, ep: Array<{ code: number; value: string }>, filename: string, sourceCrs: string, layerNames: Map<string, Layer>, projectCrsRef: { value: string }): EditorEntity | 'unsupported' | null {
  const ln = getLayerName(ep, filename.replace(/\.[^.]+$/, ''));
  if (etype === 'LINE') {
    const x1 = asNumber(ep.find(p => p.code === 10)?.value);
    const y1 = asNumber(ep.find(p => p.code === 20)?.value);
    const x2 = asNumber(ep.find(p => p.code === 11)?.value);
    const y2 = asNumber(ep.find(p => p.code === 21)?.value);
    if ([x1, y1, x2, y2].some(v => v == null)) return null;
    const layer = ensureLayer(layerNames, ln, filename, 'LineString');
    return { id: uid('ent'), layerId: layer.id, kind: 'LineString', coordinates: [coordToWgs84(x1!, y1!, sourceCrs, projectCrsRef), coordToWgs84(x2!, y2!, sourceCrs, projectCrsRef)], properties: { layer: ln }, sourceFile: filename, sourceCrs, createdAt: nowIso(), updatedAt: nowIso() };
  }
  if (etype === 'LWPOLYLINE' || etype === 'POLYLINE') {
    const vertices: Array<{ x: number; y: number; bulge: number }> = [];
    let vertex: { x: number; y: number; bulge: number } | null = null;
    for (const pair of ep) {
      if (pair.code === 10) {
        const x = asNumber(pair.value);
        if (x == null) return null;
        vertex = { x, y: NaN, bulge: 0 }; vertices.push(vertex);
      } else if (pair.code === 20 && vertex) {
        vertex.y = asNumber(pair.value) ?? NaN;
      } else if (pair.code === 42 && vertex) {
        vertex.bulge = asNumber(pair.value) ?? NaN;
      }
    }
    if (vertices.length < 2 || vertices.some(v => ![v.x, v.y, v.bulge].every(Number.isFinite))) return null;
    const closedFlag = ep.find(p => p.code === 70);
    const isClosed = closedFlag ? (parseInt(closedFlag.value, 10) & 1) === 1 : (vertices.length > 2 && vertices[0].x === vertices.at(-1)!.x && vertices[0].y === vertices.at(-1)!.y);
    const pts = tessellatePolyline(vertices, isClosed).map(([x,y]) => coordToWgs84(x, y, sourceCrs, projectCrsRef));
    const dxfPolyline = { type: etype as 'POLYLINE' | 'LWPOLYLINE', vertices, closed: isClosed, sourceCrs, valid: true };
    if (isClosed) {
      const layer = ensureLayer(layerNames, ln, filename, 'Polygon');
      return { id: uid('ent'), layerId: layer.id, kind: 'Polygon', coordinates: [closeRing(pts)], dxfPolyline, properties: { layer: ln }, sourceFile: filename, sourceCrs, createdAt: nowIso(), updatedAt: nowIso() };
    }
    const layer = ensureLayer(layerNames, ln, filename, 'LineString');
    return { id: uid('ent'), layerId: layer.id, kind: 'LineString', coordinates: pts, dxfPolyline, properties: { layer: ln }, sourceFile: filename, sourceCrs, createdAt: nowIso(), updatedAt: nowIso() };
  }
  if (etype === 'CIRCLE') {
    const cx = asNumber(ep.find(p => p.code === 10)?.value);
    const cy = asNumber(ep.find(p => p.code === 20)?.value);
    const r = asNumber(ep.find(p => p.code === 40)?.value);
    if (cx == null || cy == null || r == null || r <= 0) return null;
    const pts: number[][] = [];
    const steps = 48;
    for (let k = 0; k < steps; k++) {
      const a = (k / steps) * Math.PI * 2;
      pts.push(coordToWgs84(cx + r * Math.cos(a), cy + r * Math.sin(a), sourceCrs, projectCrsRef));
    }
    pts.push([...pts[0]]);
    const layer = ensureLayer(layerNames, ln, filename, 'Polygon');
    return { id: uid('ent'), layerId: layer.id, kind: 'Polygon', coordinates: [pts], properties: { layer: ln, _dxf: 'CIRCLE', _note: 'تقریب دایره با چندضلعی' }, sourceFile: filename, sourceCrs, createdAt: nowIso(), updatedAt: nowIso() };
  }
  if (etype === 'ARC') {
    const cx = asNumber(ep.find(p => p.code === 10)?.value);
    const cy = asNumber(ep.find(p => p.code === 20)?.value);
    const r = asNumber(ep.find(p => p.code === 40)?.value);
    const a1 = asNumber(ep.find(p => p.code === 50)?.value);
    const a2 = asNumber(ep.find(p => p.code === 51)?.value);
    if ([cx, cy, r, a1, a2].some(v => v == null) || r! <= 0) return null;
    let start = (a1! * Math.PI) / 180;
    let end = (a2! * Math.PI) / 180;
    if (end <= start) end += Math.PI * 2;
    const steps = Math.max(12, Math.ceil(((end - start) / (Math.PI * 2)) * 48));
    const pts: number[][] = [];
    for (let k = 0; k <= steps; k++) {
      const a = start + ((end - start) * k) / steps;
      pts.push(coordToWgs84(cx! + r! * Math.cos(a), cy! + r! * Math.sin(a), sourceCrs, projectCrsRef));
    }
    const layer = ensureLayer(layerNames, ln, filename, 'LineString');
    return { id: uid('ent'), layerId: layer.id, kind: 'LineString', coordinates: pts, properties: { layer: ln, _dxf: 'ARC', _note: 'تقریب کمان با خط شکسته' }, sourceFile: filename, sourceCrs, createdAt: nowIso(), updatedAt: nowIso() };
  }
  if (['POINT', 'SPLINE', 'ELLIPSE', 'INSERT', 'HATCH', 'TEXT', 'MTEXT', 'DIMENSION', 'SOLID', '3DFACE', 'POLYLINE3D', 'HELIX'].includes(etype)) return 'unsupported';
  return null;
}

// ---------- EXPORT ----------
export function exportProjectAsGeoJson(project: EditorProject, layerIds: string[] | null, entityIds: string[] | null, visibleOnly = false): string {
  const layers = new Map(project.layers.map(l => [l.id, l]));
  const features = project.entities
    .filter(e => !layerIds || layerIds.includes(e.layerId))
    .filter(e => !entityIds || entityIds.includes(e.id))
    .filter(e => !visibleOnly || (!e.hidden && (layers.get(e.layerId)?.visible ?? true)))
    .map((e) => {
      const layer = layers.get(e.layerId);
      return {
        type: 'Feature',
        id: e.sourceId || e.id,
        properties: {
          ...e.properties,
          _editor_id: e.id,
          _editor_layer: layer?.name || e.layerId,
          _source_id: e.sourceId ?? null,
          _source_file: e.sourceFile ?? null,
          _source_crs: e.sourceCrs ?? null
        },
        geometry: toGeoJsonGeometry(e)
      };
    });
  return JSON.stringify({ type: 'FeatureCollection', features }, null, 2);
}

export async function exportProjectAsZip(project: EditorProject, layerIds: string[] | null, visibleOnly = false): Promise<Blob> {
  const zip = new JSZip();
  const leafLayers = project.layers.filter(l => !project.layers.some(c => c.parentId === l.id));
  const exportLayers = (layerIds ? leafLayers.filter(l => layerIds.includes(l.id) || (l.parentId && layerIds.includes(l.parentId))) : leafLayers);
  const manifest: any = { project: project.meta, exportedAt: nowIso(), layers: [] };
  for (const layer of exportLayers) {
    const ents = project.entities.filter(e => e.layerId === layer.id);
    const gj = exportProjectAsGeoJson(project, [layer.id], null, visibleOnly);
    const safe = (layer.name || layer.id).replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80) || 'layer';
    const fileName = `${safe}.geojson`;
    zip.file(fileName, gj);
    manifest.layers.push({ name: layer.name, file: fileName, geometryType: layer.kind || 'Mixed', count: ents.length, sourceFile: layer.sourceFile || null });
  }
  zip.file('project-manifest.json', JSON.stringify(manifest, null, 2));
  return zip.generateAsync({ type: 'blob' });
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
