export interface CommandContext {
  beginTool: (tool: 'select' | 'pan' | 'polyline' | 'line' | 'point' | 'polygon' | 'rect' | 'circle') => void;
  fitAll: () => void;
  zoomToSelection: () => void;
  duplicateSelected: () => void;
  moveSelectedVertices: () => void;
  splitSelectedPolygons: () => void;
  mergeSelectedPolygons: () => void;
  copyPropsFromFirst: () => void;
  undo: () => void;
  redo: () => void;
  deleteSelected: () => void;
  quickSelect: () => void;
  startShopFromPoint: () => void;
  hideSelectedEntities: (isolate?: boolean) => void;
  showHiddenEntities: () => void;
  endIsolation: () => void;
  doExportAll: () => void;
  openSaveVersion: () => void;
  log: (message: string) => void;
  newProject: () => void;
  openProjectFromDraft: () => void;
  triggerImportGeoJson: () => void;
  triggerImportDxf: () => void;
  saveDraftNow: () => void;
  showVersions: () => void;
  doExportSelectedLayer: () => void;
  doExportSelectedEntities: () => void;
  doExportZip: () => void;
  toggleSetting: (key: 'gridVisible' | 'ortho' | 'snapVertex' | 'snapEndpoint' | 'snapEdge' | 'snapIntersection') => void;
  showValidation: () => void;
  showProjectSettings: () => void;
  showHelp: () => void;
  showAbout: () => void;
  toggleVisibleExport: () => void;
  addLayer: () => void;
  showCommandHistory: () => void;
  toggleObjectSnap: () => void;
}

type Placement = readonly [tab: string, panel: string];
export interface CommandDef {
  id: string;
  name: string;
  aliases: string[];
  label: { fa: string; en: string };
  icon: string;
  placement: Placement;
  selection: 'none' | 'optional' | 'required';
  entries: string[];
  suggest?: boolean;
  todo?: string;
  shortcut?: string;
  enabled: (ctx: CommandContext) => true | string;
  run: (ctx: CommandContext) => void;
}

const define = (id: string, name: string, aliases: string[], label: string, placement: Placement,
  entries: string[], run: CommandDef['run'], extra: Partial<CommandDef> = {}): CommandDef => ({
  id, name, aliases, label: { fa: label, en: name }, icon: id, placement, entries,
  selection: 'optional', enabled: () => true, run, ...extra
});

export const commands: CommandDef[] = [
  define('select', 'SELECT', ['v'], 'انتخاب', ['Home','Selection'], ['toolbar','line','shortcut'], c => c.beginTool('select')),
  define('pan', 'PAN', ['m'], 'جابجایی', ['View','Navigate'], ['toolbar','line','shortcut','mouse'], c => c.beginTool('pan')),
  define('zoom.extents', 'ZOOM EXTENTS', ['ze'], 'نمایش همه', ['View','Navigate'], ['menu','toolbar','line'], c => c.fitAll()),
  define('zoom.selection', 'ZOOM SELECTION', [], 'زوم انتخاب', ['View','Navigate'], ['menu','toolbar'], c => c.zoomToSelection()),
  define('zoom', 'ZOOM', ['z'], 'زوم', ['View','Navigate'], ['line','mouse'], c => c.log('از چرخ ماوس برای زوم یا از ZOOM EXTENTS استفاده کنید.')),
  define('draw.point', 'POINT', [], 'نقطه', ['Home','Draw'], ['menu','toolbar','line'], c => c.beginTool('point')),
  define('draw.line', 'LINE', ['l'], 'خط', ['Home','Draw'], ['menu','toolbar','line','shortcut'], c => c.beginTool('line')),
  define('draw.polyline', 'POLYLINE', ['p','pline','pl'], 'پلی‌لاین', ['Home','Draw'], ['menu','toolbar','line','shortcut'], c => c.beginTool('polyline')),
  define('draw.polygon', 'POLYGON', ['pol','po'], 'پلیگون', ['Home','Draw'], ['menu','toolbar','line'], c => c.beginTool('polygon')),
  define('draw.rect', 'RECT', ['rectangle','rec','rectang'], 'مستطیل', ['Home','Draw'], ['menu','toolbar','line'], c => c.beginTool('rect')),
  define('draw.circle', 'CIRCLE', ['c'], 'دایره', ['Home','Draw'], ['menu','toolbar','line'], c => c.beginTool('circle')),
  define('modify.delete', 'DELETE', ['e','erase'], 'حذف', ['Home','Modify'], ['menu','toolbar','line','shortcut'], c => c.deleteSelected()),
  define('modify.copy', 'COPY', [], 'کپی', ['Home','Modify'], ['menu','toolbar'], c => c.duplicateSelected()),
  define('modify.vertex', 'EDIT VERTEX', [], 'ویرایش رأس', ['Home','Modify'], ['menu','toolbar','properties','mouse'], c => c.moveSelectedVertices()),
  define('modify.split', 'SPLIT', [], 'تقسیم', ['Home','Modify'], ['menu','toolbar'], c => c.splitSelectedPolygons()),
  define('modify.merge', 'MERGE', [], 'ادغام', ['Home','Modify'], ['menu','toolbar'], c => c.mergeSelectedPolygons()),
  define('properties.copy', 'COPY PROPERTIES', [], 'کپی ویژگی‌ها', ['Home','Properties'], ['menu'], c => c.copyPropsFromFirst()),
  define('history.undo', 'UNDO', ['u'], 'بازگشت', ['Home','Modify'], ['menu','toolbar','line','shortcut'], c => c.undo()),
  define('history.redo', 'REDO', [], 'اجرای مجدد', ['Home','Modify'], ['menu','toolbar','line','shortcut'], c => c.redo()),
  define('select.quick', 'QSELECT', ['qs'], 'انتخاب سریع', ['Home','Selection'], ['menu','toolbar','line'], c => c.quickSelect()),
  define('select.hide', 'HIDE', [], 'پنهان', ['Home','Selection'], ['menu','toolbar','line'], c => c.hideSelectedEntities()),
  define('select.isolate', 'ISOLATE', [], 'ایزوله', ['Home','Selection'], ['menu','toolbar','line'], c => c.hideSelectedEntities(true)),
  define('select.unhide', 'UNHIDE', [], 'نمایش', ['Home','Selection'], ['menu','toolbar','line'], c => c.showHiddenEntities()),
  define('select.endIsolation', 'END ISOLATION', ['endisolate','endiso'], 'پایان ایزولیشن', ['Home','Selection'], ['menu','toolbar','line'], c => c.endIsolation()),
  define('bazaar.shopFromPoint', 'SHOPFROMPOINT', ['shop from point'], 'مغازه از نقطه', ['Bazaar','Shops'], ['toolbar','line'], c => c.startShopFromPoint()),
  define('output.geojson', 'EXPORT', [], 'خروجی', ['Output','Export'], ['menu','line'], c => c.doExportAll()),
  define('file.version', 'SAVE', [], 'ذخیره نسخه', ['File','Versions'], ['menu','line'], c => c.openSaveVersion()),
  define('file.new', 'NEW PROJECT', [], 'پروژه جدید', ['File','Project'], ['menu'], c => c.newProject()),
  define('file.open', 'OPEN PROJECT', [], 'باز کردن پروژه', ['File','Project'], ['menu'], c => c.openProjectFromDraft()),
  define('file.importGeojson', 'IMPORT GEOJSON', [], 'Import GeoJSON...', ['Insert','Import'], ['menu'], c => c.triggerImportGeoJson()),
  define('file.importDxf', 'IMPORT DXF', [], 'Import DXF...', ['Insert','Import'], ['menu'], c => c.triggerImportDxf()),
  define('file.draft', 'SAVE DRAFT', [], 'ذخیره پیش‌نویس', ['File','Project'], ['menu','toolbar'], c => c.saveDraftNow()),
  define('file.versions', 'VERSIONS', [], 'نسخه‌ها', ['Manage','Versions'], ['menu'], c => c.showVersions()),
  define('output.layer', 'EXPORT LAYER', [], 'خروجی لایه فعال', ['Output','Export'], ['menu'], c => c.doExportSelectedLayer()),
  define('output.selection', 'EXPORT SELECTION', [], 'خروجی انتخاب', ['Output','Export'], ['menu'], c => c.doExportSelectedEntities()),
  define('output.zip', 'EXPORT ZIP', [], 'خروجی ZIP', ['Output','Export'], ['menu'], c => c.doExportZip()),
  define('output.visible', 'EXPORT VISIBLE ONLY', [], 'Export Visible Only', ['Output','Export'], ['menu'], c => c.toggleVisibleExport()),
  define('view.grid', 'GRID', ['g'], 'Grid', ['Status','Drawing aids'], ['menu','line','shortcut'], c => c.toggleSetting('gridVisible')),
  define('aids.ortho', 'ORTHO', [], 'Ortho', ['Status','Drawing aids'], ['menu','toolbar'], c => c.toggleSetting('ortho')),
  define('aids.vertex', 'SNAP VERTEX', [], 'Snap Vertex', ['Status','Drawing aids'], ['menu','toolbar'], c => c.toggleSetting('snapVertex')),
  define('aids.endpoint', 'SNAP ENDPOINT', [], 'Snap Endpoint', ['Status','Drawing aids'], ['menu','toolbar'], c => c.toggleSetting('snapEndpoint')),
  define('aids.edge', 'SNAP EDGE', [], 'Snap Edge', ['Status','Drawing aids'], ['menu','toolbar'], c => c.toggleSetting('snapEdge')),
  define('aids.intersection', 'SNAP INTERSECTION', [], 'Snap Intersection', ['Status','Drawing aids'], ['menu','toolbar'], c => c.toggleSetting('snapIntersection')),
  define('aids.objectSnap', 'OSNAP', [], 'اسنپ اشیا', ['Status','Drawing aids'], ['line','shortcut'], c => c.toggleObjectSnap()),
  define('view.commandHistory', 'COMMAND HISTORY', [], 'تاریخچه فرمان', ['View','Navigate'], ['shortcut'], c => c.showCommandHistory()),
  define('manage.validate', 'VALIDATE', [], 'اعتبارسنجی هندسه', ['Manage','Drawing'], ['menu'], c => c.showValidation()),
  define('manage.settings', 'PROJECT SETTINGS', [], 'تنظیمات پروژه', ['Manage','Drawing'], ['menu'], c => c.showProjectSettings()),
  define('help.open', 'HELP', [], 'راهنما / میانبرها', ['Help','Help'], ['menu'], c => c.showHelp()),
  define('help.about', 'ABOUT', [], 'درباره', ['Help','Help'], ['menu'], c => c.showAbout()),
  define('layer.add', 'NEW LAYER', [], 'افزودن لایه', ['Home','Layers'], ['layers'], c => c.addLayer())
];

const shortcuts: Record<string, string> = {
  'modify.delete': 'Delete', 'history.undo': 'Ctrl+KeyZ', 'history.redo': 'Ctrl+KeyY',
  'view.grid': 'F7', 'aids.ortho': 'F8', 'aids.objectSnap': 'F3', 'view.commandHistory': 'F2'
};
for (const command of commands) command.shortcut = shortcuts[command.id];
export function shortcutCode(event: KeyboardEvent): string {
  return [event.ctrlKey || event.metaKey ? 'Ctrl' : '', event.altKey ? 'Alt' : '',
    event.shiftKey ? 'Shift' : '', event.code].filter(Boolean).join('+');
}
export function shortcutCommand(event: KeyboardEvent): CommandDef | undefined {
  const code = shortcutCode(event);
  return commands.find(c => c.shortcut === code);
}

// The legacy suggestion order is intentionally fixed until the new shell lands.
const suggestionIds = ['draw.line','draw.polyline','draw.polygon','draw.point','draw.rect','draw.circle',
  'select','select.quick','select.hide','select.isolate','select.unhide','select.endIsolation',
  'pan','zoom.extents','history.undo','history.redo','modify.delete','output.geojson','file.version'];
export const suggestions = suggestionIds.map(id => commands.find(c => c.id === id)!.name);

export function executeCommand(id: string, context: CommandContext): boolean {
  const command = commands.find(c => c.id === id);
  if (!command || command.enabled(context) !== true) return false;
  command.run(context);
  return true;
}

// Prefer complete names and aliases. Do not execute an unrecognized trailing argument.
export function resolveCommand(raw: string): CommandDef | undefined {
  const norm = raw.trim().toLowerCase();
  const match = (s: string) => commands.find(c => c.entries.includes('line') && !c.todo && (c.name.toLowerCase() === s || c.aliases.includes(s)));
  return match(norm);
}
export function commandSuggestions(text: string): string[] {
  const q = text.trim().toLowerCase();
  return !q ? suggestions : suggestions.filter(c => c.toLowerCase().startsWith(q) || c.toLowerCase().includes(q));
}
