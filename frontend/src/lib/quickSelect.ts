import type { EditorEntity, EditorProject, GeometryKind } from '../types';

export type QsAction = 'replace' | 'add' | 'remove';
export type QsOperator = 'contains' | '=' | '!=' | '>' | '<';
export type QsColorMode = 'any' | 'layer' | 'entity';

export interface QuickSelectCriteria {
  entityType: 'all' | GeometryKind;
  layerId: string | 'all';
  layerScope: 'visible' | 'all';
  includeHidden: boolean;
  scope: 'all' | 'selection';
  colorMode: QsColorMode;
  color: string; // lowercase hex or text, 'any' ignored
  propertyKey: string;
  propertyOperator: QsOperator;
  propertyValue: string;
}

export function defaultQuickSelectCriteria(): QuickSelectCriteria {
  return {
    entityType: 'all',
    layerId: 'all',
    layerScope: 'visible',
    includeHidden: false,
    scope: 'all',
    colorMode: 'any',
    color: '',
    propertyKey: '',
    propertyOperator: 'contains',
    propertyValue: '',
  };
}

function compareProperty(value: unknown, op: QsOperator, target: string): boolean {
  const s = value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  const a = s.toLowerCase(), b = target.toLowerCase();
  if (op === 'contains') return a.includes(b);
  if (op === '=') return a === b;
  if (op === '!=') return a !== b;
  const na = Number(a), nb = Number(b);
  if (!Number.isFinite(na) || !Number.isFinite(nb)) return false;
  return op === '>' ? na > nb : na < nb;
}

/** Returns entity IDs matching AutoCAD-style Quick Select criteria. */
export function quickSelectMatches(project: EditorProject, criteria: QuickSelectCriteria, currentSelection: string[] = []): string[] {
  const layers = new Map(project.layers.map(l => [l.id, l]));
  const selected = new Set(criteria.scope === 'selection' ? currentSelection : []);
  const out: string[] = [];
  const wantColor = criteria.colorMode !== 'any' ? criteria.color.trim().toLowerCase() : '';
  const propKey = criteria.propertyKey.trim();

  for (const e of project.entities) {
    if (criteria.scope === 'selection' && !selected.has(e.id)) continue;
    if (!criteria.includeHidden && e.hidden) continue;
    const layer = layers.get(e.layerId);
    if (criteria.layerScope === 'visible' && !layer?.visible) continue;
    if (criteria.layerId !== 'all' && e.layerId !== criteria.layerId) continue;
    if (criteria.entityType !== 'all' && e.kind !== criteria.entityType) continue;
    if (wantColor) {
      const c = criteria.colorMode === 'layer' ? (layer?.color || '') : String(e.properties?.color ?? '');
      if (c.toLowerCase() !== wantColor) continue;
    }
    if (propKey) {
      const present = Object.prototype.hasOwnProperty.call(e.properties || {}, propKey);
      if (!present) continue;
      if (criteria.propertyValue !== '' && !compareProperty(e.properties[propKey], criteria.propertyOperator, criteria.propertyValue)) continue;
    }
    out.push(e.id);
  }
  return out;
}

export function applyQuickSelection(current: string[], matches: string[], action: QsAction): string[] {
  if (action === 'replace') return matches.slice();
  const set = new Set(current);
  if (action === 'add') for (const id of matches) set.add(id);
  else for (const id of matches) set.delete(id);
  return Array.from(set);
}

export function distinctPropertyKeys(entities: EditorEntity[]): string[] {
  const keys = new Set<string>();
  for (const e of entities) for (const k of Object.keys(e.properties || {})) keys.add(k);
  return Array.from(keys).sort();
}
