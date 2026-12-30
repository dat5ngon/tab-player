// Random song: bars for guitar in the picked key and time signature, a melody over a common chord progression,
// written as alphaTex.
(function () {
  'use strict';

  const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  // key signature by the pitch class of the major key (of the relative major for a minor key)
  const SIGNATURES = ['c', 'db', 'd', 'eb', 'e', 'f', 'f#', 'g', 'ab', 'a', 'bb', 'b'];
  const FLAT_SIGNATURES = ['db', 'eb', 'f', 'gb', 'ab', 'bb'];
  const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
  // scale degrees from 0, one chord a bar
  const PROGRESSIONS = {
    major: [[0, 4, 5, 3], [0, 3, 4, 0], [0, 5, 3, 4], [1, 4, 0, 0]],
    minor: [[0, 5, 2, 6], [0, 3, 4, 0], [0, 6, 5, 6]],
  };
  // per time signature: eighths between strong notes, and one-bar rhythms in eighths (negative is a rest)
  const METERS = {
    '4/4': { strong: 4, rhythms: [[2, 2, 2, 2], [2, 1, 1, 2, 2], [1, 1, 2, 1, 1, 2], [4, 2, 2], [2, 2, 4], [3, 1, 2, 2], [2, -2, 2, 2], [1, 1, 1, 1, 4]] },
    '3/4': { strong: 6, rhythms: [[2, 2, 2], [2, 1, 1, 2], [1, 1, 2, 2], [4, 2], [2, 4], [3, 1, 2], [2, -2, 2], [1, 1, 1, 1, 2]] },
    '6/8': { strong: 3, rhythms: [[3, 3], [1, 1, 1, 3], [3, 1, 1, 1], [2, 1, 2, 1], [1, 1, 1, 1, 1, 1], [3, 2, 1], [2, 1, 3], [3, -1, 1, 1]] },
  };
  // note value and dot by length in eighths
  const VALUES = { 1: [8], 2: [4], 3: [4, 'd'], 4: [2], 6: [2, 'd'], 8: [1] };
  const OPEN = [64, 59, 55, 50, 45, 40]; // standard tuning, highest string first
  const LOW = 48, HIGH = 71;             // C3 to B4: all within the first seven frets

  // options: bars 4 to 64 (16), tempo 40 to 240 quarter notes a minute (120), time '4/4' (default), '3/4' or '6/8'
  function generate(root, minor, options = {}, random = Math.random) {
    const clamp = (value, low, high, fallback) => (Number(value) ? Math.min(high, Math.max(low, Math.round(Number(value)))) : fallback);
    const count = clamp(options.bars, 4, 64, 16), tempo = clamp(options.tempo, 40, 240, 120);
    const time = METERS[options.time] ? options.time : '4/4';
    const meter = METERS[time], length4 = Number(time[0]) * 8 / Number(time[2]); // eighths in a bar
    const mode = minor ? 'minor' : 'major';
    const major = minor ? (root + 3) % 12 : root;
    const signature = minor && root === 3 ? 'gb' : SIGNATURES[major]; // Eb minor, not D# written as Eb
    const names = FLAT_SIGNATURES.includes(signature) ? FLATS : SHARPS;
    const scale = SCALES[mode];
    const pick = (list) => list[Math.floor(random() * list.length)];

    // every note of the key in range, lowest first
    const notes = [];
    for (let m = LOW; m <= HIGH; m++) if (scale.includes((m - root + 120) % 12)) notes.push(m);
    const chordTones = (degree) => [0, 2, 4].map((i) => (root + scale[(degree + i) % 7]) % 12);
    const chordName = (degree) => {
      const [r, third, fifth] = chordTones(degree);
      const t = (third - r + 12) % 12, f = (fifth - r + 12) % 12;
      return names[r] + (f === 6 ? 'dim' : t === 3 ? 'm' : '');
    };
    // the closest note to index 'at' that belongs to the chord
    const nearestOf = (at, tones) => notes.map((m, i) => i).filter((i) => tones.includes(notes[i] % 12))
      .sort((a, b) => Math.abs(a - at) - Math.abs(b - at) || a - b)[0];

    const token = (midi, eighths, chord) => {
      const [value, dot] = VALUES[eighths];
      const fx = [];
      if (dot) fx.push(dot);
      if (chord) fx.push('ch "' + chord + '"');
      let head = 'r';
      if (midi !== null) {
        const string = OPEN.findIndex((open) => midi >= open); // the highest string that reaches it: lowest fret
        head = (midi - OPEN[string]) + '.' + (string + 1);
      }
      return head + '.' + value + (fx.length ? ' {' + fx.join(' ') + '}' : '');
    };

    const progression = pick(PROGRESSIONS[mode]);
    // in every eight bars, the fifth and sixth reuse the rhythm of the first two, so the song has a shape
    const plan = [];
    for (let bar = 0; bar < count - 1; bar++) plan.push(bar % 8 === 4 || bar % 8 === 5 ? plan[bar - 4] : pick(meter.rhythms));
    let at = Math.floor(notes.length / 2);
    const bars = plan.map((rhythm, bar) => {
      const degree = progression[bar % 4], tones = chordTones(degree);
      let position = 0;
      return rhythm.map((length, i) => {
        const strong = position % meter.strong === 0;
        position += Math.abs(length);
        const chord = i === 0 ? chordName(degree) : '';
        if (length < 0) return token(null, -length, chord);
        if (strong) at = nearestOf(at + pick([-2, -1, 0, 1, 2]), tones);
        else at = Math.max(0, Math.min(notes.length - 1, at + pick([-2, -1, -1, 1, 1, 2])));
        return token(notes[at], length, chord);
      }).join(' ');
    });
    // the last bar rests on the key note
    at = nearestOf(at, [root]);
    bars.push(token(notes[at], length4, chordName(0)));

    const title = 'Random song in ' + names[root] + ' ' + mode;
    const tex = ['\\title "' + title + '"', '\\tempo ' + tempo, '.', '\\track "Guitar"', '\\staff {score tabs}',
      '\\instrument 25', '\\ks ' + signature, '\\ts ' + time.replace('/', ' '), ':4 ' + bars.join(' | ') + ' |'].join('\n');
    return { tex, title, tempo, signature };
  }

  window.TabRandom = { generate };
})();
