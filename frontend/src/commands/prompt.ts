import type { CommandState } from '../types';
import type { Tool } from '../editorTypes';

export function commandPrompt(tool: Tool, command: CommandState | null) {
  const count = command?.points.length || 0;
  if (tool === 'cutter' || tool === 'polygon') return {
    text: count ? 'Specify next point or [Undo/Close]:' : 'Specify first polygon point:',
    keywords: count ? ['Undo', 'Close'] : []
  };
  if (tool === 'line' || tool === 'polyline') return {
    text: count ? 'Specify next point or [Undo/Close]:' : 'Specify first point:',
    keywords: count ? ['Undo', 'Close'] : []
  };
  if (tool === 'rect') return { text: count ? 'Specify opposite corner:' : 'Specify first corner:', keywords: [] };
  if (tool === 'circle') return { text: count ? 'Specify radius:' : 'Specify center point:', keywords: [] };
  if (tool === 'point') return { text: 'Specify point:', keywords: [] };
  return { text: 'Command:', keywords: [] };
}
export function promptKeyword(raw: string): 'undo' | 'close' | null {
  const value = raw.trim().toLowerCase();
  return value === 'u' || value === 'undo' ? 'undo' : value === 'c' || value === 'close' ? 'close' : null;
}
