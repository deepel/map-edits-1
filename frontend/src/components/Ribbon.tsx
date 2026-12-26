import { useState } from 'react';
import { commands, type CommandDef } from '../commands/registry';
import type { Tool } from '../editorTypes';

const paths: Record<string, string> = {
  select: 'M5 3l13 11-7 1-3 6z',
  pan: 'M8 12V6a2 2 0 0 1 4 0v5-8a2 2 0 0 1 4 0v8-6a2 2 0 0 1 4 0v9c0 5-4 8-8 8H9l-5-8c-2-3 1-5 4-2z',
  'draw.point': 'M12 3v18 M3 12h18 M10 10h4v4h-4z',
  'draw.line': 'M4 20 20 4 M2 18h4v4H2z M18 2h4v4h-4z',
  'draw.polyline': 'M3 19 9 6l7 10 5-12 M1 17h4v4H1z M7 4h4v4H7z M14 14h4v4h-4z M19 2h4v4h-4z',
  'draw.polygon': 'M12 3 21 9l-4 12H7L3 9z',
  'draw.rect': 'M3 5h18v14H3z',
  'draw.circle': 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  'modify.delete': 'M4 6h16 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 9v9 M14 9v9',
  'modify.copy': 'M8 8h13v13H8z M16 5V3H3v13h2',
  'modify.vertex': 'M3 19 10 5l11 12 M8 3h4v4H8z M1 17h4v4H1z M19 15h4v4h-4z',
  'modify.split': 'M3 5h18v14H3z M9 2l6 20',
  'modify.merge': 'M3 5h18v14H3z M12 5v14 M8 12h8',
  'layer.add': 'M3 8 12 3l9 5-9 5z M3 12l9 5 9-5 M3 16l9 5 9-5',
  'select.quick': 'M3 4h13v13H3z M14 14l7 7 M6 10l3 3 5-6',
  'zoom.extents': 'M3 9V3h6 M15 3h6v6 M21 15v6h-6 M9 21H3v-6',
  'zoom.selection': 'M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0z M14 14l7 7',
};
const tabOrder = ['Home', 'Insert', 'View', 'Manage', 'Output', 'Bazaar'];
const panelOrder = ['Draw', 'Modify', 'Layers', 'Selection', 'Properties', 'Import', 'Navigate', 'Drawing', 'Versions', 'Export', 'Shops'];
const large = new Set(['draw.line', 'draw.polyline', 'modify.delete', 'select.quick', 'layer.add', 'zoom.extents']);
function Icon({ id }: { id: string }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={paths[id] || 'M4 5h16v14H4z M7 9h10 M7 13h7'} /></svg>;
}
function title(c: CommandDef) {
  return [c.label.fa, c.name, c.shortcut].filter(Boolean).join(' · ');
}
export function Ribbon({ invoke, tool }: { invoke: (id: string) => void; tool: Tool }) {
  const [tab, setTab] = useState('Home');
  const available = commands.filter(c => !['Status', 'File', 'Help'].includes(c.placement[0]) && !['zoom', 'view.commandHistory'].includes(c.id));
  const tabs = tabOrder.filter(t => available.some(c => c.placement[0] === t));
  const panels = panelOrder.filter(p => available.some(c => c.placement[0] === tab && c.placement[1] === p));
  const active = (id: string) => ({ select: 'select', pan: 'pan', 'draw.point': 'point', 'draw.line': 'line', 'draw.polyline': 'polyline', 'draw.polygon': 'polygon', 'draw.rect': 'rect', 'draw.circle': 'circle' } as Record<string, string>)[id] === tool;
  return <section className="ribbon" dir="ltr" aria-label="Ribbon">
    <div className="ribbonTabs" role="tablist">
      {tabs.map(t => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}
    </div>
    <div className="ribbonBody" role="tabpanel" aria-label={tab}>
      {panels.map(panel => <div className="ribbonPanel" key={panel}>
        <div className="ribbonCommands">
          {available.filter(c => c.placement[0] === tab && c.placement[1] === panel).map(c =>
            <button key={c.id} className={`ribbonCommand ${large.has(c.id) ? 'large' : 'smallCommand'} ${active(c.id) ? 'active' : ''}`}
              onClick={() => invoke(c.id)} title={title(c)} aria-label={c.label.fa}>
              <Icon id={c.id} /><span dir="auto">{c.label.fa}</span>
            </button>)}
        </div><div className="ribbonPanelTitle">{panel}</div>
      </div>)}
    </div>
  </section>;
}
