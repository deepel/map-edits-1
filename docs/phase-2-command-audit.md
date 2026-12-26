# Phase 2 command audit

The original menu, toolbar, command-line and keyboard labels and behavior are preserved. Registry placement describes the intended phase 3 shell. Menu-only operations do not become typed commands in this phase.

| Commands | Existing entry points |
|---|---|
| SELECT | toolbar, command line, V, pointer |
| PAN | toolbar, command line (PAN/M), M, middle drag |
| ZOOM EXTENTS | View, toolbar, command line (ZE) |
| ZOOM SELECTION | View, toolbar |
| ZOOM | command line (Z), guidance only; wheel performs zoom |
| POINT, LINE, POLYLINE, RECT, CIRCLE | Draw, toolbar, command line; L/P shortcuts |
| POLYGON | Draw, toolbar, suggestion; typed command remains unsupported, TODO phase 3 |
| COPY, DELETE, COPY PROPERTIES | Edit, toolbar for copy/delete; Delete key and DELETE for delete |
| EDIT VERTEX, SPLIT, MERGE | Modify, toolbar; vertex also Properties and drag |
| UNDO, REDO | Edit, top bar, command line, Ctrl+Z/Ctrl+Y |
| QSELECT, HIDE, ISOLATE, UNHIDE, END ISOLATION | Tools, toolbar, command line; QS alias |
| SHOPFROMPOINT | toolbar, command line |
| EXPORT, SAVE | File, command line; SAVE opens version dialog |
| New/open/import/draft/versions/export layer/selection/ZIP/visible only | File, draft also top bar |
| Grid, Ortho and four Snap settings | View or Tools; grid G, other settings toolbar |
| Validate, project settings, help, about | Tools or Help |
| Layer add/rename/delete/activate/visibility/freeze/lock/selectability/color | Layers panel |
| Finish/cancel, window/crossing selection, selection toggle | Enter/Space/double-click, Escape, pointer and Shift+click |

## Test changes

- Ortho test now imports the extracted implementation instead of evaluating source text.
- The modal/autocomplete/export/renderer/autosave test reads the extracted Modal, CommandPanel, Viewport and registry alongside App. Existing checks remain in place.
- The Quick Select live-count check also reads QuickSelectDialog.
- Persian encoding checks and all other original tests remain.
- Registry tests exercise each handler with an explicit context, unique IDs, entry metadata, aliases, legacy suggestion order and the POLYGON exception.
- Playwright exercises menus, drawing, selection, undo, command autocomplete and layers in both viewport sizes. Baseline screenshots were captured before refactoring. The comparison allows up to 20 differing pixels for minor rasterization variation.

An empty spatial index previously caused a browser freeze on startup. A guard and a bounded query fallback were added to allow the existing empty workspace to render and be interacted with.
