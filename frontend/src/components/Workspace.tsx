import { useEffect, useState, type ReactNode, type PointerEvent } from 'react';
type Palette = 'layers' | 'properties';
interface Layout { layers: number; properties: number; layersClosed: boolean; propertiesClosed: boolean }
const initial: Layout = { layers: 235, properties: 260, layersClosed: false, propertiesClosed: false };
function readLayout(): Layout {
  try {
    const saved = JSON.parse(localStorage.getItem('cad:palette-layout') || '{}');
    return { ...initial, ...saved, layers: Math.max(160, Math.min(440, Number(saved.layers) || initial.layers)),
      properties: Math.max(180, Math.min(480, Number(saved.properties) || initial.properties)) };
  } catch { return initial; }
}
export function Workspace({ layers, viewport, properties }: { layers: ReactNode; viewport: ReactNode; properties: ReactNode }) {
  const [layout, setLayout] = useState(readLayout);
  useEffect(() => { try { localStorage.setItem('cad:palette-layout', JSON.stringify(layout)); } catch { /* storage unavailable */ } }, [layout]);
  function resize(side: Palette, event: PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const start = event.clientX, width = layout[side];
    event.currentTarget.setPointerCapture(event.pointerId);
    const move = (e: globalThis.PointerEvent) => setLayout(l => ({ ...l, [side]: Math.max(side === 'layers' ? 160 : 180, Math.min(side === 'layers' ? 440 : 480, width + (e.clientX - start) * (side === 'layers' ? 1 : -1))) }));
    const end = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  }
  function palette(side: Palette, content: ReactNode) {
    const closed = side === 'layers' ? layout.layersClosed : layout.propertiesClosed;
    return <div className={`paletteSlot ${side} ${closed ? 'collapsed' : ''}`}>
      <button className="paletteToggle" aria-label={`${closed ? 'Expand' : 'Collapse'} ${side}`} aria-expanded={!closed}
        onClick={() => setLayout(l => ({ ...l, [side + 'Closed']: !closed }))}>{closed ? (side === 'layers' ? '›' : '‹') : (side === 'layers' ? '‹' : '›')}</button>
      {!closed && content}
    </div>;
  }
  const handle = (side: Palette) => <div className="paletteResize" role="separator" aria-label={`Resize ${side}`} aria-orientation="vertical" tabIndex={0}
    aria-valuemin={side === 'layers' ? 160 : 180} aria-valuemax={side === 'layers' ? 440 : 480} aria-valuenow={layout[side]}
    onPointerDown={e => resize(side, e)} onKeyDown={e => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault(); setLayout(l => ({ ...l, [side]: Math.max(side === 'layers' ? 160 : 180, Math.min(side === 'layers' ? 440 : 480, l[side] + (e.key === 'ArrowRight' ? 12 : -12) * (side === 'layers' ? 1 : -1))) }));
    }} />;
  return <div className="main workspace" dir="ltr" style={{ gridTemplateColumns: `${layout.layersClosed ? 28 : layout.layers}px ${layout.layersClosed ? 0 : 4}px minmax(0,1fr) ${layout.propertiesClosed ? 0 : 4}px ${layout.propertiesClosed ? 28 : layout.properties}px` }}>
    {palette('layers', layers)}{layout.layersClosed ? <div /> : handle('layers')}
    {viewport}
    {layout.propertiesClosed ? <div /> : handle('properties')}{palette('properties', properties)}
  </div>;
}
