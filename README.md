# Guitar Tab Editor

How to use every screen, control and shortcut: [UI-GUIDE.md](UI-GUIDE.md).

Play and edit guitar tabs in the browser, with a fretboard that shows the notes being played or edited.

## Features

- **Open tabs**: Guitar Pro 3 to 8 (`.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp`), MusicXML and alphaTex. Use Open or drop a file on the page.
- **Start screen**: drop a file on the dashed card (or click it to choose one), try the built-in demo song (a guitar riff in Drop D), open a link or start a new song. Your recent files show as cards with the song title, artist and when you opened them.
- **Tab from a recording**: on the start screen, **From a recording** (or drop an audio file) turns a recording of a riff or melody into a tab: pick the instrument and tuning, the time signature and, if you know it, the tempo. It finds single notes, the tempo and playable frets, all in your browser. Strummed chords become power chords on their root note, with the chord name above (major or minor is not detected; turn this off in the dialog to leave chords out). When the recording goes below the lowest string of the tuning you picked, the song is transposed up until it fits, or the low notes go on a bass track (your choice in the dialog). Check the result and fix notes in Edit.
- **Record**: in the recording dialog, **Record** captures from the microphone instead of a file. In edit mode the microphone button counts in one bar at the song's tempo, then records into the track shown from the start of the selected bar, in the track's tuning: start playing on the beat after the clicks (tap again to stop; Undo takes it out).
- **Open with**: install the app (Edge/Chrome: menu, Apps, Install), then open a downloaded `.gp`/`.gp5` file with Guitar Tab Editor from the downloads bar or File Explorer.
- **Open from link**: Link opens a direct link to a tab file when the site allows other sites to read it (GitHub file and raw links work; `github.com/.../blob/...` is rewritten to the raw file). Ultimate Guitar does not allow it: download the file there, then open it. `https://dat5ngon.github.io/tab-player/?url=<link>` opens a link directly, and the installed app accepts links shared from Android's share menu.
- **Play**: all tracks play through a built-in General MIDI soundfont. Play/pause, stop, speed 25-200%, metronome, count-in, loop, follow cursor. Drag across the tab to select bars to loop.
- **Tracks**: pick the track to show; the Mixer mutes, solos and sets the volume per track.
- **Parts**: name the intro, verse, solo and so on (**Part** in edit mode), then turn Loop on and pick a part to jump to and repeat it. Saved in `.gp` files.
- **View**: tab, tab + notation, or notation only; zoom 50-100% (phones start at 60%).
- **Random song**: on the start screen, pick a key and major or minor plus length, tempo and time signature, to get a new song to practise, with chord names.
- **Tuner**: tune a guitar or bass with the microphone (start screen, toolbar, or the ⋯ menu on phones): standard, Drop D, half step down, D standard, bass, or the tuning of the track shown.
- **Metronome**: **Metronome** in the player bar clicks, counts the beats (adding "and", "e and a" or "tri plet" where the notes need it, "sh" on rests) or says rhythm syllables (ta, ti-ti, tri-o-la...) as the song plays. It shows them large on screen, silently or with a soft tick, or says them in a generated English voice ([Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M), Apache 2.0, voice `af_heart`).
- **Practice**: **Practice** in the player bar either loops a stretch and speeds it up after each round, or records you playing along (with headphones) and gives a percentage for your timing, note by note. Pitches are not checked, and the recording is not kept.
- **Fretboard**: horizontal across the full width with all 24 frets. On portrait phones the player controls move to a vertical column beside the score, the toolbar and edit buttons sit at the bottom (edit buttons show symbols, with the name in the tooltip), and the fret buttons sit in two rows. It shows the notes of the current beat while playing or after a click, tuning and capo aware (4 to 8+ strings). **Compact** (while editing) replaces the board with a box of string buttons and a box of fret buttons 0 to 24: pick a string, then a fret number (the same fret again removes the note). The selected string is full amber; other strings that sound on the beat are lighter and show their fret. **Lock rotation** keeps the screen in its current orientation (installed app on Android only).
- **Edit** (the pencil in the top bar, or press `E`; in edit mode it becomes **Save**, and **Back** becomes **Cancel**, which drops the changes since you started editing or last saved; `E` or `Esc` leave edit mode keeping them). With a file open, **Back** returns to the start screen, where Open, Link and New are: click a note or beat in the tab, then:
  - click the fretboard to put a note on that string and fret; click the same note again (or right-click) to remove it
  - type a fret number (`0`-`24`), `Delete` removes the note; on phones and touch screens, the Compact fretboard's fret buttons replace typing
  - the edit bar has buttons for every action (Longer/Shorter, triplet, bend, slide, hammer-on, insert/delete beat, Remove note, copy/cut/paste, record, undo/redo; + Bar sits in the bar line); with several beats selected, Remove note (Delete) clears their notes and Delete beat (Ctrl+Delete) removes the beats
  - the arrow keys always move the selection (beats and strings), also after clicking the fretboard
  - `Up`/`Down` change string, `Left`/`Right` move between beats
  - `+`/`-` shorter/longer note, `Insert` adds a rest after the beat, `Ctrl+Delete` deletes the beat, **+ Bar** (right of the beat info) appends a bar
  - **Bend** (`B`): pick **½ Half** or **Full**, then bend, bend and release, pre-bend or pre-bend and release (or no bend) on the selected note; changing the amount updates a bend already there
  - **Slide** (`S`): slide or shift slide to the next note on the string, slide in from below or above, slide out down or up (a note can have one slide in and one slide out)
  - **Triplet** (`T`): splits the beat into three triplet beats in the same time (a 1/4 becomes three 1/8 triplets; the first keeps the notes), and on a triplet joins the three back into one beat
  - **Hammer-on** (`H`): hammer-on or pull-off to the next note on the same string, on or off
  - `Enter` plays the beat, `Ctrl+Z`/`Ctrl+Y` undo/redo; `?` (or Shortcuts) lists every shortcut
  - **Sounds**: the Mixer has a sound menu under each track (the 128 General MIDI instruments: guitars from nylon to distortion, pianos, basses, strings, brass, synths...). The choice is saved in the file; sound changes written inside the song to other instruments still apply. Drum tracks always use the drum kit
  - **While playing** the score cannot change: the edit buttons (Copy too) go grey and a tap or key says to pause first.
  - **Copy, cut and paste**: select beats by dragging across the tab, Shift+click or `Shift+Left/Right` (on a phone: tap Copy or Cut, then the last beat), then `Ctrl+C` / Copy or `Ctrl+X` / Cut. Cut takes the beats out and completes the bars with rests. When the song has more than one track, the Copy and Cut buttons ask **This track** or **All tracks** (`Ctrl+C` / `Ctrl+X` take the shown track, `Ctrl+Shift+C` / `Ctrl+Shift+X` all tracks); in the other tracks they take the beats in the same stretch of time. While editing, guide and error messages show in the beat info line until you select another note. Pasting puts each copied track into the track at the same distance from the shown one (so pasting while the same track is shown fills the same tracks) and keeps the tracks in time with each other. Every voice with notes or rests in the selection comes along (voice 2 into voice 2); a track that has no second voice gets one Paste (`Ctrl+V`) asks where: **Insert here** (before the selected beat, in its bar; with several beats selected, in their place), **As new bars** (one new bar per copied bar, after this bar) or **Overwrite** (replaces the beats from the selected one on, continuing into the next bars). The copy stays until you copy again, so you can paste it several times, into another track or into another file. Into a track with another tuning or string count (guitar to bass, drop D, 7-string) notes keep their pitch, moved by whole octaves when that fits the instrument better, and go on the string whose fret is closest to the copied one; notes the instrument cannot play are left out (the status line says how many)
  - a bar left short by an edit (a shorter note, a deleted beat) is filled up with rests at its end; one Undo removes both. Pickup bars are left alone
  - in edit mode, notes and rests that run past the end of their bar are drawn red so you can fix them (the color is not saved in the file)
  - a small pill next to the bar being edited shows its length in beats, e.g. `3½ / 4` (green full, amber short, red too long); the edit bar says how much is missing or extra
- **New**: start a blank 8-bar tab in standard tuning.
- **Library**: files you open and versions you save stay in this browser (IndexedDB).
- **Google Drive backup**: in the Library, Back up copies your tabs to Google Drive through [Safe Place](https://dat5ngon.github.io/safe-place/) (folder `SafePlace/tab-player`, real `.gp`/`.gp5` files plus `library.json`); Restore brings them into another browser or device. Sign in to Safe Place first. Back up only adds and updates: removing a tab from the library keeps it in Drive.
- **Download .gp**: export in Guitar Pro 7+ format (opens in Guitar Pro 7/8, TuxGuitar, MuseScore 4 and alphaTab). Older formats (`.gp5`) cannot be written.
- **Offline and updates**: installable; the app shell, font and soundfont are cached by a service worker (HTTPS only). When a new version is published, a bar offers to reload into it.

## Usage

Serve the folder over HTTP (the audio worklet and web workers do not run from `file://`):

```bash
cd C:\04.Confidential\Projects\tab-player
python -m http.server 3017 --bind 127.0.0.1
```

Open `http://127.0.0.1:3017`.

## Files

| File | Purpose |
|------|---------|
| `index.html` | layout: top bar, toolbar, score, edit bar, fretboard, player bar, library and mixer drawers |
| `style.css` | dark theme |
| `app.js` | alphaTab setup, loading, playback, editing with undo, selection overlay, library and mixer UI |
| `fretboard.js` | SVG fretboard (`window.Fretboard`) |
| `library.js` | IndexedDB file store (`window.TabLibrary`) |
| `sync.js` | Google Drive backup and restore through the Safe Place iframe (`window.TabSync`) |
| `sw.js` | cache-first service worker |
| `vendor/alphatab/` | alphaTab 1.9.0 (MPL-2.0), Bravura font (OFL), Sonivox soundfont |

## Credits

- [alphaTab](https://alphatab.net) by Daniel Kuschny and contributors, MPL-2.0. The "alphaTab.net" mark in the rendered score must stay visible ([attribution rules](https://alphatab.net/docs/attribution)).
- Bravura music font, SIL Open Font License.
- Sonivox EAS soundfont, see `vendor/alphatab/soundfont/README.md`.
