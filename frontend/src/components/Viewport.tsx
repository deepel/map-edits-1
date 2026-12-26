import type { RefObject, ReactNode, PointerEventHandler, WheelEventHandler, MouseEventHandler } from 'react';
interface Props {
  viewportRef: RefObject<HTMLDivElement>; canvasRef: RefObject<HTMLCanvasElement>;
  panning: boolean; panTool: boolean; width: number; height: number;
  onPointerDown: PointerEventHandler<HTMLDivElement>; onPointerMove: PointerEventHandler<HTMLDivElement>;
  onPointerUp: PointerEventHandler<HTMLDivElement>; onPointerLeave: PointerEventHandler<HTMLDivElement>;
  onDoubleClick: MouseEventHandler<HTMLDivElement>; onWheel: WheelEventHandler<HTMLDivElement>;
  header: ReactNode; overlays: ReactNode; hint: ReactNode;
}
export function Viewport({viewportRef, canvasRef, panning, panTool, width, height, onPointerDown,
  onPointerMove, onPointerUp, onPointerLeave, onDoubleClick, onWheel, header, overlays, hint}: Props) {
  return <section className="viewportWrap">
    {header}
    <div className={`viewport ${panTool || panning ? 'panning' : ''}`} ref={viewportRef}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
      onPointerLeave={onPointerLeave} onDoubleClick={onDoubleClick} onWheel={onWheel}
      tabIndex={0} aria-label="نمای نقشه">
      <canvas className="viewportCanvas" ref={canvasRef} aria-hidden="true" />
      <svg className="viewportSvg" width={width} height={height} viewBox={`0 0 ${width} ${height}`}>{overlays}</svg>
      <div className="viewportHint">{hint}</div>
    </div>
  </section>;
}
