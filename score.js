// Practice: a rhythm score (records the user playing along to clicks, finds where their notes start and
// compares that with the shown track; timing only, the recording is not kept), or looped playback that
// speeds up after every round.
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const Q = 960;                  // ticks per quarter note
  const RATE = 22050;             // analysis sample rate
  const N = 1024, HOP = 128;      // 46 ms window, 5.8 ms steps
  const ON = 0.07, NEAR = 0.15;   // seconds: on time, and early or late
  const MAX_SECONDS = 300;

  // ---------- note starts in a recording ----------

  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j |= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const p = i + k, q = p + len / 2;
          const xr = re[q] * cr - im[q] * ci, xi = re[q] * ci + im[q] * cr;
          re[q] = re[p] - xr; im[q] = im[p] - xi;
          re[p] += xr; im[p] += xi;
          const next = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = next;
        }
      }
    }
  }

  // Times in seconds where a new note starts: peaks in the rise of the spectrum (spectral flux).
  function detectOnsets(x, rate) {
    let peak = 0;
    for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
    if (peak < 0.01) return [];
    const re = new Float64Array(N), im = new Float64Array(N);
    let last = new Float64Array(N / 2), now = new Float64Array(N / 2);
    const flux = [], level = [];
    for (let s = -N / 2; s + N / 2 < x.length; s += HOP) {
      let energy = 0;
      for (let i = 0; i < N; i++) {
        const v = (x[s + i] || 0) / peak;
        re[i] = v * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
        im[i] = 0;
        energy += v * v;
      }
      fft(re, im);
      let rise = 0;
      for (let k = 2; k < N / 2; k++) {
        now[k] = Math.log(1 + 10 * Math.hypot(re[k], im[k]));
        if (now[k] > last[k]) rise += now[k] - last[k];
      }
      flux.push(rise);
      level.push(Math.sqrt(energy / N));
      const swap = last; last = now; now = swap;
    }
    let max = 0;
    for (const f of flux) max = Math.max(max, f);
    const out = [];
    for (let i = 1; i < flux.length - 1; i++) {
      let top = true, sum = 0, n = 0;
      for (let j = Math.max(0, i - 5); j <= Math.min(flux.length - 1, i + 5); j++) if (flux[j] > flux[i]) top = false;
      for (let j = Math.max(0, i - 25); j < Math.min(flux.length, i + 8); j++) { sum += flux[j]; n++; }
      const loud = Math.max(level[i], level[i + 1], level[i + 2] || 0, level[i + 3] || 0);
      if (!top || loud < 0.04 || flux[i] < sum / n * 1.4 + max * 0.08) continue;
      const t = (i * HOP) / rate;
      if (!out.length || t - out[out.length - 1] >= 0.08) out.push(t);
    }
    return out;
  }

  // ---------- comparing with the song ----------

  // expected, played: note start times in seconds, ascending. Each expected note takes the closest
  // unused played one within reach; the reach never covers half the gap to the next note.
  function pair(expected, played, offset) {
    let from = 0;
    return expected.map((t, i) => {
      const gap = Math.min(i ? t - expected[i - 1] : Infinity, i + 1 < expected.length ? expected[i + 1] - t : Infinity);
      const reach = Math.min(NEAR, gap * 0.6);
      let best = -1;
      for (let j = from; j < played.length && played[j] - offset <= t + reach; j++) {
        if (played[j] - offset >= t - reach && (best < 0 || Math.abs(played[j] - offset - t) < Math.abs(played[best] - offset - t))) best = j;
      }
      if (best < 0) return { error: null, grade: 'missed' };
      from = best + 1;
      const error = played[best] - offset - t;
      const on = Math.abs(error) <= Math.min(ON, gap * 0.3);
      return { error, grade: on ? 'on' : error < 0 ? 'early' : 'late' };
    });
  }

  // The delay of speaker and microphone is unknown, so the shift that fits the take best is taken out
  // (-150 to +350 ms). A player who is early or late on every note by the same amount is not marked down.
  function compare(expected, played) {
    const fit = (offset) => pair(expected, played, offset)
      .reduce((sum, r) => sum + (r.error === null ? 0 : 1 - Math.abs(r.error) / (NEAR * 2)), 0);
    let offset = 0.1, best = fit(offset);
    for (let ms = -150; ms <= 350; ms += 5) {
      const value = fit(ms / 1000);
      // a clearly better fit wins; otherwise the shift closest to a usual device delay
      if (value > best + 0.25 || (value > best - 1e-9 && Math.abs(ms / 1000 - 0.1) < Math.abs(offset - 0.1))) { offset = ms / 1000; best = Math.max(best, value); }
    }
    const errors = pair(expected, played, offset).map((r) => r.error).filter((e) => e !== null).sort((a, b) => a - b);
    if (errors.length) offset += errors[errors.length >> 1];
    const notes = pair(expected, played, offset);
    const count = (grade) => notes.filter((r) => r.grade === grade).length;
    const on = count('on'), early = count('early'), late = count('late'), missed = count('missed');
    const extra = played.filter((t) => t - offset >= expected[0] - NEAR).length - (notes.length - missed);
    const percent = Math.round(100 * (on + (early + late) / 2) / (notes.length + extra));
    return { percent, on, early, late, missed, extra, offset, notes };
  }

  // ---------- what the song asks for ----------

  // Note and beat-click times (seconds from the first downbeat) for the range, in playback order.
  function songTimes(lookups, trackIndex, range, speed) {
    const first = range ? range.startTick : 0;
    const end = range ? range.endTick : lookups[lookups.length - 1].end;
    const notes = [], clicks = [], map = [];
    let time = 0, countIn = null;
    for (const l of lookups) {
      if (l.end <= first || l.start >= end) continue;
      const mb = l.masterBar;
      const from = Math.max(l.start, first), to = Math.min(l.end, end);
      const spt = 60 / (l.tempoChanges[0].tempo * speed * Q);
      const beat = Q * 4 / mb.timeSignatureDenominator;
      const at = (tick) => time + (tick - from) * spt;
      if (!countIn) countIn = { beats: mb.timeSignatureNumerator, seconds: beat * spt };
      for (let t = l.start; t < to; t += beat) if (t >= from) clicks.push({ time: at(t), accent: t === l.start });
      for (const b of mb.score.tracks[trackIndex].staves[0].bars[mb.index].voices[0].beats) {
        const tick = l.start + b.playbackStart;
        if (tick < from || tick >= to || b.isRest || b.isEmpty || b.graceType) continue;
        if (b.notes.length && b.notes.every((n) => n.isTieDestination)) continue;
        notes.push({ time: at(tick), tick, bar: mb.index + 1 });
      }
      map.push({ time, tick: from, spt });
      time += (to - from) * spt;
    }
    return { notes, clicks, map, countIn, duration: time };
  }

  // ---------- taking a recording ----------

  const dialog = $('scoreDialog');
  let take = null;

  function say(text) { if ($('takeText').textContent !== text) $('takeText').textContent = text; }

  function end() {
    if (!take) return;
    const t = take;
    take = null;
    clearInterval(t.timer);
    if (t.rec && t.rec.state !== 'inactive') t.rec.stop();
    if (t.stream) t.stream.getTracks().forEach((s) => s.stop());
    if (t.ctx) t.ctx.close();
    $('takeBar').hidden = true;
  }

  function click(ctx, at, accent) {
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.frequency.value = accent ? 1600 : 1100;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(accent ? 0.5 : 0.3, at + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.06);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.08);
  }

  async function analyse(blob) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    let buf;
    try {
      buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    } finally {
      ctx.close();
    }
    const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(buf.duration * RATE)), RATE);
    const src = off.createBufferSource();
    src.buffer = buf;
    src.connect(off.destination);
    src.start();
    return detectOnsets((await off.startRendering()).getChannelData(0), RATE);
  }

  async function start() {
    const player = window.tabPlayer, api = player.api;
    const lookups = api.tickCache && api.tickCache.masterBars;
    if (!lookups || !lookups.length) return;
    const song = songTimes(lookups, player.state.trackIndex, api.playbackRange, api.playbackSpeed);
    if (!song.notes.length) { $('scoreStatus').textContent = 'There are no notes to play in this stretch of the track.'; return; }
    if (song.duration > MAX_SECONDS) { $('scoreStatus').textContent = 'That is more than 5 minutes. Loop a part or select some bars first.'; return; }
    const guide = $('scoreClick').checked;
    const t = take = { timer: 0, stream: null, rec: null, ctx: null };
    dialog.close();
    $('takeBar').hidden = false;
    say('Starting the microphone...');
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) throw new Error('This browser cannot record from the microphone.');
      // made before the first await: iOS only starts audio inside the tap
      t.ctx = new (window.AudioContext || window.webkitAudioContext)();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      if (take !== t) { stream.getTracks().forEach((s) => s.stop()); return; }
      t.stream = stream;
      await t.ctx.resume();
      const rec = t.rec = new MediaRecorder(stream);
      const chunks = [];
      rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      await new Promise((resolve) => { rec.onstart = resolve; rec.start(); });
      if (take !== t) return;
      const ctx = t.ctx;
      const recorded = ctx.currentTime; // recording time 0 on the audio clock
      const lead = recorded + 0.3;
      for (let i = 0; i < song.countIn.beats; i++) click(ctx, lead + i * song.countIn.seconds, i === 0);
      const downbeat = lead + song.countIn.beats * song.countIn.seconds;
      if (guide) for (const c of song.clicks) click(ctx, downbeat + c.time, c.accent);
      t.timer = setInterval(() => {
        const now = ctx.currentTime - downbeat;
        if (now < 0) { say('Count-in: ' + Math.max(1, Math.floor((ctx.currentTime - lead) / song.countIn.seconds) + 1)); return; }
        if (now > song.duration + 0.6) { finish(); return; }
        let i = 0;
        while (i + 1 < song.map.length && song.map[i + 1].time <= now) i++;
        const bar = song.map[i];
        if (now < song.duration) api.tickPosition = Math.round(bar.tick + (now - bar.time) / bar.spt); // moves the cursor
        say('Play! ' + Math.min(100, Math.round(100 * now / song.duration)) + '%');
      }, 80);

      const finish = async () => {
        clearInterval(t.timer);
        const stopped = new Promise((resolve) => { rec.onstop = resolve; });
        rec.stop();
        await stopped;
        if (take !== t) return;
        say('Scoring...');
        try {
          const skip = downbeat - recorded;
          // the count-in clicks are before the first note
          const played = (await analyse(new Blob(chunks, { type: rec.mimeType || 'audio/webm' })))
            .map((s) => s - skip).filter((s) => s > -0.1);
          if (take !== t) return;
          end();
          showResult(song, played);
        } catch (e) {
          end();
          open('Could not score the recording: ' + (e && e.message || e));
        }
      };
    } catch (e) {
      if (take !== t) return;
      end();
      const n = e && e.name;
      open(n === 'NotAllowedError' || n === 'SecurityError' ? 'Microphone access was blocked. Allow it for this site in the browser settings.'
        : n === 'NotFoundError' ? 'No microphone was found.' : 'Could not record: ' + (e && e.message || e));
    }
  }

  // ---------- loop and speed up ----------

  let trainer = null;

  function setSpeed(percent) {
    $('speed').value = percent;
    $('speed').dispatchEvent(new Event('input'));
  }

  function showRound() {
    say(`Round ${trainer.round}: ${trainer.speed}%` + (trainer.speed < trainer.to ? `, up to ${trainer.to}%` : ''));
  }

  function endTrainer() {
    if (!trainer) return;
    const t = trainer;
    trainer = null;
    $('takeBar').hidden = true;
    setSpeed(t.before);
    if (!t.looped && $('loop').getAttribute('aria-pressed') === 'true') $('loop').click();
  }

  function startTrainer() {
    const api = window.tabPlayer.api;
    // the speed slider moves in steps of 5
    const value = (id) => ($(id).value = Math.round(Number($(id).value) / 5) * 5, Number($(id).value));
    const from = value('speedFrom'), step = value('speedStep'), to = value('speedTo');
    if (!(from >= 25 && to <= 200 && from <= to && step >= 5)) { $('scoreStatus').textContent = 'Use speeds from 25 to 200% in steps of 5, with the start no higher than the end.'; return; }
    dialog.close();
    endTrainer();
    const looped = $('loop').getAttribute('aria-pressed') === 'true';
    trainer = { speed: from, step, to, round: 1, last: 0, looped, before: Math.round(api.playbackSpeed * 100) };
    if (!looped) $('loop').click();
    setSpeed(from);
    $('takeBar').hidden = false;
    showRound();
    api.stop();
    // start from the beginning of the stretch being looped
    api.tickPosition = api.playbackRange ? api.playbackRange.startTick : 0;
    api.play();
  }

  // the loop went round when the position falls from the end of the stretch back to its start
  function onPosition(pos) {
    if (!trainer) return;
    const api = window.tabPlayer.api, range = api.playbackRange;
    const first = range ? range.startTick : 0;
    const end = range ? range.endTick : pos.endTick;
    if (pos.currentTick < trainer.last && pos.currentTick <= first + Q && trainer.last >= end - Q) {
      trainer.round++;
      trainer.speed = Math.min(trainer.to, trainer.speed + trainer.step);
      setSpeed(trainer.speed);
      showRound();
    }
    trainer.last = pos.currentTick;
  }

  // ---------- dialog ----------

  function showResult(song, played) {
    const result = $('scoreResult');
    result.textContent = '';
    if (!played.length) { open('No notes were heard. Play closer to the microphone and try again.'); return; }
    const r = compare(song.notes.map((n) => n.time), played);
    open('');
    const big = document.createElement('p');
    big.className = 'score-percent';
    big.textContent = r.percent + '%';
    const sum = document.createElement('p');
    sum.className = 'score-summary';
    sum.textContent = `${r.on} on time, ${r.early} early, ${r.late} late, ${r.missed} missed, ${r.extra} extra, of ${r.notes.length} notes.`;
    const list = document.createElement('ol');
    list.className = 'score-bars';
    let row = null, bar = null;
    r.notes.forEach((note, i) => {
      if (song.notes[i].bar !== bar) {
        bar = song.notes[i].bar;
        row = document.createElement('li');
        const label = document.createElement('span');
        label.textContent = 'Bar ' + bar;
        row.appendChild(label);
        list.appendChild(row);
      }
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'score-note ' + note.grade;
      const ms = note.error === null ? '' : ' ' + (note.error > 0 ? '+' : '') + Math.round(note.error * 1000);
      chip.textContent = note.grade === 'on' ? '✓' : note.grade === 'missed' ? '✗' : note.grade + ms;
      chip.setAttribute('aria-label', note.grade + (ms ? ',' + ms + ' milliseconds' : ''));
      chip.onclick = () => { window.tabPlayer.api.tickPosition = song.notes[i].tick; dialog.close(); };
      row.appendChild(chip);
    });
    result.append(big, sum, list);
    $('scoreStart').textContent = 'Try again';
    result.hidden = false;
  }

  function open(message) {
    const api = window.tabPlayer.api;
    $('scoreStatus').textContent = message;
    const speeding = $('practiceMode').value === 'speed';
    const stretch = api.playbackRange ? 'the looped part or selected bars' : 'the whole song';
    $('scoreRange').textContent = speeding ? `Loops ${stretch}, faster after each round.`
      : `Scores ${stretch} of the track shown, at ${Math.round(api.playbackSpeed * 100)}% speed.`;
    $('scoreOptions').hidden = speeding;
    $('scoreResult').hidden = speeding;
    $('speedOptions').hidden = !speeding;
    $('scoreStart').textContent = !speeding && $('scoreResult').firstChild ? 'Try again' : 'Start';
    if (!dialog.open) dialog.showModal();
  }

  $('btnPractice').onclick = () => {
    if ($('btnRecord').getAttribute('aria-pressed') === 'true') { window.alert('Stop recording first.'); return; }
    end();
    endTrainer();
    if (window.tabPlayer.state.playing) window.tabPlayer.api.pause();
    open('');
  };
  $('practiceMode').onchange = () => open('');
  $('scoreStart').onclick = () => {
    if ($('practiceMode').value === 'speed') { startTrainer(); return; }
    $('scoreResult').textContent = '';
    start();
  };
  $('scoreClose').onclick = () => dialog.close();
  $('takeStop').onclick = () => {
    end();
    if (trainer) { window.tabPlayer.api.pause(); endTrainer(); }
  };
  const leave = () => { end(); endTrainer(); };
  // playing the song drops a take; the player's Stop button ends the speed-up loop
  window.tabPlayer.api.playerStateChanged.on((e) => { if (e.state === 1) end(); });
  window.tabPlayer.api.playerPositionChanged.on(onPosition);
  $('btnStop').addEventListener('click', endTrainer);
  $('loop').addEventListener('click', () => { if (trainer && $('loop').getAttribute('aria-pressed') !== 'true') { trainer.looped = true; endTrainer(); } });
  window.tabPlayer.api.scoreLoaded.on(() => { leave(); $('scoreResult').textContent = ''; });
  $('btnBack').addEventListener('click', leave);
  $('btnRecord').addEventListener('click', leave);
  document.addEventListener('visibilitychange', () => { if (document.hidden) end(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && take) end(); });

  window.TabScore = { detectOnsets, compare, songTimes };
})();
