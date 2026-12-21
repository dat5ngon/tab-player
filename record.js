// Record mode (?record): only the score, in brand colors, driven by a capture script through window.tabRecord.
// index.html?record&url=<tab file>&bars=1-8&tempo=80&layout=split|tab&view=tab|scoretab&track=0&scale=1
(function () {
  'use strict';

  const q = new URLSearchParams(location.search);
  if (!q.has('record')) return;

  const AT = window.alphaTab;
  const { api, state, updateFretboard } = window.tabPlayer;
  const viewport = document.getElementById('viewport');
  const MAX_BYTES = 20 * 1024 * 1024;
  const TICKS_PER_QUARTER = 960;
  const SCORE_INFO = ['ScoreTitle', 'ScoreSubTitle', 'ScoreArtist', 'ScoreAlbum', 'ScoreWords', 'ScoreMusic', 'ScoreWordsAndMusic', 'ScoreCopyright'];
  const COLORS = { glyph: '#FFFFFF', secondary: 'rgba(255,255,255,0.6)', line: '#8A8A8A' };

  const range = { startTick: 0, endTick: 0, startMs: 0, endMs: 0 };
  let trackIndex = 0;

  function fail(msg) {
    document.body.dataset.recordError = msg;
    console.error('record mode: ' + msg);
    throw new Error(msg);
  }

  function intParam(name, min, max, fallback) {
    if (!q.has(name)) return fallback;
    const v = Number(q.get(name));
    if (!Number.isInteger(v) || v < min || v > max) fail(name + ' must be a whole number from ' + min + ' to ' + max);
    return v;
  }

  function readParams() {
    const raw = q.get('url');
    if (!raw) fail('url is missing');
    let url;
    try { url = new URL(raw, location.href); } catch (e) { fail('url is not valid'); }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') fail('url must be http or https');
    const layout = q.get('layout') || 'split';
    if (layout !== 'split' && layout !== 'tab') fail('layout must be split or tab');
    const view = q.get('view') || 'tab';
    if (view !== 'tab' && view !== 'scoretab') fail('view must be tab or scoretab');
    const scale = q.has('scale') ? Number(q.get('scale')) : 1;
    if (!(scale >= 0.5 && scale <= 3)) fail('scale must be from 0.5 to 3');
    let bars = null;
    if (q.has('bars')) {
      const m = /^(\d+)-(\d+)$/.exec(q.get('bars'));
      if (!m || +m[1] < 1 || +m[2] < +m[1]) fail('bars must look like 1-8');
      bars = [+m[1], +m[2]];
    }
    return { url, layout, view, scale, bars, tempo: intParam('tempo', 30, 300, null), track: intParam('track', 0, 99, null) };
  }

  async function fetchBytes(url) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    try {
      const res = await fetch(url.href, { credentials: 'omit', signal: ctrl.signal });
      if (!res.ok) fail('could not load the tab file (HTTP ' + res.status + ')');
      const bytes = await res.arrayBuffer();
      if (!bytes.byteLength || bytes.byteLength > MAX_BYTES) fail('the tab file is empty or over 20 MB');
      return new Uint8Array(bytes);
    } catch (e) {
      if (document.body.dataset.recordError) throw e;
      fail(e && e.name === 'AbortError' ? 'the tab file took too long to load' : 'could not load the tab file');
    } finally {
      clearTimeout(timer);
    }
  }

  function tempoAutomations(mb) {
    return mb.tempoAutomations || (mb.tempoAutomation ? [mb.tempoAutomation] : []);
  }

  // Sets the tempo at the first shown bar and scales every other tempo change by the same factor.
  function setTempo(score, firstBar, bpm) {
    let t = score.tempo;
    for (let i = 0; i < firstBar; i++) for (const a of tempoAutomations(score.masterBars[i])) t = a.value;
    const f = bpm / t; // score.tempo is read-only: it comes from the first bar's tempo change
    for (const mb of score.masterBars) for (const a of tempoAutomations(mb)) a.value *= f;
  }

  function styleScore(p) {
    const s = api.settings;
    s.display.scale = p.scale;
    s.display.layoutMode = p.layout === 'split' ? AT.LayoutMode.Horizontal : AT.LayoutMode.Page;
    s.display.startBar = p.bars ? p.bars[0] : 1;
    s.display.barCount = p.bars ? p.bars[1] - p.bars[0] + 1 : -1;
    const r = s.display.resources;
    const color = (c) => AT.model.Color.fromJson(c);
    r.mainGlyphColor = color(COLORS.glyph);
    r.secondaryGlyphColor = color(COLORS.secondary);
    r.scoreInfoColor = color(COLORS.glyph);
    r.barNumberColor = color(COLORS.secondary);
    r.staffLineColor = color(COLORS.line);
    r.barSeparatorColor = color(COLORS.line);
    for (const name of SCORE_INFO) if (AT.NotationElement[name] !== undefined) s.notation.elements.set(AT.NotationElement[name], false);
    s.player.scrollMode = AT.ScrollMode.Off; // seek() scrolls, so frames do not depend on playback
    api.updateSettings();
  }

  function once(event) {
    return new Promise((resolve) => {
      const h = (arg) => { event.off(h); resolve(arg); };
      event.on(h);
    });
  }

  function frames(n) {
    return new Promise((resolve) => {
      const step = () => (--n <= 0 ? resolve() : requestAnimationFrame(step));
      requestAnimationFrame(step);
    });
  }

  async function until(test, ms, what) {
    const end = performance.now() + ms;
    while (!test()) {
      if (performance.now() > end) fail(what + ' did not finish in time');
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  // Song time in ms at a tick, from the tempo changes (setting api.tickPosition updates timePosition only later).
  function timeAtTick(score, tick) {
    const changes = [];
    for (const mb of score.masterBars) {
      const len = mb.calculateDuration();
      for (const a of tempoAutomations(mb)) changes.push({ tick: mb.start + (a.ratioPosition || 0) * len, bpm: a.value });
    }
    changes.sort((x, y) => x.tick - y.tick);
    let ms = 0;
    let at = 0;
    let bpm = changes.length && changes[0].tick <= 0 ? changes[0].bpm : 120;
    for (const c of changes) {
      if (c.tick >= tick) break;
      ms += ((c.tick - at) / TICKS_PER_QUARTER) * (60000 / bpm);
      at = c.tick;
      bpm = c.bpm;
    }
    return ms + ((tick - at) / TICKS_PER_QUARTER) * (60000 / bpm);
  }

  async function start() {
    const p = readParams();
    document.body.classList.add('record', 'record-' + p.layout);
    const bytes = await fetchBytes(p.url);
    let score;
    try { score = AT.importer.ScoreLoader.loadScoreFromBytes(bytes, api.settings); } catch (e) { fail('the file is not a tab this app can read'); }
    const count = score.masterBars.length;
    if (p.bars && p.bars[1] > count) fail('the song has only ' + count + ' bars');
    const first = p.bars ? p.bars[0] - 1 : 0;
    const last = p.bars ? p.bars[1] - 1 : count - 1;
    trackIndex = p.track !== null ? p.track : Math.max(0, score.tracks.findIndex((t) => t.staves[0].tuning && t.staves[0].tuning.length > 0));
    if (trackIndex >= score.tracks.length) fail('the song has only ' + score.tracks.length + ' tracks');
    const staff = score.tracks[trackIndex].staves[0];
    if (!staff.tuning || !staff.tuning.length) fail('track ' + trackIndex + ' is not a guitar or bass track');
    staff.showTablature = true;
    staff.showStandardNotation = p.view === 'scoretab';
    if (p.tempo) setTempo(score, first, p.tempo);

    styleScore(p);
    state.lib = null;
    state.trackIndex = trackIndex;
    const rendered = once(api.postRenderFinished);
    const midi = once(api.midiLoaded);
    api.renderScore(score, [trackIndex]);
    await Promise.all([rendered, midi]);
    await until(() => api.isReadyForPlayback, 60000, 'loading the sounds');

    range.startTick = score.masterBars[first].start;
    range.endTick = score.masterBars[last].start + score.masterBars[last].calculateDuration();
    const pr = new AT.synth.PlaybackRange();
    pr.startTick = range.startTick;
    pr.endTick = range.endTick;
    api.playbackRange = pr;
    range.startMs = timeAtTick(score, range.startTick);
    range.endMs = timeAtTick(score, range.endTick);
    await seek(0);
    return {
      title: score.title || '',
      track: trackIndex,
      bars: [first + 1, last + 1],
      tempo: Math.round(p.tempo || score.tempo),
      layout: p.layout,
      durationMs: range.endMs - range.startMs,
    };
  }

  // Shows the score at ms after the first shown bar: cursor, fretboard, and the cursor kept in view.
  async function seek(ms) {
    const t = range.startMs + Math.max(0, Math.min(ms, range.endMs - range.startMs));
    const beatCursor = () => (document.querySelector('.at-cursor-beat') || {}).style;
    const before = beatCursor() ? beatCursor().transform : '';
    api.timePosition = t;
    // the beat cursor moves a frame or more after the position changes (later when the page is throttled);
    // a seek within the same spot never changes it, so stop waiting after 10 frames
    for (let i = 0; i < 10 && (!beatCursor() || beatCursor().transform === before); i++) await frames(1);
    await frames(1);
    const found = api.tickCache && api.tickCache.findBeat(new Set([trackIndex]), api.tickPosition);
    state.activeBeats = found && found.beat ? [found.beat] : [];
    updateFretboard();
    const cursor = document.querySelector('.at-cursor-beat');
    if (cursor) {
      const c = cursor.getBoundingClientRect();
      const v = viewport.getBoundingClientRect();
      if (document.body.classList.contains('record-split')) viewport.scrollLeft += c.left - v.left - v.width * 0.3;
      else viewport.scrollTop += c.top - v.top - v.height * 0.3;
    }
    return { ms: t - range.startMs, tick: api.tickPosition };
  }

  // The shown bars as a 16-bit stereo WAV, base64 encoded, rendered offline with the same sounds as playback.
  async function exportWav() {
    const opts = new AT.synth.AudioExportOptions();
    opts.sampleRate = 44100;
    opts.metronomeVolume = 0;
    const pr = new AT.synth.PlaybackRange();
    pr.startTick = range.startTick;
    pr.endTick = range.endTick;
    opts.playbackRange = pr;
    const exporter = await api.exportAudio(opts);
    const chunks = [];
    let total = 0;
    try {
      for (;;) {
        const c = await exporter.render(1000);
        if (!c) break;
        chunks.push(c.samples);
        total += c.samples.length;
      }
    } finally {
      if (exporter.destroy) exporter.destroy();
    }
    const buf = new ArrayBuffer(44 + total * 2);
    const dv = new DataView(buf);
    const text = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    text(0, 'RIFF'); dv.setUint32(4, 36 + total * 2, true); text(8, 'WAVE');
    text(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 2, true);
    dv.setUint32(24, opts.sampleRate, true); dv.setUint32(28, opts.sampleRate * 4, true);
    dv.setUint16(32, 4, true); dv.setUint16(34, 16, true);
    text(36, 'data'); dv.setUint32(40, total * 2, true);
    let o = 44;
    for (const s of chunks) for (let i = 0; i < s.length; i++, o += 2) dv.setInt16(o, Math.max(-1, Math.min(1, s[i])) * 0x7fff, true);
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return { base64: btoa(bin), sampleRate: opts.sampleRate, channels: 2, durationMs: (total / 2 / opts.sampleRate) * 1000 };
  }

  const ready = start().catch((e) => {
    document.body.dataset.recordError = e && e.message ? e.message : String(e);
    throw e;
  });
  ready.catch(() => {}); // callers read the error from tabRecord.ready or body[data-record-error]
  window.tabRecord = { ready, seek, exportWav };
})();
