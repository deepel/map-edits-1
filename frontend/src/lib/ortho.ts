import type { WorldPt } from '../types';
export function applyOrtho(prev: WorldPt | undefined, next: WorldPt, enabled: boolean): WorldPt {
  if (!enabled || !prev) return next;
  const dx = Math.abs(next[0] - prev[0]), dy = Math.abs(next[1] - prev[1]);
  if (dx === 0 && dy === 0) return next;
  return dx >= dy ? [next[0], prev[1]] : [prev[0], next[1]];
}
