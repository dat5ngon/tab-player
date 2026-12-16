# Tab Player -- Project Instructions

## Overview

Static web app (HTML/CSS/JS, no build) that plays and edits Guitar Pro tabs with alphaTab and shows a fretboard for the current or selected beat. Files live in the browser's IndexedDB.

## Architecture

```
index.html    -- layout, file input, drawers (library, mixer), edit bar, fretboard panel, player bar
style.css     -- dark theme, amber accent (#f2a541), blue for played notes (#4fc3f7)
fretboard.js  -- window.Fretboard: SVG fretboard, onPick(string, fret, event, remove)
library.js    -- window.TabLibrary: IndexedDB 'tab-player' / 'files' { id, name, bytes, edited, source, addedAt, updatedAt, openedAt }
sync.js       -- window.TabSync: backup/restore through a hidden ../safe-place/ iframe (postMessage)
app.js        -- alphaTab API, loading, player, fretboard sync, edit ops + undo, selection overlay, save/download
sw.js         -- cache-first app shell
vendor/alphatab -- alphaTab 1.9.0 UMD build (alphaTab.min.js), Bravura font, sonivox.sf2
```

Scripts load in order: `alphaTab.min.js` -> `fretboard.js` -> `library.js` -> `sync.js` -> `app.js`. `window.tabPlayer = { api, state }` is exposed for debugging.

### Key concepts

- **String numbers**: alphaTab `note.string` 1 = lowest string (bottom tab line); `staff.tuning[0]` is the highest string, so the open pitch of string s is `tuning[tuning.length - s]`. The UI shows Guitar Pro numbering (string 1 = high e) as `tuning.length - s + 1`.
- **Loading**: `ScoreLoader.loadScoreFromBytes` then `api.renderScore(score, [track])`, opening the first track that is fretted and shows tablature in the file.
- **View menu** sets `staff.showTablature` / `showStandardNotation` on the shown track; the stave profile stays `Default`. alphaTab 1.9 crashes (`reading 'staves'`) when the `Tab` profile renders a staff whose file hides tablature.
- **Editing** changes the model in place. Each op is `{ do, undo, selectAfter?, selectUndo? }`; `afterEdit` runs `score.finish(api.settings)`, `api.render()` and `api.loadMidiForScore()`. Beat insert/delete splice `voice.beats` and call `relinkVoice` to fix `index`, `previousBeat` and `nextBeat` across bars. Changing a fret also updates its tie chain.
- **Selection** is `{ beat, string }`; the overlay (`#selBox`, `.sel-note`) is placed from `api.boundsLookup` after `postRenderFinished`. Needs `core.includeNoteBounds: true`.
- **Saving**: only `Gp7Exporter` exists, so saves and downloads are `.gp` (GP7+). Save creates a separate `<name>.gp (edited)` library entry, then overwrites it on later saves.
- **Opening**: Open/drop and "Open with" (`file_handlers` in the manifest, read through `window.launchQueue`; installed app only) call `openFile`; links go through `openFromLink` (`normalizeTabUrl` rewrites GitHub blob links, refuses ultimate-guitar.com up front; `fetchTab` uses `credentials: 'omit'`, a 30 s timeout and a 20 MB cap). `?url=` or `?text=` (share target, GET) opens a link on start, then the query is removed. `importBytes` reuses the library entry with the same name, size and source.
- **Start screen**: `body.no-score` hides every `.score-only` control until `scoreLoaded`; the start screen has the one primary action (Open a file), Link, New and the 3 most recent library files. `setStatus` writes to both `#status` and `#emptyStatus` (both live regions) and prefixes errors with "Error:".
- **Selecting by tap**: alphaTab reports only the beat when a tap misses the note number, so `beatMouseDown` picks the beat's note nearest the press (`nearestNote`, from `lastPointer` recorded on pointerdown). Remove note and Delete use `noteToRemove`: the note on the selected string, else the beat's only note; a chord with an empty string selected shows a status line instead.
- **Arrow keys**: the fretboard SVG is never focusable (no tabindex, `mousedown` cancelled) and has no keyboard handling of its own, so in edit mode the document handler always gets the arrows (beats and strings), digits and Delete. Track/view/zoom dropdowns blur after a change for the same reason. An earlier fretboard arrow mode (after Tab) kept capturing arrows whenever the board got focus; do not bring it back.
- **Touch editing**: clicking a fretboard note that is already there removes it; `#fretPad` (0-24) shows at `max-width: 760px` or `pointer: coarse`, and only while the fretboard is hidden (`body.fret-shown`, toggled with the Fretboard button). Every keyboard edit has a button in the edit bar (`data-cmd`); each has a `.lbl` word and a `.sym` symbol, and phones and short screens show only the symbol (`aria-label` keeps the name).
- **Fretboard width**: always horizontal and fills the panel: `fretW = (inner width - openW - 6) / frets` with no minimum (the open column narrows to 34 px under 700 px), rebuilt by a ResizeObserver. Mark radius, label size and inlays scale with `fretW` (`sizes()`); under 18 px per fret only inlay frets are numbered.
- **Updates**: `sw.js` waits after install; `watchForUpdates` shows `#updateBar`, Reload posts `skip-waiting`, `controllerchange` reloads. The service worker registers on HTTPS only; add `?sw` to test it on localhost. It skips waiting by itself only when replacing the v1-v3 caches, whose pages had no update bar.
- **Portrait phones** (`(orientation: portrait) and (max-width: 700px)`): `applyLayout` moves `.player` into `.main` as a vertical rail right of the score (`body.rail`), moves `.toolbar` below the fretboard (the player's place) and moves `.edit-actions` into it (the actions as a sideways-scrolling first row, then Edit, track, mixer, view, zoom; the selects shrink to keep one row). The user asked for this swap after an earlier version had the toolbar as the rail. The fretboard is always horizontal; on phones the string gap is 21 and `#fretPad` is a 13-column grid (two rows). **Lock rotation** only calls `screen.orientation.lock` (installed app or full screen on Android); a refusal shows a status line.
- **Phones and short screens** (`max-width: 700px` or `max-height: 500px`): one-row top bar (icon-only Library, title, Open, Save, `#btnMore` menu with Link, New, Download, Shortcuts; menu items `data-menu` click the real buttons), and toolbar, edit actions and player bar each one row scrolling sideways, Edit first. Landscape phones (`max-height: 500px`) also get string gap 18 and no hint or fret pad. Goal: the score keeps most of the height while editing.
- **Copy/paste**: `state.range` `{ from, to }` comes from alphaTab drag selection (`beatMouseDown`/`beatMouseMove`/`beatMouseUp`), Shift+click, Shift+Left/Right, or the Copy/Cut buttons' two-tap mode (`state.copyFrom`, `state.copyCut`; touch drags scroll, they do not select). The two-tap action runs in `beatMouseUp` (deferred), because an edit during `beatMouseDown` makes alphaTab's own mouseup read a cleared selection and throw. Cut (`cutSelection`, `opCutBeats`) copies, removes the beats with a `structuralOp` and fills the bars with rests. `copySelection` stores plain field data (`plainFields`: own primitive fields and bend points, no ids or links) grouped by bar in `state.clip`, kept across files. `opPaste(insert|bars|overwrite)` is a `structuralOp`: it snapshots `masterBars`, every `staff.bars` and every `voice.beats`, mutates, snapshots again, and undo/redo swap the lists back in through `relinkScore` (indexes, links, `score.rebuildRepeatGroups()`). Between staves with other tunings `pitchPlan` (one octave shift for the whole paste: fewest dropped notes, then lowest frets) and `placeNotes` (free string with the fret closest to the copied fret) keep pitches; open pitches include the capo (`openPitches`). `selectTrack` calls `clearRange` too, since a highlight on the hidden track's beats breaks the redraw. `insertBars` adds master bars with rest bars in every staff. Overwrite is by time and moves a beat that does not fit to the next bar. `clearRange` calls `highlightPlaybackRange(null, null)`, because `clearPlaybackRangeHighlight` keeps alphaTab's start/end beats and its post-render redraw throws once they are gone; it runs on load, paste and Delete beat.
- **Auto-fill**: `exec` runs `opFillBar` on the edited beat's bar after the op: when the first voice is short of the time signature (`calculateDuration(false)`, not for `isAnacrusis`), it appends rests, each the largest that fits and starts on a multiple of its length (whole to 1/64). Edit and fill become one undo step. Too-long bars are not changed.
- **Red overflow marks** (`updateOverflowMarks`): in edit mode, beats of the shown track with `playbackStart + playbackDuration` past `masterBar.calculateDuration(false)` (not pickup bars) get a red `NoteStyle` (tab fret number, note head) or `BeatStyle` (rests). `marked` keeps what was changed so `clearMarks` restores prior colors; it runs before each render in `afterEdit`, on Edit on/off and on track change, and resets on `scoreLoaded`. The Gp7Exporter does not write element colors (checked), so marks never reach saved files.
- **Bar length pill** (`#barBadge`, `placeBarBadge`): `barLength` counts the first voice in beats of the time signature (`fmtBeats`: 3.5 -> "3½", 3.125 -> "3 1/8"). It tries below right, below left, above right, above left of the master bar's visual bounds and takes the first spot that collides with nothing: text and lines from the SVG (`drawnItemsNear`) plus every master bar's visual bounds for music glyphs, because SVG text in the "alphaTab" music font reports a font box many times the glyph size. No free spot: the pill hides; the edit info still has the count. To keep a spot free, edit mode adds `EDIT_ROW_SPACE` (20) to `display.systemPaddingBottom` and `lastSystemPaddingBottom` (`applyEditSpacing`), restored when editing ends; without it rows on narrow screens sit only about 20 px apart.
- **Drive backup** (`sync.js`): Safe Place's `listFiles`/`saveFile`/`loadFile` file actions plus `save`/`load` of `library.json` (`{ version, savedAt, files: [{ id, name, file, size, edited, source, title, artist, addedAt, updatedAt }] }`) in app folder `tab-player`. Backup uploads entries that are new or whose `updatedAt` is newer than the index, never deletes. Restore adds missing entries with their original id and replaces older edited copies; an unedited file with the same name and size counts as present. Drive file names are the library names, with ` (<id tail>)` added on a clash. Test locally by serving `C:\04.Confidential\Projects` from one port so both apps share an origin.
- **Attribution**: the alphaTab.net mark in the rendered score must stay visible; removing or hiding it needs permission from the alphaTab maintainers.

## Development

```bash
python -m http.server 3017 --bind 127.0.0.1
```

Workers and the audio worklet need HTTP; `file://` does not work. The service worker registers only on HTTPS.

## Coding guidelines

1. Vanilla HTML/CSS/JS, no frameworks, no build step.
2. Bump `CACHE_NAME` in `sw.js` with every change to a cached file.
3. Upgrading alphaTab: copy `dist/alphaTab.min.js`, `dist/font/*` and `dist/soundfont/sonivox.sf2` from the npm package, then retest loading a GP5 with vocal tracks, editing and `.gp` export.
