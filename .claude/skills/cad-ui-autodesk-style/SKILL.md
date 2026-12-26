---
name: cad-ui-autodesk-style
description: AutoCAD-style UI rules for this CAD/GeoJSON web editor. Use whenever adding, moving, renaming or styling any command, button, ribbon panel, palette, dialog, shortcut, status toggle or viewport interaction, even if the request only says "add a button" or "where should this go".
---

# CAD UI, Autodesk style

The goal is that a user who knows AutoCAD finds every command where they expect it, and that a developer never has to invent a placement. Follow the conventions; do not copy Autodesk logos, icon artwork or proprietary fonts.

## 1. Principles

1. The drawing is the product. Chrome stays dark, flat and quiet, and the viewport gets the most space.
2. One command, one definition, many entry points (ribbon, command line, shortcut, context menu).
3. The command line always says what the program expects next.
4. Nothing moves on its own. A command keeps its place across releases.
5. Every change to data is undoable. Prefer Undo over "Are you sure?" dialogs.

## 2. Command registry (the single source of truth)

Never write a button label, alias or shortcut directly in a component. Declare the command once and generate the ribbon, menus, autocomplete, tooltips and help from it.

```ts
export interface CommandDef {
  id: string;                 // 'draw.polyline'
  name: string;               // 'PLINE' (what the user types)
  aliases: string[];          // ['PL']
  label: { fa: string; en: string };
  icon: string;
  placement: { tab: TabId; panel: PanelId; size: 'large' | 'small'; order: number };
  shortcut?: string;          // by KeyboardEvent.code, e.g. 'Ctrl+KeyZ'
  selection: 'none' | 'optional' | 'required';
  accepts?: GeometryKind[];
  enabled(ctx: EditorContext): true | string;  // string = reason shown in tooltip
  run(ctx: EditorContext): CommandSession;     // prompts, keywords, commit/cancel
}
```

A feature is not finished until it is in the registry. Adding a command must not require editing the ribbon component.

## 3. Screen zones

| Zone | Content | Never put here |
|---|---|---|
| Top bar (32px) | App menu, Quick Access (New, Open, Save, Undo, Redo), document name, save state | drawing tools |
| Ribbon (tabs + 92px) | Commands, grouped in titled panels | settings toggles, object values |
| Document tabs (28px) | Open drawings / JSON files | commands |
| Left palette | Layers (tree) | |
| Center | Viewport, full bleed | permanent hint boxes |
| Right palette | Properties; JSON view as a second tab | |
| Command line (bottom, 3 lines, resizable) | prompts, input, history (F2 expands) | toasts |
| Status bar (24px) | coordinates, drawing aids, CRS | commands that edit data |

Palettes are resizable, collapsible and remember their size.

## 4. Where a command goes

Ask in this order and stop at the first yes.

1. Does it toggle a drawing aid? Status bar.
2. Does it change a value of the selected object? Properties palette.
3. Does it act on a layer row? Layers palette row (also in Home > Layers).
4. Is it file in or out? Insert (in) or Output (out) tab.
5. Is it only meaningful in one state (vertex editing, import preview)? Contextual tab, shown only in that state.
6. Is it specific to one business domain? Its own tab (here: "Bazaar"). Never mix it into core panels.
7. Otherwise: a ribbon panel by verb, below.

| Tab | Panel | Commands |
|---|---|---|
| Home | Draw | LINE, PLINE, POLYGON, RECTANG, CIRCLE, POINT |
| Home | Modify | MOVE, COPY, ROTATE, SCALE, ERASE, SPLIT, UNION, vertex edit |
| Home | Layers | layer dropdown, new, isolate, unisolate |
| Home | Selection | SELECT, QSELECT, HIDE, UNHIDE |
| Home | Properties | MATCHPROP |
| Insert | Import | DXF, GeoJSON |
| View | Navigate | PAN, ZOOM Extents, ZOOM Selection |
| View | Palettes | Layers, Properties, JSON |
| Manage | Drawing | Units/CRS, VALIDATE, Versions |
| Output | Export | DXF, GeoJSON, ZIP |
| Bazaar | Shops | Shop from point |

Rules: at most one or two large buttons per panel (the most used); everything else is small. Rare variants go under a split button. A panel with more than 8 visible items must be split or use a flyout.

## 5. Interaction grammar

- Both orders work: select then command, or command then "Select objects:".
- Prompts are sentences with keywords: `Specify next point or [Close/Undo]:`. Keywords are clickable and typable.
- Enter or Space confirms. On empty input it repeats the last command. Right click does the same or opens the context menu.
- Esc cancels the command; a second Esc clears the selection. No exceptions.
- Coordinate input: `x,y` absolute, `@dx,dy` relative, `@d<a` polar, a bare number is distance along the cursor direction.
- Typing anywhere (not in a field) goes to the command line. Letters do not fire instantly; Enter or Space runs them.
- Read shortcuts from `event.code`, so they work with a Persian keyboard layout.
- Left to right box = Window (blue, solid). Right to left = Crossing (green, dashed).
- Wheel zooms at cursor, middle drag pans, middle double click = Zoom Extents.

Standard aliases: L, PL, REC, C, POL, PO, M (move), CO, RO, SC, E (erase), P (pan), Z, U, LA, PR, MA, QSELECT.
Function keys: F2 history, F3 object snap, F7 grid, F8 ortho, F12 dynamic input.

## 6. Palettes and dialogs

- Properties: grouped (General, Geometry, Data). Multi-selection shows common fields, differing values as `*VARIES*`.
- Edit fields by type from the layer's `FieldDef`: number input, checkbox, select, text. Commit on Enter or blur, never per keystroke. Never turn a number or boolean into a string.
- JSON view: same data as Properties, two-way selection sync, validate before apply, show the line of the error, apply as one undo step.
- No `prompt()`, `alert()` or `confirm()`. Options go in the command line or a dialog with OK / Cancel / Help.
- Long tasks show progress with Cancel; cancel leaves the drawing unchanged.

## 7. Visual tokens

```css
:root {
  --ui-bg: #222933; --ui-panel: #3b4453; --ui-ribbon: #3b4453; --ui-field: #2b323d;
  --canvas: #212830; --line: #505a6b; --text: #e8ebef; --muted: #aeb6c2;
  --accent: #0696d7; --hover: #4a5567; --warn: #f2b134; --danger: #e5645e;
  --font: "Segoe UI", Vazirmatn, Tahoma, sans-serif; --mono: Consolas, monospace;
  --fs: 12px; --radius: 2px; --gap: 4px;
}
```

- Sizes: large button icon 32px, small 16px, row height 24px, spacing in multiples of 4px.
- One icon set, one stroke weight. Never emoji or text glyphs as icons.
- Flat surfaces, 1px separators, shadows only on floating menus.
- Tooltip: name, typed command, shortcut, one sentence; if disabled, why.

## 8. Persian and direction

- Zone positions are fixed (`dir="ltr"` on the shell) to match AutoCAD muscle memory.
- Persian labels, dialogs and help use `dir="rtl"` on their own containers.
- Viewport, coordinates, command names, aliases and the command line stay LTR with Latin digits.
- Command names are English; Persian is the label and tooltip.

## 9. Checklist before finishing any UI change

- [ ] Command is in the registry with alias, label, icon, placement and `enabled`
- [ ] Placement follows section 4
- [ ] Works from ribbon and command line, with identical result
- [ ] Prompts, Enter/Space and Esc behave as in section 5
- [ ] One user action = one undo step
- [ ] Data types and unknown JSON fields survive a round trip
- [ ] Usable at 1366x768 and with keyboard only
