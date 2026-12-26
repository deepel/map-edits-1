export async function runPhase1Checks({ check, assert, io, bundle, srcDir, temp, join }) {
  const vertex = await bundle(join(srcDir, 'lib', 'vertexEdit.ts'), join(temp, 'vertex.mjs'));
  const prop = await bundle(join(srcDir, 'lib', 'propertyEdit.ts'), join(temp, 'prop.mjs'));
  check('Unchanged vertex does not create an edit; geometry edits invalidate DXF metadata', () => {
    const e = { kind: 'LineString', coordinates: [[0,0],[1,1]], dxfPolyline: { valid: true } };
    assert(vertex.moveVertex(e, 0, 0, [0,0]) === e, 'unchanged vertex returns original');
    assert(!vertex.moveVertex(e, 0, 0, [2,2]).dxfPolyline.valid && e.dxfPolyline.valid, 'metadata invalidated immutably');
  });
  check('Typed property edits validate, cancel and stay bound to the original selection', () => {
    assert(prop.parsePropertyInput(2, '3').value === 3, 'number preserved');
    assert(prop.parsePropertyInput(true, 'false').value === false, 'boolean preserved');
    assert(prop.parsePropertyInput({}, '{"a":1}').value.a === 1, 'object preserved');
    assert(!prop.parsePropertyInput(2, 'no').ok, 'invalid number rejected');
    assert(!prop.parsePropertyInput({}, '{').ok, 'invalid JSON rejected');
    assert(!prop.finishPropertyEdit('a', 'b', 1, '2').changed, 'selection change cancels');
    assert(!prop.finishPropertyEdit('a', 'a', 1, '2', true).changed, 'escape cancels');
    assert(!prop.finishPropertyEdit('a', 'a', 1, '1').changed, 'unchanged no undo');
  });
  check('Dragging and numeric editing target the correct polygon and multipolygon ring', () => {
    const outer = [[0,0],[10,0],[10,10],[0,0]], hole = [[2,2],[4,2],[4,4],[2,2]];
    for (const [kind, coordinates, part] of [
      ['Polygon', [outer,hole], 1], ['MultiPolygon', [[outer,hole],[outer,hole]], 3]
    ]) {
      const e = { kind, coordinates };
      const changed = vertex.moveVertex(e, part, 0, [2.5,2.5]);
      const rings = kind === 'Polygon' ? changed.coordinates : changed.coordinates[1];
      assert(rings[1][0][0] === 2.5 && rings[1].at(-1)[0] === 2.5, 'hole closure updated');
      assert(rings[0][0][0] === 0 && hole[0][0] === 2, 'outer ring and original unchanged');
    }
  });
  const dxf = records => ['0','SECTION','2','ENTITIES', ...records, '0','ENDSEC','0','EOF'].join('\n');
  check('DXF bulges are tessellated in source coordinates and retained', () => {
    for (const records of [
      ['0','LWPOLYLINE','8','arc','70','0','10','530000','20','4220000','42','1','10','530010','20','4220000'],
      ['0','POLYLINE','8','arc','70','0','0','VERTEX','10','530000','20','4220000','42','1','0','VERTEX','10','530010','20','4220000','0','SEQEND']
    ]) {
      const e = io.importDxfText(dxf(records), 'arc.dxf', { value: 'EPSG:32638' }, 'EPSG:32638').entities[0];
      assert(e.coordinates.length > 2, 'arc must not be flattened');
      assert(e.dxfPolyline?.vertices.length === 2 && e.dxfPolyline.vertices[0].bulge === 1 && e.dxfPolyline.valid, 'original bulge metadata retained');
    }
  });
  check('Old POLYLINE reads VERTEX records and reports meshes', () => {
    const r = io.importDxfText(dxf([
      '0','POLYLINE','8','shops','70','1',
      '0','VERTEX','10','0','20','0', '0','VERTEX','10','10','20','0',
      '0','VERTEX','10','10','20','10', '0','SEQEND',
      '0','POLYLINE','8','mesh','70','64', '0','VERTEX','70','128','10','1','20','2', '0','SEQEND'
    ]), 'test.dxf', { value: 'LOCAL' }, 'LOCAL');
    assert(r.entities.length === 1 && r.entities[0].kind === 'Polygon', 'closed old polyline imported once');
    assert(r.entities[0].coordinates[0].length === 4, 'ring closed');
    assert(r.report.errors.some(e => /mesh|مش/i.test(e)), 'mesh explicitly reported');
  });
}
