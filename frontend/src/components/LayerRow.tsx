import type { Layer } from '../types';
export function LayerRow({ layer, active, onActivate, onRename, onDelete, onToggle }: { layer: Layer; active: boolean; onActivate: () => void; onRename: () => void; onDelete: () => void; onToggle: (patch: Partial<Layer>) => void }) {
  return (
    <div className={`layerRow ${active ? 'active' : ''}`}>
      <button className="layerName" onClick={onActivate} title="فعال کردن لایه">{layer.name}</button>
      <div className="layerMeta" style={{ color: layer.color }}>■</div>
      <input type="color" value={layer.color} aria-label={`رنگ لایه ${layer.name}`} title="رنگ لایه" onClick={e=>e.stopPropagation()} onChange={e=>onToggle({color:e.target.value})} style={{width:22,height:22,padding:1,border:0,background:'transparent',cursor:'pointer'}} />
      <button className={`iconBtn ${layer.visible ? '' : 'off'}`} onClick={() => onToggle({ visible: !layer.visible })} aria-label={layer.visible ? 'مخفی کردن لایه' : 'نمایش لایه'} title={layer.visible ? 'مخفی کردن' : 'نمایش'}>{layer.visible ? '👁' : '🚫'}</button>
      <button className={`iconBtn ${layer.frozen ? 'off' : ''}`} onClick={() => onToggle({ frozen: !layer.frozen })} aria-label={layer.frozen ? 'رفع فریز لایه' : 'فریز لایه'} title={layer.frozen ? 'رفع فریز' : 'فریز'}>❄</button>
      <button className={`iconBtn ${layer.locked ? 'off' : ''}`} onClick={() => onToggle({ locked: !layer.locked })} aria-label={layer.locked ? 'باز کردن قفل لایه' : 'قفل کردن لایه'} title={layer.locked ? 'باز کردن قفل' : 'قفل'}>🔒</button>
      <button className={`iconBtn ${layer.selectable ? '' : 'off'}`} onClick={() => onToggle({ selectable: !layer.selectable })} aria-label={layer.selectable ? 'غیرفعال کردن انتخاب لایه' : 'فعال کردن انتخاب لایه'} title={layer.selectable ? 'قابل انتخاب' : 'غیرقابل انتخاب'}>⌖</button>
      <button className="iconBtn" onClick={onRename} aria-label="تغییر نام لایه" title="تغییر نام">✎</button>
      <button className="iconBtn danger" onClick={onDelete} aria-label="حذف لایه" title="حذف">🗑</button>
    </div>
  );
}
