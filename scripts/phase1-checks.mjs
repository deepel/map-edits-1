export async function runPhase1Checks({ check, assert, io }) {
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
