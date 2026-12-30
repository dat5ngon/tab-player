# Guitar Tab Editor: UI guide

How to use every part of the Guitar Tab Editor interface: what is on screen, what each control does, which keys work, and what the app says back. Written so a person or an AI agent can operate the app without reading its source code.

- Live app: https://dat5ngon.github.io/tab-player/ (the address keeps the old name "tab-player")
- Last checked against: version 69 (Dec 30, 2026)
- Element ids (`#editToggle`) and attributes (`data-cmd="copy"`) are given for automation; people can ignore them.

## 1. What the app is

A web app for guitar and bass tabs. It opens Guitar Pro files (.gp3, .gp4, .gp5, .gpx, .gp), MusicXML and alphaTex, plays them with built-in instrument sounds, shows every note on a guitar fretboard, and lets you write and edit tabs. It can also turn an audio recording, or a live take from the microphone, into a tab. Everything runs in the browser: files stay on the device (with an optional Google Drive backup), and recordings are never uploaded.

## 2. Screen layout

From top to bottom:

| Area | Id | Shown when |
|---|---|---|
| Update bar | `#updateBar` | A new version has been downloaded |
| Top bar | `header.topbar` | Always |
| Toolbar | `.toolbar` | A song is open |
| Score area | `#viewport` (score in `#alphaTab`) | Always; holds the start screen when no song is open |
| Library drawer | `#library` | After pressing Library (left side) |
| Mixer drawer | `#mixer` | After pressing Mixer (right side) |
| Edit bar | `#editBar` | Edit mode is on |
| Fretboard panel | `#fretPanel` | A song is open and Fretboard is on |
| Player bar | `footer.player` | A song is open |

The `<body>` element carries classes that tell you the state:

| Body class | Meaning |
|---|---|
| `no-score` | Start screen: no song open |
| `editing` | Edit mode is on |
| `playing` | The song is playing |
| `rail` | Portrait phone layout (see section 14) |

## 3. Start screen

Shown when no song is open (body has `no-score`). Contents, top to bottom:

1. Heading "Play and edit guitar tabs".
2. **Drop card** (`#emptyOpen`): a large dashed box, "Drop a tab file here, or choose one from your device". Clicking it opens the file picker. A file can also be dropped anywhere on the page.
3. Buttons:
   - **Try the demo song** (`#emptyDemo`): opens the built-in demo "New riff in D" (one guitar in Drop D, 16 bars, with power chords). It is not added to the library unless you save it.
   - **Random song** (`#emptyRandom`): opens `#randomDialog`. Pick **Key** (`#randomKey`), **Scale** (`#randomMode`, major or minor), **Bars** (`#randomBars`, 4 to 64, 16), **Tempo** (`#randomTempo`, 40 to 240, 120) and **Time** (`#randomTime`, 4/4, 3/4 or 6/8), then **Create** (`#randomGo`): a song for guitar in standard tuning, a melody over a common chord progression with chord names, within the first seven frets. It opens as a new unsaved song named "Random song in A minor".
   - **From a recording** (`#emptyRec`): opens the recording dialog (section 12).
   - **Open a link** (`#emptyLink`): opens the link dialog (section 4).
   - **New song** (`#emptyNew`): starts an empty song (8 bars of 4/4 rests at 100 BPM, one guitar in standard tuning) and turns edit mode on.
   - **Tuner** (`#emptyTuner`): opens the tuner (section 6).
An **Unsaved changes** bar (`#draftBar`) sits above the drop card when the page was closed or dropped with unsaved work: **Restore** (`#draftRestore`) opens it, still unsaved; **Discard** (`#draftDiscard`) removes it after a confirmation. The draft is written about 1.5 seconds after a change and when the page is hidden. Only one is kept.

4. A status line (`#emptyStatus`) for messages and errors.
5. **Recent** (`#recent`): up to 6 cards (`.recent-card`) of recently opened library files, each with the song title, artist, an "Edited" tag for saved edits, and when it was opened (Today, Yesterday or a date such as Dec 18, 2026). Click a card to open it. "See all in Library" (`#recentAll`) appears with more than 6 files and opens the Library drawer. A file shows its file name until it has been opened once; after that it shows title and artist.

The top bar on the start screen shows Open, Link and New (on phones: Open plus Link and New in the ⋯ menu).

## 4. Opening songs

| Way | How |
|---|---|
| File picker | Drop card, or **Open** (`#btnOpen`) in the top bar on the start screen |
| Drag and drop | Drop a tab file anywhere; "Drop to open" covers the page while dragging. An audio file dropped instead opens the recording dialog |
| Link | **Link** / **Open a link** opens `#linkDialog`: paste a direct link to a .gp, .gp5, .gpx or MusicXML file into `#linkUrl` and press **Open** (`#linkOpen`). Works for sites that allow it, such as GitHub file or raw links. Ultimate Guitar links are refused with an explanation (download the file there instead). Errors show in `#linkError` |
| Library | Library drawer, click a file (section 13) |
| Recent | Recent card on the start screen |
| Demo | **Try the demo song** |
| From the operating system | Installed app only: "Open with" a .gp file from the file manager |
| Address | `?url=<link>` in the page address opens that link on start |

Opening a file the app can read adds it to the library (or reuses its entry). When the current song has unsaved changes, the app asks "You have unsaved changes. Discard them?" first.

After a song opens, the first track that is a fretted instrument with tablature is shown, and the top bar title shows the song title with the artist below.

## 5. Top bar

| Control | Id | When | What it does |
|---|---|---|---|
| ☰ Library | `#btnLibrary` | Always | Opens or closes the Library drawer |
| Title and artist | `#songTitle`, `#songArtist` | Always | "Guitar Tab Editor" on the start screen. **● Unsaved** (`#dirtyMark`) appears after changes. In edit mode the title has a dotted underline: click it to rename the song (up to 100 characters, undoable). A new or random song's file name follows the title; other files keep their name |
| Back | `#btnBack` | Song open, not editing | Returns to the start screen. Asks first if there are unsaved changes (not for an untouched new song) |
| Cancel | `#btnBack` | Edit mode | Same button. Asks "Discard the changes you made since you started editing or last saved?", then undoes those changes and leaves edit mode. With no changes it just leaves edit mode |
| Edit | `#editToggle` | Song open, not editing | Turns edit mode on (also key E) |
| Save | `#editToggle` | Edit mode | Same button. Saves to the library and stays in edit mode. Greyed out while nothing is unsaved |
| Open, Link, New | `#btnOpen`, `#btnLink`, `#btnNew` | Start screen only | As on the start screen |
| Download .gp | `#btnDownload` | Song open | Downloads the song as a .gp file (Guitar Pro 7 and later format) |
| ⋯ More | `#btnMore` | Phones and short screens | Menu with Open a link, New song (start screen), Download .gp, Keyboard shortcuts |

The buttons' accessible names (`aria-label`) follow their meaning: Back or Cancel, Edit or Save. On phones and short screens Back/Cancel and Edit/Save show icons only.

## 6. Toolbar

Shown while a song is open.

| Control | Id | What it does |
|---|---|---|
| Track menu | `#trackSelect` | Which track is shown (and edited). Listed as "1. Guitar", "2. Bass" and so on |
| Mixer | `#btnTracks` | Opens the Mixer drawer (section 13) |
| View menu | `#viewSelect` | Tab, Tab + notation, or Notation only. Tab is disabled for tracks that are not fretted |
| Zoom | `#zoomSelect` | 50%, 60%, 70%, 85%, 100%. Starts at 60% on phones and short screens, 100% elsewhere |
| Shortcuts | `#btnHelp` | Opens the keyboard shortcuts list (also key ?) |
| Tuner | `#btnTuner` | Opens the tuner (below). On phones it is in the ⋯ menu |
| Status | `#status` | Messages; hidden in edit mode, where messages appear in the edit bar instead |

### Tuner (`#tunerDialog`)

Listens through the microphone and shows how far a string is from its pitch. It does not change the song or record anything. Opening it pauses playback and asks for the microphone; **Close** (`#tunerClose`), Esc or leaving the page releases it.

| Control | Id | What it does |
|---|---|---|
| Tuning | `#tunerTuning` | **This track** (the shown track's open strings, without capo; listed first when a song is open), then Guitar standard, Drop D, half step down, D standard and 4-string bass |
| Note | `#tunerNote` | The open string being tuned, for example E2 |
| Needle | `#tunerMeter` | Left is too low, right too high (50 cents each way); green within 5 cents |
| Advice | `#tunerAdvice` | "In tune", "Too low: tune up", "Too high: tune down", or why the microphone could not start |
| Reading | `#tunerHz` | The heard frequency, plus the offset in cents when out of tune |
| Strings | `#tunerStrings` | Lowest first. The nearest string is picked by itself; tap one to keep it (tap again for automatic) |

### Metronome (`#metronome` in the player bar, `#voiceDialog`)

**Click on every beat** (`#metroClick`) is the plain click. The rest counts along while a song plays. **As** (`#voiceOut`): spoken and text, text only (silent) or text with a soft tick; the current number or syllable shows large over the bottom of the score (`#voiceShow`). **Say** (`#voiceMode`): off, count the beats, or rhythm syllables. Counting follows voice 1 of the shown track beat by beat: the number alone, "and" when the beat has eighths, "e and a" for sixteenths, "tri plet" for triplets. A rest replaces the count with "sh", then "h" on each further beat it covers. The choice is remembered and the **Metronome** button is lit when the click or a count is on. Opening the dialog pauses playback.

**Volume** (`#metroVolume`, 0 to 200%, remembered) sets the click, the spoken words and the soft tick; the song is unchanged. Above 100% the accented words stop getting louder, so accents even out.

Spoken words are English clips of generated speech that come with the app and work offline.

- In the count modes beat 1 is loudest, beat 3 of 4/4 next, the rest softer (the soft tick follows the same accents).
- Counting follows each bar's time signature (numbers up to the song's largest, at most 12); a pickup bar counts up to its last beat.
- Syllables follow voice 1 of the shown track: ta (quarter), ti (eighth), ti ki ti ki (sixteenths), tim ka (dotted eighth and sixteenth), tri o la (triplet), tum (dotted quarter), ta then 2, 3, 4 on the following beats (half, dotted half and whole notes), ta-a (other long notes), syn co pa (sixteenth, eighth, sixteenth, or eighth, quarter, eighth, from a beat; "syn" is louder). A rest shows "sh", with "h" on each further beat (half rest: sh, h); it has no tick, and is spoken as a quiet hiss. Tied notes are silent.
- It works with playback speed, loops and song parts, and together with the click or without it. It is silent during the count-in.

### Practice (`#btnPractice` in the player bar, `#scoreDialog`)

**Mode** (`#practiceMode`) picks one of two:

**Loop and speed up**: loops the picked part or selected bars, else the whole song. **Start %** (`#speedFrom`), **Add each loop** (`#speedStep`) and **Up to %** (`#speedTo`) set the speed in steps of 5, which rises after each round and stays at the top value. A pill under the top bar (`#takeBar`) shows the round and speed. Its **Stop** (or the player's Stop, or turning Loop off) ends it and puts the previous speed back; pause keeps it.

**Record and get a rhythm score**: the user plays along to clicks and gets a percentage for timing. Pitches are not checked, and the recording is not kept.

- It scores voice 1 of the shown track: the looped part or selected bars when one is set, else the whole song (up to 5 minutes), at the current playback speed.
- **Start** (`#scoreStart`) gives a one-bar count-in, then records. **Click on every beat** (`#scoreClick`) is on by default. Headphones are needed, or the microphone hears the clicks.
- During the take a pill under the top bar (`#takeBar`) shows the progress, with **Stop** (`#takeStop`, or Esc) to drop it. The score cursor follows.
- The result lists every note by bar: ✓ on time (within 70 ms), early or late with milliseconds (within 150 ms), ✗ missed. The percentage counts early and late notes as half, and extra notes lower it. Tapping a note moves the cursor there.
- The constant delay of the device (-150 to +350 ms) is taken out, so being equally early or late on every note is not marked down.
- Cleanly picked notes are detected best; hammer-ons, slides and strums are less reliable.

## 7. Score area

- Shows the score of the selected track, rendered by alphaTab. The alphaTab.net mark at the top right of the score must stay visible.
- While playing, a cursor moves through the score and the score scrolls with it when **Follow** is on.
- Outside edit mode, clicking a beat shows its notes on the fretboard.
- Dragging across the tab selects a stretch of beats (shaded); with **Loop** on, playback loops it.
- In edit mode, clicking a note or beat selects it (section 9). The selected beat has a box (`#selBox`) and the selected note is outlined.
- In edit mode a small pill under each bar (`#barBadge`) shows how long the edited bar is in beats, for example "4 / 4" or "3½ / 4". Beats that run past the end of their bar are drawn red so you can fix them (the red is not saved).
- A part name (Intro, Verse, Solo...) shows above the first bar of each part. In edit mode the **Part** button (`#btnPart`, left of **+ Bar**) opens a menu for the selected bar: Intro, Verse, Chorus, Bridge, Solo, Outro, Other name (asks for text), or Remove part marker. Undo works, and the names are saved in `.gp` files.

## 8. Player bar and practice toggles

| Control | Id | What it does |
|---|---|---|
| Play / pause | `#btnPlay` | Plays or pauses (key Space). Shows a loading ring and is disabled until the sounds have loaded |
| Stop | `#btnStop` | Stops and goes back to the start |
| Time | `#time` | Position and length, "0:12 / 3:45" |
| Speed | `#speed` (label `#speedLabel`) | Playback speed 25% to 200% |
| Metronome | `#metronome` | Opens the Metronome dialog: click, counting and rhythm syllables. Lit when any of them is on |
| Count-in | `#countIn` | One bar of clicks before playback starts |
| Loop | `#loop` | Loops the selected stretch, or the whole song |
| Parts | `#partSelect` | Shown while **Loop** is on and the song has part markers: "All parts" (the whole song), then each part as "3. Verse" (first bar and name). Picking a part goes to its first bar and repeats only that part. A tap outside the part, a drag selection or turning Loop off goes back to "All parts" |
| Follow | `#follow` | Score scrolls with the cursor (on by default) |
| Fretboard | `#showFret` | Shows or hides the fretboard panel (on by default) |
| Compact | `#compactFret` | Edit mode only: replaces the fretboard with string and fret buttons (section 10) |
| Lock rotation | `#lockRot` | Keeps the screen orientation. Shown only in the installed or full-screen app on a touch device that supports it (Android; not iPhone) |

The toggles are buttons with `aria-pressed="true"` when on.

**No edits while playing.** While the song plays, every edit button looks greyed out and every edit (buttons, keys, fretboard, menus, Copy) is refused with "Pause playback to edit." Starting playback also closes open menus and ends a pending Copy/Cut. Pause first, then edit.

## 9. Edit mode

### Entering and leaving

- Enter: **Edit** in the top bar, or key **E**. **New song** starts in edit mode.
- Leave keeping changes: key **E** or **Esc** (the Unsaved mark stays until you save).
- Leave discarding changes: **Cancel** in the top bar.
- Save while editing: **Save** in the top bar (stays in edit mode).
- Turning edit mode on selects the first beat of the shown track if nothing is selected.
- Editing works on guitar and bass tracks only; other tracks show "Editing works on guitar and bass tracks only."
- First time only: a hint (`#editHint`) explains how to enter notes; × dismisses it.

### The selection

The selection is one beat plus one string of the shown track.

- Click a note number in the tab: selects that beat and string. Clicking near a beat picks the closest note.
- **Left / Right arrows**: previous / next beat. **Up / Down arrows**: higher / lower string (Up goes toward the thin high e string).
- Several beats: drag across the tab, **Shift+click** a second beat, or **Shift+Left / Right**. Touch drags scroll instead of selecting; on touch use the Copy/Cut two-tap mode (below).
- A plain arrow key drops a multi-beat selection back to one beat.

### The bar line (info row)

Above the edit buttons, the left side of the edit bar shows:

- `#editInfo`: where you are, for example "Bar 2 · beat 3 · 1/8 · string 1, empty" or the note and its effects.
- `#editStatus`: replaces the info with messages ("Copied 4 beats...", "Pause playback to edit.", errors) until the selection moves.
- **Tempo** (`#btnTempo`, shown as "♩ 120"): asks for a new tempo, 40 to 240 BPM in quarter notes. It changes the section holding the selected bar (the whole song when it has one tempo); it does not add new tempo changes. Undo works, and the tempo is saved in `.gp` files.
- **+ Bar** (`data-cmd="addbar"`): adds an empty bar at the end of the song without moving the view; says "Added bar N at the end."

### Entering notes

- Type a fret number (0 to 24) to put a note on the selected string of the selected beat. Two digits typed quickly (within 0.8 s) make a two-digit fret, for example 1 then 2 for fret 12.
- Or click a spot on the fretboard (section 10).
- A note being entered is played briefly so you hear it (not while the song plays).
- Each edit completes a bar that is too short with rests automatically. Bars that are too long are left as they are and shown red.

### Edit buttons

The edit buttons (`.edit-actions`) show symbols only; their tooltips and accessible names give the full name. In order:

| Symbol | Name | `data-cmd` | Key | What it does |
|---|---|---|---|---|
| ×2 | Longer | `dur-` | - | Doubles the beat's length (1/8 to 1/4) |
| ½ | Shorter | `dur+` | + | Halves the beat's length (1/4 to 1/8) |
| ⌐3¬ | Triplet | `triplet` | T | Splits the beat into three triplet beats of the next shorter value (the first keeps the notes), or joins a full triplet back into one beat |
| ⤴ | Bend | `bend` | B | Opens the Bend menu |
| ╱ | Slide | `slide` | S | Opens the Slide menu |
| ⌒ | Hammer-on | `hammer` | H | Toggles a hammer-on or pull-off to the next note on the same string; pressed (`aria-pressed`) when the selected note has one |
| +𝄽 | Insert beat | `insert` | Insert | Inserts a rest after the selected beat |
| −𝄽 | Delete beat | `delbeat` | Ctrl+Delete | Deletes the selected beat; with several beats selected, deletes all of them (the bar is completed with rests) |
| ♪× | Remove note | `delnote` | Delete or Backspace | Removes the note on the selected string (or the beat's only note); with several beats selected, removes every note in them and leaves rests, so the timing stays |
| Two squares | Copy | `copy` | Ctrl+C | Copies the selected beats (section 11) |
| ✂ | Cut | `cut` | Ctrl+X | Copies the selected beats and takes them out |
| Clipboard | Paste | `paste` | Ctrl+V | Opens the Paste menu; disabled until something is copied |
| Microphone | Record | `record` | (none) | Records from the microphone into this track (section 12) |
| ← | Undo | `undo` | Ctrl+Z | Undoes the last edit (up to 200) |
| → | Redo | `redo` | Ctrl+Y or Ctrl+Shift+Z | Redoes it |

Other keys in edit mode: **Enter** or **P** plays the selected beat. A hammer-on or slide that has no next note on the string is refused with a message explaining why.

### Bend menu (`#bendMenu`)

Opens above the Bend button. Pick the amount first, then the shape:

- Amount: **½ Half** (semitone, key H) or **Full** (whole tone, key F). Picking an amount keeps the menu open and re-applies a bend that is already on the note.
- Shapes: **Bend** (B), **Bend and release** (R), **Pre-bend** (P), **Pre-bend and release** (L), **No bend** (N).

### Slide menu (`#slideMenu`)

**Slide to next note** (legato, S), **Shift slide** (the next note is picked again, T), **Slide in from below** (B), **Slide in from above** (A), **Slide out down** (D), **Slide out up** (U), **No slide** (N).

All popup menus: arrow keys move, the letter keys pick, Esc closes, a click outside closes. Items have `role="menuitem"` and a data attribute (`data-bend`, `data-slide`, `data-paste`, `data-pick`).

## 10. Fretboard

The fretboard panel (`#fretPanel`, drawn in `#fretboard`) is always horizontal and fills the width, frets 0 to 24, thin high e string on top, string names on the left. It follows the tuning and capo of the shown track (4 to 8+ strings).

- While playing: the notes of the current beat light up (blue).
- Outside edit mode: clicking a beat in the score shows its notes.
- In edit mode: the selected beat's notes show (amber), and the board is an input:
  - Click a spot: puts that fret on that string in the selected beat.
  - Click a note that is already there: removes it.
  - Right-click: removes the note on that string.
- **Fretboard** toggle hides the whole panel.

**Compact** (edit mode only, `#compactFret`; on by default on portrait phones until you turn it off): replaces the board with a row of string buttons and a box of fret buttons 0 to 24. Tap a string button to select that string, then a fret number to put the note there; the same fret again removes it. The selected string and its fret are full amber; other strings that sound on the beat are lighter and show their fret. The choice is remembered.

## 11. Copy, cut and paste

1. Select the beats: drag, Shift+click, Shift+arrows, or the two-tap mode: press **Copy** (or **Cut**) with one beat selected, then tap the last beat of the stretch.
2. **Copy** or **Cut**. With two or more tracks the app asks (`#copyMenu` / `#cutMenu`): **This track** (T) or **All tracks** (A, the same stretch of time in every track). Ctrl+Shift+C / Ctrl+Shift+X take all tracks without asking. The bar line confirms, for example "Copied 4 beats. Select where it goes, then Paste."
3. Select where it goes, press **Paste**, and pick in `#pasteMenu`:
   - **Insert here** (I): before the selected beat, in its bar. With several beats selected: in place of them.
   - **As new bars** (B): one new bar per copied bar, after the selected bar.
   - **Overwrite** (O): replaces the beats from the selected one on, continuing into the next bars (adding bars at the end if needed).

The clipboard is kept when you open another file, so you can paste between songs. Pasting into a track with another tuning keeps the pitches and moves the notes to playable strings, telling you if anything had to move an octave or was left out. Copied tracks go into tracks of the same kind (fretted into fretted) at the same distance from the shown track.

## 12. Tabs from recordings

### Recording dialog (`#recDialog`)

Open with **From a recording** on the start screen, or by dropping an audio file on the page.

| Field | Id | Notes |
|---|---|---|
| Recording file | `#recFile` | m4a, mp3, wav, ogg and other formats the browser can play; up to 5 minutes |
| Record | `#recMic` | Records from the microphone instead (the browser asks for permission the first time). Turns red and shows "Stop 0:08"; press again to stop. The take becomes the picked recording ("Recording: 0:08 from the microphone") |
| Instrument and tuning | `#recTuning` | Guitar standard (E A D G B E), Drop D, half step down, D standard, or 4-string bass |
| Time | `#recTime` | 4/4, 3/4, 6/8 |
| Tempo (BPM) | `#recBpm` | Leave empty to let the app find it; type it for free-time playing to get a cleaner grid |
| Notes below the lowest string | `#recLow` | **Transpose the song up until they fit** (default; every note and chord moves up by the same amount) or **Put them on a bass track** (a second Bass track gets the low notes) |
| Write strummed chords as power chords | `#recChords` | On by default. Strums become power chords (root, fifth, octave) on their root note with the chord name above. Off: chords are left out |
| Progress | `#recProgress` | "Reading the recording...", "Finding notes 45%...", or an error |
| Make tab / Cancel | `#recGo` / `#recCancel` | Cancel also stops a conversion in progress |

The result opens as a new unsaved song ("Transcribed from a recording" under the title). The status line says what was found, for example "Made a tab from the recording: 18 notes in 4 bars at 120 BPM..." plus any transpose or bass-track notes. Check it and fix notes in edit mode, then Save.

What to expect: single notes (riffs, melodies) work best. Chord quality (major, minor, sevenths) is not detected, by design. Fingerstyle playing with a bass line under a melody, quiet recordings and free timing give rough results.

### Recording in edit mode (Record button, `data-cmd="record"`)

1. Select a beat in the bar where the recording should start (guitar or bass track).
2. Press the microphone button. It turns red and the app plays one bar of clicks at the song's tempo (the first click higher). The bar line counts along: "Count-in: 2 of 4. Start playing on the next beat."
3. Start playing on the beat after the clicks. The bar line shows "Recording 0:05. Tap Record again to stop."
4. Press the microphone button again to stop.

The notes are written into the **shown track only**, from the first beat of the selected bar, replacing what was there (like Paste, Overwrite), at the song's tempo and time signature and in the track's own tuning and capo. Other tracks are not touched; the song after the last recorded note is not changed. The bar line says "Recorded 18 notes into Guitar from bar 2 at 100 BPM. Undo takes it out." One Undo removes it all. Leaving edit mode during a recording discards it. Your own clipboard is kept.

## 13. Library, backup and mixer

### Library drawer (`#library`)

- Opens with **☰ Library**; × (`#btnCloseLibrary`) closes it. On phones it covers the score.
- Lists every file kept in this browser (`#libList`), newest first, with name ("(edited)" for saved edits), date and size. Click a file to open it; × next to it removes it from the library after a confirmation (a copy already in the Drive backup stays there).
- Saving an opened file creates a separate "<name>.gp (edited)" entry, then updates that entry on later saves. The original file stays as it was.
- **Google Drive backup** (through the Safe Place app, into the folder SafePlace/tab-player): **Back up** (`#btnBackup`) uploads new and changed files (never deletes); **Restore** (`#btnRestore`) brings missing files back. A tab changed on two devices since the last sync keeps both versions; the other one is added as "name (other device)". Results and sign-in problems show in `#cloudStatus`.

### Mixer drawer (`#mixer`)

Escape closes this and the Library drawer. Opens with **Mixer**; × (`#btnCloseMixer`) closes it. One row per track:

- **M**: mute. **S**: solo. Both are toggles.
- Volume slider (0 to 2, default 1).
- Sound menu: the 128 General MIDI instruments (guitars from nylon to distortion, pianos, basses, strings...). The choice is saved in the file. Drum tracks show "Drum kit" instead.

### Saving and downloading

- **Save** (edit mode): keeps the song in the browser's library (section 5).
- **Download .gp**: saves a .gp file to the device. Files are always written in the .gp format (Guitar Pro 7 and later), whatever format was opened.
- Closing the page with unsaved changes makes the browser ask first.

## 14. Phones and small screens

The layout changes by screen size; the controls are the same.

- **Phones and short screens** (up to 700 px wide or up to 500 px tall): a one-row top bar (icon-only Library, title, icon-only Back/Cancel and Edit/Save, ⋯ menu). Toolbar, edit buttons and player bar are each one row that scrolls sideways. Shortcuts move into the ⋯ menu. The score starts smaller (60%) with tighter spacing and margins.
- **Portrait phones** (body class `rail`): the player controls become a narrow column to the right of the score; the toolbar and the edit buttons move below the fretboard (edit buttons as the first row, then track, Mixer, view, zoom).
- **Landscape phones**: everything is compressed vertically so the score keeps most of the height.
- Drawers cover the score instead of squeezing it.
- Touch: tap to select, drag scrolls (use the Copy/Cut two-tap mode to select several beats), tap the fretboard or use Compact to enter notes. There is no Esc or E key, so use the top bar Cancel/Save buttons.

## 15. Keyboard shortcuts

Playing:

| Key | Action |
|---|---|
| Space | Play / pause |
| E | Edit mode on / off |
| ? | Shortcuts list |

Editing (edit mode, a beat selected):

| Key | Action |
|---|---|
| 0 to 24 | Fret on the selected string (two digits within 0.8 s) |
| Delete / Backspace | Remove the note (several beats selected: all their notes) |
| Ctrl+Delete | Delete the beat (several beats selected: all of them) |
| Up / Down | Higher / lower string |
| Left / Right | Previous / next beat |
| Shift+Left / Right | Extend the selection |
| + / - | Shorter / longer beat |
| Insert | Insert a rest after the beat |
| Enter or P | Play the selected beat |
| Ctrl+C / Ctrl+X | Copy / cut (the shown track, or asks with several tracks) |
| Ctrl+Shift+C / X | Copy / cut in all tracks |
| Ctrl+V | Paste menu |
| B | Bend menu |
| S | Slide menu |
| H | Hammer-on / pull-off toggle |
| T | Triplet |
| Ctrl+Z / Ctrl+Y | Undo / redo |
| Esc | Leave a pending Copy/Cut, else leave edit mode |

Keys do nothing while focus is in a text field or a menu (dropdowns give focus back after a change). The arrow keys always move the selection in edit mode; they never scroll the fretboard.

## 16. Messages you may see

| Message | Meaning |
|---|---|
| Pause playback to edit. | An edit was tried while playing |
| There is no note to remove on this beat. | Remove note on an empty string of a chord or an empty beat |
| The selected beats have no notes to remove. | Remove note with a selection of rests |
| Nothing copied yet: select beats, then Copy. | Paste before Copy |
| Editing works on guitar and bass tracks only. | Edit mode on a non-fretted track |
| Microphone access was blocked... / No microphone was found. | Recording could not start |
| This browser cannot read that recording. Try m4a, mp3 or wav. | Unsupported or broken audio file |
| No clear notes were found in the recording. | Silence or noise only |
| Error: ... | Something failed; the text says what |

Updates: when a new version is ready, the update bar says "A new version of Guitar Tab Editor is available." Press **Reload** (`#btnUpdate`) to switch, or × to do it later.

## 17. Notes for automated use

- Wait for the score after opening: the body loses the `no-score` class, then the score renders (allow about 1 to 3 seconds for a full song).
- Edit mode: check the `editing` body class, or `#editToggle`'s `aria-label` ("Save" while editing).
- Playing: the `playing` body class.
- Selection and edits happen through the score (clicks), the keyboard and the edit buttons (`[data-cmd="..."]`); each edit re-renders the score (allow about 1 second).
- Messages appear in `#editStatus` while editing (when not hidden), otherwise in `#status`, and on the start screen in `#emptyStatus`.
- Confirmations ("Discard them?", "Remove ... from the library?") are browser `confirm` dialogs.
- File inputs: `#fileInput` (tabs) and `#recFile` (audio) are standard file inputs that can be given files directly.
- For read-only inspection there is a debug handle, `window.tabPlayer` (`{ api, state, updateFretboard }`): for example `state.score`, `state.sel`, `state.editing`, `state.dirty`. Change the song through the UI, not through this handle, so undo and saving keep working.
- Microphone features need permission; Edge or Chrome can be given a fake microphone that plays a WAV file for testing.
- To film the score for a video, use record mode (section 18) instead of driving the normal screen.

## 18. Record mode (screen capture)

A separate way to open the app for scripts that film the score frame by frame. It shows only the score (and, if asked, the fretboard) on a #111111 background with white notes and a yellow cursor, and a script controls the position. It never touches the library and changes nothing for normal use.

### Address

`index.html?record&url=<tab file>` plus optional parameters:

| Parameter | Values | Default | Effect |
|---|---|---|---|
| `url` | Link to a .gp, .gp5, .gpx, MusicXML or alphaTex file, absolute or relative to the page | (required) | The file to show. Fetched without cookies, up to 20 MB |
| `bars` | `first-last`, for example `1-8` | whole song | Only these bars are drawn, played and exported |
| `tempo` | 30 to 300 | the file's | Tempo at the first shown bar; later tempo changes keep their proportions |
| `layout` | `split`, `tab` | `split` | `split`: one horizontal line of music that scrolls sideways, no fretboard (for the bottom strip of a split video). `tab`: page layout that scrolls down, with the fretboard below |
| `view` | `tab`, `scoretab` | `tab` | Tab only, or notation above the tab |
| `track` | 0, 1, ... | first guitar or bass track | Which track to show; must be a guitar or bass track |
| `scale` | 0.5 to 3 | 1 | Size of the music |

The title, artist and other song details are hidden; the tuning line, tempo mark, chord names and the alphaTab.net mark stay. In `split` the alphaTab.net mark sits at the top right of the whole line, so it shows when the line has scrolled to its end.

Serve the app over HTTP (it does not work from `file://`). Locally: run `python -m http.server 3017 --bind 127.0.0.1` in the folder that contains `tab-player`, then open `http://127.0.0.1:3017/tab-player/index.html?record&url=...`. A relative `url` such as `../easy-guitar-studio/tabs/am-c.gp` works when the file is under the same folder.

Body classes: `record` plus `record-split` or `record-tab`.

### Script interface (`window.tabRecord`)

| Member | Returns | Notes |
|---|---|---|
| `ready` | Promise of `{ title, track, bars: [first, last], tempo, durationMs, layout }` | Resolves once the score is drawn and the sounds are loaded (allow up to a minute on a cold start). Rejects with a message on a bad parameter or file; the message is also in `body[data-record-error]` |
| `seek(ms)` | Promise of `{ ms, tick }` | Moves to `ms` after the start of the first shown bar (clamped to the range), waits until the cursor is drawn, lights the beat on the fretboard, and scrolls so the cursor sits 30% from the left (`split`) or top (`tab`). Take the screenshot after it resolves |
| `exportWav()` | Promise of `{ base64, sampleRate, channels, durationMs }` | The shown bars as a 16-bit stereo WAV (44.1 kHz), base64 encoded, rendered offline with the playback sounds and no metronome. Its length matches `durationMs` |

Frame capture: wait for `ready`, then for each frame call `seek(frame * 1000 / fps)` and take a screenshot; add the WAV as the soundtrack. Checked with the demo: 4 bars at 90 BPM give `durationMs` 10667 and a 10.668 s WAV, and `seek(2000)` lands on tick 2880 (beat 3).

In a hidden or background browser tab, animation frames slow to about one a second, so each `seek` takes seconds; use a visible or headless browser.

Errors (`ready` rejects; also printed to the console as "record mode: ..."): `url is missing`, `layout must be split or tab`, `bars must look like 1-8`, `the song has only 16 bars`, `track 1 is not a guitar or bass track`, `could not load the tab file (HTTP 404)` and similar.
