import { Modal } from './Modal';
import type { EditorProject } from '../types';
import type { QuickSelectCriteria, QsAction } from '../lib/quickSelect';
interface Props {
 project: EditorProject; qsCriteria: QuickSelectCriteria; qsSet: (p: Partial<QuickSelectCriteria>) => void;
 qsLayerColors: string[]; qsEntityColors: string[]; qsKeys: string[]; qsMatches: string[];
 selectedIds: string[]; applyQuick: (a: QsAction) => void; close: () => void;
}
export function QuickSelectDialog({project,qsCriteria,qsSet,qsLayerColors,qsEntityColors,qsKeys,qsMatches,selectedIds,applyQuick,close}: Props) { return (
        <Modal title="Quick Select — فیلتر انتخاب" onClose={close}>
          <div className="qsGrid">
            <div className="propRow"><label>نوع عارضه</label><select aria-label="نوع عارضه" value={qsCriteria.entityType} onChange={e => qsSet({ entityType: e.target.value as QuickSelectCriteria['entityType'] })}>
              <option value="all">همه (All)</option><option value="Point">Point</option><option value="LineString">LineString</option><option value="Polygon">Polygon</option><option value="MultiPolygon">MultiPolygon</option>
            </select></div>
            <div className="propRow"><label>لایه</label><select aria-label="لایه" value={qsCriteria.layerId} onChange={e => qsSet({ layerId: e.target.value })}>
              <option value="all">همه لایه‌ها</option>{project.layers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select></div>
            <div className="propRow"><label>محدوده لایه</label><select aria-label="محدوده لایه" value={qsCriteria.layerScope} onChange={e => qsSet({ layerScope: e.target.value as 'visible' | 'all' })}>
              <option value="visible">فقط لایه‌های قابل‌مشاهده</option><option value="all">همه لایه‌ها (حتی مخفی)</option>
            </select></div>
            <div className="propRow"><label>محدوده موجودیت</label><select aria-label="محدوده موجودیت" value={qsCriteria.scope} onChange={e => qsSet({ scope: e.target.value as 'all' | 'selection' })}>
              <option value="all">کل پروژه</option><option value="selection">انتخاب فعلی</option>
            </select></div>
            <div className="propRow"><label>رنگ</label><select aria-label="منبع رنگ" value={qsCriteria.colorMode} onChange={e => qsSet({ colorMode: e.target.value as QuickSelectCriteria['colorMode'], color: '' })}>
              <option value="any">هر رنگی</option><option value="layer">رنگ لایه (ByLayer)</option><option value="entity">رنگ عارضه (properties.color)</option>
            </select></div>
            {qsCriteria.colorMode !== 'any' && <div className="propRow"><label>مقدار رنگ</label><select aria-label="مقدار رنگ" value={qsCriteria.color} onChange={e => qsSet({ color: e.target.value })}>
              <option value="">انتخاب رنگ...</option>
              {(qsCriteria.colorMode === 'layer' ? qsLayerColors : qsEntityColors).map(c => <option key={c} value={c}>{c}</option>)}
            </select></div>}
            <div className="propRow"><label>کلید ویژگی</label><input aria-label="کلید ویژگی" list="qs-keys" value={qsCriteria.propertyKey} placeholder="خالی = بدون فیلتر ویژگی" onChange={e => qsSet({ propertyKey: e.target.value })} />
              <datalist id="qs-keys">{qsKeys.map(k => <option key={k} value={k} />)}</datalist></div>
            <div className="propRow"><label>عملگر / مقدار</label><div className="qsInline">
              <select aria-label="عملگر ویژگی" value={qsCriteria.propertyOperator} onChange={e => qsSet({ propertyOperator: e.target.value as QuickSelectCriteria['propertyOperator'] })}>
                <option value="contains">شامل</option><option value="=">برابر (=)</option><option value="!=">مخالف (!=)</option><option value=">">بزرگتر (&gt;)</option><option value="<">کوچکتر (&lt;)</option>
              </select>
              <input aria-label="مقدار ویژگی" value={qsCriteria.propertyValue} placeholder="مقدار" onChange={e => qsSet({ propertyValue: e.target.value })} />
            </div></div>
            <label className="toggle qsCheck"><input type="checkbox" checked={qsCriteria.includeHidden} onChange={e => qsSet({ includeHidden: e.target.checked })} /> شامل عارضه‌های مخفی</label>
          </div>
          <div className="qsMatchCount" aria-live="polite">تطابق: <strong>{qsMatches.length.toLocaleString('fa-IR')}</strong> مورد | انتخاب فعلی: {selectedIds.length.toLocaleString('fa-IR')} مورد</div>
          <div className="rowActions">
            <button className="btn" onClick={() => applyQuick('replace')}>Replace (جایگزین)</button>
            <button className="btn" onClick={() => applyQuick('add')}>Add (افزودن)</button>
            <button className="btn" onClick={() => applyQuick('remove')}>Remove (حذف از انتخاب)</button>
            <button className="btn" onClick={close}>لغو</button>
          </div>
        </Modal>

); }
