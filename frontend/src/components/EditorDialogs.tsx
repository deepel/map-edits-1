import { Modal } from './Modal';
import type { Dispatch, SetStateAction } from 'react';
import type { EditorProject } from '../types';
import type { SavedVersion } from '../lib/storage';
interface Props {
 modal: any; setModal: (v: any) => void; project: EditorProject;
 importProgress: { phase: string; done: number; total: number; entityCount: number; skipped: number } | null;
 cancelImport: () => void; versions: SavedVersion[]; loadProjectById: (id: string) => Promise<void>;
 projectRef: React.MutableRefObject<EditorProject>; setProject: Dispatch<SetStateAction<EditorProject>>;
 setSelectedIds: Dispatch<SetStateAction<string[]>>; resetHistoryState: () => void;
 setIsolation: (v: null) => void; scheduleSave: (immediate?: boolean) => void;
 log: (s: string, kind?: 'err'|'ok'|'info') => void; fitAll: () => void;
 nowIso: () => string; upsertProjectIndex: (v: {id:string;name:string;updatedAt:string}) => unknown;
 confirmAction: (title: string, message: string) => Promise<Record<string, string> | null>;
}
export function EditorDialogs({modal,setModal,project,importProgress,cancelImport,versions,loadProjectById,
 projectRef,setProject,setSelectedIds,resetHistoryState,setIsolation,scheduleSave,log,fitAll,nowIso,upsertProjectIndex,confirmAction}: Props) {
 return (<>
      {importProgress && (
        <div className="modalOverlay" role="dialog" aria-modal="true" aria-label="در حال واردسازی فایل">
          <div className="modal" style={{ maxWidth: 460 }}>
            <div className="modalHeader"><div className="modalTitle">واردسازی فایل ({importProgress.phase})</div></div>
            <div className="modalBody">
              <div className="progressBar"><div className="progressFill" style={{ width: `${Math.min(100, Math.round((importProgress.done / Math.max(1, importProgress.total)) * 100))}%` }} /></div>
              <div className="muted small" style={{ marginTop: 8 }}>{importProgress.done.toLocaleString('fa-IR')} / {importProgress.total.toLocaleString('fa-IR')} — {importProgress.entityCount.toLocaleString('fa-IR')} موجودیت، {importProgress.skipped.toLocaleString('fa-IR')} رد شده</div>
              <div className="rowActions" style={{ marginTop: 14 }}><button className="btn" onClick={cancelImport}>لغو (بدون تغییر در پروژه)</button></div>
            </div>
          </div>
        </div>
      )}

      {modal?.type === 'importReport' && (
        <Modal title="گزارش ورود فایل" onClose={() => setModal(null)}>
          <div className="report">
            <div><strong>فایل:</strong> {modal.report.filename}</div>
            <div><strong>تعداد موجودیت واردشده:</strong> {modal.report.entityCount}</div>
            <div><strong>نوع‌ها:</strong> {Object.entries(modal.report.byType).map(([k, v]) => `${k}: ${v}`).join(' | ') || '-'}</div>
            <div><strong>لایه‌ها:</strong> {modal.report.layers.join(', ') || '-'}</div>
            <div><strong>رد شده:</strong> {modal.report.skipped}</div>
            <div><strong>CRS مبدا:</strong> {modal.report.sourceCrs}</div>
            <div><strong>تفسیر مختصات:</strong> {modal.report.coordinateInterpretation}</div>
            {modal.report.errors?.length > 0 && <div className="reportErrors"><strong>هشدار/خطا:</strong><ul>{modal.report.errors.slice(0, 50).map((e: string, i: number) => <li key={i}>{e}</li>)}</ul></div>}
          </div>
        </Modal>
      )}

      {modal?.type === 'validation' && (
        <Modal title={modal.errors?.length ? 'اعتبارسنجی هندسه: خطاها' : 'اعتبارسنجی هندسه'} onClose={() => setModal(null)}>
          {modal.errors?.length ? (
            <div className="report">
              <div><strong>{modal.errors.length} مورد نامعتبر یافت شد. خروجی تا اصلاح این موارد متوقف می‌شود.</strong></div>
              <div className="reportErrors"><ul>{modal.errors.slice(0, 50).map((e: string, i: number) => <li key={i}>{e}</li>)}</ul></div>
            </div>
          ) : <p>همه موجودیت‌های پروژه از نظر مختصات، بسته‌بودن حلقه، مساحت و خودبرخورد معتبرند.</p>}
        </Modal>
      )}

      {modal?.type === 'versions' && (
        <Modal title="نسخه‌های ذخیره‌شده" onClose={() => setModal(null)}>
          <div className="list">
            {versions.length === 0 && <div className="muted">نسخه‌ای ذخیره نشده است.</div>}
            {versions.map(v => (
              <div key={v.id} className="listRow">
                <div>
                  <div><strong>{v.name}</strong></div>
                  <div className="muted small">{new Date(v.savedAt).toLocaleString('fa-IR')} {v.description ? `— ${v.description}` : ''}</div>
                </div>
                <div className="rowActions">
                  <button className="btn smallBtn" onClick={async () => { if (!await confirmAction('بازیابی نسخه', 'این نسخه بازیابی شود؟ وضعیت فعلی جایگزین می‌شود.')) return; const restored = { ...v.project, meta: { ...v.project.meta, updatedAt: nowIso() } }; projectRef.current = restored; setProject(restored); setSelectedIds([]); resetHistoryState(); setIsolation(null); scheduleSave(true); setModal(null); log(`نسخه «${v.name}» بازیابی شد.`, 'ok'); setTimeout(() => fitAll(), 50); }}>بازیابی</button>
                </div>
              </div>
            ))}
          </div>
        </Modal>
      )}

      {modal?.type === 'openProject' && (
        <Modal title="باز کردن پروژه" onClose={() => setModal(null)}>
          <div className="list">
            {(modal.list || []).length === 0 && <div className="muted">پروژه ذخیره‌شده‌ای پیدا نشد.</div>}
            {(modal.list || []).map((p: any) => (
              <div key={p.id} className="listRow">
                <div>
                  <div><strong>{p.name}</strong></div>
                  <div className="muted small">{p.id} — {p.updatedAt ? new Date(p.updatedAt).toLocaleString('fa-IR') : ''}</div>
                </div>
                <div className="rowActions">
                  <button className="btn smallBtn" onClick={() => loadProjectById(p.id)}>باز کردن</button>
                </div>
              </div>
            ))}
          </div>
        </Modal>
      )}

      {modal?.type === 'projectSettings' && (
        <Modal title="تنظیمات پروژه" onClose={() => setModal(null)}>
          <div className="propRow"><label>نام پروژه</label><input value={project.meta.name} onChange={e => { const name = e.target.value; const n = { ...projectRef.current, meta: { ...projectRef.current.meta, name } }; projectRef.current = n; setProject(n); }} /></div>
          <div className="propRow"><label>CRS پروژه</label><input value={project.meta.projectCrs} onChange={e => { const v = e.target.value; const n = { ...projectRef.current, meta: { ...projectRef.current.meta, projectCrs: v } }; projectRef.current = n; setProject(n); }} /></div>
          <p className="muted small">CRS روی واردسازی/نمایش مختصات متریک اثر می‌گذارد. برای داده‌های UTM تبریز معمولاً EPSG:32638 مناسب است. LOCAL برای مختصات محلی.</p>
          <div className="rowActions"><button className="btn" onClick={() => { upsertProjectIndex({ id: projectRef.current.meta.id, name: projectRef.current.meta.name, updatedAt: projectRef.current.meta.updatedAt }); scheduleSave(true); setModal(null); }}>ذخیره</button></div>
        </Modal>
      )}

      {modal?.type === 'help' && (
        <Modal title="راهنما" onClose={() => setModal(null)}>
          <div className="helpText">
            <p><strong>هدف:</strong> این ابزار ویرایشگر مستقل نقشه 2D برای پروژه بازار تبریز است و به سامانه برداشت متصل نمی‌شود.</p>
            <p><strong>محیط کار:</strong> فرمان‌های رسم و ویرایش در Home، ورود فایل در Insert، پیمایش در View، تنظیمات در Manage، خروجی در Output و ابزار بازار در Bazaar قرار دارند. وضعیت ابزارهای رسم در نوار پایین قابل تغییر است.</p>
            <p><strong>میانبرها:</strong> V انتخاب، L خط، P یا PL پلی‌لاین، M جابجایی، F2 تاریخچه، F3 اسنپ، F7 گرید، F8 ارتو، Ctrl+Z Undo، Ctrl+Y Redo، Delete حذف، Enter/Space تأیید، Esc لغو. برای اجرای G از خط فرمان استفاده کنید.</p>
            <p><strong>Import:</strong> GeoJSON/JSON (FeatureCollection، Feature، Geometry، آرایه Featureها) و DXF (LINE/LWPOLYLINE/POLYLINE/CIRCLE/ARC).</p>
            <p><strong>ذخیره:</strong> پیش‌نویس محلی (autosave) جدا از «ذخیره نسخه» است.</p>
            <p><strong>ویرایش هندسه:</strong> تقسیم پلیگون با ترسیم پلیگون برش (Cutter) و ادغام با عملیات union هندسی انجام می‌شود. اگر پلیگون‌ها جدا باشند نتیجه MultiPolygon خواهد بود.</p>
            <p><strong>Quick Select (QS):</strong> فیلتر بر اساس نوع، لایه، رنگ ByLayer/عارضه، کلید/مقدار ویژگی و محدوده انتخاب یا کل پروژه، با عملیات Replace/Add/Remove و شمارش زنده تطابق.</p>
            <p><strong>Hide / Isolate:</strong> مخفی‌سازی و ایزولیشن در Undo/Redo برگشت‌پذیرند. به‌طور پیش‌فرض موجودیت‌های مخفی در خروجی‌ها حفظ می‌شوند؛ گزینه «Export Visible Only» در منوی File برای حذف آن‌ها از خروجی است.</p>
            <p><strong>متن/UTF-8:</strong> رابط فارسی با نمایش صحیح و بدون تحریف کاراکترها است.</p>
            <p><strong>محدودیت‌ها:</strong> خروجی DXF و فرمت DWG پشتیبانی نمی‌شوند؛ خروجی‌ها GeoJSON و ZIP هستند. واردسازی GeoJSON در Worker پس‌زمینه و لغوپذیر است و پیش‌نویس‌های بزرگ در IndexedDB ذخیره می‌شوند.</p>
          </div>
        </Modal>
      )}

      {modal?.type === 'about' && (
        <Modal title="درباره" onClose={() => setModal(null)}>
          <div className="helpText">
            <p>ویرایشگر مستقل نقشه بازار تبریز (Standalone 2D CAD MVP)</p>
            <p className="muted">داده‌ها به‌صورت محلی در مرورگر ذخیره می‌شوند. هیچ داده‌ای به سامانه برداشت ارسال نمی‌شود.</p>
          </div>
        </Modal>
      )}

      {modal?.type === 'splitInfo' && (
        <Modal title="تقسیم انجام شد" onClose={() => setModal(null)}>
          <p>پلیگون با پلیگون برش به {modal.count} قطعه تقسیم شد و هر قطعه شناسه ویرایشگر جدیدی گرفت.</p>
        </Modal>
      )}
      {modal?.type === 'mergeInfo' && (
        <Modal title="ادغام انجام شد" onClose={() => setModal(null)}>
          <p>{modal.sources?.length || 0} پلیگون ادغام شدند. تعداد قطعه نتیجه: {modal.unionedParts || 1}.</p>
          {(modal.unionedParts || 1) > 1 && <p className="muted small">نتیجه چندقطعه‌ای (MultiPolygon) است؛ ممکن است پلیگون‌ها جدا از هم بوده باشند.</p>}
        </Modal>
      )}

</>); }
