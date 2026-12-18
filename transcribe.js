// Recording to tab: follows the strongest single pitch (YIN), groups it into notes, finds the tempo
// and beat grid, picks frets for the chosen tuning and writes alphaTex. Runs in the browser; chords
// are not separated, so strummed parts come out as gaps or single guessed notes.
(function () {
  'use strict';

  const SR = 11025;      // analysis sample rate: enough for guitar and bass pitches, and fast on phones
  const W = 1024;        // analysis window (93 ms)
  const HOP = 128;       // 11.6 ms between frames
  const MAX_SECONDS = 300;
  const MAX_FRET = 15;
  const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  // open-string MIDI pitches, highest string first (alphaTex string 1)
  const TUNINGS = {
    standard: { label: 'Guitar, standard (E A D G B E)', open: [64, 59, 55, 50, 45, 40], track: 'Guitar', program: 27 },
    dropD: { label: 'Guitar, Drop D (D A D G B E)', open: [64, 59, 55, 50, 45, 38], track: 'Guitar', program: 27 },
    halfDown: { label: 'Guitar, half step down', open: [63, 58, 54, 49, 44, 39], track: 'Guitar', program: 27 },
    dStandard: { label: 'Guitar, D standard', open: [62, 57, 53, 48, 43, 38], track: 'Guitar', program: 27 },
    bass: { label: 'Bass, standard (E A D G)', open: [43, 38, 33, 28], track: 'Bass', program: 33 },
  };

  const noteName = (m) => NAMES[m % 12] + (Math.floor(m / 12) - 1);
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const toMidi = (f) => 69 + 12 * Math.log2(f / 440);
  const pause = () => new Promise((r) => setTimeout(r, 0));

  // Any format the browser can play, mixed to mono and resampled to SR.
  async function decode(bytes) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    let buf;
    try {
      buf = await ctx.decodeAudioData(bytes.slice(0));
    } finally {
      if (ctx.close) ctx.close();
    }
    if (buf.duration > MAX_SECONDS) throw new Error('The recording is longer than 5 minutes. Trim it to the part you want as a tab.');
    const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(buf.duration * SR)), SR);
    const src = off.createBufferSource();
    src.buffer = buf;
    src.connect(off.destination);
    src.start();
    return (await off.startRendering()).getChannelData(0);
  }

  // Per frame: loudness and the YIN pitch estimate (0 when unclear).
  async function trackPitch(x, fmin, fmax, progress) {
    let peak = 0;
    for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
    if (peak < 1e-4) return [];
    const tauMin = Math.max(2, Math.floor(SR / fmax));
    const tauMax = Math.ceil(SR / fmin);
    const d = new Float32Array(tauMax + 2);
    const cm = new Float32Array(tauMax + 2);
    const total = Math.floor((x.length - W - tauMax - 2) / HOP);
    const frames = [];
    for (let k = 0; k < total; k++) {
      const s = k * HOP;
      let e = 0;
      for (let i = 0; i < W; i++) { const v = x[s + i]; e += v * v; }
      const rms = Math.sqrt(e / W) / peak;
      let f0 = 0;
      if (rms > 0.01) {
        for (let t = 1; t <= tauMax + 1; t++) {
          let sum = 0;
          for (let i = 0; i < W; i++) { const v = x[s + i] - x[s + i + t]; sum += v * v; }
          d[t] = sum;
        }
        let run = 0;
        cm[0] = 1;
        for (let t = 1; t <= tauMax + 1; t++) { run += d[t]; cm[t] = run ? d[t] * t / run : 1; }
        for (let t = tauMin; t <= tauMax; t++) {
          if (cm[t] < 0.15) {
            while (t + 1 <= tauMax && cm[t + 1] < cm[t]) t++;
            const a = cm[t - 1], b = cm[t], c = cm[t + 1];
            const den = a - 2 * b + c;
            f0 = SR / (t + (den ? (a - c) / (2 * den) : 0));
            break;
          }
        }
      }
      frames.push({ rms, f0 });
      if (k % 150 === 0) { progress(k / total); await pause(); }
    }
    return frames;
  }

  // Groups frames into notes { t, d, m, peak }: a new note starts on a pitch change, a jump in
  // loudness (a new pluck on the same pitch) or after silence. Brief octave flips are ignored.
  function findNotes(frames) {
    const step = HOP / SR;
    let maxRms = 0;
    for (const f of frames) maxRms = Math.max(maxRms, f.rms);
    const gate = 0.06 * maxRms;
    const notes = [];
    let cur = null;
    const close = () => {
      if (cur && cur.ms.length >= 4) {
        const sorted = cur.ms.slice().sort((a, b) => a - b);
        const d = (cur.last - cur.first + 1) * step;
        if (d >= 0.07) notes.push({ t: cur.first * step, d, m: Math.round(sorted[sorted.length >> 1]), peak: cur.peak });
      }
      cur = null;
    };
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      const m = f.f0 && f.rms > gate ? toMidi(f.f0) : null;
      if (m === null) { close(); continue; }
      // a new pluck: louder than the quietest of the last 8 frames (93 ms); tuned on a real riff,
      // where a repeated note on the same string rises only a little
      let low = Infinity;
      for (let j = 1; j <= 8 && i - j >= 0; j++) low = Math.min(low, frames[i - j].rms);
      const onset = f.rms > 0.1 * maxRms && f.rms > 1.15 * low;
      if (cur) {
        const diff = Math.abs(m - cur.ref);
        // octave flips are ignored only once the note is steady: a pluck's first frame often reads an octave low
        if (cur.ms.length >= 4 && Math.abs(diff - 12) < 0.7 && !onset) continue;
        if (diff > 0.7 || (onset && cur.ms.length >= 4)) close();
      }
      if (!cur) cur = { first: i, ms: [], ref: m, peak: 0 };
      cur.ms.push(m);
      cur.last = i;
      cur.peak = Math.max(cur.peak, f.rms);
      if (cur.ms.length % 4 === 0) { const s = cur.ms.slice().sort((a, b) => a - b); cur.ref = s[s.length >> 1]; }
    }
    close();
    return notes;
  }

  // Grid step in seconds, its note value (4, 8 or 16) and phase. Without a tempo, the most common
  // time between note starts is the grid step; it is an eighth unless that makes the tempo silly.
  function findGrid(notes, bpm) {
    let unit, p;
    if (bpm) {
      unit = 16;
      p = 60 / bpm / 4;
    } else {
      const iois = [];
      for (let i = 1; i < notes.length; i++) { const g = notes[i].t - notes[i - 1].t; if (g >= 0.08 && g <= 1.2) iois.push(g); }
      if (!iois.length) { unit = 8; p = 0.25; } else {
        let bestG = iois[0], bestN = -1;
        for (const g of iois) {
          const n = iois.filter((h) => Math.abs(h - g) <= 0.12 * g).length;
          if (n > bestN || (n === bestN && g < bestG)) { bestN = n; bestG = g; }
        }
        const near = iois.filter((h) => Math.abs(h - bestG) <= 0.12 * bestG).sort((a, b) => a - b);
        p = near[near.length >> 1];
        const bpm8 = 60 / (2 * p);
        unit = bpm8 > 200 ? 16 : bpm8 < 60 ? 4 : 8;
      }
    }
    // refine the step (when found from the notes) and the phase by least squares
    let best = null;
    const lo = bpm ? p : p * 0.94, hi = bpm ? p : p * 1.06;
    for (let q = lo; q <= hi + 1e-9; q += Math.max(0.0005, (hi - lo) / 120 || 1)) {
      for (let ph = 0; ph < q; ph += q / 60) {
        let err = 0;
        for (const n of notes) { const k = (n.t - ph) / q; const e = k - Math.round(k); err += e * e; }
        if (!best || err < best.err) best = { q, ph, err };
      }
    }
    return { p: best.q, ph: best.ph, unit };
  }

  // Lowest-cost string/fret path: small hand moves, low frets; open strings move freely.
  function chooseFrets(pitches, open) {
    const options = pitches.map((m) => {
      const opts = [];
      open.forEach((o, s) => { const f = m - o; if (f >= 0 && f <= MAX_FRET) opts.push({ s, f }); });
      return opts;
    });
    const cost = [], back = [];
    options.forEach((opts, i) => {
      cost[i] = []; back[i] = [];
      opts.forEach((o, j) => {
        const own = 0.15 * o.f;
        if (!i) { cost[i][j] = own; back[i][j] = -1; return; }
        let bc = Infinity, bk = 0;
        options[i - 1].forEach((p, k) => {
          const move = o.f === 0 || p.f === 0 ? 0.5 : Math.abs(o.f - p.f);
          const c = cost[i - 1][k] + move + own;
          if (c < bc) { bc = c; bk = k; }
        });
        cost[i][j] = bc; back[i][j] = bk;
      });
    });
    const out = new Array(pitches.length);
    if (!pitches.length) return out;
    let j = cost[pitches.length - 1].indexOf(Math.min(...cost[pitches.length - 1]));
    for (let i = pitches.length - 1; i >= 0; i--) { out[i] = options[i][j]; j = back[i][j]; }
    return out;
  }

  // Splits a length in grid steps into durations: the largest plain or dotted value that fits.
  function durationsFor(len, unit, allowDots) {
    const out = [];
    let left = len;
    while (left > 0) {
      let pick = null;
      for (const v of [1, 2, 4, 8, 16, 32]) {
        if (v > unit) break;
        const size = unit / v;
        if (allowDots && size * 1.5 <= left && Number.isInteger(size * 1.5)) { pick = { v, dot: true, size: size * 1.5 }; break; }
        if (size <= left) { pick = { v, dot: false, size }; break; }
      }
      out.push(pick);
      left -= pick.size;
    }
    return out;
  }

  // Full run. opts: { tuning, num, den, bpm (0 = find), title }. progress(0..1, phase).
  async function transcribe(bytes, opts, progress) {
    const tun = TUNINGS[opts.tuning] || TUNINGS.standard;
    progress(0, 'Reading the recording');
    const x = await decode(bytes);
    const fmin = hz(Math.min(...tun.open) - 2);
    const fmax = Math.min(1400, hz(Math.max(...tun.open) + MAX_FRET + 2));
    const frames = await trackPitch(x, fmin, fmax, (r) => progress(r, 'Finding notes'));
    let notes = findNotes(frames);
    if (!notes.length) return { error: 'No clear single notes were found in this recording.' };

    // fit pitches to the instrument: one octave up or down when a note is out of range
    let shifted = 0, dropped = 0;
    const lowest = Math.min(...tun.open), highest = Math.max(...tun.open) + MAX_FRET;
    notes = notes.filter((n) => {
      if (n.m < lowest && n.m + 12 <= highest) { n.m += 12; shifted++; }
      else if (n.m > highest && n.m - 12 >= lowest) { n.m -= 12; shifted++; }
      if (n.m < lowest || n.m > highest) { dropped++; return false; }
      return true;
    });
    if (!notes.length) return { error: 'The notes in this recording are outside the range of the chosen instrument.' };

    const grid = findGrid(notes, opts.bpm);
    const { p, ph, unit } = grid;
    const barSlots = Math.max(1, Math.round(opts.num * unit / opts.den));
    const beatSlots = Math.max(1, Math.round(unit / opts.den));

    // snap to the grid; a note lasts until the next one at most
    let events = notes.map((n) => ({ k: Math.round((n.t - ph) / p), len: Math.max(1, Math.round(n.d / p)), m: n.m, w: n.peak * n.d }));
    events.sort((a, b) => a.k - b.k || b.w - a.w);
    events = events.filter((e, i) => !i || e.k !== events[i - 1].k); // one note per grid step: the loudest
    events.forEach((e, i) => { if (events[i + 1]) e.len = Math.max(1, Math.min(e.len, events[i + 1].k - e.k)); });

    // where bar 1 starts: the offset that puts the strongest notes on downbeats and beats
    let bestOff = 0, bestScore = -1;
    for (let off = 0; off < barSlots; off++) {
      let sc = 0;
      for (const e of events) {
        const r = ((e.k - off) % barSlots + barSlots) % barSlots;
        sc += e.w * (r === 0 ? 2 : r % beatSlots === 0 ? 1 : 0);
      }
      if (sc > bestScore) { bestScore = sc; bestOff = off; }
    }
    const first = events[0].k;
    const start = first - (((first - bestOff) % barSlots) + barSlots) % barSlots; // first bar's start slot
    events.forEach((e) => { e.k -= start; });

    const frets = chooseFrets(events.map((e) => e.m), tun.open);
    const totalSlots = Math.ceil((events[events.length - 1].k + events[events.length - 1].len) / barSlots) * barSlots;
    const bars = [];
    let ei = 0;
    for (let b0 = 0; b0 < totalSlots; b0 += barSlots) {
      const toks = [];
      let pos = b0;
      const rest = (len) => {
        // rests: the largest value that fits and starts on a multiple of its size
        let left = len;
        while (left > 0) {
          let size = 1;
          for (let s = barSlots; s >= 1; s--) {
            if (s > left || !Number.isInteger(unit / s) || unit / s > 32 || ((pos - b0) % s)) continue;
            size = s; break;
          }
          toks.push('r.' + (unit / size));
          pos += size; left -= size;
        }
      };
      while (ei < events.length && events[ei].k < b0 + barSlots) {
        const e = events[ei], fr = frets[ei];
        ei++;
        if (e.k > pos) rest(e.k - pos);
        const len = Math.min(e.len, b0 + barSlots - e.k);
        const parts = durationsFor(len, unit, true);
        const main = parts[0];
        toks.push(fr.f + '.' + (fr.s + 1) + '.' + main.v + (main.dot ? ' {d}' : ''));
        pos = e.k + main.size;
        if (len - main.size > 0) rest(len - main.size);
      }
      if (pos < b0 + barSlots) rest(b0 + barSlots - pos);
      bars.push(toks.join(' '));
    }

    const bpmOut = Math.round(60 / (p * unit / 4));
    const title = String(opts.title || 'Recording').replace(/["\\\r\n]/g, '').slice(0, 80) || 'Recording';
    const tex = [
      '\\title "' + title + '"',
      '\\subtitle "Transcribed from a recording"',
      '\\tempo ' + bpmOut,
      '.',
      '\\track "' + tun.track + '"',
      '\\staff {score tabs}',
      '\\instrument ' + tun.program,
      '\\tuning ' + tun.open.map(noteName).join(' '),
      '\\ts ' + opts.num + ' ' + opts.den,
      bars.join(' | ') + ' |',
    ].join('\n');
    return { tex, bpm: bpmOut, notes: events.length, bars: bars.length, shifted, dropped, seconds: x.length / SR };
  }

  window.TabTranscribe = { TUNINGS, transcribe };
})();
