import type { RefObject, Dispatch, SetStateAction } from 'react';
import type { CommandState, EditorProject } from '../types';
interface Props {
 cmdTab: 'commands'|'history'|'active'; setCmdTab: (v: 'commands'|'history'|'active') => void;
 cmdLog: Array<{text: string; kind?: string}>; opLog: Array<{at:string;label:string}>;
 tool: string; activeCmd: CommandState | null; project: EditorProject;
 cmdInputRef: RefObject<HTMLInputElement>; cmdText: string; setCmdText: Dispatch<SetStateAction<string>>;
 cmdPick: number; setCmdPick: Dispatch<SetStateAction<number>>; cmdSuggestions: string[];
 cmdFocus: boolean; setCmdFocus: (v:boolean) => void; runCommand: (s:string) => void;
}
export function CommandPanel({cmdTab,setCmdTab,cmdLog,opLog,tool,activeCmd,project,cmdInputRef,cmdText,setCmdText,cmdPick,setCmdPick,cmdSuggestions,cmdFocus,setCmdFocus,runCommand}: Props) { return (
      <div className="bottomPanel">
        <div className="cmdTabs">
          <button className={`cmdTab ${cmdTab === 'commands' ? 'active' : ''}`} onClick={() => setCmdTab('commands')}>Command</button>
          <button className={`cmdTab ${cmdTab === 'history' ? 'active' : ''}`} onClick={() => setCmdTab('history')}>History</button>
          <button className={`cmdTab ${cmdTab === 'active' ? 'active' : ''}`} onClick={() => setCmdTab('active')}>Active</button>
        </div>
        <div className="cmdBody">
          <div className="cmdLog" aria-live="polite">
            {cmdTab === 'commands' && cmdLog.slice(-120).map((l, i) => <div key={i} className={`cmdLine ${l.kind || ''}`}>{l.text}</div>)}
            {cmdTab === 'history' && opLog.slice(0, 120).map((l, i) => <div key={i} className="cmdLine"><span className="muted">{l.at}</span> {l.label}</div>)}
            {cmdTab === 'active' && <div className="cmdLine">ابزار: {tool} | دستور فعال: {activeCmd?.name || '-'} | نقاط: {activeCmd?.points.length || 0} | Ortho: {project.settings.ortho ? 'ON' : 'OFF'}</div>}
          </div>
          <div className="cmdInputRow">
            <span className="cmdPrompt">Command:</span>
            <div className="cmdInputWrap">
              <input ref={cmdInputRef} className="cmdInput" value={cmdText}
                onChange={e => { setCmdText(e.target.value); setCmdPick(-1); }}
                onFocus={() => setCmdFocus(true)} onBlur={() => setTimeout(() => setCmdFocus(false), 120)}
                onKeyDown={e => {
                  if (e.key === 'ArrowDown' && cmdSuggestions.length) { e.preventDefault(); setCmdPick(i => (i + 1) % cmdSuggestions.length); return; }
                  if (e.key === 'ArrowUp' && cmdSuggestions.length) { e.preventDefault(); setCmdPick(i => i <= 0 ? cmdSuggestions.length - 1 : i - 1); return; }
                  if (e.key === 'Tab' && cmdSuggestions.length) { e.preventDefault(); setCmdText(cmdSuggestions[Math.max(0, cmdPick)]); setCmdPick(-1); return; }
                  if (e.key === 'Enter') { e.preventDefault(); const name = cmdPick >= 0 ? cmdSuggestions[cmdPick] : cmdText; runCommand(name); setCmdPick(-1); return; }
                  if (e.key === 'Escape') { setCmdPick(-1); }
                }}
                placeholder="مثال: LINE, POLYLINE, ZOOM EXTENTS, UNDO..." aria-label="خط فرمان" aria-autocomplete="list" aria-expanded={cmdFocus && cmdSuggestions.length > 0} aria-controls="cmd-suggest" />
              {cmdFocus && cmdSuggestions.length > 0 && (
                <div className="cmdSuggest" id="cmd-suggest" role="listbox" aria-label="پیشنهاد دستورات">
                  {cmdSuggestions.map((name, i) => (
                    <button key={name} type="button" role="option" aria-selected={i === cmdPick} className={`cmdSuggestItem ${i === cmdPick ? 'active' : ''}`}
                      onMouseDown={e => { e.preventDefault(); setCmdText(name); setCmdPick(-1); cmdInputRef.current?.focus(); }}>
                      {name}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button className="btn smallBtn" onClick={() => runCommand(cmdText)}>اجرا</button>
          </div>
          <div className="cmdHints muted small">
            میانبرها: V انتخاب، L خط، P پلی‌لاین، M جابجایی، G گرید، Ctrl+Z Undo، Ctrl+Y Redo، Delete حذف، Enter/Space پایان، Esc لغو. دستورات: LINE, POLYLINE, POLYGON, RECT, CIRCLE, QSELECT (QS), HIDE, ISOLATE, UNHIDE, END ISOLATION, ZOOM EXTENTS, UNDO, REDO, DELETE, EXPORT, SAVE
          </div>
        </div>
      </div>


); }
