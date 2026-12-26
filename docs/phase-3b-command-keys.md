# Phase 3b command keys

| Previous | Current |
|---|---|
| V, L, P, M as immediate shortcuts | Type V, L, P/PL, M and press Enter or Space |
| G as immediate grid toggle | F7 toggles grid; G remains a command alias |
| Ctrl+Z, Ctrl+Y, Delete | Unchanged, matched by physical key code |
| F2 | Expand/collapse command history |
| F3 | Toggle object snaps, restoring the previous snap settings |
| F8 | Toggle Ortho |
| Enter/Space during drawing | Finish the current drawing |
| Escape | Cancel drawing, then clear selection on a second press |

POLYGON now runs from the command line. Drawing prompts offer Undo and Close
where applicable. Coordinate input accepts absolute x,y, relative @dx,dy,
relative @distance&lt;angle and a distance along the cursor direction.
Empty Enter/Space repeats the last drawing/navigation command. Destructive
commands are not repeated automatically.
