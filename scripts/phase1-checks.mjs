export async function runPhase1Checks({ check, assert, io }) {
  const dxf = records => ['0','SECTION','2','ENTITIES', ...records, '0','ENDSEC','0','EOF'].join('\n');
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
