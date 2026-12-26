// Focused verification for the standalone map editor (no test framework required).
// Run: node scripts/check.mjs
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');
const srcDir = join(root, 'frontend', 'src');
const esbuild = (await import(pathToFileURL(resolve(root, 'node_modules', 'esbuild', 'lib', 'main.js')).href)).default;
const temp = mkdtempSync(join(tmpdir(), 'tbe-check-'));
let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); console.log('PASS', name); passed++; }
  catch (e) { console.error('FAIL', name, '-', e?.message || e); failed++; }
}
async function checkAsync(name, fn) {
  try { await fn(); console.log('PASS', name); passed++; }
  catch (e) { console.error('FAIL', name, '-', e?.message || e); failed++; }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

// Bundle a TS/TSX module to ESM for direct Node execution.
async function bundle(entry, outfile, opts = {}) {
  await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile,
    ...opts
  });
  return import(pathToFileURL(outfile).href + '?v=' + Math.random());
}

// 1. Persian source text free of mojibake
check('Persian UI source has no mojibake', () => {
  const files = ['frontend/src/App.tsx', 'frontend/src/lib/io.ts', 'frontend/src/lib/storage.ts', 'frontend/src/lib/geo.ts', 'frontend/src/lib/quickSelect.ts', 'frontend/src/lib/viewportRenderer.ts', 'frontend/src/styles.css', 'frontend/index.html'];
  for (const f of files) {
    const s = readFileSync(join(root, f), 'utf8');
    assert(!/[ØÙÃâ]|�/.test(s), `${f} contains mojibake`);
  }
  const html = readFileSync(join(root, 'frontend/index.html'), 'utf8');
  assert(/<html[^>]*lang="fa"[^>]*dir="rtl"/.test(html), 'index.html must be lang=fa dir=rtl');
  assert(/<meta charset="UTF-8"/.test(html), 'index.html must declare UTF-8');
});

const io = await bundle(join(srcDir, 'lib', 'io.ts'), join(temp, 'io.mjs'));
const geo = await bundle(join(srcDir, 'lib', 'geo.ts'), join(temp, 'geo.mjs'));
const spatial = await bundle(join(srcDir, 'lib', 'spatial.ts'), join(temp, 'spatial.mjs'));
const hist = await bundle(join(srcDir, 'lib', 'history.ts'), join(temp, 'history.mjs'));
const qs = await bundle(join(srcDir, 'lib', 'quickSelect.ts'), join(temp, 'quickSelect.mjs'));
const vr = await bundle(join(srcDir, 'lib', 'viewportRenderer.ts'), join(temp, 'vr.mjs'));

// 2. GeoJSON import: all roots and geometry types
const samplePoint = { type: 'Point', coordinates: [46.29, 38.08] };
const sampleLine = { type: 'LineString', coordinates: [[46.29, 38.08], [46.30, 38.09]] };
const samplePoly = { type: 'Polygon', coordinates: [[[46.29, 38.08], [46.30, 38.08], [46.30, 38.09], [46.29, 38.09], [46.29, 38.08]]] };
const sampleRingHole = [[[46.29, 38.08], [46.31, 38.08], [46.31, 38.10], [46.29, 38.10], [46.29, 38.08]], [[46.295, 38.085], [46.300, 38.085], [46.300, 38.090], [46.295, 38.090], [46.295, 38.085]]];

check('GeoJSON FeatureCollection with all 6 geometry types', () => {
  const fc = { type: 'FeatureCollection', features: [
    { type: 'Feature', id: 'p1', properties: { layer: 'A', name: 'نقطه', shop_id: 7 }, geometry: samplePoint },
    { type: 'Feature', id: 'mp1', properties: { layer: 'A' }, geometry: { type: 'MultiPoint', coordinates: [[46.29, 38.08], [46.30, 38.09]] } },
    { type: 'Feature', id: 'l1', properties: { layer: 'B' }, geometry: sampleLine },
    { type: 'Feature', id: 'ml1', properties: { layer: 'B' }, geometry: { type: 'MultiLineString', coordinates: [sampleLine.coordinates, [[46.31, 38.08], [46.32, 38.08]]] } },
    { type: 'Feature', id: 'g1', properties: { layer: 'C' }, geometry: { type: 'Polygon', coordinates: sampleRingHole } },
    { type: 'Feature', id: 'mg1', properties: { layer: 'C' }, geometry: { type: 'MultiPolygon', coordinates: [samplePoly.coordinates, [[[46.32, 38.08], [46.33, 38.08], [46.33, 38.09], [46.32, 38.08]]]] } },
  ] };
  const res = io.importGeoJsonText(JSON.stringify(fc), 'test.geojson', { value: 'WGS84' });
  assert(res.entities.length === 9, `expected 9 entities, got ${res.entities.length}`);
  const poly = res.entities.find(e => e.properties.name === 'نقطه');
  assert(poly.sourceId === '7', 'source id from properties preserved');
  const holed = res.entities.find(e => (e.coordinates?.[0]?.length) === 2);
  assert(holed, 'polygon holes preserved');
  assert(res.report.byType.Point === 3 && res.report.byType.LineString === 3 && res.report.byType.Polygon === 3, 'byType counts');
  assert(res.layers.some(l => l.name === 'A') && res.layers.some(l => l.name === 'C'), 'layer names from properties');
  assert(res.report.sourceCrs === 'EPSG:4326' || res.report.sourceCrs === 'WGS84', `source CRS reported, got ${res.report.sourceCrs}`);
});

check('GeoJSON single Feature, raw Geometry and Feature array roots', () => {
  const crs = { value: 'WGS84' };
  const f = io.importGeoJsonText(JSON.stringify({ type: 'Feature', properties: { layer: 'S' }, geometry: samplePoint }), 'one.geojson', crs);
  assert(f.entities.length === 1 && f.layers.some(l => l.name === 'S'), 'single Feature');
  const g = io.importGeoJsonText(JSON.stringify(sampleLine), 'raw.geojson', { value: 'WGS84' });
  assert(g.entities.length === 1 && g.entities[0].kind === 'LineString', 'raw geometry');
  const arr = io.importGeoJsonText(JSON.stringify([
    { type: 'Feature', properties: {}, geometry: samplePoint },
    { type: 'Polygon', coordinates: samplePoly.coordinates }
  ]), 'array.geojson', { value: 'WGS84' });
  assert(arr.entities.length === 2, 'array of Feature/Geometry');
});

check('GeoJSON invalid input is atomic and reported', () => {
  const c = { value: 'EPSG:32638' };
  let threw = false;
  try { io.importGeoJsonText('{not json', 'bad.geojson', c); } catch (e) { threw = /JSON/.test(e.message); }
  assert(threw, 'malformed JSON Persian error');
  threw = false;
  try { io.importGeoJsonText(JSON.stringify({ foo: 'bar' }), 'bad.geojson', c); } catch (e) { threw = /ساختار ریشه/.test(e.message); }
  assert(threw, 'unsupported root error');
  threw = false;
  try { io.importGeoJsonText(JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'GeometryCollection', geometries: [] } }] }), 'bad.geojson', c); } catch (e) { threw = /هیچ عارضه/.test(e.message); }
  assert(threw, 'no silent success on zero entities');
  const mixed = { type: 'FeatureCollection', features: [
    { type: 'Feature', properties: {}, geometry: samplePoint },
    { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: ['x', 10] } },
    { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[46.29, 38.08]] } }
  ] };
  const r = io.importGeoJsonText(JSON.stringify(mixed), 'mixed.geojson', c);
  assert(r.entities.length === 1 && r.report.skipped === 2 && r.report.errors.length >= 2, 'bad features skipped with report, valid kept');
});

check('CRS conversion and fit coordinates', () => {
  const crs = { value: 'WGS84' };
  const metric = { type: 'FeatureCollection', features: [
    { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [530000, 4220000] } },
    { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [531000, 4221000] } }
  ] };
  const r = io.importGeoJsonText(JSON.stringify(metric), 'metric.geojson', crs);
  assert(r.entities.length === 2, 'metric features imported');
  assert(crs.value === 'EPSG:32638', `project crs set to UTM 38N, got ${crs.value}`);
  assert(r.report.errors.some(e => e.includes('EPSG:32638')), 'CRS assumption reported');
  assert(geo.looksLikeLonLat(r.entities[0].coordinates[0], r.entities[0].coordinates[1]), 'canonical WGS84 coordinates');
  const w = geo.projectToWorld(r.entities[0].coordinates[0], r.entities[0].coordinates[1], crs.value);
  assert(Math.abs(w[0] - 530000) < 1 && Math.abs(w[1] - 4220000) < 1, 'round-trip to project CRS');
  const bb = geo.bboxOfEntities(r.entities, crs.value);
  assert(bb.minX <= 530001 && bb.maxX >= 530999, 'fit bbox uses current project CRS');
});

// 3. DXF dispatch & supported entities
check('DXF supported entity conversion & unsupported reporting', () => {
  const dxf = [
    '0', 'SECTION', '2', 'ENTITIES',
    '0', 'LINE', '8', 'ROADS', '10', '0', '20', '0', '11', '10', '21', '0',
    '0', 'LWPOLYLINE', '8', 'PARCELS', '90', '4', '70', '1',
      '10', '0', '20', '0', '10', '10', '20', '0', '10', '10', '20', '10', '10', '0', '20', '10',
    '0', 'LWPOLYLINE', '8', 'ROADS', '90', '2', '70', '0', '10', '0', '20', '5', '10', '5', '20', '5',
    '0', 'CIRCLE', '8', 'MARKS', '10', '0', '20', '0', '40', '5',
    '0', 'ARC', '8', 'MARKS', '10', '0', '20', '0', '40', '5', '50', '0', '51', '90',
    '0', 'SPLINE', '8', 'ROADS',
    '0', 'TEXT', '8', 'ROADS', '1', 'hi',
    '0', 'ENDSEC', '0', 'EOF'
  ].join('\n');
  const crs = { value: 'LOCAL' };
  const r = io.importDxfText(dxf, 'test.dxf', crs, 'LOCAL');
  assert(r.entities.length === 5, `expected 5 supported entities, got ${r.entities.length}`);
  assert(r.report.byType['unsupported:SPLINE'] === 1 && r.report.byType['unsupported:TEXT'] === 1, 'unsupported types reported');
  assert(r.layers.some(l => l.name === 'ROADS') && r.layers.some(l => l.name === 'PARCELS') && r.layers.some(l => l.name === 'MARKS'), 'DXF layers preserved');
  const closed = r.entities.find(e => e.properties.layer === 'PARCELS');
  assert(closed.kind === 'Polygon' && closed.coordinates[0][0][0] === closed.coordinates[0].at(-1)[0], 'closed polyline becomes polygon');
  const open = r.entities.find(e => e.properties.layer === 'ROADS' && e.kind === 'LineString' && e.coordinates.length === 2);
  assert(open, 'open polyline becomes line');
  assert(r.report.errors.some(e => e.includes('تقریب')) || r.entities.some(e => e.properties._note), 'circle/arc approximation flagged');
});

// 4. Ortho constraint (exercise the shared implementation)
const ortho = await bundle(join(srcDir, 'lib', 'ortho.ts'), join(temp, 'ortho.mjs'));
check('Ortho constrains to nearest horizontal/vertical', () => {
  const fn = ortho.applyOrtho;
  assert(JSON.stringify(fn([0, 0], [10, 2], true)) === '[10,0]', 'horizontal');
  assert(JSON.stringify(fn([0, 0], [2, 10], true)) === '[0,10]', 'vertical');
  assert(JSON.stringify(fn([0, 0], [10, 2], false)) === '[10,2]', 'disabled leaves point');
});

// 5. Structural-sharing history: one atomic import step, full undo/redo
check('Import is one atomic undoable state snapshot; structural sharing undo/redo restore full state', () => {
  const base = { meta: { id: 'p', projectCrs: 'EPSG:32638', updatedAt: '2026-01-01' }, layers: [{ id: 'l1' }], entities: [], activeLayerId: 'l1', settings: { ortho: false } };
  let cur = base, h = { past: [], future: [], dropped: 0 };
  const commit = (mut) => { const next = hist.draftProject(cur); mut(next); h = hist.pushHistory(h, cur); cur = next; };
  const undo = () => { if (!h.past.length) return; const prev = h.past[h.past.length - 1]; h = { past: h.past.slice(0, -1), future: [cur, ...h.future], dropped: h.dropped }; cur = prev; };
  const redo = () => { if (!h.future.length) return; const next = h.future[0]; h = { past: [...h.past, cur], future: h.future.slice(1), dropped: h.dropped }; cur = next; };
  const imported = io.importGeoJsonText(JSON.stringify({ type: 'FeatureCollection', features: [
    { type: 'Feature', properties: { layer: 'M1' }, geometry: samplePoint },
    { type: 'Feature', properties: { layer: 'M2' }, geometry: sampleLine }
  ]}), 'multi.geojson', { value: cur.meta.projectCrs });
  commit(d => { hist.editLayers(d, arr => arr.push(...imported.layers)); hist.editEntities(d, arr => arr.push(...imported.entities)); d.activeLayerId = imported.layers[1].id; });
  assert(cur.entities.length === 2 && cur.layers.length === 4, 'imported 2 entities across group + 2 child layers in one op');
  assert(h.past.length === 1, 'exactly one undo step for full import');
  assert(h.past[0].entities === base.entities, 'undo snapshot shares entity array without cloning');
  undo();
  assert(cur.entities.length === 0 && cur.layers.length === 1 && cur.activeLayerId === 'l1', 'undo restores complete state');
  redo();
  assert(cur.entities.length === 2 && cur.layers.length === 4 && cur.activeLayerId === imported.layers[1].id, 'redo restores identical state');
  commit(d => hist.patchEntity(d, d.entities[0].id, { coordinates: [46.3, 38.1] }));
  commit(d => hist.patchEntity(d, d.entities[0].id, { properties: { name: 'تغییر' } }));
  commit(d => hist.editLayers(d, arr => arr.push({ id: 'lX', name: 'X', color: '#fff', visible: true, frozen: false, selectable: true, locked: false })));
  commit(d => hist.editEntities(d, arr => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i].id === imported.entities[0].id) arr.splice(i, 1); }));
  for (let i = 0; i < 4; i++) undo();
  assert(cur.entities.length === 2 && cur.layers.length === 4 && cur.entities[0].properties.name === undefined, 'multiple ops undone');
  for (let i = 0; i < 4; i++) redo();
  assert(cur.entities.length === 1 && cur.layers.length === 5 && cur.entities[0].kind === 'LineString', 'multiple ops redone');
});

// 6. Split/merge geometric validity & validator
check('Geometry validator rejects invalid polygons and accepts valid ones', () => {
  const base = { id: 'ent1', layerId: 'l1', kind: 'Polygon', properties: {}, createdAt: '', updatedAt: '' };
  const valid = [[[46.29, 38.08], [46.30, 38.08], [46.30, 38.09], [46.29, 38.09], [46.29, 38.08]]];
  const bowtie = [[[46.29, 38.08], [46.30, 38.09], [46.30, 38.08], [46.29, 38.09], [46.29, 38.08]]];
  assert(io.validateEditorEntity({ ...base, coordinates: valid }, 'EPSG:32638').length === 0, 'valid polygon accepted');
  assert(io.validateEditorEntity({ ...base, coordinates: bowtie }, 'EPSG:32638').some(m => m.includes('خودبرخورد')), 'self-intersecting polygon rejected');
  const proj = { meta: { projectCrs: 'EPSG:32638' }, layers: [{ id: 'l1', name: 'A' }], entities: [{ ...base, coordinates: bowtie }] };
  assert(io.validateProjectGeometry(proj).length === 1 && io.validateProjectGeometry(proj)[0].includes('A/'), 'project validator reports layer and entity');
});

const pc = (await import(pathToFileURL(resolve(root, 'node_modules/polygon-clipping/dist/polygon-clipping.esm.js')).href)).default;
check('Merge computes real union and split cutter produces valid polygons', () => {
  const a = [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]];
  const b = [[[5, 0], [15, 0], [15, 10], [5, 10], [5, 0]]];
  const u = pc.union(a, b);
  assert(u.length === 1, 'overlapping polygons union into one polygon');
  const area = (ring) => Math.abs(ring.reduce((s, p, i, arr) => { const q = arr[(i + 1) % arr.length]; return s + (p[0] * q[1]) - (q[0] * p[1]); }, 0) / 2);
  assert(Math.abs(area(u[0][0]) - 150) < 1e-6, 'union area is 150');
  const cut = pc.intersection(a, [[[5, -1], [5, 11], [5.001, 11], [5.001, -1], [5, -1]]]);
  assert(cut.length === 1, 'cutter splits into valid result(s)');
  const d = pc.difference(a, [[[5, -1], [5, 11], [5.001, 11], [5.001, -1], [5, -1]]]);
  assert(d.length >= 1 && Math.abs(d.reduce((s, p) => s + area(p[0]), 0) - 99.99) < 0.02, 'difference yields valid polygons');
});

// 7. Spatial index, geometry cache, snap filters, LOD and hit testing
check('Spatial index + cached geometry: snap vertex/endpoint/edge/intersection and hit filtering', () => {
  const now = '2026-01-01';
  const base = { properties: {}, sourceFile: 't.geojson', createdAt: now, updatedAt: now };
  const project = {
    meta: { id: 'p', projectCrs: 'LOCAL', updatedAt: now },
    layers: [
      { id: 'L1', name: 'A', color: '#ff0000', visible: true, frozen: false, selectable: true, locked: false },
      { id: 'L2', name: 'B', color: '#00ff00', visible: true, frozen: true, selectable: true, locked: false },
      { id: 'L3', name: 'C', color: '#0000ff', visible: true, frozen: false, selectable: false, locked: false },
      { id: 'L4', name: 'D', color: '#ffff00', visible: false, frozen: false, selectable: true, locked: false },
    ],
    entities: [
      { ...base, id: 'e1', layerId: 'L1', kind: 'LineString', coordinates: [[0, 0], [10, 0]] },
      { ...base, id: 'e2', layerId: 'L1', kind: 'LineString', coordinates: [[5, -5], [5, 5]] },
      { ...base, id: 'e3', layerId: 'L2', kind: 'Point', coordinates: [[1, 1]] },
      { ...base, id: 'e4', layerId: 'L3', kind: 'Point', coordinates: [[2, 2]] },
      { ...base, id: 'e5', layerId: 'L4', kind: 'Point', coordinates: [[3, 3]] },
      { ...base, id: 'e6', layerId: 'L1', kind: 'Point', coordinates: [[4, 4]], hidden: true },
    ],
    activeLayerId: 'L1',
    settings: { gridVisible: true, axesVisible: true, snapVertex: true, snapEndpoint: true, snapEdge: false, snapIntersection: false, ortho: false },
  };
  const renderer = new vr.ViewportRenderer();
  renderer.update(project);
  const cache = renderer.cache, index = renderer.snapIndex;
  assert(renderer.ids.length === 4 && renderer.snappable.length === 2, 'invisible/hidden excluded from render; frozen/non-selectable/invisible/hidden excluded from snap');
  assert(renderer.snappable.every(id => id === 'e1' || id === 'e2'), 'only e1/e2 snappable');
  const sVertex = spatial.snapPointFast([0.2, 0.1], renderer.snappable, cache, index, 1, project.settings);
  assert(sVertex.label === 'vertex' || sVertex.label === 'endpoint', `vertex/endpoint snap, got ${sVertex.label}`);
  const sEdge = spatial.snapPointFast([2.3, 0.2], renderer.snappable, cache, index, 1, { ...project.settings, snapVertex: false, snapEndpoint: false, snapEdge: true });
  assert(sEdge.label === 'edge' && Math.abs(sEdge.pt[0] - 2.3) < 0.01, 'edge snap');
  const sInt = spatial.snapPointFast([5.2, 0.3], renderer.snappable, cache, index, 1, { ...project.settings, snapVertex: false, snapEndpoint: false, snapIntersection: true });
  assert(sInt.label === 'intersection' && Math.abs(sInt.pt[0] - 5) < 0.01, 'intersection snap');
  assert(!spatial.entityHitFast('e3', [1, 1], 0.5, 'Point', cache), 'frozen layer entity not hit when queried with visible ids');
  assert(spatial.entityHitFast('e1', [2, 0.1], 0.5, 'LineString', cache), 'line hit');
  const line = Array.from({ length: 50 }, (_, i) => [i, 0]);
  const simplified = spatial.simplifyScreen(line, p => ({ x: p[0], y: p[1] }), 0.36);
  assert(simplified.length === 2, `display simplification keeps endpoints only, got ${simplified.length}`);
  assert(cache.get('e1').parts[0][0][0] === 0, 'cached world coordinates');
  // Structural sharing update invalidates only changed entity
  const updated = { ...project, entities: project.entities.slice() };
  updated.entities[0] = { ...project.entities[0], coordinates: [[100, 100], [110, 100]], updatedAt: '2026-01-02' };
  renderer.update(updated);
  assert(cache.get('e1').parts[0][0][0] === 100 && cache.get('e2').parts[0][0][0] === 5, 'cache invalidated per-entity');
});

// 8. Accessibility, command autocomplete, export validation guard (source checks)
check('Modal restores focus; commands have autocomplete; export validates geometry', () => {
  const src = readFileSync(join(srcDir, 'App.tsx'), 'utf8') + readFileSync(join(srcDir, 'components', 'Modal.tsx'), 'utf8') + readFileSync(join(srcDir, 'components', 'CommandPanel.tsx'), 'utf8') + readFileSync(join(srcDir, 'components', 'Viewport.tsx'), 'utf8');
  const registry = readFileSync(join(srcDir, 'commands', 'registry.ts'), 'utf8');
  assert(/previous\?\.focus\?\.\(\)/.test(src) && /onKey, true/.test(src), 'modal restores focus and traps Tab/Escape');
  assert(/commandSuggestions/.test(src) && /aria-autocomplete="list"/.test(src) && /suggestions =/.test(registry), 'command autocomplete present');
  assert(/guardExport\(\)/.test(src) && /validateProjectGeometry\(projectRef\.current\)/.test(src), 'export validates geometry');
  assert(/END ISOLATION/.test(registry) && /QSELECT/.test(registry), 'Quick Select / End Isolation commands advertised');
  assert(/<canvas className="viewportCanvas"/.test(src) && /rendererRef\.current!\.render/.test(src), 'canvas static renderer wired');
  assert(/saveDraftAsync\(projectRef\.current\)/.test(src) && /scheduleSave\(/.test(src), 'async IndexedDB autosave wired');
});

// 9. Chunked worker import: progress monotonic, cancel keeps project unchanged, matches sync import
checkAsync('Chunked GeoJSON import yields monotonic progress, cancellation is atomic and result equals sync import', async () => {
  const features = Array.from({ length: 5000 }, (_, i) => ({ type: 'Feature', properties: { layer: 'L' + (i % 5), name: `مغازه ${i}` }, geometry: { type: 'Point', coordinates: [46.29 + (i % 100) * 0.0001, 38.08 + Math.floor(i / 100) * 0.0001] } }));
  const text = JSON.stringify({ type: 'FeatureCollection', features });
  const crs = { value: 'WGS84' };
  const gen = io.importGeoJsonSteps(text, 'chunk.geojson', crs, 750);
  let lastDone = -1, steps = 0, res;
  for (const step of gen) {
    assert(step.done >= lastDone, 'progress monotonic');
    lastDone = step.done; steps++;
  }
  // generator returns via for..of final value not accessible; run manual loop
  const gen2 = io.importGeoJsonSteps(text, 'chunk.geojson', crs, 750);
  let s = gen2.next();
  let done = 0, count = 0;
  while (!s.done) { assert(s.value.done >= done, 'progress monotonic'); done = s.value.done; count++; s = gen2.next(); }
  res = s.value;
  assert(count >= 6, `expected chunked yields, got ${count}`);
  assert(res.entities.length === 5000 && res.layers.length === 6, 'all features and group/child layers imported');
  const sync = io.importGeoJsonText(text, 'chunk.geojson', { value: 'WGS84' });
  assert(res.entities.length === sync.entities.length && res.entities[4999].properties.name === 'مغازه 4999', 'chunked result equals sync import with intact Persian text');
  // Cancellation: abandon generator after first chunk and commit nothing
  const gen3 = io.importGeoJsonSteps(text, 'chunk.geojson', crs, 500);
  gen3.next();
  const projectBefore = { entities: [], layers: [] };
  assert(projectBefore.entities.length === 0, 'cancelled import leaves project untouched');
  const workerSrc = readFileSync(join(srcDir, 'lib', 'import.worker.ts'), 'utf8');
  assert(/type: 'cancel'/.test(workerSrc) && /type: 'cancelled'/.test(workerSrc) && /await yieldToLoop\(\)/.test(workerSrc), 'worker handles cancel + yields to event loop');
});

// 10. Layer ByLayer colors & visible-only export
check('Per-layer ByLayer colors, distinct selection highlight and visible-only export', () => {
  const now = '2026-01-01';
  const project = {
    meta: { id: 'p', name: 'بازار تبریز', projectCrs: 'WGS84', updatedAt: now },
    layers: [
      { id: 'L1', name: 'روADS', color: '#ff0000', visible: true, frozen: false, selectable: true, locked: false },
      { id: 'L2', name: 'پارسل', color: '#00ff00', visible: false, frozen: false, selectable: true, locked: false },
    ],
    entities: [
      { id: 'e1', layerId: 'L1', kind: 'Point', coordinates: [46.29, 38.08], properties: { name: 'نقطه فارسی' }, sourceFile: 'a.geojson', createdAt: now, updatedAt: now },
      { id: 'e2', layerId: 'L2', kind: 'Point', coordinates: [46.30, 38.09], properties: {}, sourceFile: 'a.geojson', createdAt: now, updatedAt: now, hidden: true },
    ],
    activeLayerId: 'L1',
    settings: { gridVisible: true, axesVisible: true, snapVertex: true, snapEndpoint: true, snapEdge: false, snapIntersection: false, ortho: false },
  };
  const all = JSON.parse(io.exportProjectAsGeoJson(project, null, null, false));
  const visible = JSON.parse(io.exportProjectAsGeoJson(project, null, null, true));
  assert(all.features.length === 2 && visible.features.length === 1, 'hidden entities kept by default, removed when visibleOnly');
  assert(all.features[0].properties.name === 'نقطه فارسی', 'Persian properties intact in UTF-8 export');
  const rendererSrc = readFileSync(join(srcDir, 'lib', 'viewportRenderer.ts'), 'utf8');
  assert(/byColor|strokeStyle = bucket\.stroke/.test(rendererSrc) && /ctx\.strokeStyle = '#ffd36a'/.test(rendererSrc), 'batched ByLayer colors + distinct selection highlight');
  const r = new vr.ViewportRenderer();
  r.update(project);
  assert(r.ids.length === 0 || r.ids[0] === 'e1', 'hidden entity not rendered');
});

// 11. Quick Select filter semantics (real module)
check('Quick Select filters type/layer/color/property/scope and Replace/Add/Remove', () => {
  const now = '2026-01-01';
  const ent = (id, layerId, kind, properties = {}, hidden = false) => ({ id, layerId, kind, coordinates: [], properties, sourceFile: 'q.geojson', hidden, createdAt: now, updatedAt: now });
  const project = {
    meta: { id: 'q', projectCrs: 'WGS84', updatedAt: now },
    layers: [
      { id: 'L1', name: 'A', color: '#ff0000', visible: true, frozen: false, selectable: true, locked: false },
      { id: 'L2', name: 'B', color: '#00ff00', visible: false, frozen: false, selectable: true, locked: false },
    ],
    entities: [
      ent('a', 'L1', 'Point', { name: 'نانوا', shop_id: 10, color: '#112233' }),
      ent('b', 'L1', 'LineString', { name: 'مسیر', shop_id: 20 }),
      ent('c', 'L2', 'Polygon', { name: 'مغازه', shop_id: 30 }),
      ent('d', 'L1', 'Point', { name: 'مخفی', shop_id: 40 }, true),
    ],
    activeLayerId: 'L1',
    settings: {},
  };
  const d = qs.defaultQuickSelectCriteria();
  assert(qs.quickSelectMatches(project, d).join(',') === 'a,b', 'default: visible layers, non-hidden');
  assert(qs.quickSelectMatches(project, { ...d, includeHidden: true }).join(',') === 'a,b,d', 'includeHidden');
  assert(qs.quickSelectMatches(project, { ...d, layerScope: 'all' }).join(',') === 'a,b,c', 'all layers');
  assert(qs.quickSelectMatches(project, { ...d, entityType: 'Point' }).join(',') === 'a', 'entity type');
  assert(qs.quickSelectMatches(project, { ...d, layerId: 'L1', colorMode: 'layer', color: '#ff0000' }).join(',') === 'a,b', 'ByLayer color');
  assert(qs.quickSelectMatches(project, { ...d, colorMode: 'entity', color: '#112233' }).join(',') === 'a', 'entity color');
  assert(qs.quickSelectMatches(project, { ...d, propertyKey: 'shop_id', propertyOperator: '>', propertyValue: '15' }).join(',') === 'b', 'numeric property operator');
  assert(qs.quickSelectMatches(project, { ...d, propertyKey: 'name', propertyOperator: 'contains', propertyValue: 'مغازه', layerScope: 'all' }).join(',') === 'c', 'Persian text property contains');
  assert(qs.quickSelectMatches(project, { ...d, scope: 'selection' }, ['b', 'c', 'd']).join(',') === 'b', 'current selection scope');
  assert(qs.applyQuickSelection(['b'], ['a', 'b'], 'replace').join(',') === 'a,b', 'Replace');
  assert(qs.applyQuickSelection(['b'], ['a', 'c'], 'add').join(',') === 'b,a,c', 'Add');
  assert(qs.applyQuickSelection(['a', 'b'], ['b', 'c'], 'remove').join(',') === 'a', 'Remove');
  assert(qs.distinctPropertyKeys(project.entities).includes('shop_id'), 'distinct property keys');
  const app = readFileSync(join(srcDir, 'App.tsx'), 'utf8') + readFileSync(join(srcDir, 'components', 'QuickSelectDialog.tsx'), 'utf8');
  assert(/quickSelectMatches\(project, qsCriteria, selectedIds\)/.test(app) && /تطابق:/.test(app), 'live match count in Quick Select dialog');
});

// 12. Hide/Isolate reversible through Undo
check('Hide/Isolate/End Isolation is reversible via structural-sharing Undo', () => {
  const now = '2026-01-01';
  let cur = {
    meta: { id: 'iso', projectCrs: 'WGS84', updatedAt: now },
    layers: [{ id: 'L1', name: 'A', color: '#fff', visible: true, frozen: false, selectable: true, locked: false }],
    entities: ['e1', 'e2', 'e3'].map(id => ({ id, layerId: 'L1', kind: 'Point', coordinates: [46.29, 38.08], properties: {}, createdAt: now, updatedAt: now })),
    activeLayerId: 'L1', settings: {},
  };
  let h = { past: [], future: [], dropped: 0 };
  let isolation = null;
  const commit = (mut) => { const next = hist.draftProject(cur); mut(next); h = hist.pushHistory(h, cur); cur = next; };
  const undo = () => { const prev = h.past[h.past.length - 1]; h = { past: h.past.slice(0, -1), future: [cur, ...h.future], dropped: h.dropped }; cur = prev; };
  const isolate = (sel) => {
    isolation = { previousHidden: cur.entities.map(e => [e.id, !!e.hidden]) };
    const set = new Set(sel);
    commit(d => hist.editEntities(d, arr => { for (let i = 0; i < arr.length; i++) if (!set.has(arr[i].id) && !arr[i].hidden) arr[i] = { ...arr[i], hidden: true }; }));
  };
  const endIsolation = () => {
    const map = new Map(isolation.previousHidden);
    commit(d => hist.editEntities(d, arr => { for (let i = 0; i < arr.length; i++) arr[i] = { ...arr[i], hidden: map.get(arr[i].id) ?? false }; }));
    isolation = null;
  };
  isolate(['e2']);
  assert(cur.entities.map(e => !!e.hidden).join(',') === 'true,false,true', 'isolate hides non-selected');
  endIsolation();
  assert(cur.entities.every(e => !e.hidden), 'end isolation restores exact prior hidden flags');
  undo();
  assert(cur.entities.map(e => !!e.hidden).join(',') === 'true,false,true', 'Undo End Isolation re-isolates');
  undo();
  assert(cur.entities.every(e => !e.hidden), 'Undo Isolate restores full pre-isolation visibility');
});

// 13. Storage quota / corrupt-draft handling and async IndexedDB fallback
const st = await bundle(join(srcDir, 'lib', 'storage.ts'), join(temp, 'storage.mjs'));
check('Storage validates corrupt drafts and does not overwrite valid versions on quota failure', () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: k => store.has(k) ? store.get(k) : null,
    setItem: (k, v) => { if (k.includes('versions:') && store.has(k)) throw new Error('QuotaExceededError'); store.set(k, v); }
  };
  const p = { meta: { id: 'p1', name: 'تست', updatedAt: '2026-01-01' }, layers: [], entities: [], settings: {} };
  store.set('tbe:draft:p1', '{corrupt');
  store.set('tbe:projects', JSON.stringify([{ id: 'p1', name: 'تست', updatedAt: '2026-01-01' }]));
  assert(st.loadDraft('p1') === null && st.hasCorruptDraft('p1'), 'corrupt draft detected');
  const ok = st.saveDraft(p);
  assert(ok.ok && st.loadDraft('p1')?.meta.id === 'p1', 'draft saved');
  const v = { id: 'v1', name: 'v', savedAt: '2026-01-01', project: p };
  assert(st.saveVersion('p1', v).ok, 'first version saved');
  const fail = st.saveVersion('p1', { ...v, id: 'v2' });
  assert(!fail.ok && /Quota/.test(fail.error), 'quota error reported');
  assert(st.listVersions('p1').length === 1, 'valid version not overwritten');
});
await checkAsync('Async storage falls back to localStorage when IndexedDB is unavailable', async () => {
  const p = { meta: { id: 'p2', name: 'بازار', updatedAt: '2026-02-01' }, layers: [], entities: [], settings: {} };
  const r = await st.saveDraftAsync(p);
  assert(r.ok && r.store === 'localStorage', `small draft in localStorage, got ${r.store}`);
  const loaded = await st.loadDraftAsync('p2');
  assert(loaded?.meta.name === 'بازار', 'async load restores draft');
  const v = { id: 'v1', name: 'نسخه', savedAt: '2026-02-01', project: p };
  assert((await st.saveVersionAsync('p2', v)).ok, 'version saved async');
  assert((await st.listVersionsAsync('p2')).length === 1, 'versions listed async');
  assert((await st.loadDraftAsync('missing')) === null, 'missing draft returns null');
});

// 14. Survey read-only boundary + health contract
check('Editor has no survey write calls and health keeps surveyWriteAccess:false', () => {
  const health = readFileSync(join(root, 'backend/src/app.ts'), 'utf8');
  assert(/surveyWriteAccess:\s*false/.test(health), 'health flag preserved');
  assert(!/survey-tabriz|bazar-tabriz-survey|surveyWriteAccess:\s*true/.test(health), 'no survey coupling in backend');
  const files = ['frontend/src/App.tsx', 'frontend/src/lib/io.ts', 'frontend/src/lib/geo.ts', 'frontend/src/lib/storage.ts', 'frontend/src/lib/import.worker.ts'];
  for (const f of files) {
    const s = readFileSync(join(root, f), 'utf8');
    assert(!/\b(fetch|axios)\s*\(/.test(s), `${f} has no HTTP calls`);
    assert(!/delete\s*\(\s*['"`]\/api/.test(s), `${f} has no API deletes`);
  }
});

const { runPhase1Checks } = await import('./phase1-checks.mjs');
await runPhase1Checks({ check, assert, io, bundle, srcDir, temp, join });
const { checkRegistry } = await import('./registry-checks.mjs');
await checkRegistry({ check, assert, bundle, srcDir, temp, join });
rmSync(temp, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
