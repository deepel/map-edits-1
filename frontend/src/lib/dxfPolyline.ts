/** Tessellate in the DXF coordinate system, before applying any projection. */
export function tessellatePolyline(vertices: Array<{ x: number; y: number; bulge: number }>, closed: boolean): number[][] {
  if (!vertices.length) return [];
  const points: number[][] = [[vertices[0].x, vertices[0].y]];
  const count = closed ? vertices.length : vertices.length - 1;
  for (let i = 0; i < count; i++) {
    const a = vertices[i], b = vertices[(i + 1) % vertices.length];
    const dx = b.x - a.x, dy = b.y - a.y, chord = Math.hypot(dx, dy), bulge = a.bulge;
    if (chord > 0 && Math.abs(bulge) > 1e-12) {
      const theta = 4 * Math.atan(bulge);
      const offset = chord * (1 - bulge * bulge) / (4 * bulge);
      const cx = (a.x + b.x) / 2 - dy / chord * offset;
      const cy = (a.y + b.y) / 2 + dx / chord * offset;
      const radius = Math.hypot(a.x - cx, a.y - cy);
      const start = Math.atan2(a.y - cy, a.x - cx);
      const steps = Math.max(2, Math.ceil(Math.abs(theta) / (Math.PI / 18)));
      for (let j = 1; j < steps; j++) {
        const angle = start + theta * j / steps;
        points.push([cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]);
      }
    }
    points.push([b.x, b.y]);
  }
  return points;
}
