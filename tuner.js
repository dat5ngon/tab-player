// Guitar and bass tuner: listens through the microphone, finds the pitch (YIN) and shows how far
// it is from the nearest or picked open string. Songs are not changed; nothing is recorded.
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const noteName = (m) => NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const FMIN = 30, FMAX = 500; // below a 5-string bass B, above any open string
  const IN_TUNE = 5;           // cents
  const HOLD_MS = 1500;        // the last reading stays this long after the string fades

  // Pitch of the samples in Hz, or 0 when there is no clear note.
  function detectPitch(x, rate) {
    let energy = 0;
    for (let i = 0; i < x.length; i++) energy += x[i] * x[i];
    if (Math.sqrt(energy / x.length) < 0.004) return 0;
    const tauMin = Math.floor(rate / FMAX);
    const tauMax = Math.ceil(rate / FMIN);
    const w = Math.min(4096, x.length - tauMax - 2);
    const d = new Float64Array(tauMax + 2);
    const cm = new Float64Array(tauMax + 2);
    let run = 0, best = 0;
    cm[0] = 1;
    for (let t = 1; t <= tauMax + 1; t++) {
      let sum = 0;
      for (let i = 0; i < w; i++) { const v = x[i] - x[i + t]; sum += v * v; }
      d[t] = sum;
      run += sum;
      cm[t] = run ? sum * t / run : 1;
      // stop at the bottom of the first clear dip
      if (best) { if (cm[t] >= cm[best]) break; best = t; } else if (t >= tauMin && t <= tauMax && cm[t] < 0.15) best = t;
    }
    if (!best || best > tauMax) return 0;
    const a = d[best - 1], b = d[best], c = d[best + 1];
    const den = a - 2 * b + c;
    return rate / (best + (den ? (a - c) / (2 * den) : 0));
  }

  // The string a pitch belongs to and how far off it is. Without a picked string, the nearest one;
  // with one, readings an octave away (a strong overtone) count for it.
  function reading(freq, open, picked) {
    const midi = 69 + 12 * Math.log2(freq / 440);
    let string = picked;
    if (string === null) {
      string = 0;
      open.forEach((m, i) => { if (Math.abs(midi - m) < Math.abs(midi - open[string])) string = i; });
    }
    let off = midi - open[string];
    if (picked !== null && Math.abs(Math.abs(off) - 12) < 1) off -= Math.sign(off) * 12;
    return { string, cents: Math.round(off * 100) };
  }

  const dialog = $('tunerDialog');
  let strings = [], picked = null, session = null, run = 0;

  // open-string MIDI pitches, lowest first, by option value
  let tunings = {};

  function fillTunings() {
    const select = $('tunerTuning');
    const last = select.value;
    select.length = 0;
    tunings = {};
    const add = (key, label, open) => { tunings[key] = open; select.add(new Option(label, key)); };
    const state = window.tabPlayer && window.tabPlayer.state;
    const track = state && state.score && state.score.tracks[state.trackIndex];
    const staff = track && track.staves[0];
    if (staff && !staff.isPercussion && staff.tuning.length) {
      const open = staff.tuning.slice().reverse();
      add('track', 'This track (' + open.map((m) => NAMES[m % 12]).join(' ') + ')', open);
    }
    for (const [key, t] of Object.entries(window.TabTranscribe.TUNINGS)) add(key, t.label, t.open.slice().reverse());
    select.value = tunings.track ? 'track' : tunings[last] ? last : 'standard';
    setTuning();
  }

  function setTuning() {
    strings = tunings[$('tunerTuning').value];
    picked = null;
    const box = $('tunerStrings');
    box.textContent = '';
    strings.forEach((m, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pill';
      b.textContent = noteName(m);
      b.setAttribute('aria-pressed', 'false');
      b.onclick = () => {
        picked = picked === i ? null : i;
        [...box.children].forEach((c, j) => c.setAttribute('aria-pressed', String(j === picked)));
        show(null);
      };
      box.appendChild(b);
    });
    show(null);
  }

  function say(text) {
    if ($('tunerAdvice').textContent !== text) $('tunerAdvice').textContent = text;
  }

  function show(freq) {
    const meter = $('tunerMeter');
    [...$('tunerStrings').children].forEach((c) => c.classList.remove('heard'));
    if (!freq) {
      meter.className = 'tuner-meter idle';
      $('tunerNote').textContent = picked === null ? '–' : noteName(strings[picked]);
      $('tunerHz').textContent = picked === null ? '' : hz(strings[picked]).toFixed(1) + ' Hz';
      say(session ? 'Pluck one string.' : '');
      return;
    }
    const { string, cents } = reading(freq, strings, picked);
    const ok = Math.abs(cents) <= IN_TUNE;
    meter.className = 'tuner-meter' + (ok ? ' ok' : '');
    $('tunerNeedle').style.left = 50 + Math.max(-50, Math.min(50, cents)) + '%';
    $('tunerNote').textContent = noteName(strings[string]);
    $('tunerHz').textContent = freq.toFixed(1) + ' Hz' + (ok ? '' : ', ' + (cents > 0 ? '+' : '') + cents + ' cents');
    $('tunerStrings').children[string].classList.add('heard');
    say(ok ? 'In tune' : cents < 0 ? 'Too low: tune up' : 'Too high: tune down');
  }

  function stop() {
    run++;
    if (!session) return;
    clearInterval(session.timer);
    session.stream.getTracks().forEach((t) => t.stop());
    session.ctx.close();
    session = null;
  }

  async function listen() {
    stop();
    const mine = run;
    let ctx, stream;
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('unsupported');
      // made before the first await: iOS only starts audio inside the tap
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      if (mine !== run) throw new Error('closed');
      await ctx.resume();
    } catch (e) {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      if (ctx) ctx.close();
      if (mine !== run) return;
      const n = e && e.name;
      say(n === 'NotAllowedError' || n === 'SecurityError' ? 'Microphone access was blocked. Allow it for this site in the browser settings, then open the tuner again.'
        : n === 'NotFoundError' ? 'No microphone was found.' : 'This browser cannot use the microphone here.');
      return;
    }
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 8192;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    const recent = [];
    let heardAt = 0;
    session = { ctx, stream, timer: 0 };
    session.timer = setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      const f = detectPitch(samples, ctx.sampleRate);
      const now = performance.now();
      if (f) {
        // a new note starts a new median, so the needle does not average two strings
        if (recent.length && Math.abs(Math.log2(f / recent[recent.length - 1])) > 0.08) recent.length = 0;
        recent.push(f);
        if (recent.length > 5) recent.shift();
        heardAt = now;
        show(recent.slice().sort((a, b) => a - b)[recent.length >> 1]);
      } else if (heardAt && now - heardAt > HOLD_MS) {
        heardAt = 0;
        recent.length = 0;
        show(null);
      }
    }, 80);
    show(null);
  }

  function open() {
    if ($('btnRecord').getAttribute('aria-pressed') === 'true') { window.alert('Stop recording first.'); return; }
    const player = window.tabPlayer;
    if (player && player.state.playing) player.api.pause();
    fillTunings();
    dialog.showModal();
    say('Allow the microphone to start.');
    listen();
  }

  $('btnTuner').onclick = open;
  $('emptyTuner').onclick = open;
  $('tunerTuning').onchange = setTuning;
  $('tunerClose').onclick = () => dialog.close();
  dialog.addEventListener('close', stop);
  // the microphone is not kept open in the background
  document.addEventListener('visibilitychange', () => { if (document.hidden && dialog.open) dialog.close(); });

  window.TabTuner = { detectPitch, reading };
})();
