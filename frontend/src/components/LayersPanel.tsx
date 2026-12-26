import type { EditorProject, Layer } from '../types';
import { LayerRow } from './LayerRow';
import { editEntities } from '../lib/history';
interface Props {
 project: EditorProject; activeLayerName: string; addLayer: () => void;
 commit: (fn: (draft: EditorProject) => void, label: string) => void;
 renameLayer: (id: string) => void; deleteLayer: (id: string) => void;
 setLayerProp: (id: string, patch: Partial<Layer>) => void;
}
export function LayersPanel({ project, activeLayerName, addLayer, commit, renameLayer, deleteLayer, setLayerProp }: Props) { return (
        <aside className="leftPanel">
          <div className="panelHeader">
            <div className="panelTitle">لایه‌ها</div>
            <div className="panelActions">
              <button className="miniBtn" onClick={addLayer} aria-label="افزودن لایه" title="افزودن لایه">+</button>
            </div>
          </div>
          <div className="layerList">
            {project.layers.filter(l => !l.parentId).map(layer => (
              <div key={layer.id} className="layerGroup">
                <LayerRow layer={layer} active={project.activeLayerId === layer.id} onActivate={() => { commit(d => { d.activeLayerId = layer.id; }, `لایه فعال: ${layer.name}`); }} onRename={() => renameLayer(layer.id)} onDelete={() => deleteLayer(layer.id)} onToggle={(patch) => setLayerProp(layer.id, patch)} />
                {project.layers.filter(c => c.parentId === layer.id).map(child => (
                  <div key={child.id} className="layerChild">
                    <LayerRow layer={child} active={project.activeLayerId === child.id} onActivate={() => { commit(d => { d.activeLayerId = child.id; }, `لایه فعال: ${child.name}`); }} onRename={() => renameLayer(child.id)} onDelete={() => deleteLayer(child.id)} onToggle={(patch) => setLayerProp(child.id, patch)} />
                  </div>
                ))}
              </div>
            ))}
          </div>
          <div className="panelFooter">
            <div className="muted">لایه فعال: <strong>{activeLayerName}</strong></div>
            <div className="muted small">نکته: لایه قفل/فریز/غیرفعال برای انتخاب در نظر گرفته نمی‌شود.</div>
            <div className="muted small">انتخاب: کشیدن از چپ به راست = Window (کاملاً داخل)، از راست به چپ = Crossing (برخورد).</div>
          </div>
        </aside>


); }
