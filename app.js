// Guitar Tab Editor: state, alphaTab setup, playback, fretboard, editing, library and mixer.
(function () {
  'use strict';

  const AT = window.alphaTab;
  const M = AT.model;
  const $ = (id) => document.getElementById(id);
  const abs = (p) => new URL(p, location.href).href;

  const DURATIONS = [1, 2, 4, 8, 16, 32, 64];
  const MAX_FRET = 24;
  const TICKS_PER_QUARTER = 960;

  const state = {
    score: null,
    trackIndex: 0,
    lib: null,        // library entry meta of the open file: { id, name, edited }
    dirty: false,
    editing: false,
    sel: null,        // { beat, string }
    range: null,      // { from, to } beats for Copy (drag, Shift+click, Shift+arrows)
    copyFrom: null,   // first beat while the Copy or Cut button waits for a tap on the last one
    copyCut: false,   // that wait is for Cut
    copyAll: false,   // that wait copies every track (picked in the Copy or Cut menu)
    pasteReport: null,
    clip: null,       // copied beats as plain data, kept across files: { groups: [{ num, den, beats }] }
    undo: [],
    redo: [],
    playing: false,
    activeBeats: [],
    part: null,       // first master bar of the part picked in the Parts menu
    digitBuf: '',
    digitAt: 0,
  };

  const viewport = $('viewport');

  // Phones get a smaller, tighter score so more bars fit; record mode keeps its own layout.
  const compactScore = window.matchMedia('(max-width: 700px), (max-height: 500px)').matches
    && !new URLSearchParams(location.search).has('record');
  if (compactScore) $('zoomSelect').value = '0.6';

  const api = new AT.AlphaTabApi($('alphaTab'), {
    core: {
      scriptFile: abs('vendor/alphatab/alphaTab.min.js'),
      fontDirectory: abs('vendor/alphatab/font/'),
      includeNoteBounds: true,
    },
    display: {
      staveProfile: 'Default',
      layoutMode: 'Page',
      scale: compactScore ? 0.6 : 1,
      ...(compactScore && { stretchForce: 0.6, padding: [4, 4] }),
    },
    player: {
      playerMode: 'EnabledAutomatic',
      soundFont: abs('vendor/alphatab/soundfont/sonivox.sf2'),
      scrollElement: viewport,
      enableCursor: true,
      enableAnimatedBeatCursor: true,
      enableUserInteraction: true,
      scrollMode: 'Continuous',
    },
  });

  const fretboard = new window.Fretboard($('fretboard'), {
    frets: MAX_FRET,
    onPick: onFretPick,
    // compact mode: a string button moves the selection to that string
    onString: (s) => { if (state.editing && state.sel) selectBeat(state.sel.beat, s); },
    scroller: $('fretScroll'),
  });

  // ---------- helpers ----------

  // Shown in the toolbar, or on the start screen while no song is open. Errors are not told by color alone.
  // While editing, the message takes the place of the beat info until the selection moves (statusSel).
  let statusSel = null;
  function setStatus(text, isError) {
    const msg = text && isError && !/^Error:/.test(text) ? 'Error: ' + text : (text || '');
    for (const id of ['status', 'emptyStatus', 'editStatus']) {
      const s = $(id);
      s.textContent = msg;
      s.classList.toggle('error', !!isError);
    }
    statusSel = msg && state.editing ? { ...(state.sel || {}) } : null;
    showEditStatus(!!statusSel);
  }

  function showEditStatus(on) {
    $('editStatus').hidden = !on;
    $('editInfo').hidden = on;
    if (!on) statusSel = null;
  }

  function fmtTime(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  function currentTrack() {
    return state.score ? state.score.tracks[state.trackIndex] : null;
  }

  function currentStaff() {
    const t = currentTrack();
    return t ? t.staves[0] : null;
  }

  function isStringed(staff) {
    return !!staff && !staff.isPercussion && staff.tuning && staff.tuning.length > 0;
  }

  function noteOn(beat, string) {
    return beat.notes.find((n) => n.string === string) || null;
  }

  function baseName(name) {
    return (name || 'tab').replace(/\.[^.]+$/, '');
  }

  function setDirty(on) {
    state.dirty = on;
    if (on) scheduleDraft(); else dropDraft();
    updateEditButton();
    $('dirtyMark').hidden = !on;
    document.title = (on ? '* ' : '') + (state.score && state.score.title ? state.score.title + ' - ' : '') + 'Guitar Tab Editor';
  }

  // In edit mode Edit turns into Save and Back into Cancel; E and Esc leave edit mode keeping changes.
  function updateEditButton() {
    $('btnBack').setAttribute('aria-label', state.editing ? 'Cancel' : 'Back');
    $('btnBack').title = state.editing ? 'Discard unsaved changes and stop editing' : 'Back to the start screen';
    const b = $('editToggle'), saving = !!state.editing;
    b.disabled = saving && !state.dirty;
    $('songTitle').disabled = !state.editing;
    $('songTitle').title = state.editing ? 'Rename song' : '';
    b.setAttribute('aria-label', saving ? 'Save' : 'Edit');
    b.title = saving ? (state.dirty ? "Save your changes in this browser's library" : 'Nothing to save yet') : 'Edit notes (E)';
  }

  // ---------- draft of unsaved changes ----------
  // Written shortly after each change and when the page is hidden; offered on the start screen after
  // the page was closed or dropped. Saving or discarding removes it.

  let draftTimer = 0;
  let draftMine = false; // only a draft written or restored here is removed by Save or Discard

  function scheduleDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(writeDraft, 1500);
  }

  function writeDraft() {
    clearTimeout(draftTimer);
    draftTimer = 0;
    const lib = state.lib;
    if (!state.dirty || !state.score || !lib || (lib.blank && !state.undo.length)) return;
    try {
      const bytes = exportGp();
      draftMine = true;
      window.TabLibrary.draft.put({ bytes: bytes.slice().buffer, name: lib.name, id: lib.id, edited: lib.edited, title: state.score.title || '', at: Date.now() })
        .catch((e) => console.warn('draft not saved: ' + errText(e)));
    } catch (e) {
      console.warn('draft not saved: ' + errText(e));
    }
  }

  function dropDraft() {
    clearTimeout(draftTimer);
    draftTimer = 0;
    if (!draftMine) return;
    draftMine = false;
    window.TabLibrary.draft.clear().catch(() => {});
  }

  async function renderDraft() {
    let d = null;
    try { d = await window.TabLibrary.draft.get(); } catch (e) { /* storage unavailable */ }
    $('draftBar').hidden = !d;
    if (!d) return;
    $('draftText').textContent = `Unsaved changes to "${d.title || baseName(d.name)}" from ${fmtWhen(d.at)}.`;
    $('draftRestore').onclick = () => {
      $('draftBar').hidden = true;
      draftMine = true;
      openBytes(d.bytes, { id: d.id, name: d.name, edited: d.edited, restored: true });
    };
    $('draftDiscard').onclick = async () => {
      if (!window.confirm('Discard these unsaved changes?')) return;
      await window.TabLibrary.draft.clear().catch(() => {});
      renderDraft();
    };
  }

  document.addEventListener('visibilitychange', () => { if (document.hidden && draftTimer) writeDraft(); });
  window.addEventListener('pagehide', () => { if (draftTimer) writeDraft(); });

  // ---------- loading ----------

  async function openFile(file, skipConfirm) {
    if (!skipConfirm && !confirmDiscard()) return;
    try {
      const bytes = await file.arrayBuffer();
      await importBytes(bytes, file.name, '');
    } catch (e) {
      setStatus('Could not open ' + file.name + ': ' + errText(e), true);
    }
  }

  function errText(e) {
    return e instanceof Error ? e.message : String(e);
  }

  // Keeps one library entry per original file: reopening the same name, size and source reuses it.
  async function importBytes(bytes, name, source) {
    let entry = null;
    if (readable(bytes)) try {
      const items = await window.TabLibrary.list();
      const same = items.find((it) => !it.edited && it.name === name && it.size === bytes.byteLength && (it.source || '') === source);
      entry = same ? await window.TabLibrary.touch(same.id) : await window.TabLibrary.put({ name, bytes, source: source || undefined });
    } catch (e) {
      // storage can be unavailable (private mode); the file still opens
    }
    openBytes(bytes, { id: entry ? entry.id : null, name, edited: false });
  }

  function readable(bytes) {
    try { AT.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(bytes), api.settings); return true; } catch (e) { return false; }
  }

  // ---------- open from link ----------

  const MAX_LINK_BYTES = 20 * 1024 * 1024;

  // Returns { url } or { error }. Accepts text that contains a link (share targets often send "Title https://...").
  function normalizeTabUrl(input) {
    const m = String(input || '').match(/https?:\/\/[^\s<>"']+/i);
    if (!m) return { error: 'That is not a web link (it must start with https://).' };
    let url;
    try { url = new URL(m[0]); } catch (e) { return { error: 'That link is not valid.' }; }
    if (/(^|\.)ultimate-guitar\.com$/i.test(url.hostname)) {
      return { error: 'Ultimate Guitar does not let other sites read its tabs. Download the Guitar Pro file from the tab page there (you may need to be logged in), then open it here with Open.' };
    }
    if (url.hostname === 'github.com') {
      // github.com/user/repo/blob/ref/path or /raw/ref/path -> raw.githubusercontent.com/user/repo/ref/path
      const parts = url.pathname.split('/');
      if (parts.length > 5 && (parts[3] === 'blob' || parts[3] === 'raw')) {
        parts.splice(3, 1);
        url = new URL('https://raw.githubusercontent.com' + parts.join('/'));
      }
    }
    if (url.protocol === 'http:' && location.protocol === 'https:') url.protocol = 'https:';
    return { url };
  }

  function nameFromResponse(res, url) {
    const cd = res.headers.get('Content-Disposition') || '';
    const star = cd.match(/filename\*=(?:UTF-8'')?([^;]+)/i);
    const plain = cd.match(/filename="?([^";]+)"?/i);
    let name = '';
    try { name = star ? decodeURIComponent(star[1].trim()) : plain ? plain[1].trim() : ''; } catch (e) { name = ''; }
    if (!name) {
      const seg = url.pathname.split('/').filter(Boolean).pop() || '';
      try { name = decodeURIComponent(seg); } catch (e) { name = seg; }
    }
    return (name || 'Linked tab').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120);
  }

  // Throws an Error with a message meant for the user.
  async function fetchTab(url) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    let res;
    try {
      res = await fetch(url.href, { credentials: 'omit', redirect: 'follow', signal: ctrl.signal });
    } catch (e) {
      clearTimeout(timer);
      if (e && e.name === 'AbortError') throw new Error('The site took too long to answer.');
      throw new Error(navigator.onLine === false
        ? 'You are offline.'
        : 'Could not read the file. The site probably does not let other sites read it. Download the file and open it with Open.');
    }
    try {
      if (!res.ok) throw new Error('The site answered with an error (HTTP ' + res.status + ').');
      const type = (res.headers.get('Content-Type') || '').toLowerCase();
      if (type.includes('text/html')) throw new Error('That link opens a web page, not a tab file. Use a direct link to the file.');
      const len = parseInt(res.headers.get('Content-Length') || '0', 10);
      if (len > MAX_LINK_BYTES) throw new Error('The file is too large (over 20 MB).');
      const bytes = await res.arrayBuffer();
      if (bytes.byteLength > MAX_LINK_BYTES) throw new Error('The file is too large (over 20 MB).');
      if (!bytes.byteLength) throw new Error('The file is empty.');
      return { bytes, name: nameFromResponse(res, url) };
    } finally {
      clearTimeout(timer);
    }
  }

  // Returns an error message, or '' when the tab opened.
  async function openFromLink(input) {
    const n = normalizeTabUrl(input);
    if (n.error) return n.error;
    let file;
    try { file = await fetchTab(n.url); } catch (e) { return errText(e); }
    if (!readable(file.bytes)) return 'The file was downloaded but is not a tab this app can read (Guitar Pro 3-8, MusicXML, alphaTex).';
    await importBytes(file.bytes, file.name, n.url.href);
    return '';
  }

  const linkDialog = $('linkDialog');

  $('btnLink').onclick = () => {
    $('linkError').textContent = '';
    linkDialog.showModal();
    $('linkUrl').select();
  };
  $('linkCancel').onclick = () => linkDialog.close();
  $('linkForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!confirmDiscard()) return;
    const btn = $('linkOpen');
    btn.disabled = true;
    btn.textContent = 'Opening...';
    $('linkError').textContent = '';
    const err = await openFromLink($('linkUrl').value);
    btn.disabled = false;
    btn.textContent = 'Open';
    if (err) { $('linkError').textContent = err; return; }
    linkDialog.close();
  });

  // ?url=... (also used by the Android share target: title, text, url)
  async function openFromQuery() {
    const q = new URLSearchParams(location.search);
    const input = q.get('url') || q.get('text') || '';
    if (!input) return;
    history.replaceState(null, '', location.pathname);
    setStatus('Opening link...');
    const err = await openFromLink(input);
    if (err) setStatus(err, true);
  }

  // "Open with" from the installed app (file_handlers in the manifest)
  if ('launchQueue' in window) {
    window.launchQueue.setConsumer(async (params) => {
      if (!params.files || !params.files.length) return;
      try {
        const file = await params.files[0].getFile();
        openFile(file);
      } catch (e) {
        setStatus('Could not open the file: ' + errText(e), true);
      }
    });
  }

  function openBytes(bytes, lib) {
    let score;
    try {
      score = AT.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(bytes), api.settings);
    } catch (e) {
      setStatus('Could not read ' + lib.name + '. Supported: Guitar Pro 3-8, MusicXML, alphaTex.', true);
      return;
    }
    state.lib = lib;
    setStatus('');
    showScore(score);
  }

  // A staff can show tablature when it is a fretted instrument and the file lets it show tabs.
  function canShowTab(staff) {
    return isStringed(staff) && staff.showTablature;
  }

  // The view menu sets the staff's own tab/notation flags. alphaTab's stave profiles only filter those
  // flags, and the Tab profile fails to render a staff whose file hides tablature (e.g. a vocal track).
  function viewOf(staff) {
    if (!isStringed(staff) || !staff.showTablature) return 'Score';
    return staff.showStandardNotation ? 'ScoreTab' : 'Tab';
  }

  function syncViewSelect() {
    const staff = currentStaff();
    const sel = $('viewSelect');
    sel.value = viewOf(staff);
    const stringed = isStringed(staff);
    sel.querySelector('[value="Tab"]').disabled = !stringed;
    sel.querySelector('[value="ScoreTab"]').disabled = !stringed;
  }

  function showScore(score) {
    let idx = score.tracks.findIndex((t) => canShowTab(t.staves[0]));
    if (idx < 0) idx = 0;
    state.trackIndex = idx;
    api.renderScore(score, [idx]);
  }

  function newBlankTab() {
    if (!confirmDiscard()) return;
    const bar = 'r.4 r.4 r.4 r.4';
    const tex = '\\title "Untitled" \\tempo 100 . ' + Array(8).fill(bar).join(' | ');
    try {
      const imp = new AT.importer.AlphaTexImporter();
      imp.initFromString(tex, api.settings);
      const score = imp.readScore();
      score.tracks[0].name = 'Guitar';
      score.tracks[0].playbackInfo.program = 25; // steel string acoustic
      score.tracks[0].staves[0].showTablature = true;
      score.tracks[0].staves[0].showStandardNotation = false;
      state.lib = { id: null, name: 'Untitled.gp', edited: true, blank: true };
      showScore(score);
      setEditing(true);
      setDirty(true);
    } catch (e) {
      setStatus('Could not create a new song: ' + errText(e), true);
    }
  }

  // opens a generated song as a new unsaved one
  function newRandomSong() {
    if (!confirmDiscard()) return;
    try {
      const song = window.TabRandom.generate(Number($('randomKey').value), $('randomMode').value === 'minor',
        { bars: $('randomBars').value, tempo: $('randomTempo').value, time: $('randomTime').value });
      const imp = new AT.importer.AlphaTexImporter();
      imp.initFromString(song.tex, api.settings);
      const score = imp.readScore();
      $('randomDialog').close();
      state.lib = { id: null, name: song.title + '.gp', edited: true };
      showScore(score);
      setDirty(true);
    } catch (e) {
      setStatus('Could not create a random song: ' + errText(e), true);
    }
  }

  function confirmDiscard() {
    return !state.dirty || window.confirm('You have unsaved changes. Discard them?');
  }

  api.scoreLoaded.on((score) => {
    state.score = score;
    state.undo = [];
    state.redo = [];
    state.editMark = { n: 0, dirty: false };
    state.sel = null;
    state.part = null;
    clearRange();
    renderParts();
    state.copyFrom = null;
    state.activeBeats = [];
    $('empty').hidden = true;
    document.body.classList.remove('no-score');
    updateUndoButtons();
    $('songTitle').textContent = score.title || baseName(state.lib && state.lib.name) || 'Untitled';
    $('songArtist').textContent = [score.artist, score.album].filter(Boolean).join(' - ') || (state.lib ? state.lib.name : '');
    $('btnDownload').disabled = false;
    setDirty(!!(state.lib && (state.lib.restored || (state.lib.edited && !state.lib.id))));
    // remember the song's title and artist for the start screen cards
    if (state.lib && state.lib.id) window.TabLibrary.setMeta(state.lib.id, { title: score.title || '', artist: score.artist || '' }).catch(() => {});
    buildTrackSelect();
    afterTrackChange();
    marked.length = 0; // marks belonged to the previous score
    markSig = '';
    if (state.editing && updateOverflowMarks()) api.render();
  });

  api.error.on((e) => {
    setStatus('Error: ' + (e && e.message ? e.message : String(e)), true);
  });

  // ---------- tracks ----------

  function buildTrackSelect() {
    const sel = $('trackSelect');
    sel.innerHTML = '';
    state.score.tracks.forEach((t, i) => {
      const o = document.createElement('option');
      o.value = i;
      o.textContent = (i + 1) + '. ' + (t.name || 'Track ' + (i + 1));
      sel.appendChild(o);
    });
    sel.disabled = false;
    $('btnTracks').disabled = false;
    buildMixer();
  }

  function selectTrack(i) {
    state.trackIndex = i;
    state.sel = null;
    clearRange(); // alphaTab would redraw a highlight on beats of the hidden track
    endCopyMode();
    state.activeBeats = [];
    updateOverflowMarks(); // marks follow the shown track
    api.renderTracks([state.score.tracks[i]]);
    afterTrackChange();
    if (state.editing) setEditing(true);
  }

  function afterTrackChange() {
    $('trackSelect').value = state.trackIndex;
    syncViewSelect();
    const staff = currentStaff();
    fretboard.setTuning(isStringed(staff) ? staff.tuning : [], staff ? staff.capo : 0);
    fretboard.setEditable(state.editing && isStringed(staff));
    applyCompact();
    if (state.editing && !isStringed(staff)) setStatus('Editing works on guitar and bass tracks only.');
    updateFretboard();
    updateEditInfo();
  }

  // General MIDI instruments (program 0-127), in families of 8; the sound font has all of them
  const GM_FAMILIES = ['Piano', 'Chromatic percussion', 'Organ', 'Guitar', 'Bass', 'Strings', 'Ensemble', 'Brass',
    'Reed', 'Pipe', 'Synth lead', 'Synth pad', 'Synth effects', 'Ethnic', 'Percussive', 'Sound effects'];
  const GM_NAMES = ('Acoustic grand piano|Bright acoustic piano|Electric grand piano|Honky-tonk piano|Electric piano 1|Electric piano 2|Harpsichord|Clavinet|' +
    'Celesta|Glockenspiel|Music box|Vibraphone|Marimba|Xylophone|Tubular bells|Dulcimer|' +
    'Drawbar organ|Percussive organ|Rock organ|Church organ|Reed organ|Accordion|Harmonica|Tango accordion|' +
    'Nylon guitar|Steel guitar|Jazz guitar|Clean electric guitar|Muted electric guitar|Overdriven guitar|Distortion guitar|Guitar harmonics|' +
    'Acoustic bass|Finger bass|Pick bass|Fretless bass|Slap bass 1|Slap bass 2|Synth bass 1|Synth bass 2|' +
    'Violin|Viola|Cello|Contrabass|Tremolo strings|Pizzicato strings|Orchestral harp|Timpani|' +
    'String ensemble 1|String ensemble 2|Synth strings 1|Synth strings 2|Choir aahs|Voice oohs|Synth voice|Orchestra hit|' +
    'Trumpet|Trombone|Tuba|Muted trumpet|French horn|Brass section|Synth brass 1|Synth brass 2|' +
    'Soprano sax|Alto sax|Tenor sax|Baritone sax|Oboe|English horn|Bassoon|Clarinet|' +
    'Piccolo|Flute|Recorder|Pan flute|Blown bottle|Shakuhachi|Whistle|Ocarina|' +
    'Square lead|Sawtooth lead|Calliope lead|Chiff lead|Charang lead|Voice lead|Fifths lead|Bass and lead|' +
    'New age pad|Warm pad|Polysynth pad|Choir pad|Bowed pad|Metallic pad|Halo pad|Sweep pad|' +
    'Rain|Soundtrack|Crystal|Atmosphere|Brightness|Goblins|Echoes|Sci-fi|' +
    'Sitar|Banjo|Shamisen|Koto|Kalimba|Bagpipe|Fiddle|Shanai|' +
    'Tinkle bell|Agogo|Steel drums|Woodblock|Taiko drum|Melodic tom|Synth drum|Reverse cymbal|' +
    'Guitar fret noise|Breath noise|Seashore|Bird tweet|Telephone ring|Helicopter|Applause|Gunshot').split('|');

  function soundSelect(t) {
    const sel = document.createElement('select');
    sel.className = 'mix-sound';
    sel.setAttribute('aria-label', 'Sound of ' + trackName(t));
    sel.title = 'Sound';
    GM_FAMILIES.forEach((fam, f) => {
      const g = document.createElement('optgroup');
      g.label = fam;
      for (let i = f * 8; i < f * 8 + 8; i++) {
        const o = document.createElement('option');
        o.value = String(i);
        o.textContent = GM_NAMES[i];
        g.appendChild(o);
      }
      sel.appendChild(g);
    });
    sel.value = String(t.playbackInfo.program);
    sel.onchange = () => {
      setTrackSound(t, parseInt(sel.value, 10));
      sel.blur();
    };
    return sel;
  }

  // The program is part of the file (saved in .gp). Files also set the sound with instrument
  // automations (Guitar Pro puts one on the first beat), so automations that use the track's current
  // sound change with it; switches to another instrument later in the song stay.
  function setTrackSound(t, program) {
    if (state.playing) api.pause();
    const old = t.playbackInfo.program;
    const others = new Set();
    for (const st of t.staves) for (const b of st.bars) for (const v of b.voices) for (const x of v.beats) {
      for (const a of x.automations) {
        if (a.type !== M.AutomationType.Instrument) continue;
        if (a.value === old) a.value = program;
        else if (a.value !== program) others.add(a.value);
      }
    }
    t.playbackInfo.program = program;
    api.loadMidiForScore();
    setDirty(true);
    const extra = [...others].map((p) => GM_NAMES[p]).filter(Boolean);
    setStatus(`${trackName(t)} now plays as ${GM_NAMES[program]}.` + (extra.length ? ` The song still switches it to ${extra.join(', ')} at some points.` : ''));
  }

  function buildMixer() {
    const list = $('mixList');
    list.innerHTML = '';
    state.score.tracks.forEach((t) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'mix-name';
      name.textContent = t.name || 'Track ' + (t.index + 1);
      const mute = document.createElement('button');
      mute.className = 'btn small toggle-btn';
      mute.textContent = 'M';
      mute.title = 'Mute';
      mute.setAttribute('aria-label', 'Mute ' + trackName(t));
      mute.setAttribute('aria-pressed', String(!!t.playbackInfo.isMute));
      mute.onclick = () => {
        const on = mute.getAttribute('aria-pressed') !== 'true';
        mute.setAttribute('aria-pressed', String(on));
        api.changeTrackMute([t], on);
      };
      const solo = document.createElement('button');
      solo.className = 'btn small toggle-btn';
      solo.textContent = 'S';
      solo.title = 'Solo';
      solo.setAttribute('aria-label', 'Solo ' + trackName(t));
      solo.setAttribute('aria-pressed', String(!!t.playbackInfo.isSolo));
      solo.onclick = () => {
        const on = solo.getAttribute('aria-pressed') !== 'true';
        solo.setAttribute('aria-pressed', String(on));
        api.changeTrackSolo([t], on);
      };
      const vol = document.createElement('input');
      vol.type = 'range';
      vol.min = '0';
      vol.max = '2';
      vol.step = '0.05';
      vol.value = '1';
      vol.title = 'Volume';
      vol.setAttribute('aria-label', 'Volume of ' + trackName(t));
      vol.oninput = () => api.changeTrackVolume([t], parseFloat(vol.value));
      li.append(name, mute, solo, vol);
      if (t.staves.some((st) => st.isPercussion)) {
        const kit = document.createElement('span');
        kit.className = 'mix-sound mix-kit';
        kit.textContent = 'Drum kit';
        li.append(kit);
      } else li.append(soundSelect(t));
      list.appendChild(li);
    });
  }

  // ---------- player ----------

  // the play button shows a progress ring while the sounds load
  api.soundFontLoad.on((e) => {
    const pct = e.total ? Math.round((e.loaded / e.total) * 100) : 0;
    const b = $('btnPlay');
    b.style.setProperty('--p', pct);
    b.title = 'Loading sounds ' + pct + '%';
    b.setAttribute('aria-label', 'Loading sounds, ' + pct + ' percent');
  });

  api.playerReady.on(() => {
    const b = $('btnPlay');
    b.disabled = false;
    b.classList.add('ready');
    b.title = 'Play / pause (Space)';
    b.setAttribute('aria-label', 'Play');
    $('btnStop').disabled = false;
  });

  api.playerStateChanged.on((e) => {
    state.playing = e.state === 1;
    quietScroll();
    document.body.classList.toggle('playing', state.playing);
    if (state.playing) { endCopyMode(); for (const m of [pasteMenu, bendMenu, slideMenu, copyScope, cutScope, partMenu]) m.close(); }
    $('playIcon').innerHTML = state.playing ? '&#10074;&#10074;' : '&#9654;';
    $('btnPlay').setAttribute('aria-label', state.playing ? 'Pause' : 'Play');
    if (!state.playing) updateFretboard();
  });

  api.playerPositionChanged.on((e) => {
    $('time').textContent = fmtTime(e.currentTime) + ' / ' + fmtTime(e.endTime);
  });

  api.activeBeatsChanged.on((e) => {
    state.activeBeats = e.activeBeats.filter((b) => b.voice.bar.staff.track.index === state.trackIndex);
    if (state.playing || !state.editing) updateFretboard();
  });

  $('btnPlay').onclick = () => api.playPause();
  $('btnStop').onclick = () => api.stop();
  $('speed').oninput = (e) => {
    const v = parseInt(e.target.value, 10);
    $('speedLabel').textContent = v + '%';
    api.playbackSpeed = v / 100;
  };
  // toggle buttons (aria-pressed)
  function bindToggle(id, fn) {
    const b = $(id);
    b.addEventListener('click', () => {
      const on = b.getAttribute('aria-pressed') !== 'true';
      b.setAttribute('aria-pressed', String(on));
      fn(on);
    });
  }
  bindToggle('countIn', (on) => { api.countInVolume = on ? 1 : 0; });
  bindToggle('loop', (on) => {
    api.isLooping = on;
    if (!on) dropPart(); // the Parts menu shows only while Loop is on
    renderParts();
  });
  bindToggle('follow', (on) => {
    api.settings.player.scrollMode = on ? AT.ScrollMode.Continuous : AT.ScrollMode.Off;
    api.updateSettings();
  });
  bindToggle('showFret', (on) => { $('fretPanel').hidden = !on; $('compactFret').hidden = !on; });
  // Compact fretboard (editing only): string buttons plus fret buttons instead of the drawn board,
  // remembered between visits; outside edit mode the drawn board shows
  const COMPACT_KEY = 'tabPlayerFretCompact';
  function applyCompact() {
    fretboard.setCompact($('compactFret').getAttribute('aria-pressed') === 'true' && state.editing && isStringed(currentStaff()));
  }
  bindToggle('compactFret', (on) => {
    localStorage.setItem(COMPACT_KEY, on ? '1' : '0');
    applyCompact();
    updateFretboard();
  });
  // portrait phones start compact (the drawn frets are too narrow to tap) until the user chooses
  const compactPref = localStorage.getItem(COMPACT_KEY);
  if (compactPref === '1' || (compactPref === null && window.matchMedia('(orientation: portrait) and (max-width: 700px)').matches)) $('compactFret').setAttribute('aria-pressed', 'true');

  // ---------- song parts ----------
  // A part starts at a bar with a section marker (saved in .gp files) and runs to the next marker.
  // The Parts menu shows while Loop is on; the picked part (its first master bar) is what repeats.

  function songParts() {
    if (!state.score) return [];
    const bars = state.score.masterBars;
    const starts = bars.filter((mb) => mb.section);
    return starts.map((mb, i) => ({
      bar: mb,
      name: mb.section.text || mb.section.marker || 'Part ' + (i + 1),
      first: mb.index,
      last: (starts[i + 1] ? starts[i + 1].index : bars.length) - 1,
    }));
  }

  function pickedPart() {
    return state.part ? songParts().find((p) => p.bar === state.part) || null : null;
  }

  // playback ticks of the part's first pass (repeat signs make playback order differ from bar order)
  function partTicks(part) {
    const played = api.tickCache && api.tickCache.masterBars;
    if (!played) return null;
    const inside = (m) => m.masterBar.index >= part.first && m.masterBar.index <= part.last;
    const i = played.findIndex((m) => m.masterBar.index === part.first);
    if (i < 0) return null;
    let j = i;
    while (j + 1 < played.length && inside(played[j + 1])) j++;
    return { startTick: played[i].start, endTick: played[j].end };
  }

  function applyPartLoop() {
    const part = pickedPart();
    const range = part && api.isLooping && partTicks(part);
    if (!range) return;
    const at = api.tickPosition;
    api.playbackRange = range;
    if (at > range.startTick && at < range.endTick) api.tickPosition = at;
  }

  function dropPart() {
    if (!state.part) return;
    state.part = null;
    api.playbackRange = null;
    renderParts();
  }

  function renderParts() {
    const select = $('partSelect');
    const parts = songParts();
    if (state.part && !pickedPart()) { state.part = null; api.playbackRange = null; } // its marker is gone
    select.textContent = '';
    select.add(new Option('All parts', ''));
    for (const p of parts) select.add(new Option(`${p.first + 1}. ${p.name}`, p.first, false, p.bar === state.part));
    select.hidden = !parts.length || !api.isLooping;
  }

  function goToPart(part) {
    clearRange();
    state.part = part.bar;
    applyPartLoop();
    const range = partTicks(part);
    if (range) api.tickPosition = range.startTick;
    const staff = currentStaff();
    const bar = staff && staff.bars[part.first];
    if (state.editing && !state.playing && bar) {
      const beat = bar.voices[0].beats[0];
      selectBeat(beat, state.sel ? state.sel.string : staff.tuning.length);
      state.range = { from: beat, to: beat };
    }
    const bounds = api.boundsLookup && api.boundsLookup.findMasterBarByIndex(part.first);
    if (bounds) viewport.scrollTo({ top: Math.max(0, bounds.visualBounds.y - 40), behavior: 'smooth' });
  }

  $('partSelect').onchange = (e) => {
    const part = songParts().find((p) => String(p.first) === e.target.value);
    if (part) goToPart(part);
    else { dropPart(); clearRange(); }
    e.target.blur();
  };

  // A tap inside the picked part keeps it; a tap elsewhere or a drag selection goes back to the whole
  // song (alphaTab replaces the playback range on every press in the score).
  let partPress = null;
  api.beatMouseDown.on((beat) => { partPress = beat; });
  api.beatMouseUp.on((beat) => {
    const press = partPress;
    partPress = null;
    if (!state.part || !press) return;
    setTimeout(() => {
      const part = pickedPart();
      const index = press.voice.bar.index;
      if (part && (!beat || beat === press) && index >= part.first && index <= part.last) applyPartLoop();
      else dropPart();
    }, 0);
  });

  function openPartMenu() {
    if (!state.sel || busy()) return;
    partMenu.open();
  }

  function setPart(choice) {
    if (!state.sel || busy()) return;
    const mb = state.sel.beat.voice.bar.masterBar;
    const prev = mb.section;
    let name = choice;
    if (choice === 'remove') {
      if (!prev) { setStatus(`No part starts at bar ${mb.index + 1}.`); return; }
      name = '';
    } else if (choice === 'custom') {
      name = (window.prompt(`Name of the part starting at bar ${mb.index + 1}:`, prev ? prev.text : '') || '').trim().slice(0, 40);
      if (!name) return;
    }
    let next = null;
    if (name) { next = new M.Section(); next.text = name; next.marker = ''; }
    exec({ do() { mb.section = next; }, undo() { mb.section = prev; }, fill: false });
    setStatus(name ? `${name} starts at bar ${mb.index + 1}.` : `Removed the part marker at bar ${mb.index + 1}.`);
  }

  // A file named after its song (a new or random one) is renamed along with it.
  function renameSong() {
    if (!state.editing || busy()) return;
    const old = state.score.title || '';
    const title = (window.prompt('Song name:', old) || '').trim().slice(0, 100);
    if (!title || title === old) return;
    const asFile = (text) => text.replace(/[\\/:*?"<>|\x00-\x1f]/g, '').trim();
    const oldFile = state.lib.name;
    const file = baseName(oldFile) === asFile(old) && asFile(title) ? asFile(title) + '.gp' : oldFile;
    const apply = (name, fileName) => {
      state.score.title = name;
      state.lib.name = fileName;
      $('songTitle').textContent = name || baseName(fileName);
      if (!state.score.artist && !state.score.album) $('songArtist').textContent = fileName; // the line under the title
    };
    exec({ fill: false, do() { apply(title, file); }, undo() { apply(old, oldFile); } });
    setStatus(`Renamed to ${title}.`);
  }
  $('songTitle').onclick = () => { $('songTitle').blur(); renameSong(); };

  // ---------- portrait phone layout ----------
  // On portrait phones the player becomes a vertical rail right of the score, and the toolbar (the
  // edit actions moved in from the edit bar, track, mixer, view, zoom) takes the player's place
  // at the bottom. The fretboard stays horizontal.

  const portraitPhone = window.matchMedia('(orientation: portrait) and (max-width: 700px)');

  function applyLayout() {
    const rail = portraitPhone.matches;
    const main = document.querySelector('.main');
    const toolbar = document.querySelector('.toolbar');
    const player = document.querySelector('.player');
    const actions = document.querySelector('.edit-actions');
    document.body.classList.toggle('rail', rail);
    if (rail) {
      if (player.parentElement !== main) main.appendChild(player);
      if (toolbar.previousElementSibling !== $('fretPanel')) $('fretPanel').after(toolbar);
      if (actions.parentElement !== toolbar) toolbar.appendChild(actions);
    } else {
      if (player.parentElement === main) $('fretPanel').after(player);
      if (toolbar.nextElementSibling !== main) document.body.insertBefore(toolbar, main);
      if (actions.parentElement === toolbar) document.querySelector('.edit-row').appendChild(actions);
    }
    drawSelection();
  }
  portraitPhone.addEventListener('change', applyLayout);

  // "Lock rotation" asks the browser to keep the screen in its current orientation. Browsers allow
  // this only in the installed app or full screen (Android), so the button shows only there.
  const SCREEN_LOCK_KEY = 'tabPlayerScreenLock';
  localStorage.removeItem('tabPlayerFretLock'); // setting from the removed vertical fretboard

  function lockScreen(on) {
    const so = screen.orientation;
    if (!so) return;
    if (!on) { try { so.unlock(); } catch (e) { /* not locked */ } return; }
    so.lock(so.type.startsWith('portrait') ? 'portrait' : 'landscape').catch(() => {
      $('lockRot').hidden = true;
      setStatus('This device does not allow locking the screen rotation.');
    });
  }

  const canLock = !!(screen.orientation && screen.orientation.lock)
    && window.matchMedia('(pointer: coarse)').matches
    && window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
  $('lockRot').hidden = !canLock;

  bindToggle('lockRot', (on) => {
    if (on) localStorage.setItem(SCREEN_LOCK_KEY, '1');
    else localStorage.removeItem(SCREEN_LOCK_KEY);
    lockScreen(on);
  });
  if (canLock && localStorage.getItem(SCREEN_LOCK_KEY)) {
    $('lockRot').setAttribute('aria-pressed', 'true');
    lockScreen(true);
  }

  // ---------- view ----------

  $('viewSelect').onchange = (e) => {
    if (!state.score) return;
    const v = e.target.value;
    for (const staff of currentTrack().staves) {
      if (!isStringed(staff)) continue;
      staff.showTablature = v !== 'Score';
      staff.showStandardNotation = v !== 'Tab';
    }
    api.render();
  };
  $('zoomSelect').onchange = (e) => {
    api.settings.display.scale = parseFloat(e.target.value);
    api.updateSettings();
    if (state.score) api.render();
  };
  $('trackSelect').onchange = (e) => selectTrack(parseInt(e.target.value, 10));
  // after choosing in a dropdown, give the keyboard back to editing (arrows would keep changing it)
  for (const id of ['trackSelect', 'viewSelect', 'zoomSelect']) $(id).addEventListener('change', (e) => e.target.blur());

  // ---------- fretboard ----------

  function updateFretboard() {
    const staff = currentStaff();
    if (!isStringed(staff)) { fretboard.show([], 0); return; }
    let marks = [];
    let cursor = 0;
    if (state.playing || !(state.editing && state.sel)) {
      for (const beat of state.activeBeats) {
        for (const n of beat.notes) {
          if (n.isTieDestination) continue;
          marks.push({ string: n.string, fret: n.fret, kind: 'play', dead: n.isDead });
        }
      }
    } else {
      const { beat, string } = state.sel;
      for (const n of beat.notes) {
        marks.push({ string: n.string, fret: n.fret, kind: n.string === string ? 'sel' : 'beat', dead: n.isDead });
      }
      cursor = string;
    }
    fretboard.show(marks, cursor);
  }

  function onFretPick(string, fret, e, remove) {
    if (!state.editing || !state.sel || busy()) return;
    state.sel.string = string;
    // clicking the note that is already there removes it (the touch way to delete)
    const existing = noteOn(state.sel.beat, string);
    if (remove || (existing && existing.fret === fret)) {
      exec(opSetFret(state.sel.beat, string, null));
    } else {
      exec(opSetFret(state.sel.beat, string, fret));
      previewNote();
    }
  }

  // ---------- editing ----------

  function setEditing(on) {
    if (!on && statusSel) setStatus('');
    if (!on && mic.rec && !recDialog.open) { mic.discard = true; stopMic(); $('btnRecord').setAttribute('aria-pressed', 'false'); }
    if (on && !state.editing) state.editMark = { n: state.undo.length, dirty: state.dirty };
    state.editing = on;
    quietScroll();
    updateEditButton();
    $('editBar').hidden = !on;
    if (on && !localStorage.getItem('tabPlayerEditHint')) $('editHint').hidden = false;
    document.body.classList.toggle('editing', on);
    fretboard.setEditable(on && isStringed(currentStaff()));
    applyCompact();
    if (on && state.score && !state.sel) {
      const staff = currentStaff();
      if (staff && staff.bars.length) selectBeat(staff.bars[0].voices[0].beats[0], staff.tuning.length);
    }
    if (on && !isStringed(currentStaff()) && state.score) setStatus('Editing works on guitar and bass tracks only.');
    const spacingChanged = applyEditSpacing(on);
    const marksChanged = updateOverflowMarks();
    if (state.score && (spacingChanged || marksChanged)) api.render();
    updateFretboard();
    drawSelection();
    updateEditInfo();
  }

  // In edit mode each row of music gets extra space below it, so the bar length pill always has a
  // free spot under the bar; leaving edit mode restores the file's own spacing.
  const EDIT_ROW_SPACE = 20;
  let baseSpacing = null;
  function applyEditSpacing(on) {
    const d = api.settings.display;
    if (!baseSpacing) baseSpacing = { rows: d.systemPaddingBottom, last: d.lastSystemPaddingBottom };
    const rows = baseSpacing.rows + (on ? EDIT_ROW_SPACE : 0);
    const last = baseSpacing.last + (on ? EDIT_ROW_SPACE : 0);
    if (d.systemPaddingBottom === rows && d.lastSystemPaddingBottom === last) return false;
    d.systemPaddingBottom = rows;
    d.lastSystemPaddingBottom = last;
    api.updateSettings();
    return true;
  }

  function selectBeat(beat, string, scroll) {
    if (!beat) return;
    const staff = beat.voice.bar.staff;
    const max = staff.tuning.length || 6;
    state.sel = { beat, string: Math.min(Math.max(string || 1, 1), max) };
    updateFretboard();
    drawSelection(scroll);
    updateEditInfo();
  }

  api.beatMouseDown.on((beat) => {
    if (!state.editing) {
      // show the clicked beat on the fretboard while stopped
      if (!state.playing) { state.activeBeats = [beat]; updateFretboard(); }
      return;
    }
    // a tap near (not exactly on) a note only reports the beat: take the beat's note closest to the tap
    const near = nearestNote(beat, lastPointer);
    const keep = near ? near.string
      : state.sel && state.sel.beat === beat ? state.sel.string : (state.sel ? state.sel.string : beat.voice.bar.staff.tuning.length);
    // after the Copy button without a range, the next tap picks the last beat to copy (touch screens
    // have no drag selection or Shift)
    if (state.copyFrom) {
      const from = state.copyFrom;
      const cut = state.copyCut;
      const all = state.copyAll;
      endCopyMode();
      selectBeat(beat, keep);
      // copy or cut on release: alphaTab ends its own selection then, and must not find its beats gone
      state.range = { from, to: beat, shift: true, pending: cut ? 'cut' : 'copy', all };
      return;
    }
    // Shift+click extends the range from its start (or the selected beat); a plain press starts one
    if (lastPointer && lastPointer.shift && state.sel) state.range = { from: (state.range && state.range.from) || state.sel.beat, to: beat, shift: true };
    else state.range = { from: beat, to: beat };
    selectBeat(beat, keep);
  });

  // dragging across the tab (alphaTab draws the highlight) sets the range for Copy
  api.beatMouseMove.on((beat) => {
    if (state.editing && pointerDown && state.range && beat) state.range.to = beat;
  });
  api.beatMouseUp.on((beat) => {
    if (!state.editing || !state.range) return;
    if (state.range.shift) {
      // alphaTab ends its own selection on the pressed beat; draw the extended range after it
      const { from, to, pending, all } = state.range;
      setTimeout(() => {
        setRange(from, to);
        if (pending === 'cut') cutSelection(all);
        else if (pending === 'copy') copySelection(all);
      }, 0);
    } else if (beat) state.range.to = beat;
  });

  // where the last press in the score was (client coordinates), for nearestNote
  let lastPointer = null;
  let pointerDown = false;
  viewport.addEventListener('pointerdown', (e) => { lastPointer = { x: e.clientX, y: e.clientY, shift: e.shiftKey }; pointerDown = true; }, true);
  window.addEventListener('pointerup', () => { pointerDown = false; }, true);

  function nearestNote(beat, pt) {
    if (!pt || !beat.notes.length || !api.boundsLookup) return null;
    const bb = api.boundsLookup.findBeat(beat);
    if (!bb || !bb.notes || !bb.notes.length) return null;
    const host = $('alphaTab').getBoundingClientRect();
    let best = null, bestD = Infinity;
    for (const nb of bb.notes) {
      if (nb.note.beat !== beat) continue;
      const h = nb.noteHeadBounds;
      const d = Math.abs(host.top + h.y + h.h / 2 - pt.y);
      if (d < bestD) { bestD = d; best = nb.note; }
    }
    return best;
  }

  // the note Remove/Delete acts on: the one on the selected string, or the beat's only note
  function noteToRemove(beat, string) {
    return noteOn(beat, string) || (beat.notes.length === 1 ? beat.notes[0] : null);
  }

  // several beats selected (drag, Shift+click, Shift+arrows): Remove note and Delete beat act on all of them
  function selectedBeats() {
    return state.range && state.range.from !== state.range.to ? rangeBeats() : null;
  }

  // every note of the beats goes; the beats stay as rests, so the timing is kept. A note after the
  // selection that was tied to a removed one loses its tie (undo gives it back).
  function opClearNotes(beats) {
    const gone = beats.map((b) => ({ beat: b, notes: b.notes.slice() })).filter((x) => x.notes.length);
    if (!gone.length) return null;
    const removed = new Set(gone.flatMap((x) => x.notes));
    const untie = [...removed].map((n) => n.tieDestination).filter((d) => d && !removed.has(d));
    return {
      do() { gone.forEach((x) => x.notes.forEach((n) => x.beat.removeNote(n))); untie.forEach((d) => { d.isTieDestination = false; }); },
      undo() { gone.forEach((x) => x.notes.forEach((n) => x.beat.addNote(n))); untie.forEach((d) => { d.isTieDestination = true; }); },
      selectAfter: { beat: beats[0] },
      selectUndo: { beat: beats[0] },
    };
  }

  function removeSelectedNote() {
    if (!state.sel) return;
    const many = selectedBeats();
    if (many) {
      const count = many.reduce((n, b) => n + b.notes.length, 0);
      if (!count) { setStatus('The selected beats have no notes to remove.'); return; }
      exec(opClearNotes(many));
      setStatus(`Removed ${plural(count, 'note')} from ${plural(many.length, 'beat')}.`);
      return;
    }
    const n = noteToRemove(state.sel.beat, state.sel.string);
    if (!n) { setStatus('There is no note to remove on this beat.'); return; }
    state.sel.string = n.string;
    exec(opSetFret(state.sel.beat, n.string, null));
  }

  api.noteMouseDown.on((note) => {
    if (!state.editing) return;
    selectBeat(note.beat, note.string);
  });

  // An op is { do(), undo(), select? } and changes the model in place.
  // The score cannot change while playing (each edit reloads the midi, which stopped playback by
  // surprise): edit buttons look disabled and every edit path shows this instead. Copy too: its range
  // highlight changes alphaTab's playback range, which stops the song.
  function busy() {
    if (!state.playing) return false;
    setStatus('Pause playback to edit.');
    return true;
  }

  function exec(op) {
    if (!op || busy()) return;
    if (state.range && state.range.from !== state.range.to) clearRange(); // its beats may move
    endCopyMode();
    const target = (op.selectAfter && op.selectAfter.beat) || (state.sel && state.sel.beat);
    op.do();
    // a bar left short by the edit is completed with rests, as one undo step with the edit
    const fill = target && op.fill !== false ? opFillBar(target.voice.bar) : null;
    if (fill) {
      fill.do();
      const edit = op;
      op = {
        do() { edit.do(); fill.do(); },
        undo() { fill.undo(); edit.undo(); },
        selectAfter: edit.selectAfter,
        selectUndo: edit.selectUndo,
      };
    }
    state.undo.push(op);
    if (state.undo.length > 200) { state.undo.shift(); if (state.editMark) state.editMark.n--; }
    state.redo = [];
    afterEdit(op.selectAfter);
  }

  const REST_TICKS = [3840, 1920, 960, 480, 240, 120, 60]; // whole to 1/64
  const TICKS_TO_DURATION = { 3840: 1, 1920: 2, 960: 4, 480: 8, 240: 16, 120: 32, 60: 64 };

  // Rests that complete a short bar (first voice), appended at its end. Each rest is the largest that
  // fits and starts on a multiple of its own length, so 2¾ in 4/4 gets a 1/16 rest, then a 1/4 rest.
  // Pickup bars (anacrusis) are left as they are.
  function opFillBar(bar) {
    if (!bar || bar.masterBar.isAnacrusis) return null;
    const voice = bar.voices[0];
    if (!voice || !voice.beats.length) return null;
    state.score.finish(api.settings); // playback durations of the changed beats
    const expected = bar.masterBar.calculateDuration(false);
    let pos = voice.beats.reduce((sum, b) => sum + b.playbackDuration, 0);
    if (expected - pos < REST_TICKS[REST_TICKS.length - 1]) return null;
    const rests = [];
    while (expected - pos >= 60) {
      const left = expected - pos;
      const t = REST_TICKS.find((d) => d <= left && pos % d === 0) || REST_TICKS.find((d) => d <= left);
      const b = new M.Beat();
      b.duration = TICKS_TO_DURATION[t];
      rests.push(b);
      pos += t;
    }
    return {
      do() { voice.beats.push(...rests); relinkVoice(voice); },
      undo() { voice.beats.splice(voice.beats.length - rests.length, rests.length); relinkVoice(voice); },
    };
  }

  function undo() {
    if (busy()) return;
    const op = state.undo.pop();
    if (!op) return;
    op.undo();
    state.redo.push(op);
    afterEdit(op.selectUndo || op.selectAfter);
  }

  function redo() {
    if (busy()) return;
    const op = state.redo.pop();
    if (!op) return;
    op.do();
    state.undo.push(op);
    afterEdit(op.selectAfter);
  }

  // ---------- red marks for beats past the end of their bar ----------
  // In edit mode, beats that run past the bar's time signature are drawn red (fret numbers, note heads,
  // rests) so the user sees what to fix. Colors live in the model only while editing; they are not
  // written by the .gp exporter, and colors that were already there are restored when the marks go.

  const RED = new M.Color(220, 38, 38);
  const marked = []; // { obj, prev: [[key, color | undefined]], created }
  let markSig = '';

  function overflowBeats() {
    if (!state.editing || !state.score) return [];
    const out = [];
    for (const staff of currentTrack().staves) {
      for (const bar of staff.bars) {
        if (bar.masterBar.isAnacrusis) continue;
        const end = bar.masterBar.calculateDuration(false);
        for (const v of bar.voices) {
          for (const b of v.beats) {
            if (!b.isEmpty && b.playbackStart + b.playbackDuration > end) out.push(b);
          }
        }
      }
    }
    return out;
  }

  function paint(obj, StyleClass, keys) {
    let created = false;
    if (!obj.style) { obj.style = new StyleClass(); created = true; }
    const prev = keys.map((k) => [k, obj.style.colors.has(k) ? obj.style.colors.get(k) : undefined]);
    for (const k of keys) obj.style.colors.set(k, RED);
    marked.push({ obj, prev, created });
  }

  function clearMarks() {
    while (marked.length) {
      const { obj, prev, created } = marked.pop();
      if (created) { obj.style = undefined; continue; }
      for (const [k, v] of prev) { if (v === undefined) obj.style.colors.delete(k); else obj.style.colors.set(k, v); }
    }
  }

  // Returns true when the marks changed (the caller re-renders)
  function updateOverflowMarks() {
    const beats = overflowBeats();
    const sig = beats.map((b) => b.id + ':' + b.notes.map((n) => n.id).join(',')).join('|');
    if (sig === markSig) return false;
    clearMarks();
    for (const b of beats) {
      if (b.notes.length) {
        for (const n of b.notes) paint(n, M.NoteStyle, [M.NoteSubElement.GuitarTabFretNumber, M.NoteSubElement.StandardNotationNoteHead]);
      } else {
        paint(b, M.BeatStyle, [M.BeatSubElement.GuitarTabRests, M.BeatSubElement.StandardNotationRests]);
      }
    }
    markSig = sig;
    return true;
  }

  // loadMidiForScore moves the playback cursor to the start of the song; while editing, put it back on
  // the selected beat, so an edit in bar 1 does not look as if the note lost its selection
  api.midiLoaded.on(() => {
    applyPartLoop(); // bar ticks may have moved
    if (state.editing && state.sel && state.sel.beat.voice) api.tickPosition = state.sel.beat.absolutePlaybackStart;
  });

  function afterEdit(select) {
    if (state.playing) api.pause();
    state.score.finish(api.settings);
    if (select) state.sel = { beat: select.beat, string: select.string || (state.sel && state.sel.string) || 1 };
    setDirty(true);
    updateOverflowMarks();
    // a re-render can leave the score scrolled to the top on phones; put it back once drawn
    keepScroll = { top: viewport.scrollTop, toSel: !!select };
    api.render();
    api.loadMidiForScore();
    updateFretboard();
    updateEditInfo();
    updateUndoButtons();
    renderParts();
  }

  function updateUndoButtons() {
    $('btnUndo').disabled = !state.undo.length;
    $('btnRedo').disabled = !state.redo.length;
  }

  $('btnHintClose').onclick = () => {
    $('editHint').hidden = true;
    localStorage.setItem('tabPlayerEditHint', '1');
  };

  function previewNote() {
    // playNote would stop the song, and while playing nothing was edited
    if (!state.sel || !api.isReadyForPlayback || state.playing) return;
    const n = noteOn(state.sel.beat, state.sel.string);
    // the midi is regenerated after an edit; play once it is in
    if (n) setTimeout(() => { try { api.playNote(n); } catch (e) { /* preview only */ } }, 60);
  }

  function opSetFret(beat, string, fret) {
    const note = noteOn(beat, string);
    if (fret === null) {
      if (!note) return null;
      return { do() { beat.removeNote(note); }, undo() { beat.addNote(note); } };
    }
    fret = Math.min(Math.max(fret, 0), MAX_FRET);
    if (note) {
      const chain = [note];
      for (let d = note.tieDestination; d; d = d.tieDestination) chain.push(d);
      const old = chain.map((n) => n.fret);
      if (old[0] === fret) return null;
      return {
        do() { chain.forEach((n) => { n.fret = fret; }); },
        undo() { chain.forEach((n, i) => { n.fret = old[i]; }); },
      };
    }
    const n = new M.Note();
    n.string = string;
    n.fret = fret;
    const wasEmpty = beat.isEmpty;
    return {
      do() { beat.isEmpty = false; beat.addNote(n); },
      undo() { beat.removeNote(n); beat.isEmpty = wasEmpty; },
    };
  }

  function opDuration(beat, shorter) {
    const i = DURATIONS.indexOf(beat.duration);
    const j = i < 0 ? 2 : i + (shorter ? 1 : -1);
    if (j < 0 || j >= DURATIONS.length) return null;
    const old = beat.duration;
    const next = DURATIONS[j];
    return { do() { beat.duration = next; }, undo() { beat.duration = old; } };
  }

  function relinkVoice(v) {
    const pb = v.bar.previousBar;
    const nb = v.bar.nextBar;
    const pv = pb && pb.voices[v.index];
    const nv = nb && nb.voices[v.index];
    const prevLast = pv && pv.beats.length ? pv.beats[pv.beats.length - 1] : null;
    const nextFirst = nv && nv.beats.length ? nv.beats[0] : null;
    v.beats.forEach((b, i) => {
      b.index = i;
      b.voice = v;
      b.previousBeat = i > 0 ? v.beats[i - 1] : prevLast;
      b.nextBeat = i < v.beats.length - 1 ? v.beats[i + 1] : nextFirst;
    });
    if (prevLast) prevLast.nextBeat = v.beats[0] || nextFirst;
    if (nextFirst) nextFirst.previousBeat = v.beats[v.beats.length - 1] || prevLast;
  }

  function opInsertBeat(beat) {
    const v = beat.voice;
    const nb = new M.Beat();
    nb.duration = beat.duration;
    return {
      do() { v.beats.splice(v.beats.indexOf(beat) + 1, 0, nb); relinkVoice(v); },
      undo() { v.beats.splice(v.beats.indexOf(nb), 1); relinkVoice(v); },
      selectAfter: { beat: nb },
      selectUndo: { beat },
    };
  }

  function opDeleteBeat(beat) {
    const v = beat.voice;
    if (v.beats.length === 1) {
      // keep the bar: clear the beat instead
      const notes = beat.notes.slice();
      if (!notes.length) return null;
      return {
        do() { notes.forEach((n) => beat.removeNote(n)); },
        undo() { notes.forEach((n) => beat.addNote(n)); },
      };
    }
    const idx = v.beats.indexOf(beat);
    const neighbor = v.beats[idx + 1] || v.beats[idx - 1];
    return {
      do() { v.beats.splice(idx, 1); relinkVoice(v); },
      undo() { v.beats.splice(idx, 0, beat); relinkVoice(v); },
      selectAfter: { beat: neighbor },
      selectUndo: { beat },
    };
  }

  // A plain beat becomes three triplet beats of the next shorter value in the same time (the first keeps
  // its notes, the others are rests); a beat of a full three-beat triplet joins the group back into one.
  function opTriplet(beat) {
    const v = beat.voice;
    const setTuplet = (b, on) => { b.tupletNumerator = on ? 3 : -1; b.tupletDenominator = on ? 2 : -1; };
    if (beat.hasTuplet) {
      const g = beat.tupletGroup && beat.tupletGroup.beats;
      const group = g && g.length === 3 && g.every((b) => b.voice === v && b.tupletNumerator === 3 && b.duration === g[0].duration) ? g.slice() : null;
      if (!group || group[0].duration === 1) {
        // not a simple triplet: only this beat loses its tuplet
        const old = [beat.tupletNumerator, beat.tupletDenominator];
        return { do() { setTuplet(beat, false); }, undo() { beat.tupletNumerator = old[0]; beat.tupletDenominator = old[1]; } };
      }
      const [first, ...others] = group;
      const idx = v.beats.indexOf(first);
      const dur = first.duration;
      return {
        do() { v.beats.splice(idx + 1, 2); setTuplet(first, false); first.duration = dur / 2; relinkVoice(v); },
        undo() { v.beats.splice(idx + 1, 0, ...others); setTuplet(first, true); first.duration = dur; relinkVoice(v); },
        selectAfter: { beat: first },
        selectUndo: { beat },
      };
    }
    if (beat.duration >= 64) return null;
    const dur = beat.duration;
    const made = [new M.Beat(), new M.Beat()];
    made.forEach((b) => { b.duration = dur * 2; setTuplet(b, true); });
    return {
      do() { beat.duration = dur * 2; setTuplet(beat, true); v.beats.splice(v.beats.indexOf(beat) + 1, 0, ...made); relinkVoice(v); },
      undo() { v.beats.splice(v.beats.indexOf(made[0]), 2); beat.duration = dur; setTuplet(beat, false); relinkVoice(v); },
      selectAfter: { beat },
      selectUndo: { beat },
    };
  }

  function opAddBar() {
    const score = state.score;
    const last = score.masterBars[score.masterBars.length - 1];
    const mb = new M.MasterBar();
    mb.timeSignatureNumerator = last.timeSignatureNumerator;
    mb.timeSignatureDenominator = last.timeSignatureDenominator;
    const bars = [];
    for (const t of score.tracks) {
      for (const s of t.staves) {
        const prev = s.bars[s.bars.length - 1];
        const bar = new M.Bar();
        bar.clef = prev.clef;
        bar.keySignature = prev.keySignature;
        bar.keySignatureType = prev.keySignatureType;
        const voices = Math.max(prev.voices.length, 1);
        for (let k = 0; k < voices; k++) {
          const v = new M.Voice();
          bar.addVoice(v);
          for (let q = 0; q < mb.timeSignatureNumerator; q++) {
            const b = new M.Beat();
            b.duration = mb.timeSignatureDenominator;
            if (k > 0) b.isEmpty = true;
            v.addBeat(b);
          }
        }
        bars.push({ staff: s, bar });
      }
    }
    return {
      do() {
        score.addMasterBar(mb);
        for (const { staff, bar } of bars) {
          staff.addBar(bar);
          bar.voices.forEach(relinkVoice);
        }
      },
      undo() {
        score.masterBars.pop();
        const lastMb = score.masterBars[score.masterBars.length - 1];
        if (lastMb) lastMb.nextMasterBar = null;
        for (const { staff } of bars) {
          staff.bars.pop();
          const lb = staff.bars[staff.bars.length - 1];
          if (lb) { lb.nextBar = null; lb.voices.forEach((v) => { const b = v.beats[v.beats.length - 1]; if (b) b.nextBeat = null; }); }
        }
      },
      fill: false, // the selection stays where it is; its bar is not this edit's
    };
  }

  // ---------- copy / paste ----------
  // The range is the beats between range.from and range.to (drag across the tab, Shift+click or
  // Shift+Left/Right); without one, Copy takes the selected beat. The clipboard holds plain data
  // (beat and note fields, grouped by bar) so one copy can be pasted many times, also into another file.

  // derived by finish (links and slur flags), so a pasted note gets them from its new neighbours
  const SKIP_FIELDS = new Set(['id', 'index', 'displayStart', 'playbackStart', 'displayDuration', 'playbackDuration', 'graceIndex', 'chordId', 'hasEffectSlur', 'isEffectSlurOrigin', 'isContinuedBend']);

  function plainFields(src) {
    const out = {};
    for (const k of Object.keys(src)) {
      if (SKIP_FIELDS.has(k) || !/^[a-z][A-Za-z]{2,}$/.test(k)) continue;
      const v = src[k];
      if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') out[k] = v;
      else if (Array.isArray(v) && v.length && v.every((p) => p instanceof M.BendPoint)) out[k] = v.map((p) => [p.offset, p.value]);
    }
    return out;
  }

  function applyFields(dst, fields) {
    for (const [k, v] of Object.entries(fields)) dst[k] = Array.isArray(v) ? v.map(([o, val]) => new M.BendPoint(o, val)) : v;
  }

  function beatData(b) {
    return { fields: plainFields(b), ticks: b.playbackDuration, notes: b.notes.map(plainFields) };
  }

  // open-string pitches by string number (index 0 = string 1, the lowest), capo included
  function openPitches(staff) {
    const t = staff.tuning;
    return t.map((_, i) => staff.capo + t[t.length - 1 - i]);
  }

  // Between staves with another tuning or string count (guitar to bass, drop D, 7-string), pasted
  // notes keep their pitch: one octave shift for the whole paste (the one that drops fewest notes, then
  // gives the lowest frets), then each note goes on the free string whose fret is closest to the
  // copied fret. Returns null when the tunings match: strings and frets are kept as they are.
  function pitchPlan(part, staff) {
    const src = part.tuning, tgt = openPitches(staff);
    if (src.length === tgt.length && src.every((p, i) => p === tgt[i])) return null;
    const pitches = part.voices.flatMap((v) => v.beats).flatMap((d) => d.notes.map((n) => src[n.string - 1] + n.fret));
    let best = { shift: 0, cost: Infinity };
    for (const shift of [0, -12, 12, -24, 24]) {
      let cost = 0;
      for (const p of pitches) {
        const frets = tgt.map((o) => p + shift - o).filter((f) => f >= 0 && f <= MAX_FRET);
        cost += frets.length ? Math.min(...frets) : 1000;
      }
      if (cost < best.cost) best = { shift, cost };
    }
    return { src, tgt, shift: best.shift, dropped: 0 };
  }

  // [noteData, string, fret] for the notes of one copied beat
  function placeNotes(notes, plan, strings) {
    if (!plan) return notes.filter((nd) => nd.string <= strings).map((nd) => [nd, nd.string, nd.fret]);
    const used = new Set();
    const out = [];
    const byPitch = notes.map((nd) => ({ nd, p: plan.src[nd.string - 1] + nd.fret + plan.shift })).sort((a, b) => b.p - a.p);
    for (const { nd, p } of byPitch) {
      let pick = null;
      plan.tgt.forEach((o, i) => {
        const fret = p - o;
        if (used.has(i + 1) || fret < 0 || fret > MAX_FRET) return;
        const score = Math.abs(fret - nd.fret) * 10 + Math.abs(i + 1 - nd.string);
        if (!pick || score < pick.score) pick = { string: i + 1, fret, score };
      });
      if (!pick) { plan.dropped++; continue; }
      used.add(pick.string);
      out.push([nd, pick.string, pick.fret]);
    }
    return out;
  }

  function makeBeat(data, strings, plan) {
    const b = new M.Beat();
    applyFields(b, data.fields);
    for (const [nd, string, fret] of placeNotes(data.notes, plan, strings)) {
      const n = new M.Note();
      applyFields(n, nd);
      n.string = string;
      n.fret = fret;
      b.addNote(n);
    }
    return b;
  }

  // beats of the range in time order (the selected beat's voice), or just the selected beat
  function rangeBeats() {
    if (!state.sel) return [];
    const r = state.range;
    const staff = state.sel.beat.voice.bar.staff;
    if (!r || r.from === r.to || r.from.voice.bar.staff !== staff || r.to.voice.bar.staff !== staff) return [state.sel.beat];
    const key = (b) => b.voice.bar.index * 1e7 + b.playbackStart;
    const [a, z] = key(r.from) <= key(r.to) ? [r.from, r.to] : [r.to, r.from];
    const vi = state.sel.beat.voice.index;
    const out = [];
    for (let i = a.voice.bar.index; i <= z.voice.bar.index; i++) {
      const v = a.voice.bar.staff.bars[i].voices[vi];
      if (!v) continue;
      for (const b of v.beats) if (key(b) >= key(a) && key(b) <= key(z)) out.push(b);
    }
    return out.length ? out : [state.sel.beat];
  }

  function setRange(from, to) {
    if (from !== to) dropPart(); // a selection takes over from the picked part
    state.range = { from, to };
    try {
      if (from === to) api.clearPlaybackRangeHighlight();
      else { api.highlightPlaybackRange(from, to); api.applyPlaybackRangeFromHighlight(); }
    } catch (e) { /* the highlight is a visual aid only */ }
  }

  // plain arrows move the selection and drop the range
  function collapseRange() {
    if (state.range && state.range.from !== state.range.to) clearRange();
    state.range = { from: state.sel.beat, to: state.sel.beat };
  }

  // Also drops alphaTab's own selection: clearPlaybackRangeHighlight keeps its start/end beats and
  // redraws them after each render, which fails once those beats are gone (new file, paste, delete).
  function clearRange() {
    state.range = null;
    try { api.highlightPlaybackRange(null, null); api.playbackRange = null; } catch (e) { /* visual aid only */ }
    applyPartLoop();
  }

  function endCopyMode() {
    if (!state.copyFrom) return;
    state.copyFrom = null;
    state.copyCut = false;
    state.copyAll = false;
    for (const c of ['copy', 'cut']) document.querySelector(`[data-cmd="${c}"]`).setAttribute('aria-pressed', 'false');
  }

  // Copy and Cut buttons: act on the range; with only one beat selected they first ask for the last
  // beat (tap the button again to take just the selected beat)
  function copyButton(cut) {
    const r = state.range;
    if (state.copyFrom && state.copyCut === cut) {
      const all = state.copyAll;
      endCopyMode();
      if (cut) cutSelection(all); else copySelection(all);
      return;
    }
    const now = r && r.from !== r.to;
    if (!now && !state.sel) return;
    askTracks(cut, (all) => {
      if (now) { endCopyMode(); if (cut) cutSelection(all); else copySelection(all); return; }
      copyMode(cut, all);
    });
  }

  // with more than one track, the Copy and Cut buttons first ask: this track or all tracks
  let scopeNext = null;
  function askTracks(cut, go) {
    if (!state.score || state.score.tracks.length < 2) { go(false); return; }
    scopeNext = go;
    (cut ? cutScope : copyScope).open();
  }
  const pickScope = (k) => { const go = scopeNext; scopeNext = null; if (go) go(k === 'all'); };

  function copyMode(cut, all) {
    if (!state.sel) return;
    const from = state.copyFrom || state.sel.beat;
    endCopyMode();
    state.copyFrom = from;
    state.copyCut = cut;
    state.copyAll = all;
    document.querySelector(`[data-cmd="${cut ? 'cut' : 'copy'}"]`).setAttribute('aria-pressed', 'true');
    setStatus(cut ? 'Tap the last beat to cut, or Cut again for this beat only.' : 'Tap the last beat to copy, or Copy again for this beat only.');
  }

  // Copy and Cut take the shown track, or every track (All tracks in their menu, or Ctrl+Shift). In the
  // other tracks they take the first-voice beats that start inside the time span of the shown track's range.
  function copyTrackIndexes(all) {
    return all ? state.score.tracks.map((t) => t.index) : [state.trackIndex];
  }

  const absStart = (b) => b.voice.bar.masterBar.start + b.playbackStart;

  function collectRange(all) {
    const shown = rangeBeats();
    if (!shown.length) return null;
    const first = shown[0], last = shown[shown.length - 1];
    const t0 = absStart(first), t1 = absStart(last) + last.playbackDuration;
    const a = first.voice.bar.index, z = last.voice.bar.index;
    const selVoice = first.voice.index;
    // every voice of each track: the first voice always, the selected one, and others with notes or rests
    const parts = copyTrackIndexes(all).map((ti) => {
      const isShown = ti === state.trackIndex;
      const staff = isShown ? first.voice.bar.staff : state.score.tracks[ti].staves[0];
      const count = Math.max(1, ...staff.bars.slice(a, z + 1).map((b) => b.voices.length));
      const voices = [];
      for (let k = 0; k < count; k++) {
        let beats = [];
        if (isShown && k === selVoice) beats = shown;
        else {
          for (let i = a; i <= z; i++) {
            const v = staff.bars[i] && staff.bars[i].voices[k];
            if (v) for (const b of v.beats) { const at = absStart(b); if (at >= t0 && at < t1) beats.push(b); }
          }
        }
        if (k === 0 || (isShown && k === selVoice) || beats.some((b) => !b.isEmpty)) voices.push({ index: k, beats });
      }
      return { trackIndex: ti, staff, voices };
    });
    return { t0, a, z, shown, parts };
  }

  const trackName = (t) => t.name || 'Track ' + (t.index + 1);
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  function rangeSummary(r) {
    const bars = r.z > r.a ? ` from ${r.z - r.a + 1} bars` : '';
    // names only for a few tracks, so the message stays short in the beat info line
    const names = r.parts.length <= 3 ? ` (${r.parts.map((p) => trackName(p.staff.track)).join(', ')})` : '';
    const tracks = r.parts.length > 1 ? ` in ${r.parts.length} tracks${names}` : '';
    const voices = Math.max(...r.parts.map((p) => p.voices.length));
    return `${plural(r.shown.length, 'beat')}${bars}${tracks}${voices > 1 ? `, ${voices} voices` : ''}`;
  }

  // Cut: copy, then take the beats out of their bars; bars left short are completed with rests
  function cutSelection(all) {
    if (!state.sel || !isStringed(currentStaff()) || busy()) return;
    const r = copySelection(all, true);
    if (!r) return;
    exec(opCutBeats(r.parts.flatMap((p) => p.voices.flatMap((v) => v.beats)), r.shown));
    setStatus(`Cut ${rangeSummary(r)}. Select where it goes, then Paste.`);
  }

  function opCutBeats(beats, shown) {
    const gone = new Set(beats);
    const string = state.sel.string;
    let next = shown[shown.length - 1].nextBeat;
    while (next && gone.has(next)) next = next.nextBeat;
    const voices = [...new Set(beats.map((b) => b.voice))];
    return structuralOp(() => {
      for (const v of voices) {
        v.beats = v.beats.filter((b) => !gone.has(b));
        // a voice left without beats gets rests (an empty voice 2+ gets invisible ones)
        if (!v.beats.length) v.beats = restsBetween(0, v.bar.masterBar.calculateDuration(false), v.index > 0);
        fillNow(v.bar);
      }
      const beat = next && next.voice.beats.includes(next) ? next : shown[0].voice.beats[0] || voices[0].beats[0];
      return { beat, string };
    });
  }

  // The clipboard: per track the beats as plain data with their time from the start of the range
  // (rel) and their bar within it (k), plus the time signature of every bar of the range.
  function copySelection(all, quiet) {
    if (busy()) return null;
    const r = collectRange(all);
    if (!r) return null;
    const bars = [];
    for (let i = r.a; i <= r.z; i++) {
      const mb = state.score.masterBars[i];
      bars.push({ num: mb.timeSignatureNumerator, den: mb.timeSignatureDenominator, rel: Math.max(0, mb.start - r.t0) });
    }
    state.clip = {
      bars,
      anchor: state.trackIndex,
      parts: r.parts.map((p) => ({
        trackIndex: p.trackIndex,
        trackName: trackName(p.staff.track),
        tuning: openPitches(p.staff),
        stringed: isStringed(p.staff),
        voices: p.voices.map((v) => ({
          index: v.index,
          beats: v.beats.map((b) => ({ ...beatData(b), rel: absStart(b) - r.t0, k: b.voice.bar.index - r.a })),
        })),
      })),
    };
    $('btnPaste').disabled = false;
    if (!quiet) setStatus(`Copied ${rangeSummary(r)}. Select where it goes, then Paste.`);
    return r;
  }

  // Structural edits (paste) record the bar and beat lists before and after, so undo and redo just
  // swap the lists back in. Pasted beats are new objects; existing beats are never changed.
  function allStaves() {
    return state.score.tracks.flatMap((t) => t.staves);
  }

  function snapshot() {
    const bars = [], voices = [];
    for (const st of allStaves()) {
      for (const bar of st.bars) {
        bars.push([bar, bar.voices.slice()]);
        for (const v of bar.voices) voices.push([v, v.beats.slice()]);
      }
    }
    return { mbs: state.score.masterBars.slice(), staves: allStaves().map((st) => [st, st.bars.slice()]), bars, voices };
  }

  function restore(snap) {
    state.score.masterBars = snap.mbs.slice();
    for (const [st, bars] of snap.staves) st.bars = bars.slice();
    for (const [bar, voices] of snap.bars) bar.voices = voices.slice();
    for (const [v, beats] of snap.voices) v.beats = beats.slice();
    relinkScore();
  }

  // indexes and previous/next links of master bars, bars and beats after bars were inserted
  function relinkScore() {
    const score = state.score;
    score.masterBars.forEach((mb, i, a) => {
      mb.score = score;
      mb.index = i;
      mb.previousMasterBar = a[i - 1] || null;
      mb.nextMasterBar = a[i + 1] || null;
    });
    score.rebuildRepeatGroups();
    for (const st of allStaves()) {
      st.bars.forEach((bar, i, a) => {
        bar.staff = st;
        bar.index = i;
        bar.previousBar = a[i - 1] || null;
        bar.nextBar = a[i + 1] || null;
        bar.voices.forEach((v, k) => { v.bar = bar; v.index = k; });
      });
    }
    for (const st of allStaves()) for (const bar of st.bars) bar.voices.forEach(relinkVoice);
  }

  function structuralOp(mutate) {
    const before = snapshot();
    const selectUndo = state.sel ? { beat: state.sel.beat, string: state.sel.string } : null;
    const select = mutate();
    relinkScore();
    const after = snapshot();
    restore(before);
    if (!select) return null;
    return { do() { restore(after); }, undo() { restore(before); }, selectAfter: select, selectUndo };
  }

  // rests that fill [from, to) ticks, each the largest that fits and starts on a multiple of its length
  function restsBetween(from, to, empty) {
    const out = [];
    let pos = from;
    while (to - pos >= 60) {
      const left = to - pos;
      const t = REST_TICKS.find((d) => d <= left && pos % d === 0) || REST_TICKS.find((d) => d <= left);
      const b = new M.Beat();
      b.duration = TICKS_TO_DURATION[t];
      if (empty) b.isEmpty = true; // a gap in voice 2+: nothing drawn
      out.push(b);
      pos += t;
    }
    return out;
  }

  function fillNow(bar) {
    relinkScore();
    const f = opFillBar(bar);
    if (f) f.do();
  }

  // new master bars (with a bar in every staff, rests in each voice) at the given index
  function insertBars(index, sigs) {
    const score = state.score;
    sigs.forEach(([num, den], i) => {
      const at = index + i;
      const mb = new M.MasterBar();
      mb.timeSignatureNumerator = num;
      mb.timeSignatureDenominator = den;
      score.masterBars.splice(at, 0, mb);
      for (const st of allStaves()) {
        const ref = st.bars[Math.min(at, st.bars.length) - 1] || st.bars[0];
        const bar = new M.Bar();
        if (ref) { bar.clef = ref.clef; bar.keySignature = ref.keySignature; bar.keySignatureType = ref.keySignatureType; }
        const voices = Math.max(ref ? ref.voices.length : 1, 1);
        for (let k = 0; k < voices; k++) {
          const v = new M.Voice();
          bar.addVoice(v);
          for (let q = 0; q < num; q++) {
            const b = new M.Beat();
            b.duration = den;
            if (k > 0) b.isEmpty = true;
            v.addBeat(b);
          }
        }
        st.bars.splice(at, 0, bar);
      }
    });
    relinkScore();
  }

  const restTicks = (b) => 3840 / b.duration;

  // pasted beats with rests in the gaps, so every track keeps its timing from the start of the range
  function withGaps(made, from, empty) {
    const out = [];
    let pos = from;
    for (const m of made) {
      if (m.rel > pos) for (const r of restsBetween(pos, m.rel, empty)) out.push({ beat: r, ticks: restTicks(r) });
      out.push(m);
      pos = Math.max(pos, m.rel + m.ticks);
    }
    return out;
  }

  // Copied tracks go into the tracks at the same distance from the shown track as at copy time (a
  // single copied track goes into the shown track); fretted and other tracks only into their kind.
  function pasteTargets(clip) {
    const offset = state.trackIndex - clip.anchor;
    return clip.parts.map((part) => {
      const track = state.score.tracks[part.trackIndex + offset];
      const staff = track && track.staves[0];
      return { part, staff: staff && isStringed(staff) === part.stringed ? staff : null };
    });
  }

  function opPaste(mode, replace) {
    const clip = state.clip;
    if (!clip || !state.sel) return null;
    const cursor = replace ? replace[0] : state.sel.beat;
    const barIndex = cursor.voice.bar.index;
    const string = state.sel.string;
    const targets = pasteTargets(clip).filter((t) => t.staff);
    state.pasteReport = { targets, skipped: clip.parts.length - targets.length, plans: [] };
    if (!targets.length) return null;

    return structuralOp(() => {
      let first = null;
      // one job per voice of each pasted track; voice k goes into voice k
      const jobs = targets.flatMap(({ part, staff }) => {
        const plan = pitchPlan(part, staff);
        if (plan) state.pasteReport.plans.push(plan);
        const strings = staff.tuning.length || 6;
        return part.voices.map((pv) => {
          const atCursor = staff === cursor.voice.bar.staff && pv.index === cursor.voice.index;
          const made = pv.beats.map((d) => ({ beat: makeBeat(d, strings, plan), ticks: d.ticks, rel: d.rel, k: d.k }));
          if ((atCursor || !first) && made.length) first = made[0].beat;
          return { staff, atCursor, made, vi: pv.index };
        });
      });
      // the job's voice in a bar; a missing voice is added, with invisible rests, to every bar of the
      // staff, because alphaTab links each voice to the same voice of the next bar
      const voiceOf = (job, bar) => {
        if (!bar.voices[job.vi]) {
          for (const b of job.staff.bars) {
            while (b.voices.length <= job.vi) {
              const v = new M.Voice();
              b.addVoice(v);
              v.beats = restsBetween(0, b.masterBar.calculateDuration(false), true);
            }
          }
          relinkScore();
          state.score.finish(api.settings);
        }
        return bar.voices[job.vi];
      };

      if (mode === 'insert') {
        // before the selected beat (other tracks: before their first beat at that time), in its bar.
        // With beats selected the copy takes their place: the selected beats in the shown track, and
        // in the other pasted tracks the beats in the same stretch of time.
        const last = replace && replace[replace.length - 1];
        const span = replace && { t0: absStart(cursor), t1: absStart(last) + last.playbackDuration, a: barIndex, z: last.voice.bar.index, beats: new Set(replace) };
        for (const job of jobs) {
          const v = voiceOf(job, job.staff.bars[barIndex]);
          let at = job.atCursor ? v.beats.indexOf(cursor) : v.beats.findIndex((b) => b.playbackStart >= cursor.playbackStart);
          if (at < 0) at = v.beats.length;
          const made = withGaps(job.made, 0, job.vi > 0).map((m) => m.beat);
          if (!span) { v.beats.splice(at, 0, ...made); continue; }
          const gone = (b) => (job.atCursor ? span.beats.has(b) : absStart(b) >= span.t0 && absStart(b) < span.t1);
          const bars = job.staff.bars.slice(span.a, span.z + 1);
          for (const bar of bars) {
            const bv = bar.voices[job.vi];
            if (!bv) continue;
            bv.beats = bar.index === barIndex
              ? [...bv.beats.slice(0, at).filter((b) => !gone(b)), ...made, ...bv.beats.slice(at).filter((b) => !gone(b))]
              : bv.beats.filter((b) => !gone(b));
          }
          for (const bar of bars) {
            const bv = bar.voices[job.vi];
            if (!bv) continue;
            if (!bv.beats.length) bv.beats = restsBetween(0, bar.masterBar.calculateDuration(false), job.vi > 0);
            fillNow(bar);
          }
        }
        return first && { beat: first, string };
      }

      if (mode === 'bars') {
        // one new bar per copied bar, after the selected beat's bar, completed with rests
        const at = barIndex + 1;
        insertBars(at, clip.bars.map((b) => [b.num, b.den]));
        for (const job of jobs) {
          clip.bars.forEach((cb, k) => {
            const inBar = job.made.filter((m) => m.k === k).map((m) => ({ ...m, rel: m.rel - cb.rel }));
            if (!inBar.length) return;
            const bar = job.staff.bars[at + k];
            voiceOf(job, bar).beats = withGaps(inBar, 0, job.vi > 0).map((m) => m.beat);
            fillNow(bar);
          });
        }
        return first && { beat: first, string };
      }

      // overwrite: from the selected beat's time on, the pasted beats replace what is there, bar by
      // bar; a beat that does not fit the rest of a bar starts the next one (added at the end if needed)
      for (const job of jobs) {
        const queue = withGaps(job.made, 0, job.vi > 0);
        let bar = job.staff.bars[barIndex];
        let pos = cursor.playbackStart;
        while (queue.length) {
          const cap = bar.masterBar.calculateDuration(false);
          const placed = [];
          let end = pos;
          while (queue.length && (end + queue[0].ticks <= cap || (!placed.length && pos === 0))) {
            const m = queue.shift();
            placed.push(m.beat);
            end += m.ticks;
          }
          const v = voiceOf(job, bar);
          const before = v.beats.filter((b) => b.playbackStart < pos);
          if (queue.length) {
            v.beats = [...before, ...placed];
            fillNow(bar);
            if (!bar.nextBar) insertBars(bar.index + 1, [[bar.masterBar.timeSignatureNumerator, bar.masterBar.timeSignatureDenominator]]);
            bar = bar.nextBar;
            pos = 0;
          } else {
            const after = v.beats.filter((b) => b.playbackStart >= end);
            const covered = v.beats.filter((b) => b.playbackStart >= pos && b.playbackStart < end);
            const coveredEnd = covered.reduce((x, b) => Math.max(x, b.playbackStart + b.playbackDuration), end);
            const gapEnd = after.length ? after[0].playbackStart : Math.min(coveredEnd, cap);
            v.beats = [...before, ...placed, ...restsBetween(end, gapEnd, job.vi > 0), ...after];
            fillNow(bar);
          }
        }
      }
      return first && { beat: first, string };
    });
  }

  function paste(mode) {
    const clip = state.clip;
    if (!clip) { setStatus('Nothing copied yet: select beats, then Copy.'); return; }
    if (!state.sel || !isStringed(currentStaff())) return;
    // Insert here with several beats selected replaces them
    const replace = mode === 'insert' && state.range && state.range.from !== state.range.to ? rangeBeats() : null;
    clearRange();
    exec(opPaste(mode, replace));
    const rep = state.pasteReport;
    if (!rep.targets.length) { setStatus('The copied tracks have no matching track here.'); return; }
    const count = rep.targets.reduce((n, t) => n + t.part.voices[0].beats.length, 0);
    const names = rep.targets.map((t) => trackName(t.staff.track));
    const one = rep.targets.length === 1 && clip.parts.length === 1;
    const msg = [one
      ? `Pasted ${plural(count, 'beat')}${clip.parts[0].trackIndex !== state.trackIndex ? ` from ${clip.parts[0].trackName}` : ''}.`
      : `Pasted ${plural(count, 'beat')} into ${plural(names.length, 'track')} (${names.join(', ')}).`];
    if (replace) msg.push(`Replaced ${plural(replace.length, 'selected beat')}.`);
    if (rep.skipped) msg.push(`${plural(rep.skipped, 'copied track')} had no matching track here.`);
    const plan = rep.plans[0];
    if (plan) {
      const oct = { '-24': ', two octaves down', '-12': ', an octave down', '12': ', an octave up', '24': ', two octaves up' }[plan.shift] || '';
      msg.push(`Other tuning: notes moved to the strings and frets with the same pitch${rep.plans.length === 1 ? oct : ''}.`);
      const dropped = rep.plans.reduce((n, p) => n + p.dropped, 0);
      if (dropped) msg.push(`${plural(dropped, 'note')} could not be played here and ${dropped === 1 ? 'was' : 'were'} left out.`);
    }
    setStatus(msg.join(' '));
  }

  // Popup menu above (or below) its button: arrows move, Esc closes, letter keys pick, a press outside closes
  function popupMenu(menu, button, keys, pick) {
    const close = () => {
      if (menu.hidden) return;
      menu.hidden = true;
      button.setAttribute('aria-expanded', 'false');
    };
    const open = () => {
      const b = button.getBoundingClientRect();
      menu.hidden = false;
      const m = menu.getBoundingClientRect();
      menu.style.left = Math.max(4, Math.min(b.left, innerWidth - m.width - 4)) + 'px';
      // above the button, else below it, else as low as it fits (it is never taller than the screen)
      const top = b.top - m.height - 6 > 4 ? b.top - m.height - 6 : b.bottom + 6 + m.height < innerHeight - 4 ? b.bottom + 6 : Math.max(4, innerHeight - m.height - 4);
      menu.style.top = top + 'px';
      button.setAttribute('aria-expanded', 'true');
      (menu.querySelector('[aria-checked="true"]') || menu.querySelector('button')).focus();
    };
    // pick returns true to keep the menu open (e.g. the bend amount)
    const choose = (k) => { if (pick(k) !== true) close(); };
    menu.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => choose(b.dataset.pick)));
    menu.addEventListener('keydown', (e) => {
      const items = [...menu.querySelectorAll('button')];
      const i = items.indexOf(document.activeElement);
      const k = keys[e.key.toLowerCase()];
      if (e.key === 'Escape') { close(); button.focus(); }
      else if (e.key === 'ArrowDown') items[(i + 1) % items.length].focus();
      else if (e.key === 'ArrowUp') items[(i - 1 + items.length) % items.length].focus();
      else if (k) choose(k);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    document.addEventListener('pointerdown', (e) => {
      if (!menu.hidden && !menu.contains(e.target) && !button.contains(e.target)) close();
    });
    return { open, close };
  }

  $('pasteMenu').querySelectorAll('[data-paste]').forEach((b) => { b.dataset.pick = b.dataset.paste; });
  const pasteMenu = popupMenu($('pasteMenu'), $('btnPaste'), { i: 'insert', b: 'bars', o: 'overwrite' }, (mode) => paste(mode));
  const copyScope = popupMenu($('copyMenu'), document.querySelector('[data-cmd="copy"]'), { t: 'one', a: 'all' }, pickScope);
  const cutScope = popupMenu($('cutMenu'), document.querySelector('[data-cmd="cut"]'), { t: 'one', a: 'all' }, pickScope);
  const partMenu = popupMenu($('partMenu'), $('btnPart'), { i: 'Intro', v: 'Verse', c: 'Chorus', b: 'Bridge', s: 'Solo', o: 'Outro', n: 'custom', r: 'remove' }, setPart);
  function openPasteMenu() {
    if (!state.clip) { setStatus('Nothing copied yet: select beats, then Copy.'); return; }
    if (busy()) return;
    const many = state.range && state.range.from !== state.range.to;
    $('pasteMenu').querySelector('[data-paste="insert"] span').textContent = many ? 'In place of the selected beats (I)' : 'Before the selected beat, in its bar (I)';
    pasteMenu.open();
  }

  // ---------- bends, slides, hammer-ons ----------
  // Bend points are (offset 0-60, value in quarter tones; v = 2 half, 4 full) and the bend type is set
  // directly, so alphaTab does not reclassify the points in Note.finish (it only does that for Custom).
  const BENDS = {
    bend: { type: 'Bend', points: (v) => [[0, 0], [60, v]], name: 'bend' },
    release: { type: 'BendRelease', points: (v) => [[0, 0], [20, v], [40, v], [60, 0]], name: 'bend and release' },
    prebend: { type: 'Prebend', points: (v) => [[0, v], [60, v]], name: 'pre-bend' },
    prerelease: { type: 'PrebendRelease', points: (v) => [[0, v], [60, 0]], name: 'pre-bend and release' },
  };
  state.bendAmount = 4;

  // { shape, amount } for a bend made here, { shape: 'other' } for one from a file, null for none
  function bendKind(note) {
    if (!note || !note.hasBend) return null;
    const pts = note.bendPoints.map((p) => p.offset + ':' + p.value).join(' ');
    for (const [shape, b] of Object.entries(BENDS)) {
      for (const amount of [2, 4]) {
        if (M.BendType[b.type] === note.bendType && b.points(amount).map((p) => p.join(':')).join(' ') === pts) return { shape, amount };
      }
    }
    return { shape: 'other' };
  }

  function bendName(note) {
    const k = bendKind(note);
    if (!k) return '';
    return BENDS[k.shape] ? (k.amount === 2 ? 'half ' : 'full ') + BENDS[k.shape].name : 'bend';
  }

  function setBend(note, type, style, points) {
    note.bendPoints = null;
    note.maxBendPoint = null;
    note.bendType = M.BendType.None;
    note.bendStyle = style;
    if (!points) return;
    for (const [o, v] of points) note.addBendPoint(new M.BendPoint(o, v));
    note.bendType = type;
  }

  function opBend(note, shape, amount) {
    const old = [note.bendType, note.bendStyle, note.bendPoints && note.bendPoints.map((p) => [p.offset, p.value])];
    const b = BENDS[shape];
    if (!b && !note.hasBend) return null;
    return {
      do() { setBend(note, b ? M.BendType[b.type] : M.BendType.None, M.BendStyle.Default, b ? b.points(amount) : null); },
      undo() { setBend(note, old[0], old[1], old[2]); },
    };
  }

  // the note a bend, slide or hammer-on applies to (same rule as Remove note)
  function effectNote(what) {
    if (!state.sel || !isStringed(currentStaff())) return null;
    const n = noteToRemove(state.sel.beat, state.sel.string);
    if (!n) setStatus(`Select a note to ${what}.`);
    else state.sel.string = n.string;
    return n;
  }

  function markBendMenu(note) {
    const k = bendKind(note);
    $('bendMenu').querySelectorAll('[data-bend]').forEach((b) => {
      const v = b.dataset.bend;
      const on = v.startsWith('amt') ? Number(v.slice(3)) === state.bendAmount : v === (k ? k.shape : 'none');
      b.setAttribute('aria-checked', String(on));
    });
  }

  const bendMenu = popupMenu($('bendMenu'), $('btnBend'),
    { h: 'amt2', f: 'amt4', b: 'bend', r: 'release', p: 'prebend', l: 'prerelease', n: 'none' }, (pick) => {
      const n = effectNote('bend');
      if (!n) return;
      if (pick.startsWith('amt')) {
        // the amount goes with every bend shape; a bend already on the note takes the new amount
        state.bendAmount = Number(pick.slice(3));
        const k = bendKind(n);
        if (k && BENDS[k.shape] && k.amount !== state.bendAmount) { exec(opBend(n, k.shape, state.bendAmount)); previewNote(); }
        markBendMenu(n);
        return true;
      }
      exec(opBend(n, pick, state.bendAmount));
      previewNote();
    });
  $('bendMenu').querySelectorAll('[data-bend]').forEach((b) => { b.dataset.pick = b.dataset.bend; b.setAttribute('role', 'menuitemradio'); });
  function openBendMenu() {
    if (busy()) return;
    const n = effectNote('bend');
    if (!n) return;
    const k = bendKind(n);
    if (k && k.amount) state.bendAmount = k.amount;
    markBendMenu(n);
    bendMenu.open();
  }

  // Slide and hammer-on links (slideTarget, hammerPullDestination, effect slur) are derived in
  // Note.finish but never cleared there, so they are cleared before each change and finish rebuilds them.
  function clearLinks(note) {
    if (note.hammerPullDestination) note.hammerPullDestination.hammerPullOrigin = null;
    if (note.slideTarget) note.slideTarget.slideOrigin = null;
    if (note.effectSlurDestination) note.effectSlurDestination.effectSlurOrigin = null;
    note.hammerPullDestination = null;
    note.slideTarget = null;
    note.effectSlurDestination = null;
    note.effectSlur = null;
    note.hasEffectSlur = false;
    note.isEffectSlurOrigin = false;
  }

  function opNoteFlags(note, fields) {
    const old = {};
    for (const k of Object.keys(fields)) old[k] = note[k];
    if (Object.keys(fields).every((k) => fields[k] === old[k])) return null;
    return {
      do() { clearLinks(note); Object.assign(note, fields); },
      undo() { clearLinks(note); Object.assign(note, old); },
    };
  }

  const SLIDES = {
    legato: { slideOutType: 'Legato', name: 'slide' },
    shift: { slideOutType: 'Shift', name: 'shift slide' },
    inbelow: { slideInType: 'IntoFromBelow', name: 'slide in from below' },
    inabove: { slideInType: 'IntoFromAbove', name: 'slide in from above' },
    outdown: { slideOutType: 'OutDown', name: 'slide out down' },
    outup: { slideOutType: 'OutUp', name: 'slide out up' },
  };

  function slideKinds(note) {
    if (!note) return [];
    return Object.keys(SLIDES).filter((k) => {
      const d = SLIDES[k];
      return d.slideOutType ? note.slideOutType === M.SlideOutType[d.slideOutType] : note.slideInType === M.SlideInType[d.slideInType];
    });
  }

  const slideMenu = popupMenu($('slideMenu'), $('btnSlide'),
    { s: 'legato', t: 'shift', b: 'inbelow', a: 'inabove', d: 'outdown', u: 'outup', n: 'none' }, (pick) => {
      const n = effectNote('slide');
      if (!n) return;
      const d = SLIDES[pick];
      if (d && (pick === 'legato' || pick === 'shift') && !hasSlideTarget(n)) { setStatus('A slide to the next note needs a next note on the same string.'); return; }
      // slide in and slide out are separate, so a note can have one of each
      const fields = !d ? { slideInType: M.SlideInType.None, slideOutType: M.SlideOutType.None }
        : d.slideOutType ? { slideOutType: M.SlideOutType[d.slideOutType] } : { slideInType: M.SlideInType[d.slideInType] };
      exec(opNoteFlags(n, fields));
    });
  $('slideMenu').querySelectorAll('[data-slide]').forEach((b) => { b.dataset.pick = b.dataset.slide; b.setAttribute('role', 'menuitemradio'); });
  function openSlideMenu() {
    if (busy()) return;
    const n = effectNote('slide');
    if (!n) return;
    const kinds = slideKinds(n);
    $('slideMenu').querySelectorAll('[data-slide]').forEach((b) => b.setAttribute('aria-checked', String(kinds.includes(b.dataset.slide) || (b.dataset.slide === 'none' && !kinds.length))));
    slideMenu.open();
  }

  // alphaTab's own lookups (past rests, a few bars ahead); finish drops the effect when they find nothing
  const hasHammerTarget = (note) => !!M.Note.findHammerPullDestination(note);
  const hasSlideTarget = (note) => !!M.Note.nextNoteOnSameLine(note);

  function toggleHammer() {
    const n = effectNote('hammer on or pull off');
    if (!n) return;
    const on = !n.isHammerPullOrigin;
    if (on && !hasHammerTarget(n)) { setStatus('A hammer-on or pull-off needs a next note on the same string.'); return; }
    exec(opNoteFlags(n, { isHammerPullOrigin: on }));
  }

  function command(cmd) {
    if (!state.score) return;
    if (busy()) return;
    if (cmd === 'copy') return copyButton(false);
    if (cmd === 'cut') return copyButton(true);
    endCopyMode();
    if (cmd === 'paste') return $('pasteMenu').hidden ? openPasteMenu() : pasteMenu.close();
    if (cmd === 'bend') return $('bendMenu').hidden ? openBendMenu() : bendMenu.close();
    if (cmd === 'slide') return $('slideMenu').hidden ? openSlideMenu() : slideMenu.close();
    if (cmd === 'hammer') return toggleHammer();
    if (cmd === 'record') return recordCommand();
    if (cmd === 'undo') return undo();
    if (cmd === 'redo') return redo();
    if (cmd === 'tempo') return editTempo();
    if (cmd === 'addbar') { exec(opAddBar()); setStatus(`Added bar ${state.score.masterBars.length} at the end.`); return; }
    if (!state.sel) return;
    const beat = state.sel.beat;
    if (cmd === 'part') return $('partMenu').hidden ? openPartMenu() : partMenu.close();
    if (cmd === 'delnote') removeSelectedNote();
    else if (cmd === 'dur+') exec(opDuration(beat, true));
    else if (cmd === 'dur-') exec(opDuration(beat, false));
    else if (cmd === 'triplet') exec(opTriplet(beat));
    else if (cmd === 'insert') exec(opInsertBeat(beat));
    else if (cmd === 'delbeat') {
      const many = selectedBeats();
      if (many) { exec(opCutBeats(many, many)); setStatus(`Deleted ${plural(many.length, 'beat')}.`); return; }
      clearRange();
      exec(opDeleteBeat(beat));
    }
  }

  // The tempo change in force at a bar: the last one at or before it, or null when the song has none.
  function tempoMark(index) {
    for (let j = index; j >= 0; j--) {
      const list = state.score.masterBars[j].tempoAutomations;
      if (list.length) return { bar: j, mark: list[list.length - 1] };
    }
    return null;
  }

  // Changes the tempo of the section holding the selected bar: the whole song when it has one tempo.
  function editTempo() {
    const index = state.sel ? state.sel.beat.voice.bar.index : 0;
    const found = tempoMark(index);
    const old = found ? found.mark.value : state.score.tempo;
    const from = found ? found.bar + 1 : 1;
    const answer = window.prompt(`Tempo in BPM (40 to 240), from bar ${from}:`, String(Math.round(old)));
    if (answer === null) return;
    const bpm = Math.round(Number(answer));
    if (!(bpm >= 40 && bpm <= 240)) { setStatus('Use a tempo from 40 to 240 BPM.'); return; }
    if (bpm === old) return;
    if (found) {
      exec({ fill: false, do() { found.mark.value = bpm; }, undo() { found.mark.value = old; } });
    } else {
      const list = state.score.masterBars[0].tempoAutomations;
      const mark = M.Automation.buildTempoAutomation(false, 0, bpm, 2); // 2: quarter notes
      exec({ fill: false, do() { list.push(mark); }, undo() { list.splice(list.indexOf(mark), 1); } });
    }
    setStatus(`Tempo ${bpm} BPM from bar ${from}.`);
  }

  document.querySelectorAll('[data-cmd]').forEach((b) => {
    b.addEventListener('click', () => command(b.dataset.cmd));
  });

  $('editToggle').onclick = () => { if (state.editing) saveToLibrary(); else setEditing(true); };
  $('btnBack').onclick = () => { if (state.editing) cancelEdit(); else goHome(); };

  // Cancel: undo every change since editing started or the last save, then leave edit mode.
  function cancelEdit() {
    const mark = state.editMark || { n: state.undo.length, dirty: state.dirty };
    const n = state.undo.length - Math.max(0, mark.n);
    if (n > 0) {
      if (busy()) return;
      if (!window.confirm('Discard the changes you made since you started editing or last saved?')) return;
      const undone = [];
      for (let i = 0; i < n; i++) { const op = state.undo.pop(); op.undo(); undone.push(op); }
      state.redo.push(...undone); // Redo brings them back, earliest first
      afterEdit();
      // still unsaved: never-saved new songs, or older changes that fell off the undo list
      setDirty(mark.n < 0 || mark.dirty || !!(state.lib && !state.lib.id));
    }
    setEditing(false);
  }

  // Back: close the file and show the start screen (asks first when there are unsaved changes).
  function goHome() {
    const untouched = state.lib && !state.lib.id && !state.lib.restored && !state.undo.length && !state.redo.length; // an untouched new song
    if (state.dirty && !untouched && !window.confirm('You have unsaved changes. Discard them?')) return;
    api.stop();
    if (state.editing) setEditing(false);
    toggleDrawer('mixer', false);
    state.part = null;
    clearRange();
    state.score = null;
    state.lib = null;
    state.sel = null;
    state.undo = [];
    state.redo = [];
    setDirty(false);
    setStatus('');
    $('songTitle').textContent = 'Guitar Tab Editor';
    $('songArtist').textContent = '';
    $('empty').hidden = false;
    document.body.classList.add('no-score');
    renderRecent();
    renderDraft();
  }
  $('btnHelp').onclick = () => $('helpDialog').showModal();

  // "More" menu (narrow screens): each item presses the button it stands for
  const moreMenu = $('moreMenu');
  function setMenu(open) {
    moreMenu.hidden = !open;
    $('btnMore').setAttribute('aria-expanded', String(open));
    if (open) { const first = moreMenu.querySelector('button:not([hidden])'); if (first) first.focus(); }
  }
  $('btnMore').onclick = (e) => { e.stopPropagation(); setMenu(moreMenu.hidden); };
  moreMenu.querySelectorAll('[data-menu]').forEach((item) => {
    item.addEventListener('click', () => { setMenu(false); $(item.dataset.menu).click(); });
  });
  document.addEventListener('click', (e) => { if (!moreMenu.hidden && !e.target.closest('.more')) setMenu(false); });
  moreMenu.addEventListener('keydown', (e) => {
    const items = [...moreMenu.querySelectorAll('button')].filter((b) => b.offsetParent);
    const i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { setMenu(false); $('btnMore').focus(); e.stopPropagation(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
  });

  // ---------- selection drawing ----------

  // After an edit the score stays where it was; when the edit moved the selection (e.g. Paste as new
  // bars), it then scrolls only if the selected beat is out of view.
  let keepScroll = null;
  api.postRenderFinished.on(() => {
    const keep = state.editing && keepScroll;
    if (keep) viewport.scrollTop = keep.top;
    keepScroll = null;
    drawSelection(!!(keep && keep.toSel));
  });

  // Follow scrolls to the playback cursor, and every edit reloads the midi, which puts the cursor on
  // bar 1 for a moment: on phones the score then ended up at the top. While editing and not playing,
  // alphaTab's scrolling is switched off; it comes back when playback starts or editing ends.
  const NO_SCROLL = { forceScrollTo() {}, onBeatCursorUpdating() {}, [Symbol.dispose]() {} };
  function quietScroll() {
    api.customScrollHandler = state.editing && !state.playing ? NO_SCROLL : undefined;
  }

  function drawSelection(scroll) {
    const box = $('selBox');
    const badge = $('barBadge');
    if (!state.editing || !state.sel || !api.boundsLookup) { box.hidden = true; badge.hidden = true; return; }
    const bb = api.boundsLookup.findBeat(state.sel.beat);
    if (!bb) { box.hidden = true; badge.hidden = true; return; }
    placeBarBadge(badge, bb.barBounds, state.sel.beat.voice.bar);
    const r = bb.realBounds;
    const v = bb.visualBounds;
    const bar = bb.barBounds.visualBounds;
    box.hidden = false;
    box.style.left = r.x + 'px';
    box.style.width = Math.max(r.w, v.w, 12) + 'px';
    box.style.top = bar.y + 'px';
    box.style.height = bar.h + 'px';

    let noteBox = box.firstElementChild;
    if (!noteBox) { noteBox = document.createElement('div'); noteBox.className = 'sel-note'; box.appendChild(noteBox); }
    const note = noteOn(state.sel.beat, state.sel.string);
    const nb = note && bb.notes ? bb.notes.filter((x) => x.note === note).pop() : null;
    if (nb) {
      const h = nb.noteHeadBounds;
      noteBox.hidden = false;
      noteBox.style.left = (h.x - r.x - 3) + 'px';
      noteBox.style.top = (h.y - bar.y - 3) + 'px';
      noteBox.style.width = (h.w + 6) + 'px';
      noteBox.style.height = (h.h + 6) + 'px';
    } else {
      noteBox.hidden = true;
    }
    if (scroll) {
      const top = bar.y - viewport.scrollTop;
      if (top < 0 || top + bar.h > viewport.clientHeight) viewport.scrollTo({ top: bar.y - 40, behavior: 'smooth' });
    }
  }

  function updateEditInfo() {
    if (state.score) {
      const found = tempoMark(state.sel && state.sel.beat.voice ? state.sel.beat.voice.bar.index : 0);
      $('btnTempo').textContent = '♩ ' + Math.round(found ? found.mark.value : state.score.tempo);
    }
    const info = $('editInfo');
    if (statusSel && (!state.sel || state.sel.beat !== statusSel.beat || state.sel.string !== statusSel.string)) showEditStatus(false);
    if (!state.sel) { info.textContent = 'Click a note or beat in the tab'; $('btnHammer').setAttribute('aria-pressed', 'false'); return; }
    const { beat, string } = state.sel;
    const staff = beat.voice.bar.staff;
    const n = staff.tuning.length;
    const note = noteOn(beat, string);
    const bar = beat.voice.bar;
    $('btnHammer').setAttribute('aria-pressed', String(!!(note && note.isHammerPullOrigin)));
    const parts = ['Bar ' + (bar.index + 1), 'beat ' + (beat.index + 1), '1/' + beat.duration + (beat.hasTuplet ? (beat.tupletNumerator === 3 && beat.tupletDenominator === 2 ? ' triplet' : ' ' + beat.tupletNumerator + ':' + beat.tupletDenominator) : '')];
    if (n) {
      const label = n - string + 1;
      const fx = note ? [bendName(note), ...slideKinds(note).map((k) => SLIDES[k].name), note.isHammerPullOrigin ? (note.hammerPullDestination && note.hammerPullDestination.fret < note.fret ? 'pull-off' : 'hammer-on') : ''].filter(Boolean) : [];
      parts.push('string ' + label + (note ? ', fret ' + note.fret + ' (' + window.Fretboard.noteName(note.realValue) + ')' + fx.map((x) => ', ' + x).join('') : ', empty'));
    }
    const fill = barFill(bar);
    if (fill) parts.push(fill);
    info.textContent = parts.join(' · ');
  }

  // Length of a bar's first voice in beats of its time signature (quarters in 4/4, eighths in 6/8)
  function barLength(bar) {
    const mb = bar.masterBar;
    const unit = (TICKS_PER_QUARTER * 4) / mb.timeSignatureDenominator;
    const ticks = bar.voices[0].beats.reduce((sum, b) => sum + b.playbackDuration, 0);
    const actual = Math.round((ticks / unit) * 64) / 64;
    const expected = mb.timeSignatureNumerator;
    return { actual, expected, state: actual === expected ? 'full' : actual < expected ? 'short' : 'over' };
  }

  // 3.5 -> "3½", 0.25 -> "¼", 3.125 -> "3 1/8"
  function fmtBeats(x) {
    const whole = Math.floor(x + 1e-9);
    const frac = Math.round((x - whole) * 64);
    if (!frac) return String(whole);
    const sym = { 32: '½', 16: '¼', 48: '¾' }[frac];
    if (sym) return (whole || '') + sym;
    let n = frac, d = 64;
    while (n % 2 === 0) { n /= 2; d /= 2; }
    return (whole ? whole + ' ' : '') + n + '/' + d;
  }

  function barFill(bar) {
    const { actual, expected } = barLength(bar);
    const diff = Math.abs(actual - expected);
    if (!diff) return '';
    const n = fmtBeats(diff);
    const unit = diff > 1 ? 'beats' : 'beat';
    return actual > expected ? 'bar is ' + n + ' ' + unit + ' too long (red)' : 'bar needs ' + n + ' more ' + unit;
  }

  // Small "3½ / 4" pill for the bar being edited. It tries spots around the bar (below right, below left,
  // above right, above left) and takes the first one that touches nothing drawn in the score.
  function placeBarBadge(badge, barBounds, bar) {
    const { actual, expected, state: fill } = barLength(bar);
    badge.textContent = fmtBeats(actual) + ' / ' + expected;
    badge.className = 'bar-badge ' + fill;
    badge.hidden = false;
    const mb = barBounds.masterBarBounds || barBounds; // spans every staff of this bar
    const vis = mb.visualBounds;
    const w = badge.offsetWidth, h = badge.offsetHeight;
    const host = $('alphaTab');
    const maxY = host.offsetHeight - h - 1;
    const right = vis.x + vis.w - w - 1, left = vis.x + 1;
    const below = vis.y + vis.h + 1, above = vis.y - h - 1;
    const spots = [[right, below], [left, below], [right, above], [left, above]];
    const items = drawnItemsNear(host, vis.x, vis.y - h - 4, vis.w, vis.h + 2 * h + 8);
    // music symbols: alphaTab's own extents of every bar (their font boxes are far taller than the glyphs)
    for (const sys of api.boundsLookup.staffSystems) {
      for (const m of sys.bars) items.push(m.visualBounds);
    }
    for (const [x, y] of spots) {
      if (y < 0 || y > maxY || x < 0) continue;
      const hit = items.some((q) => q.x < x + w + 1 && q.x + q.w > x - 1 && q.y < y + h + 1 && q.y + q.h > y - 1);
      if (hit) continue;
      badge.style.left = x + 'px';
      badge.style.top = y + 'px';
      return;
    }
    badge.hidden = true;
  }

  // Rectangles (in score coordinates) of text and lines alphaTab drew in an area. Music symbols (font
  // "alphaTab") are left out: the browser reports their font box, many times the glyph's real size.
  function drawnItemsNear(host, x, y, w, h) {
    const hr = host.getBoundingClientRect();
    const area = { l: hr.left + x, t: hr.top + y, r: hr.left + x + w, b: hr.top + y + h };
    const out = [];
    for (const svg of host.querySelectorAll('svg')) {
      const sr = svg.getBoundingClientRect();
      if (sr.right < area.l || sr.left > area.r || sr.bottom < area.t || sr.top > area.b) continue;
      for (const el of svg.querySelectorAll('text, path, rect, line, polyline, polygon, circle, ellipse, use, image')) {
        const q = el.getBoundingClientRect();
        if ((!q.width && !q.height) || q.right < area.l || q.left > area.r || q.bottom < area.t || q.top > area.b) continue;
        if (el.tagName === 'text' && /alphaTab/i.test(getComputedStyle(el).fontFamily)) continue;
        out.push({ x: q.left - hr.left, y: q.top - hr.top, w: q.width, h: q.height });
      }
    }
    return out;
  }

  // ---------- keyboard ----------

  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' && t.type !== 'checkbox' && t.type !== 'range' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
    if (document.querySelector('dialog[open]')) return;
    // Space and Enter on a focused button press that button
    if (t && t.tagName === 'BUTTON' && (e.key === ' ' || e.key === 'Enter')) return;
    const ctrl = e.ctrlKey || e.metaKey;

    if (e.key === '?') { e.preventDefault(); $('helpDialog').showModal(); return; }
    if (e.key === ' ' && state.score) { e.preventDefault(); api.playPause(); return; }
    if ((e.key === 'e' || e.key === 'E') && !ctrl && state.score) { setEditing(!state.editing); return; }
    if (!state.editing || !state.score) return;

    if (ctrl && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (ctrl && (e.key === 'y' || e.key === 'Y')) { e.preventDefault(); redo(); return; }
    if (!state.sel) return;
    const { beat, string } = state.sel;
    if (ctrl && (e.key === 'c' || e.key === 'C') && !String(window.getSelection())) { e.preventDefault(); copySelection(e.shiftKey); return; }
    if (ctrl && (e.key === 'x' || e.key === 'X')) { e.preventDefault(); cutSelection(e.shiftKey); return; }
    if (ctrl && (e.key === 'v' || e.key === 'V')) { e.preventDefault(); openPasteMenu(); return; }
    if ((e.key === 'b' || e.key === 'B') && !ctrl) { e.preventDefault(); openBendMenu(); return; }
    if ((e.key === 's' || e.key === 'S') && !ctrl) { e.preventDefault(); openSlideMenu(); return; }
    if ((e.key === 'h' || e.key === 'H') && !ctrl) { e.preventDefault(); toggleHammer(); return; }
    if ((e.key === 't' || e.key === 'T') && !ctrl) { e.preventDefault(); command('triplet'); return; }
    if (e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      const next = e.key === 'ArrowLeft' ? beat.previousBeat : beat.nextBeat;
      if (!next) return;
      setRange((state.range && state.range.from) || beat, next);
      selectBeat(next, string, true);
      return;
    }
    const strings = beat.voice.bar.staff.tuning.length;

    if (/^[0-9]$/.test(e.key) && !ctrl && strings) {
      e.preventDefault();
      const now = Date.now();
      let buf = (now - state.digitAt < 800 && state.digitBuf ? state.digitBuf : '') + e.key;
      if (parseInt(buf, 10) > MAX_FRET) buf = e.key;
      state.digitBuf = buf;
      state.digitAt = now;
      exec(opSetFret(beat, string, parseInt(buf, 10)));
      previewNote();
      return;
    }
    state.digitBuf = '';

    switch (e.key) {
      case 'ArrowUp': e.preventDefault(); if (string < strings) selectBeat(beat, string + 1); break;
      case 'ArrowDown': e.preventDefault(); if (string > 1) selectBeat(beat, string - 1); break;
      case 'ArrowLeft': e.preventDefault(); if (beat.previousBeat) { selectBeat(beat.previousBeat, string, true); collapseRange(); } break;
      case 'ArrowRight': e.preventDefault(); if (beat.nextBeat) { selectBeat(beat.nextBeat, string, true); collapseRange(); } break;
      case 'Delete':
      case 'Backspace':
        e.preventDefault();
        if (ctrl) command('delbeat'); else removeSelectedNote();
        break;
      case 'Insert': e.preventDefault(); command('insert'); break;
      case '+': case '=': e.preventDefault(); command('dur+'); break;
      case '-': case '_': e.preventDefault(); command('dur-'); break;
      case 'Enter': case 'p': case 'P':
        e.preventDefault();
        if (api.isReadyForPlayback) api.playBeat(beat);
        break;
      case 'Escape': if (state.copyFrom) { endCopyMode(); setStatus(''); } else setEditing(false); break;
    }
  });

  // ---------- save / download ----------

  function exportGp() {
    const exporter = new AT.exporter.Gp7Exporter();
    return exporter.export(state.score, api.settings);
  }

  $('btnDownload').onclick = () => {
    if (!state.score) return;
    try {
      const bytes = exportGp();
      const blob = new Blob([bytes], { type: 'application/octet-stream' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = baseName(state.lib && state.lib.name) + '.gp';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (e) {
      setStatus('Could not export: ' + errText(e), true);
    }
  };

  async function saveToLibrary() {
    if (!state.score || !state.dirty) return;
    try {
      const bytes = exportGp();
      const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      const name = baseName(state.lib && state.lib.name) + '.gp';
      const entry = { name, bytes: buf, edited: true, title: state.score.title, artist: state.score.artist };
      if (state.lib && state.lib.edited && state.lib.id) entry.id = state.lib.id;
      const rec = await window.TabLibrary.put(entry);
      state.lib = { id: rec.id, name: rec.name, edited: true };
      setDirty(false);
      state.editMark = { n: state.undo.length, dirty: false }; // Cancel keeps what was saved
      setStatus('Saved to the library as ' + name);
      renderLibrary();
    } catch (e) {
      setStatus('Could not save: ' + errText(e), true);
    }
  }

  window.addEventListener('beforeunload', (e) => {
    if (state.dirty) { e.preventDefault(); e.returnValue = ''; }
  });

  // ---------- library ----------

  async function renderLibrary() {
    const list = $('libList');
    let items = [];
    try { items = await window.TabLibrary.list(); } catch (e) { list.innerHTML = '<li class="hint">Storage is not available.</li>'; return; }
    list.innerHTML = '';
    if (!items.length) { list.innerHTML = '<li class="hint">No files yet.</li>'; return; }
    for (const it of items) {
      const li = document.createElement('li');
      const open = document.createElement('button');
      open.className = 'lib-open';
      const title = document.createElement('span');
      title.className = 'lib-name';
      title.textContent = it.name + (it.edited ? ' (edited)' : '');
      const meta = document.createElement('span');
      meta.className = 'lib-meta';
      meta.textContent = new Date(it.openedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + ' · ' + Math.max(1, Math.round(it.size / 1024)) + ' KB';
      open.append(title, meta);
      open.onclick = async () => {
        if (!confirmDiscard()) return;
        const rec = await window.TabLibrary.touch(it.id);
        if (!rec) return;
        toggleDrawer('library', false);
        openBytes(rec.bytes, { id: rec.id, name: rec.name, edited: !!rec.edited });
      };
      const del = document.createElement('button');
      del.className = 'icon-btn';
      del.innerHTML = '&times;';
      del.title = 'Remove from library';
      del.setAttribute('aria-label', 'Remove ' + it.name);
      del.onclick = async () => {
        if (!window.confirm('Remove ' + it.name + ' from the library? A copy already backed up to Google Drive stays there, and Restore brings it back.')) return;
        await window.TabLibrary.remove(it.id);
        renderLibrary();
      };
      li.append(open, del);
      list.appendChild(li);
    }
  }

  function toggleDrawer(id, on) {
    const d = $(id);
    d.hidden = on === undefined ? !d.hidden : !on;
    const opener = $(id === 'library' ? 'btnLibrary' : 'btnTracks');
    opener.setAttribute('aria-expanded', String(!d.hidden));
    if (!d.hidden) d.querySelector('.drawer-head button').focus();
    else if (d.contains(document.activeElement)) opener.focus();
    if (id === 'library' && !d.hidden) {
      renderLibrary();
      if (!$('btnBackup').disabled) showLastBackup();
    }
  }

  for (const id of ['library', 'mixer']) {
    $(id).addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation(); // Escape also leaves edit mode
      toggleDrawer(id, false);
    });
  }

  // ---------- Google Drive backup (Safe Place) ----------

  const fmtWhen = (t) => new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

  function cloudStatus(text, isError, withSignIn) {
    const p = $('cloudStatus');
    p.textContent = (isError ? 'Error: ' : '') + text;
    p.classList.toggle('error', !!isError);
    if (withSignIn) {
      const a = document.createElement('a');
      a.href = window.TabSync.SAFE_PLACE_URL;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = 'Sign in to Safe Place';
      p.append(' ', a, ', then try again.');
    }
  }

  function showLastBackup() {
    const t = parseInt(localStorage.getItem('tabPlayerLastBackup') || '0', 10);
    cloudStatus(t ? 'Last backup: ' + fmtWhen(t) : 'Not backed up yet.');
  }

  async function runCloud(kind) {
    const buttons = [$('btnBackup'), $('btnRestore')];
    buttons.forEach((b) => { b.disabled = true; });
    const verb = kind === 'backup' ? 'Backing up' : 'Restoring';
    cloudStatus('Connecting to Safe Place...');
    const progress = (done, total) => { if (total) cloudStatus(verb + ' ' + done + ' of ' + total + '...'); };
    try {
      if (kind === 'backup') {
        const r = await window.TabSync.backup(progress);
        localStorage.setItem('tabPlayerLastBackup', String(Date.now()));
        const both = r.conflicted ? ' Changed on two devices, both kept: ' + r.conflicted + ' (see "other device").' : '';
        if (r.conflicted) renderLibrary();
        cloudStatus((r.uploaded ? 'Backed up ' + r.uploaded + ' file' + (r.uploaded === 1 ? '' : 's') : 'Everything was already backed up') + '.' + both + ' ' + r.total + ' in Google Drive. Last backup: ' + fmtWhen(Date.now()));
      } else {
        const r = await window.TabSync.restore(progress);
        if (r.empty) cloudStatus('There is no backup yet. Use Back up on the device that has your tabs.');
        else {
          const parts = [];
          if (r.added) parts.push(r.added + ' added');
          if (r.updated) parts.push(r.updated + ' updated');
          if (r.conflicted) parts.push(r.conflicted + ' changed on both devices, both kept');
          if (r.missing) parts.push(r.missing + ' missing in Drive');
          cloudStatus(parts.length ? 'Restored: ' + parts.join(', ') + '.' : 'This browser already has every file in the backup.');
        }
        renderLibrary();
        renderRecent();
      }
    } catch (e) {
      if (e && e.auth) cloudStatus('You are not signed in to Safe Place (or the sign-in expired).', true, true);
      else cloudStatus(errText(e), true);
    } finally {
      buttons.forEach((b) => { b.disabled = false; });
    }
  }

  $('btnBackup').onclick = () => runCloud('backup');
  $('btnRestore').onclick = () => runCloud('restore');

  // the six most recent files on the start screen, as cards
  const RECENT_MAX = 6;
  function whenOpened(t) {
    const d = new Date(t), today = new Date();
    if (d.toDateString() === today.toDateString()) return 'Today';
    today.setDate(today.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return 'Yesterday';
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  async function renderRecent() {
    let all = [];
    try { all = await window.TabLibrary.list(); } catch (e) { all = []; }
    const list = $('recentList');
    list.innerHTML = '';
    $('recent').hidden = !all.length;
    $('recentAll').hidden = all.length <= RECENT_MAX;
    for (const it of all.slice(0, RECENT_MAX)) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.className = 'recent-card';
      const add = (cls, text) => { const s = document.createElement('span'); s.className = cls; s.textContent = text; return s; };
      b.append(add('rc-title', it.title || baseName(it.name)), add('rc-artist', it.artist || ''));
      const meta = add('rc-meta', '');
      if (it.edited) meta.appendChild(add('rc-tag', 'Edited'));
      meta.appendChild(document.createTextNode(whenOpened(it.openedAt)));
      b.appendChild(meta);
      b.title = it.name;
      b.onclick = async () => {
        const rec = await window.TabLibrary.touch(it.id);
        if (rec) openBytes(rec.bytes, { id: rec.id, name: rec.name, edited: !!rec.edited });
      };
      li.appendChild(b);
      list.appendChild(li);
    }
  }

  // ---------- tab from a recording (transcribe.js) ----------

  const recDialog = $('recDialog');
  let recPending = null; // a dropped file, or the one picked in the dialog
  let recRun = 0;        // bumped by Cancel so a running conversion stops at its next pause
  const isAudio = (f) => /^audio\//.test(f.type) || /\.(m4a|mp3|wav|ogg|oga|flac|aac|opus)$/i.test(f.name);

  for (const [key, t] of Object.entries(window.TabTranscribe.TUNINGS)) $('recTuning').add(new Option(t.label, key));

  function recProgress(text, isError) {
    $('recProgress').textContent = text;
    $('recProgress').classList.toggle('error', !!isError);
  }

  function openRecording(file) {
    recPending = file;
    $('recFile').value = '';
    $('recPicked').hidden = !file;
    $('recPicked').textContent = file ? 'Recording: ' + file.name : '';
    $('recFile').hidden = !!file;
    $('recFileLabel').hidden = !!file;
    recProgress('');
    $('recGo').disabled = false;
    recDialog.showModal();
  }

  $('recFile').onchange = () => { recPending = $('recFile').files[0] || null; $('recPicked').hidden = true; recProgress(''); };
  $('recCancel').onclick = () => { recRun++; recDialog.close(); };
  recDialog.addEventListener('close', () => { recRun++; if (mic.rec) { mic.discard = true; stopMic(); } });

  // ---------- microphone ----------
  // MediaRecorder in the browser's own format (webm/opus, or mp4/aac on Safari); decodeAudioData reads
  // it back. Echo cancellation, noise suppression and auto gain are off: they distort instruments.
  const mic = { rec: null, timer: 0, started: 0, discard: false };
  const MIC_MAX = 300;
  const fmtSecs = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

  async function startMic(onTick, onStop) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) throw new Error('This browser cannot record from the microphone.');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const rec = new MediaRecorder(stream);
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      clearInterval(mic.timer);
      const secs = (performance.now() - mic.started) / 1000;
      mic.rec = null;
      if (mic.discard) { mic.discard = false; return; }
      onStop(new Blob(chunks, { type: rec.mimeType || 'audio/webm' }), secs);
    };
    mic.rec = rec;
    mic.discard = false;
    mic.started = performance.now();
    rec.start(250);
    mic.timer = setInterval(() => {
      const s = (performance.now() - mic.started) / 1000;
      onTick(s);
      if (s >= MIC_MAX) stopMic();
    }, 250);
  }

  function stopMic() {
    if (mic.rec && mic.rec.state !== 'inactive') mic.rec.stop();
  }

  function micError(e) {
    const n = e && e.name;
    if (n === 'NotAllowedError' || n === 'SecurityError') return 'Microphone access was blocked. Allow it for this site in the browser settings, then try again.';
    if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No microphone was found.';
    return 'Could not record: ' + errText(e);
  }

  // in the dialog: the recording becomes the picked file
  $('recMic').onclick = async () => {
    if (mic.rec) { stopMic(); return; }
    recProgress('');
    try {
      await startMic((s) => { $('recMicLabel').textContent = 'Stop ' + fmtSecs(s); }, (blob, secs) => {
        $('recMic').classList.remove('recording');
        $('recMicLabel').textContent = 'Record again';
        if (secs < 0.5 || !blob.size) { recProgress('The recording was empty.', true); return; }
        const ext = /mp4|aac/.test(blob.type) ? '.m4a' : /ogg/.test(blob.type) ? '.ogg' : '.webm';
        const when = new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(/[,:]/g, ' ').replace(/\s+/g, ' ');
        recPending = new File([blob], 'Recording ' + when + ext, { type: blob.type });
        $('recFile').value = '';
        $('recPicked').hidden = false;
        $('recPicked').textContent = 'Recording: ' + fmtSecs(secs) + ' from the microphone';
        $('recGo').focus();
      });
      $('recMic').classList.add('recording');
      $('recMicLabel').textContent = 'Stop 0:00';
    } catch (e) {
      recProgress(micError(e), true);
    }
  };

  // in edit mode: record, then write the notes into the shown track from the start of the selected bar,
  // at the song's tempo and time signature and in the track's own tuning
  function tempoAt(index) {
    let t = state.score.tempo;
    for (let j = 0; j <= index; j++) {
      const mb = state.score.masterBars[j];
      for (const a of mb.tempoAutomations || (mb.tempoAutomation ? [mb.tempoAutomation] : [])) t = a.value;
    }
    return Math.max(40, Math.min(240, Math.round(t)));
  }

  // One bar of clicks at the song's tempo (accented first beat). Returns the performance.now() time of
  // the downbeat after it, output latency included, so the recording knows where the selected bar starts.
  function playCountIn(beats, beatSecs) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    const lead = 0.15;
    const t0 = ctx.currentTime + lead;
    for (let i = 0; i < beats; i++) {
      const at = t0 + i * beatSecs;
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = i ? 1000 : 1500;
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(0.6, at + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.07);
      o.connect(g).connect(ctx.destination);
      o.start(at);
      o.stop(at + 0.08);
    }
    setTimeout(() => ctx.close(), (lead + beats * beatSecs + 0.5) * 1000);
    return performance.now() + (lead + beats * beatSecs + (ctx.outputLatency || 0) + (ctx.baseLatency || 0)) * 1000;
  }

  async function recordCommand() {
    const btn = $('btnRecord');
    if (mic.rec) { stopMic(); return; }
    if (!state.sel || !isStringed(currentStaff())) { setStatus('Select a beat in a guitar or bass track, then Record.'); return; }
    const mb = state.sel.beat.voice.bar.masterBar;
    const beats = mb.timeSignatureNumerator;
    const beatSecs = 60 / tempoAt(mb.index) * 4 / mb.timeSignatureDenominator;
    let downbeat = 0;
    try {
      await startMic((s) => {
        const left = downbeat - performance.now();
        if (left > 0) setStatus('Count-in: ' + (beats - Math.floor(left / 1000 / beatSecs)) + ' of ' + beats + '. Start playing on the next beat.');
        else setStatus('Recording ' + fmtSecs(s) + '. Tap Record again to stop.');
      }, (blob) => {
        btn.setAttribute('aria-pressed', 'false');
        insertRecording(blob, (downbeat - mic.started) / 1000);
      });
      btn.setAttribute('aria-pressed', 'true');
      downbeat = playCountIn(beats, beatSecs);
      setStatus('Count-in: 1 of ' + beats + '. Start playing on the next beat.');
    } catch (e) {
      setStatus(micError(e), true);
    }
  }

  async function insertRecording(blob, startAt) {
    const staff = currentStaff();
    const bar = state.sel && state.sel.beat.voice.bar;
    if (!staff || !bar || !state.editing) return;
    const mb = bar.masterBar;
    setStatus('Making notes from the recording...');
    let res;
    try {
      res = await window.TabTranscribe.transcribe(await blob.arrayBuffer(), {
        open: openPitches(staff).slice().reverse(), num: mb.timeSignatureNumerator, den: mb.timeSignatureDenominator,
        bpm: tempoAt(mb.index), startAt, chords: true, low: 'octave', title: 'Recording',
      }, () => {});
    } catch (e) {
      setStatus(e && e.name === 'EncodingError' ? 'The recording could not be read.' : 'Could not use the recording: ' + errText(e), true);
      return;
    }
    if (res.error) { setStatus(res.error, true); return; }
    if (!state.editing || state.playing) return;
    const imp = new AT.importer.AlphaTexImporter();
    imp.initFromString(res.tex, api.settings);
    const rec = imp.readScore();
    const rs = rec.tracks[0].staves[0];
    const beats = rs.bars.flatMap((b) => b.voices[0].beats.map((x) => ({ x, k: b.index })));
    // trailing rests are left out, so the recording does not blank the song after its last note
    while (beats.length && beats[beats.length - 1].x.isRest) beats.pop();
    if (!beats.length) { setStatus('No clear notes were found in the recording.', true); return; }
    // the paste machinery writes it: a one-track clipboard, overwriting from the bar's first beat;
    // the user's own clipboard is kept
    const saved = state.clip;
    state.clip = {
      bars: rec.masterBars.map((m) => ({ num: m.timeSignatureNumerator, den: m.timeSignatureDenominator, rel: m.start })),
      anchor: state.trackIndex,
      parts: [{ trackIndex: state.trackIndex, trackName: trackName(staff.track), tuning: openPitches(rs), stringed: true,
        voices: [{ index: 0, beats: beats.map(({ x, k }) => ({ ...beatData(x), rel: absStart(x), k })) }] }],
    };
    clearRange();
    selectBeat(bar.voices[0].beats[0], state.sel.string);
    try { exec(opPaste('overwrite')); } finally { state.clip = saved; }
    const what = res.notes + ' notes' + (res.chords ? ' and ' + res.chords + ' power chords' : '');
    setStatus(`Recorded ${what} into ${trackName(staff.track)} from bar ${bar.index + 1} at ${res.bpm} BPM. Undo takes it out.`);
  }

  $('recForm').onsubmit = async (e) => {
    e.preventDefault();
    const file = recPending;
    if (!file) { recProgress('Choose a recording first.', true); return; }
    if (!confirmDiscard()) return;
    const run = ++recRun;
    const [num, den] = $('recTime').value.split('/').map(Number);
    const bpm = Math.round(Number($('recBpm').value)) || 0;
    $('recGo').disabled = true;
    try {
      const bytes = await file.arrayBuffer();
      const res = await window.TabTranscribe.transcribe(bytes, { tuning: $('recTuning').value, num, den, bpm: bpm >= 40 && bpm <= 240 ? bpm : 0, chords: $('recChords').checked, low: $('recLow').value, title: baseName(file.name) }, (r, phase) => {
        if (run !== recRun) throw new Error('cancelled');
        recProgress(phase + (r ? ' ' + Math.round(r * 100) + '%' : '') + '...');
      });
      if (run !== recRun) return;
      if (res.error) { recProgress(res.error, true); $('recGo').disabled = false; return; }
      const imp = new AT.importer.AlphaTexImporter();
      imp.initFromString(res.tex, api.settings);
      const score = imp.readScore();
      recDialog.close();
      state.lib = { id: null, name: baseName(file.name) + '.gp', edited: true };
      showScore(score);
      setDirty(true);
      const notes = [res.notes + ' notes' + (res.chords ? ' and ' + res.chords + ' power chords' : '') + ' in ' + res.bars + ' bars at ' + res.bpm + ' BPM'];
      if (res.transposed) notes.push('transposed up ' + res.transposed + ' semitone' + (res.transposed > 1 ? 's' : '') + ' so the lowest note fits');
      if (res.bassNotes) notes.push(res.bassNotes + ' low notes on a bass track');
      if (res.shifted) notes.push(res.shifted + ' moved an octave to fit the instrument');
      if (res.dropped) notes.push(res.dropped + ' out of range left out');
      setStatus('Made a tab from the recording: ' + notes.join(', ') + '. ' + (res.chords ? 'Chords are written as power chords on their root; ' : 'Chords may be missing; ') + 'check it and fix notes in Edit.');
    } catch (err) {
      if (run !== recRun || errText(err) === 'cancelled') return;
      const msg = err && err.name === 'EncodingError' ? 'This browser cannot read that recording. Try m4a, mp3 or wav.' : 'Could not make a tab: ' + errText(err);
      recProgress(msg, true);
      $('recGo').disabled = false;
    }
  };

  // a short built-in guitar riff in Drop D; not added to the library until saved
  async function openDemo() {
    try {
      const res = await fetch('demo/new-riff-in-d.gp');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      openBytes(await res.arrayBuffer(), { id: null, name: 'New riff in D (demo).gp', edited: false });
    } catch (e) {
      setStatus('Could not open the demo song: ' + errText(e), true);
    }
  }

  $('btnLibrary').onclick = () => toggleDrawer('library');
  $('btnCloseLibrary').onclick = () => toggleDrawer('library', false);
  $('btnTracks').onclick = () => toggleDrawer('mixer');
  $('btnCloseMixer').onclick = () => toggleDrawer('mixer', false);

  // ---------- file input and drag and drop ----------

  $('fileInput').onchange = (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) openFile(f);
    e.target.value = '';
  };
  $('btnNew').onclick = newBlankTab;
  $('btnOpen').onclick = () => $('fileInput').click();
  $('emptyOpen').onclick = () => $('fileInput').click();
  $('emptyLink').onclick = () => $('btnLink').click();
  $('emptyNew').onclick = newBlankTab;
  $('emptyDemo').onclick = openDemo;
  $('emptyRandom').onclick = () => $('randomDialog').showModal();
  $('randomClose').onclick = () => $('randomDialog').close();
  $('randomGo').onclick = newRandomSong;
  $('emptyRec').onclick = () => openRecording(null);
  $('recentAll').onclick = () => toggleDrawer('library', true);

  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types).includes('Files')) return;
    dragDepth++;
    $('drop').hidden = false;
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) $('drop').hidden = true;
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    $('drop').hidden = true;
    const f = e.dataTransfer && e.dataTransfer.files[0];
    if (f && isAudio(f)) openRecording(f);
    else if (f) openFile(f);
  });

  // ---------- service worker ----------

  // A new version installs in the background and waits; the update bar lets the user reload into it.
  // Registers on HTTPS only (add ?sw to test on localhost).
  let updateRequested = false;
  function watchForUpdates(reg) {
    const offer = (worker) => {
      if (!worker || !navigator.serviceWorker.controller) return; // first install: nothing to update
      $('updateBar').hidden = false;
      $('btnUpdate').onclick = () => { updateRequested = true; worker.postMessage({ type: 'skip-waiting' }); };
    };
    if (reg.waiting) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      if (!w) return;
      w.addEventListener('statechange', () => { if (w.state === 'installed') offer(w); });
    });
    // reload only when the user asked for the new version; the first install also changes the
    // controller (clients.claim) and must not reload the page under a file that was just opened
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading || !updateRequested) return;
      reloading = true;
      location.reload();
    });
    // look for a new version when the app comes back to the foreground
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reg.update().catch(() => {});
    });
  }
  $('btnUpdateLater').onclick = () => { $('updateBar').hidden = true; };

  const swAllowed = location.protocol === 'https:' || new URLSearchParams(location.search).has('sw');
  if ('serviceWorker' in navigator && swAllowed) {
    navigator.serviceWorker.register('sw.js').then(watchForUpdates).catch(() => { /* offline support is optional */ });
  }

  fretboard.show([], 0);
  applyLayout();
  // record mode (record.js) loads its own file and must not touch the library or the query
  if (!new URLSearchParams(location.search).has('record')) {
    renderRecent();
    renderDraft();
    openFromQuery();
  }
  // for debugging from the console; record.js also uses it
  window.tabPlayer = { api, state, updateFretboard };
})();
