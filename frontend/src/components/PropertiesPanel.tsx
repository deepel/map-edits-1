import { PropertyInput } from '../PropertyInput';
import type { EditorEntity, EditorProject, Layer } from '../types';
interface Props {
 project: EditorProject; selectedOne: EditorEntity | null; selectedEntities: EditorEntity[];
 layersById: Map<string, Layer>; getSelectedId: () => string | null;
 updateEntityProp: (id: string, key: string, value: unknown) => void; moveSelectedVertices: () => void;
 updateProjectName: (name: string) => void; updateProjectCrs: (crs: string) => void; saveIndex: () => void;
}
export function PropertiesPanel({ project, selectedOne, selectedEntities, layersById, getSelectedId, updateEntityProp, moveSelectedVertices, updateProjectName, updateProjectCrs, saveIndex }: Props) { return (
        <aside className="rightPanel">
          <div className="panelHeader"><div className="panelTitle">Properties</div></div>
          <div className="propsBody">
            <div className="propRow"><label>نام پروژه</label><input value={project.meta.name} onChange={e => updateProjectName(e.target.value)} onBlur={saveIndex} /></div>
            <div className="propRow"><label>CRS پروژه</label><input value={project.meta.projectCrs} onChange={e => updateProjectCrs(e.target.value)} /></div>
            <div className="divider" />
            {!selectedOne && selectedEntities.length === 0 && <div className="muted">موردی انتخاب نشده است.</div>}
            {selectedEntities.length > 1 && <div className="muted">{selectedEntities.length} مورد انتخاب شده است.</div>}
            {selectedOne && (
              <>
                <div className="propRow"><label>ID</label><input value={selectedOne.sourceId || selectedOne.id} readOnly /></div>
                <div className="propRow"><label>نوع</label><input value={selectedOne.kind} readOnly /></div>
                <div className="propRow"><label>لایه</label><input value={layersById.get(selectedOne.layerId)?.name || selectedOne.layerId} readOnly /></div>
                <div className="propRow"><label>نام</label><PropertyInput key={selectedOne.id + ':name'} targetId={selectedOne.id} value={selectedOne.properties?.name ?? ''} getSelectedId={getSelectedId} onCommit={value => updateEntityProp(selectedOne.id, 'name', value)} /></div>
                <div className="propRow"><label>source_id</label><input value={selectedOne.sourceId || ''} readOnly /></div>
                <div className="propRow"><label>source_file</label><input value={selectedOne.sourceFile || ''} readOnly /></div>
                <div className="divider" />
                <div className="sectionTitle">ویژگی‌ها</div>
                <div className="propList">
                  {Object.entries(selectedOne.properties || {}).filter(([k]) => k !== 'name').map(([k, v]) => (
                    <div className="propRow" key={k}>
                      <label>{k}</label>
                      <PropertyInput key={selectedOne.id + ':' + k} targetId={selectedOne.id} value={v} getSelectedId={getSelectedId} onCommit={value => updateEntityProp(selectedOne.id, k, value)} />
                    </div>
                  ))}
                  {Object.keys(selectedOne.properties || {}).length === 0 && <div className="muted small">ویژگی‌ای ندارد.</div>}
                </div>
                <button className="btn smallBtn" onClick={() => { const key = prompt('نام ویژگی جدید:'); if (!key) return; updateEntityProp(selectedOne.id, key, ''); }}>+ افزودن ویژگی</button>
                <div className="divider" />
                <div className="sectionTitle">ویرایش هندسه</div>
                <button className="btn smallBtn" onClick={moveSelectedVertices}>ویرایش عددی راس...</button>
                <div className="muted small">برای ویرایش تعاملی: ابزار Select را فعال کنید و راس را بکشید.</div>
              </>
            )}
          </div>
        </aside>
); }
