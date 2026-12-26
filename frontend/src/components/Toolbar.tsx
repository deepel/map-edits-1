import type { EditorProject } from '../types';
import type { Tool } from '../editorTypes';
interface Props {
 tool: Tool; beginTool: (v: Tool) => void; project: EditorProject; toggleSetting: (v: keyof EditorProject['settings']) => void; hideSelectedEntities: (v?: boolean) => void; endIsolation: () => void; isolation: boolean | object | null;
 fitAll: () => void;
 zoomToSelection: () => void;
 duplicateSelected: () => void;
 deleteSelected: () => void;
 moveSelectedVertices: () => void;
 splitSelectedPolygons: () => void;
 mergeSelectedPolygons: () => void;
 quickSelect: () => void;
 startShopFromPoint: () => void;
 showHiddenEntities: () => void;
}
export function Toolbar({ tool, beginTool, fitAll, zoomToSelection, duplicateSelected, deleteSelected, moveSelectedVertices, splitSelectedPolygons, mergeSelectedPolygons, project, toggleSetting, quickSelect, startShopFromPoint, hideSelectedEntities, showHiddenEntities, isolation, endIsolation }: Props) { return (
      <div className="toolbar">
        <div className="toolGroup">
          <button className={`toolBtn ${tool === 'select' ? 'active' : ''}`} onClick={() => beginTool('select')} title="انتخاب (V)" aria-label="انتخاب">Select</button>
          <button className={`toolBtn ${tool === 'pan' ? 'active' : ''}`} onClick={() => beginTool('pan')} title="جابجایی (M / دکمه وسط ماوس)" aria-label="جابجایی">Pan</button>
          <button className="toolBtn" onClick={fitAll} title="نمایش همه (Zoom Extents)" aria-label="Zoom Extents">Zoom Extents</button>
          <button className="toolBtn" onClick={zoomToSelection} title="زوم روی انتخاب" aria-label="Zoom Selection">Zoom Sel</button>
        </div>
        <div className="toolGroup">
          <button className={`toolBtn ${tool === 'point' ? 'active' : ''}`} onClick={() => beginTool('point')} title="نقطه" aria-label="نقطه">Point</button>
          <button className={`toolBtn ${tool === 'line' ? 'active' : ''}`} onClick={() => beginTool('line')} title="خط (L)" aria-label="خط">Line</button>
          <button className={`toolBtn ${tool === 'polyline' ? 'active' : ''}`} onClick={() => beginTool('polyline')} title="پلی‌لاین (P)" aria-label="پلی‌لاین">Polyline</button>
          <button className={`toolBtn ${tool === 'polygon' ? 'active' : ''}`} onClick={() => beginTool('polygon')} title="پلیگون" aria-label="پلیگون">Polygon</button>
          <button className={`toolBtn ${tool === 'rect' ? 'active' : ''}`} onClick={() => beginTool('rect')} title="مستطیل" aria-label="مستطیل">Rect</button>
          <button className={`toolBtn ${tool === 'circle' ? 'active' : ''}`} onClick={() => beginTool('circle')} title="دایره" aria-label="دایره">Circle</button>
        </div>
        <div className="toolGroup">
          <button className="toolBtn" onClick={duplicateSelected} title="کپی" aria-label="کپی">Copy</button>
          <button className="toolBtn" onClick={deleteSelected} title="حذف (Delete)" aria-label="حذف">Delete</button>
          <button className="toolBtn" onClick={moveSelectedVertices} title="ویرایش عددی راس" aria-label="ویرایش عددی راس">Edit Vertex</button>
          <button className="toolBtn" onClick={splitSelectedPolygons} title="تقسیم پلیگون با برش، بر اساس پلیگون رسم‌شده" aria-label="تقسیم پلیگون">Split</button>
          <button className="toolBtn" onClick={mergeSelectedPolygons} title="ادغام پلیگون‌ها (گروه‌بندی MultiPolygon)" aria-label="ادغام پلیگون">Merge</button>
        </div>
        <div className="toolGroup">
          <label className="toggle"><input type="checkbox" checked={project.settings.ortho} onChange={() => toggleSetting('ortho')} /> Ortho</label>
          <label className="toggle"><input type="checkbox" checked={project.settings.snapVertex} onChange={() => toggleSetting('snapVertex')} /> Snap V</label>
          <label className="toggle"><input type="checkbox" checked={project.settings.snapEndpoint} onChange={() => toggleSetting('snapEndpoint')} /> Snap End</label>
          <label className="toggle"><input type="checkbox" checked={project.settings.snapEdge} onChange={() => toggleSetting('snapEdge')} /> Snap Edge</label>
          <label className="toggle"><input type="checkbox" checked={project.settings.snapIntersection} onChange={() => toggleSetting('snapIntersection')} /> Snap Int</label>
        </div>
        <div className="toolGroup">
          <button className="toolBtn" onClick={quickSelect} title="Quick Select (QS)" aria-label="Quick Select">Quick Select</button>
          <button className="toolBtn" onClick={startShopFromPoint} title="انتخاب نقطه همکف و رسم مرز مغازه">مغازه از نقطه</button>
          <button className="toolBtn" onClick={() => hideSelectedEntities()} title="مخفی کردن انتخاب (HIDE)" aria-label="Hide Selected">Hide</button>
          <button className="toolBtn" onClick={() => hideSelectedEntities(true)} title="ایزولیشن انتخاب (ISOLATE)" aria-label="Isolate Selected">Isolate</button>
          <button className="toolBtn" onClick={showHiddenEntities} title="نمایش همه عارضه‌ها (UNHIDE)" aria-label="Unhide All">Unhide</button>
          {isolation && <button className="toolBtn accentBtn" onClick={() => endIsolation()} title="پایان ایزولیشن و بازیابی وضعیت قبلی" aria-label="End Isolation">End Isolation</button>}
        </div>
      </div>


); }
