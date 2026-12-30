// Spoken or written metronome: beat numbers or rhythm syllables while a song plays, shown large on
// screen and said with the clips in voice/ (generated speech), or with a soft tick.
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const Q = 960;          // ticks per quarter note
  const STRONG = 1.25, MEDIUM = 1, WEAK = 0.7; // counted words
  const LOUDNESS = { syn: 1.25, co: 0.7, pa: 0.7, sh: 0.4, h: 0.25 }; // 'syn' is stressed, rests are quiet; clips peak at 0.8
  const AHEAD = 0.15;     // seconds scheduled ahead of the player position
  const MODES = ['off', 'count', 'rhythm'];

  // ---------- what to say when (ticks in playback order) ----------

  // How one beat is counted, from the notes and rests that start in it or fill it: triplets 'tri plet',
  // sixteenths 'e and a', eighths 'and', else the number alone.
  function division(beats, from, length) {
    if (beats.some((b) => b.triplet !== null && b.start < from + length && b.start + b.dur > from)) return [null, 'trip', 'plet'];
    const offsets = beats.map((b) => b.start - from).filter((o) => o > 0 && o < length);
    if (offsets.some((o) => o % (length / 2))) return [null, 'e', 'and', 'a'];
    return offsets.length ? [null, 'and'] : [null];
  }

  // num / den: time signature; bars shorter than that (pickups) count up to the last beat.
  // beats: as for rhythmEvents, from the start of the bar
  function countEvents(start, end, num, den, pickup, beats, out) {
    const beat = Q * 4 / den;
    const skipped = pickup ? Math.max(0, num - Math.ceil((end - start) / beat)) : 0;
    for (let k = 0; start + k * beat < end; k++) {
      const parts = division(beats, k * beat, beat);
      parts.forEach((word, i) => {
        const tick = start + k * beat + i * beat / parts.length;
        const n = (k + skipped) % num;
        // beat 1 is the strongest, beat 3 of 4/4 next
        const level = word ? WEAK : n === 0 ? STRONG : n === 2 && num === 4 && den === 4 ? MEDIUM : WEAK;
        if (tick >= end) return;
        // a rest is 'sh' where it starts and 'h' on each further beat, instead of the count
        const at = tick - start;
        const rest = beats.find((b) => b.rest && b.start <= at + 1 && at + 1 < b.start + b.dur);
        if (!rest) out.push({ tick, word: word || String(n + 1), level });
        else if (at - rest.start < 2) out.push({ tick, word: 'sh' });
        else if (i === 0) out.push({ tick, word: 'h' });
      });
    }
  }

  // beats: { start, dur, triplet (0-2 or null), silent, rest } from the start of the bar
  function rhythmEvents(start, beats, out) {
    const say = (b, word, later = 0) => { if (!b.silent) out.push({ tick: start + b.start + later, word }); };
    for (let i = 0; i < beats.length; i++) {
      const b = beats[i], next = beats[i + 1], third = beats[i + 2];
      // a rest is 'sh', drawn out with an 'h' on each further beat; a tied note stays silent
      if (b.rest) {
        out.push({ tick: start + b.start, word: 'sh' });
        for (let t = Q; t < b.dur; t += Q) out.push({ tick: start + b.start + t, word: 'h' });
      } else if (b.triplet !== null) say(b, ['tri', 'o', 'la'][b.triplet]);
      else if (b.dur === Q / 2 && b.start % Q === 0 && next && next.dur === Q && third && third.dur === Q / 2 && !b.silent && !next.silent && !third.silent) {
        say(b, 'syn'); say(next, 'co'); say(third, 'pa');
        i += 2;
      } else if (b.dur === Q / 4 && b.start % Q === 0 && next && next.dur === Q / 2 && third && third.dur === Q / 4 && !b.silent && !next.silent && !third.silent) {
        say(b, 'syn'); say(next, 'co'); say(third, 'pa'); // sixteenth, eighth, sixteenth
        i += 2;
      } else if (b.dur === Q * 3 / 4 && b.start % Q === 0 && next && next.dur === Q / 4) {
        say(b, 'tim'); say(next, 'ka'); // dotted eighth and sixteenth
        i++;
      } else if (b.dur <= Q / 4) say(b, b.start % (Q / 2) ? 'ki' : 'ti');
      else if (b.dur < Q) say(b, 'ti');
      else if (b.dur === Q) say(b, 'ta');
      else if (b.dur === Q * 1.5) say(b, 'tum');
      // whole beats are counted out: a half note is 'ta-2', a whole note 'ta-2-3-4'
      else if (b.dur % Q === 0 && b.dur <= Q * 12) { say(b, 'ta'); for (let n = 1; n * Q < b.dur; n++) say(b, String(n + 1), n * Q); }
      else say(b, 'taa');
    }
  }

  function barBeats(bar) {
    let triplet = 0;
    return bar.voices[0].beats.filter((b) => !b.isEmpty && !b.graceType).map((b) => {
      const isTriplet = b.tupletNumerator === 3;
      const position = isTriplet ? triplet++ % 3 : null;
      if (!isTriplet) triplet = 0;
      return {
        start: b.playbackStart,
        dur: b.playbackDuration,
        triplet: position,
        silent: b.isRest || (b.notes.length > 0 && b.notes.every((n) => n.isTieDestination)),
        rest: b.isRest,
      };
    });
  }

  function buildEvents(lookups, trackIndex, mode) {
    const out = [];
    for (const l of lookups) {
      const mb = l.masterBar;
      if (mode === 'off') continue;
      const beats = barBeats(mb.score.tracks[trackIndex].staves[0].bars[mb.index]);
      if (mode === 'rhythm') rhythmEvents(l.start, beats, out);
      else countEvents(l.start, l.end, mb.timeSignatureNumerator, mb.timeSignatureDenominator, mb.isAnacrusis, beats, out);
    }
    return out;
  }

  // ---------- clips ----------

  let ctx = null;
  const clips = new Map(); // word -> AudioBuffer
  const context = () => {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state !== 'running') ctx.resume();
    return ctx;
  };

  // The word without the silence around it, so it starts on the beat; null for an empty clip.
  function trim(buffer) {
    const x = buffer.getChannelData(0), rate = buffer.sampleRate;
    let peak = 0;
    for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
    if (peak < 0.02) return null;
    const floor = peak * 0.08;
    let from = 0, to = x.length - 1;
    while (from < to && Math.abs(x[from]) < floor) from++;
    while (to > from && Math.abs(x[to]) < floor) to--;
    from = Math.max(0, from - Math.round(rate * 0.005));
    to = Math.min(x.length, to + Math.round(rate * 0.03));
    const out = context().createBuffer(1, to - from, rate);
    const y = out.getChannelData(0);
    for (let i = 0; i < y.length; i++) y[i] = x[from + i] * (0.8 / peak);
    return out;
  }

  // every word, fetched once when the voice is first used
  const WORDS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', 'and', 'e', 'a',
    'ta', 'ti', 'ki', 'tri', 'o', 'la', 'tum', 'tim', 'ka', 'taa', 'syn', 'co', 'pa', 'sh', 'h', 'trip', 'plet'];
  let loading = null;
  function loadClips() {
    if (!loading) {
      loading = Promise.all(WORDS.map(async (word) => {
        const response = await fetch('voice/' + word + '.wav');
        if (!response.ok) throw new Error(response.status + ' for ' + word);
        const buffer = trim(await context().decodeAudioData(await response.arrayBuffer()));
        if (buffer) clips.set(word, buffer);
      })).catch((e) => { loading = null; console.warn('Voice clips not loaded: ' + (e && e.message || e)); });
    }
    return loading;
  }

  // ---------- playing along ----------

  let mode = 'off';
  try { const saved = localStorage.getItem('tabPlayerVoice'); if (MODES.includes(saved)) mode = saved; } catch (e) { /* private mode */ }
  let output = 'voice'; // 'voice' (spoken, and text), 'text' (silent) or 'tick' (text and a soft tick)
  try { const saved = localStorage.getItem('tabPlayerVoiceOut'); if (saved === 'text' || saved === 'tick') output = saved; } catch (e) { /* private mode */ }
  let volume = 1; // of the click, the spoken words and the soft tick, 0 to 2
  try { const saved = localStorage.getItem('tabPlayerVoiceVolume'); if (saved !== null && Number(saved) >= 0 && Number(saved) <= 2) volume = Number(saved); } catch (e) { /* private mode */ }
  let timers = [], hideTimer = 0;

  let events = null, builtFor = null;
  let done = null;    // ticks up to here are scheduled
  let wrapped = null; // the same after the loop point, scheduled ahead
  let lastTick = 0;
  let playing = [];

  function silence() {
    for (const s of playing) { try { s.stop(); } catch (e) { /* already stopped */ } }
    playing = [];
    timers.forEach(clearTimeout);
    timers = [];
    clearTimeout(hideTimer);
    $('voiceShow').hidden = true;
    done = wrapped = null;
  }

  function showWord(word) {
    const box = $('voiceShow');
    box.textContent = word === 'taa' ? 'ta-a' : word === 'trip' ? 'tri' : word;
    box.hidden = false;
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { box.hidden = true; }, 600);
  }

  function tickSound(at, level = 1) {
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.frequency.value = 900;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, 0.08 * level * volume), at + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.04);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.05);
    playing.push(osc);
    osc.onended = () => { playing = playing.filter((s) => s !== osc); };
  }

  function emit(word, at, level) {
    timers.push(setTimeout(() => { timers.shift(); showWord(word); }, Math.max(0, (at - ctx.currentTime) * 1000)));
    if (output === 'voice') speak(word, at, level);
    else if (output === 'tick' && word !== 'sh' && word !== 'h') tickSound(at, level);
  }

  function speak(word, at, level) {
    const buffer = clips.get(word);
    if (!buffer) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    // capped where the loudest clip would distort
    gain.gain.value = Math.min(1.25, (level || LOUDNESS[word] || 1) * volume);
    source.connect(gain).connect(ctx.destination);
    // one word at a time
    for (const s of playing) { try { s.stop(at); } catch (e) { /* already stopped */ } }
    source.start(at);
    source.onended = () => { playing = playing.filter((s) => s !== source); };
    playing.push(source);
  }

  // Schedules the words in [from, to), heard when the player reaches them.
  function schedule(from, to, offset, tick, secondsPerTick) {
    for (const e of events) {
      if (e.tick >= from && e.tick < to) emit(e.word, ctx.currentTime + Math.max(0, (e.tick + offset - tick) * secondsPerTick), e.level);
    }
  }

  function onPosition(pos) {
    const player = window.tabPlayer, api = player.api;
    if (mode === 'off' || !player.state.playing) return;
    // the loop going round is reported as a seek too; its first words are already scheduled
    const looped = wrapped !== null && pos.currentTick < lastTick && pos.currentTick < (api.playbackRange ? api.playbackRange.startTick : 0) + Q / 4;
    if (pos.isSeek && !looped) {
      // a speed change is also reported as a seek, without moving: what is scheduled stays
      if (Math.abs(pos.currentTick - lastTick) <= Q / 8) return;
      silence(); lastTick = pos.currentTick; return;
    }
    const lookups = api.tickCache && api.tickCache.masterBars;
    if (!lookups || !lookups.length || !ctx) return;
    const key = mode + ':' + player.state.trackIndex;
    if (!events || builtFor !== key) { events = buildEvents(lookups, player.state.trackIndex, mode); builtFor = key; }
    const tick = pos.currentTick;
    if (tick < lastTick) { done = wrapped; wrapped = null; } // the loop went round
    lastTick = tick;
    const range = api.playbackRange;
    const first = range ? range.startTick : 0;
    const end = range ? range.endTick : lookups[lookups.length - 1].end;
    const secondsPerTick = 60 / (pos.modifiedTempo * Q);
    const horizon = tick + AHEAD / secondsPerTick;
    const from = done === null ? Math.max(first, tick - 100) : done;
    const to = Math.min(horizon, end);
    if (to > from) { schedule(from, to, 0, tick, secondsPerTick); done = to; }
    if (api.isLooping && horizon > end) {
      const start = wrapped === null ? first : wrapped;
      const until = first + (horizon - end);
      if (until > start) { schedule(start, until, end - first, tick, secondsPerTick); wrapped = until; }
    }
  }

  // ---------- dialog ----------

  const dialog = $('voiceDialog');

  function note() {
    $('voiceStatus').textContent = mode === 'off' ? 'Counting is off.'
      : output === 'voice' ? 'Ready. Press play to hear it.' : 'Ready. Press play to see it.';
  }

  // the button is lit when the click or the count is on
  function light() {
    $('metronome').setAttribute('aria-pressed', String(mode !== 'off' || $('metroClick').checked));
  }

  function setMode(next) {
    mode = next;
    try { localStorage.setItem('tabPlayerVoice', mode); } catch (e) { /* private mode */ }
    light();
    silence();
  }

  $('metronome').onclick = () => {
    if ($('btnRecord').getAttribute('aria-pressed') === 'true') { window.alert('Stop recording first.'); return; }
    if (window.tabPlayer.state.playing) window.tabPlayer.api.pause();
    context();
    loadClips();
    $('voiceMode').value = mode;
    $('voiceOut').value = output;
    showVolume();
    note();
    dialog.showModal();
  };
  const clickVolume = () => { window.tabPlayer.api.metronomeVolume = $('metroClick').checked ? volume : 0; };
  function showVolume() {
    $('metroVolume').value = Math.round(volume * 100);
    $('metroVolumeLabel').textContent = Math.round(volume * 100) + '%';
  }
  $('metroClick').onchange = () => { clickVolume(); light(); };
  $('metroVolume').oninput = (e) => {
    volume = Number(e.target.value) / 100;
    try { localStorage.setItem('tabPlayerVoiceVolume', String(volume)); } catch (err) { /* private mode */ }
    showVolume();
    clickVolume();
  };
  $('voiceMode').onchange = (e) => { setMode(e.target.value); note(); };
  $('voiceOut').onchange = (e) => {
    output = e.target.value;
    try { localStorage.setItem('tabPlayerVoiceOut', output); } catch (err) { /* private mode */ }
    silence();
    note();
  };
  $('voiceClose').onclick = () => dialog.close();
  dialog.addEventListener('close', silence);

  light();
  window.tabPlayer.api.playerPositionChanged.on(onPosition);
  window.tabPlayer.api.playerStateChanged.on((e) => { if (e.state !== 1) silence(); });
  window.tabPlayer.api.midiLoaded.on(() => { events = null; });
  // iOS starts audio only from a tap or key press
  for (const type of ['pointerdown', 'keydown']) {
    document.addEventListener(type, () => { if (mode !== 'off') { context(); loadClips(); } }, true);
  }

  window.TabVoice = { buildEvents, countEvents, rhythmEvents, trim };
})();
