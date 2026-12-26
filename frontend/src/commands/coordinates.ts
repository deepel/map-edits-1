import type { WorldPt } from '../types';

/** Parse drawing coordinates in the project's world units. */
export function parseCoordinate(raw: string, previous?: WorldPt, cursor?: WorldPt): WorldPt | null {
  const text = raw.trim();
  const relative = text.startsWith('@');
  if (relative && !previous) return null;
  const value = relative ? text.slice(1) : text;
  const number = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)';
  const xy = new RegExp(`^(${number})\\s*,\\s*(${number})$`).exec(value);
  const polar = new RegExp(`^(${number})\\s*<\\s*(${number})$`).exec(value);
  const origin: WorldPt = relative && previous ? previous : [0, 0];
  if (xy) {
    const point: WorldPt = [origin[0] + Number(xy[1]), origin[1] + Number(xy[2])];
    return point.every(Number.isFinite) ? point : null;
  }
  if (polar) {
    const distance = Number(polar[1]), angle = Number(polar[2]) * Math.PI / 180;
    const point: WorldPt = [origin[0] + distance * Math.cos(angle), origin[1] + distance * Math.sin(angle)];
    return point.every(Number.isFinite) ? point : null;
  }
  if (previous && cursor && new RegExp(`^${number}$`).test(value)) {
    const dx = cursor[0] - previous[0], dy = cursor[1] - previous[1], length = Math.hypot(dx, dy);
    if (!length) return null;
    const distance = Number(value);
    const point: WorldPt = [previous[0] + distance * dx / length, previous[1] + distance * dy / length];
    return point.every(Number.isFinite) ? point : null;
  }
  return null;
}
