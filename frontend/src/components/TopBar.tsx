import type { EditorProject } from '../types';
import type { Tool } from '../editorTypes';
interface Props {
 invoke: (id: string) => void;
 menuOpen: string | null; setMenuOpen: (v: string | null) => void; project: EditorProject; visibleOnlyExport: boolean; setVisibleOnlyExport: React.Dispatch<React.SetStateAction<boolean>>; setModal: (v: any) => void; beginTool: (v: Tool) => void; toggleSetting: (v: keyof EditorProject['settings']) => void; hideSelectedEntities: (v?: boolean) => void; endIsolation: () => void;
 newProject: () => void;
 openProjectFromDraft: () => void;
 triggerImportGeoJson: () => void;
 triggerImportDxf: () => void;
 saveDraftNow: () => void;
 openSaveVersion: () => void;
 doExportAll: () => void;
 doExportSelectedLayer: () => void;
 doExportSelectedEntities: () => void;
 doExportZip: () => void;
 undo: () => void;
 redo: () => void;
 deleteSelected: () => void;
 duplicateSelected: () => void;
 copyPropsFromFirst: () => void;
 fitAll: () => void;
 zoomToSelection: () => void;
 moveSelectedVertices: () => void;
 splitSelectedPolygons: () => void;
 mergeSelectedPolygons: () => void;
 quickSelect: () => void;
 showHiddenEntities: () => void;
 showValidation: () => void;
 startShopFromPoint: () => void;
}
export function TopBar({ invoke, menuOpen, setMenuOpen, newProject, openProjectFromDraft, triggerImportGeoJson, triggerImportDxf, saveDraftNow, openSaveVersion, setModal, doExportAll, doExportSelectedLayer, doExportSelectedEntities, doExportZip, visibleOnlyExport, setVisibleOnlyExport, undo, redo, deleteSelected, duplicateSelected, copyPropsFromFirst, fitAll, zoomToSelection, project, toggleSetting, beginTool, moveSelectedVertices, splitSelectedPolygons, mergeSelectedPolygons, quickSelect, hideSelectedEntities, showHiddenEntities, endIsolation, showValidation, startShopFromPoint }: Props) { return (<>
      <div className="topbar">
        <div className="brand">ویرایشگر نقشه بازار تبریز <span className="brandSub">Standalone 2D CAD</span></div>
        <div className="menus">
          {[
            { id: 'file', label: 'File', items: [
              { label: 'پروژه جدید', onClick: () => invoke('file.new') },
              { label: 'باز کردن پروژه...', onClick: () => invoke('file.open') },
              { label: 'Import GeoJSON...', onClick: () => invoke('file.importGeojson') },
              { label: 'Import DXF...', onClick: () => invoke('file.importDxf') },
              { label: 'ذخیره پیش‌نویس', onClick: () => invoke('file.draft') },
              { label: 'ذخیره نسخه...', onClick: () => invoke('file.version') },
              { label: 'نسخه‌ها...', onClick: () => invoke('file.versions') },
              { label: 'خروجی GeoJSON (کل پروژه)', onClick: () => invoke('output.geojson') },
              { label: 'خروجی GeoJSON (لایه فعال)', onClick: () => invoke('output.layer') },
              { label: 'خروجی GeoJSON (انتخاب)', onClick: () => invoke('output.selection') },
              { label: 'خروجی ZIP', onClick: () => invoke('output.zip') },
              { label: `Export Visible Only: ${visibleOnlyExport ? 'روشن' : 'خاموش (پیش‌فرض: شامل پنهان‌شده‌ها)'}`, onClick: () => setVisibleOnlyExport(v => !v) },
            ] },
            { id: 'edit', label: 'Edit', items: [
              { label: 'Undo (Ctrl+Z)', onClick: () => invoke('history.undo') },
              { label: 'Redo (Ctrl+Y)', onClick: () => invoke('history.redo') },
              { label: 'Delete', onClick: () => invoke('modify.delete') },
              { label: 'Duplicate', onClick: () => invoke('modify.copy') },
              { label: 'Copy Properties', onClick: () => invoke('properties.copy') },
            ] },
            { id: 'view', label: 'View', items: [
              { label: 'Zoom Extents', onClick: () => invoke('zoom.extents') },
              { label: 'Zoom Selection', onClick: () => invoke('zoom.selection') },
              { label: `Grid: ${project.settings.gridVisible ? 'روشن' : 'خاموش'}`, onClick: () => toggleSetting('gridVisible') },
            ] },
            { id: 'draw', label: 'Draw', items: [
              { label: 'Point', onClick: () => beginTool('point') },
              { label: 'Line (L)', onClick: () => beginTool('line') },
              { label: 'Polyline (P)', onClick: () => beginTool('polyline') },
              { label: 'Polygon', onClick: () => beginTool('polygon') },
              { label: 'Rectangle', onClick: () => beginTool('rect') },
              { label: 'Circle', onClick: () => beginTool('circle') },
            ] },
            { id: 'modify', label: 'Modify', items: [
              { label: 'ویرایش راس (عددی)', onClick: () => invoke('modify.vertex') },
              { label: 'Split Polygon (ترسیم برش)', onClick: () => invoke('modify.split') },
              { label: 'Merge Polygons (گروه‌بندی)', onClick: () => invoke('modify.merge') },
            ] },
            { id: 'tools', label: 'Tools', items: [
              { label: `Ortho: ${project.settings.ortho ? 'روشن' : 'خاموش'}`, onClick: () => toggleSetting('ortho') },
              { label: `Snap Vertex: ${project.settings.snapVertex ? 'روشن' : 'خاموش'}`, onClick: () => toggleSetting('snapVertex') },
              { label: `Snap Endpoint: ${project.settings.snapEndpoint ? 'روشن' : 'خاموش'}`, onClick: () => toggleSetting('snapEndpoint') },
              { label: `Snap Edge: ${project.settings.snapEdge ? 'روشن' : 'خاموش'}`, onClick: () => toggleSetting('snapEdge') },
              { label: `Snap Intersection: ${project.settings.snapIntersection ? 'روشن' : 'خاموش'}`, onClick: () => toggleSetting('snapIntersection') },
              { label: 'Quick Select (QS)...', onClick: () => invoke('select.quick') },
              { label: 'Hide Selected (HIDE)', onClick: () => hideSelectedEntities() },
              { label: 'Isolate Selected (ISOLATE)', onClick: () => hideSelectedEntities(true) },
              { label: 'Unhide All (UNHIDE)', onClick: () => invoke('select.unhide') },
              { label: 'End Isolation (END ISOLATION)', onClick: () => endIsolation() },
              { label: 'اعتبارسنجی هندسه', onClick: () => invoke('manage.validate') },
              { label: 'تنظیمات پروژه...', onClick: () => invoke('manage.settings') },
            ] },
            { id: 'help', label: 'Help', items: [
              { label: 'راهنما / میانبرها', onClick: () => invoke('help.open') },
              { label: 'درباره', onClick: () => invoke('help.about') },
            ] },
          ].map(menu => (
            <div key={menu.id} className={`menu ${menuOpen === menu.id ? 'open' : ''}`}>
              <button className="menuBtn" aria-haspopup="menu" aria-expanded={menuOpen === menu.id} onClick={() => setMenuOpen(menuOpen === menu.id ? null : menu.id)}>{menu.label}</button>
              {menuOpen === menu.id && <div className="menuDrop" role="menu">{menu.items.map((it, idx) => <button key={idx} role="menuitem" className="menuItem" onClick={() => { setMenuOpen(null); it.onClick(); }}>{it.label}</button>)}</div>}
            </div>
          ))}
        </div>
        <div className="topActions">
          <button className="btn" onClick={() => invoke('history.undo')} title="Undo (Ctrl+Z)" aria-label="Undo">Undo</button>
          <button className="btn" onClick={() => invoke('history.redo')} title="Redo (Ctrl+Y)" aria-label="Redo">Redo</button>
          <button className="btn" onClick={() => invoke('file.draft')} title="ذخیره پیش‌نویس" aria-label="ذخیره پیش‌نویس">ذخیره</button>
        </div>
      </div>
      {menuOpen && <div className="menuBackdrop" onClick={() => setMenuOpen(null)} />}


</>); }
