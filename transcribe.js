// Recording to tab: follows the strongest single pitch (YIN), groups it into notes, turns strums into
// power chords on their root, finds the tempo and beat grid, picks frets for the chosen tuning and
// writes alphaTex. Runs in the browser. Chord quality (major, minor, sevenths) is not detected.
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

  // ---------- chords ----------
  // A strum spreads its energy over many pitch classes, a single note keeps most of it on its own
  // pitch class and harmonics. The root is the pitch class that, with its fifth, holds the most
  // energy: that is what a power chord sounds, and it also finds the root of most major and minor chords.

  const CHORD_SPREAD = 0.36; // a strum when no pitch class holds this share of the energy
  const CHORD_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = -2 * Math.PI / len, half = len >> 1;
      for (let i = 0; i < n; i += len) {
        for (let k = 0; k < half; k++) {
          const c = Math.cos(ang * k), s = Math.sin(ang * k);
          const a = i + k, b = a + half;
          const vr = re[b] * c - im[b] * s, vi = re[b] * s + im[b] * c;
          re[b] = re[a] - vr; im[b] = im[a] - vi;
          re[a] += vr; im[a] += vi;
        }
      }
    }
  }

  // Share of energy per pitch class (12 values, sum 1) from the spectral peaks between 65 and 1000 Hz.
  function chroma(x, start, len) {
    const N = 4096;
    const n = Math.min(len, N, x.length - start);
    if (n < 512) return null;
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < n; i++) re[i] = x[start + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)));
    fft(re, im);
    const k0 = Math.ceil(65 * N / SR), k1 = Math.floor(1000 * N / SR);
    const mag = new Float64Array(k1 + 2);
    let max = 0;
    for (let k = k0 - 1; k <= k1 + 1; k++) { mag[k] = Math.hypot(re[k], im[k]); if (k >= k0 && k <= k1) max = Math.max(max, mag[k]); }
    const c = new Array(12).fill(0);
    let tot = 0;
    for (let k = k0; k <= k1; k++) {
      const m = mag[k];
      if (m < 0.08 * max || m < mag[k - 1] || m < mag[k + 1]) continue;
      const pc = ((Math.round(toMidi(k * SR / N)) % 12) + 12) % 12;
      c[pc] += m; tot += m;
    }
    return tot ? c.map((v) => v / tot) : null;
  }

  // How strong the spectrum is at frequency f (best bin within a quarter tone), relative to its
  // strongest peak between 50 and 1000 Hz. A chord can make the pitch tracker report a common
  // fundamental below it that nobody played; that pitch has no energy of its own.
  function energyAt(x, start, len, f) {
    const N = 4096;
    const n = Math.min(len, N, x.length - start);
    if (n < 512) return 1;
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < n; i++) re[i] = x[start + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)));
    fft(re, im);
    let max = 0, at = 0;
    for (let k = Math.ceil(50 * N / SR); k <= Math.floor(1000 * N / SR); k++) max = Math.max(max, Math.hypot(re[k], im[k]));
    for (let k = Math.floor(f * 0.97 * N / SR); k <= Math.ceil(f * 1.03 * N / SR); k++) at = Math.max(at, Math.hypot(re[k], im[k]));
    return max ? at / max : 1;
  }

  // Strums { t, d, root, peak }: segments between plucks (found from loudness alone, so strums count
  // even where the pitch tracker found nothing) whose energy is spread over many pitch classes.
  function findChords(x, frames) {
    const step = HOP / SR;
    let maxRms = 0;
    for (const f of frames) maxRms = Math.max(maxRms, f.rms);
    const rise = (i) => {
      if (frames[i].rms <= 0.1 * maxRms) return false;
      let low = Infinity;
      for (let j = 1; j <= 8 && i - j >= 0; j++) low = Math.min(low, frames[i - j].rms);
      return frames[i].rms > 1.15 * low;
    };
    const onsets = [];
    let last = -99, before = false;
    for (let i = 0; i < frames.length; i++) {
      const r = rise(i);
      if (r && !before && i - last >= 6) { onsets.push(i); last = i; }
      before = r;
    }
    const chords = [];
    onsets.forEach((o, n) => {
      let end = n + 1 < onsets.length ? onsets[n + 1] : frames.length;
      for (let i = o + 4; i < end; i++) if (frames[i].rms < 0.06 * maxRms) { end = i; break; }
      if (end - o < 6) return;
      let peak = 0;
      for (let i = o; i < end; i++) peak = Math.max(peak, frames[i].rms);
      if (peak < 0.08 * maxRms) return;
      const c = chroma(x, (o + 2) * HOP, (end - o - 2) * HOP + W); // skip the pick's click
      if (!c || Math.max(...c) >= CHORD_SPREAD) return;
      // root: the best major or minor triad (a power chord fits both); scoring root and fifth alone
      // picked the third in chords that double it (E in C major)
      let root = 0, best = -1;
      for (let r = 0; r < 12; r++) {
        const fifth = c[r] + c[(r + 7) % 12];
        const s = fifth + Math.max(c[(r + 4) % 12], c[(r + 3) % 12]) + 0.2 * c[r];
        if (s > best) { best = s; root = r; }
      }
      chords.push({ t: o * step, d: (end - o) * step, root, peak });
    });
    return chords;
  }

  // Root on one of the two lowest strings at the lowest fret, then the fifth and the octave on the
  // next strings up (Drop D gives the one-finger shape). Bass gets the root alone.
  function powerChord(root, open, bass) {
    const n = open.length;
    let low = null;
    for (const s of [n - 1, n - 2]) {
      const f = ((root - open[s]) % 12 + 12) % 12;
      if (!low || f < low.f) low = { s, f };
    }
    const notes = [low];
    if (bass) return notes;
    const base = open[low.s] + low.f;
    for (const [iv, s] of [[7, low.s - 1], [12, low.s - 2]]) {
      if (s < 0) break;
      const f = base + iv - open[s];
      if (f >= 0 && f <= MAX_FRET) notes.push({ s, f });
    }
    return notes;
  }

  // Full run. opts: { tuning, num, den, bpm (0 = find), chords (default true), low ('transpose' | 'bass' | 'octave': only the octave fix), open (open pitches, highest first), startAt (seconds, with bpm), title }. progress(0..1, phase).
  async function transcribe(bytes, opts, progress) {
    // opts.open (open pitches, highest string first) records into an existing track's own tuning
    const tun = opts.open
      ? { open: opts.open, track: Math.min(...opts.open) < 36 ? 'Bass' : 'Guitar', program: 27 }
      : TUNINGS[opts.tuning] || TUNINGS.standard;
    progress(0, 'Reading the recording');
    const x = await decode(bytes);
    const fmin = hz(Math.min(...tun.open) - 5); // a little below the lowest string, so those notes can be moved
    const fmax = Math.min(1400, hz(Math.max(...tun.open) + MAX_FRET + 2));
    const frames = await trackPitch(x, fmin, fmax, (r) => progress(r, 'Finding notes'));
    let notes = findNotes(frames);
    let chords = opts.chords === false ? [] : findChords(x, frames);
    // opts.startAt (seconds): where bar 1 starts, known from a count-in; anything before it (the clicks) is left out
    const fixed = opts.startAt != null && opts.bpm;
    if (fixed) {
      notes = notes.filter((n) => n.t >= opts.startAt - 0.06);
      chords = chords.filter((c) => c.t >= opts.startAt - 0.06);
    }
    // a strum replaces the single notes the pitch tracker heard inside it
    if (chords.length) notes = notes.filter((n) => !chords.some((c) => n.t >= c.t - 0.03 && n.t < c.t + c.d));
    if (!notes.length && !chords.length) return { error: 'No clear notes were found in this recording.' };

    // Notes below the lowest string: transpose the whole song up until the lowest note fits (default),
    // or move those notes to a bass track. The lowest note is taken at the 3rd percentile, so a few
    // stray low readings (octave errors) do not decide the key; they get the octave fix below.
    const BASS = TUNINGS.bass;
    const lowest = Math.min(...tun.open), highest = Math.max(...tun.open) + MAX_FRET;
    // a low reading with almost no energy at its own frequency is a chord's phantom fundamental
    // (measured: 0.001 for phantoms, 0.026 to 0.27 for real low Ds through a phone microphone)
    for (const n of notes) {
      if (n.m < lowest && energyAt(x, Math.round(n.t * SR), Math.round(n.d * SR), hz(n.m)) < 0.01) n.m += 12;
    }
    let transposed = 0, bassNotes = [];
    if (opts.low !== 'octave' && notes.some((n) => n.m < lowest)) {
      if (opts.low === 'bass' && tun.track !== 'Bass') {
        const bLow = Math.min(...BASS.open), bHigh = Math.max(...BASS.open) + MAX_FRET;
        bassNotes = notes.filter((n) => n.m < lowest)
          .map((n) => Object.assign({}, n, { m: n.m < bLow ? n.m + 12 : n.m }))
          .filter((n) => n.m >= bLow && n.m <= bHigh);
        notes = notes.filter((n) => n.m >= lowest);
      } else {
        const sorted = notes.map((n) => n.m).sort((a, b) => a - b);
        transposed = Math.max(0, Math.min(11, lowest - sorted[Math.floor(sorted.length * 0.03)]));
        if (transposed) {
          notes.forEach((n) => { n.m += transposed; });
          chords.forEach((c) => { c.root = (c.root + transposed) % 12; });
        }
      }
    }

    // what still does not fit: one octave up or down, else left out
    let shifted = 0, dropped = 0;
    notes = notes.filter((n) => {
      if (n.m < lowest && n.m + 12 <= highest) { n.m += 12; shifted++; }
      else if (n.m > highest && n.m - 12 >= lowest) { n.m -= 12; shifted++; }
      if (n.m < lowest || n.m > highest) { dropped++; return false; }
      return true;
    });
    if (!notes.length && !chords.length && !bassNotes.length) return { error: 'The notes in this recording are outside the range of the chosen instrument.' };

    // tempo from the single notes when there are enough: strums start less sharply
    const singleNotes = notes.concat(bassNotes).sort((a, b) => a.t - b.t);
    const grid = fixed
      ? { p: 60 / opts.bpm / 4, ph: opts.startAt, unit: 16 }
      : findGrid(singleNotes.length >= 8 ? singleNotes : singleNotes.concat(chords).sort((a, b) => a.t - b.t), opts.bpm);
    const { p, ph, unit } = grid;
    const barSlots = Math.max(1, Math.round(opts.num * unit / opts.den));
    const beatSlots = Math.max(1, Math.round(unit / opts.den));

    // snap to the grid; per track one note per grid step (the loudest), lasting until the next one at most
    const snap = (n) => ({ k: Math.round((n.t - ph) / p), len: Math.max(1, Math.round(n.d / p)), w: n.peak * n.d });
    const tidy = (list) => {
      list.sort((a, b) => a.k - b.k || b.w - a.w);
      const out = list.filter((e, i) => !i || e.k !== list[i - 1].k);
      out.forEach((e, i) => {
        const next = out[i + 1];
        if (!next) return;
        // on the 16th grid a plucked note fades below the detector before the next one: a gap of one
        // step counts as ringing on (else eighths read as a 16th and a 16th rest)
        if (unit === 16 && next.k - (e.k + e.len) <= 1) e.len = next.k - e.k;
        e.len = Math.max(1, Math.min(e.len, next.k - e.k));
      });
      return out;
    };
    const events = tidy(notes.map((n) => Object.assign(snap(n), { m: n.m }))
      .concat(chords.map((c) => Object.assign(snap(c), { root: c.root }))));
    const bassEvents = tidy(bassNotes.map((n) => Object.assign(snap(n), { m: n.m })));
    let all = events.concat(bassEvents);
    if (fixed) {
      // slot 0 is the downbeat after the count-in; a note played a hair early counts as on it
      all.forEach((e) => { if (e.k < 0) e.k = 0; });
    }

    // where bar 1 starts: the offset that puts the strongest notes on downbeats and beats
    let bestOff = 0, bestScore = -1;
    for (let off = 0; off < barSlots; off++) {
      let sc = 0;
      for (const e of all) {
        const r = ((e.k - off) % barSlots + barSlots) % barSlots;
        sc += e.w * (r === 0 ? 2 : r % beatSlots === 0 ? 1 : 0);
      }
      if (sc > bestScore) { bestScore = sc; bestOff = off; }
    }
    const first = Math.min(...all.map((e) => e.k));
    const start = fixed ? 0 : first - (((first - bestOff) % barSlots) + barSlots) % barSlots; // first bar's start slot
    all.forEach((e) => { e.k -= start; });

    // single notes get a lowest-cost fret path; strums get a power chord shape and its name when it changes
    const singles = events.filter((e) => e.root === undefined);
    const path = chooseFrets(singles.map((e) => e.m), tun.open);
    singles.forEach((e, i) => { e.notes = [path[i]]; });
    const bassPath = chooseFrets(bassEvents.map((e) => e.m), BASS.open);
    bassEvents.forEach((e, i) => { e.notes = [bassPath[i]]; });
    let lastName = '';
    for (const e of events) {
      if (e.root === undefined) continue;
      e.notes = powerChord(e.root, tun.open, tun.track === 'Bass');
      const name = CHORD_NAMES[e.root] + (tun.track === 'Bass' ? '' : '5');
      if (name !== lastName) e.name = name;
      lastName = name;
    }

    const totalSlots = Math.ceil(Math.max(...all.map((e) => e.k + e.len)) / barSlots) * barSlots;
    const barsOf = (list) => {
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
        while (ei < list.length && list[ei].k < b0 + barSlots) {
          const e = list[ei];
          ei++;
          if (e.k > pos) rest(e.k - pos);
          const len = Math.min(e.len, b0 + barSlots - e.k);
          const main = durationsFor(len, unit, true)[0];
          const ns = e.notes.map((nt) => nt.f + '.' + (nt.s + 1));
          const fx = [];
          if (main.dot) fx.push('d');
          if (e.name) fx.push('ch "' + e.name + '"');
          toks.push((ns.length > 1 ? '(' + ns.join(' ') + ')' : ns[0]) + '.' + main.v + (fx.length ? ' {' + fx.join(' ') + '}' : ''));
          pos = e.k + main.size;
          if (len - main.size > 0) rest(len - main.size);
        }
        if (pos < b0 + barSlots) rest(b0 + barSlots - pos);
        bars.push(toks.join(' '));
      }
      return bars;
    };
    const bars = barsOf(events);

    const bpmOut = Math.round(60 / (p * unit / 4));
    const title = String(opts.title || 'Recording').replace(/["\\\r\n]/g, '').slice(0, 80) || 'Recording';
    const sub = 'Transcribed from a recording' + (transposed ? ', ' + transposed + ' semitone' + (transposed > 1 ? 's' : '') + ' higher' : '');
    const lines = [
      '\\title "' + title + '"',
      '\\subtitle "' + sub + '"',
      '\\tempo ' + bpmOut,
      '.',
      '\\track "' + tun.track + '"',
      '\\staff {score tabs}',
      '\\instrument ' + tun.program,
      '\\tuning ' + tun.open.map(noteName).join(' '),
      '\\ts ' + opts.num + ' ' + opts.den,
      ':4 ' + bars.join(' | ') + ' |',
    ];
    if (bassEvents.length) {
      lines.push('\\track "Bass"', '\\staff {tabs}', '\\instrument ' + BASS.program,
        // ':4' ends the tuning list: a track starting with a rest such as 'r.2' right after \tuning fails to parse
        '\\tuning ' + BASS.open.map(noteName).join(' '), ':4 ' + barsOf(bassEvents).join(' | ') + ' |');
    }
    const tex = lines.join('\n');    const nChords = events.filter((e) => e.root !== undefined).length;
    return { tex, bpm: bpmOut, notes: events.length - nChords, chords: nChords, bassNotes: bassEvents.length, transposed, bars: bars.length, shifted, dropped, seconds: x.length / SR };
  }

  window.TabTranscribe = { TUNINGS, transcribe };
})();
