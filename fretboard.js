// SVG fretboard. Strings use alphaTab numbering: 1 = lowest string, drawn at the bottom like tablature.
(function () {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const INLAYS = [3, 5, 7, 9, 15, 17, 19, 21];
  const DOUBLE_INLAYS = [12, 24];
  const OPEN_W = 60;
  const MIN_FRET_W = 36; // below this the board scrolls sideways (phones)
  const MAX_FRET_W = 64;

  function noteName(midi) {
    return NOTE_NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
  }

  function el(name, attrs, parent) {
    const node = document.createElementNS(NS, name);
    for (const k in attrs) node.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(node);
    return node;
  }

  class Fretboard {
    // opts: { frets, onPick(string, fret, event, remove), scroller: element that scrolls sideways }
    constructor(host, opts) {
      this.host = host;
      this.frets = (opts && opts.frets) || 24;
      this.onPick = (opts && opts.onPick) || null;
      this.scroller = (opts && opts.scroller) || host.parentElement;
      this.tuning = [64, 59, 55, 50, 45, 40]; // alphaTab order: highest string first
      this.capo = 0;
      this.marks = [];
      this.cursorString = 0;
      this.editable = false;
      this.fretW = 52;
      this.focus = { string: 1, fret: 0 }; // keyboard position
      this.build();
      // fit the width of the panel; rebuild only when the fret width changes
      if (window.ResizeObserver) {
        let t = 0;
        new ResizeObserver(() => {
          clearTimeout(t);
          t = setTimeout(() => { if (this.calcFretW() !== this.fretW) this.build(); }, 80);
        }).observe(this.scroller);
      }
    }

    get strings() { return this.tuning.length; }

    calcFretW() {
      const avail = (this.scroller.clientWidth || 1300) - 24 - OPEN_W - 12;
      return Math.max(MIN_FRET_W, Math.min(MAX_FRET_W, Math.floor(avail / this.frets)));
    }

    setTuning(tuning, capo) {
      this.tuning = tuning && tuning.length ? tuning.slice() : [];
      this.capo = capo || 0;
      this.build();
    }

    setEditable(on) {
      this.editable = !!on;
      this.host.classList.toggle('fb-editable', this.editable);
      if (this.svg) this.svg.setAttribute('tabindex', this.editable ? '0' : '-1');
    }

    // marks: [{ string, fret, kind: 'play' | 'sel' | 'beat', dead }]
    show(marks, cursorString) {
      this.marks = marks || [];
      this.cursorString = cursorString || 0;
      this.drawMarks();
      this.revealMarks();
    }

    geometry() {
      const n = this.strings;
      const fretW = this.fretW, top = 16, gap = 26;
      const width = OPEN_W + this.frets * fretW + 12;
      const height = top * 2 + gap * Math.max(n - 1, 1) + 18;
      return { n, openW: OPEN_W, fretW, top, gap, width, height };
    }

    // x center of a fret cell; fret 0 sits left of the nut
    fretX(f) {
      return f === 0 ? OPEN_W / 2 : OPEN_W + (f - 0.5) * this.fretW;
    }

    // y of a string; string n (highest) at the top
    stringY(s) {
      return 16 + (this.strings - s) * 26;
    }

    describe(s, fret) {
      return 'String ' + (this.strings - s + 1) + ', fret ' + fret + ', ' + noteName(this.pitch(s, fret));
    }

    build() {
      this.fretW = this.calcFretW();
      this.host.innerHTML = '';
      if (!this.strings) {
        this.host.innerHTML = '<p class="fb-empty">This track has no strings (drums or a pitched instrument).</p>';
        this.svg = null;
        return;
      }
      const g = this.geometry();
      const svg = el('svg', {
        viewBox: `0 0 ${g.width} ${g.height}`, width: g.width, height: g.height, class: 'fb-svg',
        role: 'application', 'aria-roledescription': 'fretboard', 'aria-label': 'Fretboard',
        tabindex: this.editable ? '0' : '-1',
      }, this.host);
      this.svg = svg;
      const boardTop = g.top - 8, boardBottom = g.top + (g.n - 1) * g.gap + 8;
      el('rect', { x: g.openW, y: boardTop, width: this.frets * g.fretW, height: boardBottom - boardTop, class: 'fb-wood', rx: 3 }, svg);

      const midY = (boardTop + boardBottom) / 2;
      for (const f of INLAYS) if (f <= this.frets) el('circle', { cx: this.fretX(f), cy: midY, r: 6, class: 'fb-inlay' }, svg);
      for (const f of DOUBLE_INLAYS) if (f <= this.frets) {
        el('circle', { cx: this.fretX(f), cy: midY - g.gap, r: 6, class: 'fb-inlay' }, svg);
        el('circle', { cx: this.fretX(f), cy: midY + g.gap, r: 6, class: 'fb-inlay' }, svg);
      }

      for (let f = 1; f <= this.frets; f++) {
        const x = g.openW + f * g.fretW;
        el('line', { x1: x, y1: boardTop, x2: x, y2: boardBottom, class: 'fb-fret' }, svg);
        const t = el('text', { x: this.fretX(f), y: g.height - 4, class: 'fb-fretnum' }, svg);
        t.textContent = f;
      }
      el('rect', { x: g.openW - 4, y: boardTop, width: 6, height: boardBottom - boardTop, class: 'fb-nut' }, svg);

      if (this.capo > 0 && this.capo <= this.frets) {
        const x = g.openW + (this.capo - 0.5) * g.fretW;
        el('rect', { x: x - 7, y: boardTop - 4, width: 14, height: boardBottom - boardTop + 8, rx: 5, class: 'fb-capo' }, svg);
      }

      this.cursorLayer = el('g', {}, svg);
      // thin (high) strings on top, thick (low) strings at the bottom, like tablature
      const nameOf = (s) => NOTE_NAMES[(this.openPitch(s) % 12 + 12) % 12];
      for (let s = 1; s <= g.n; s++) {
        const y = this.stringY(s);
        const width = 0.8 + ((g.n - s) / Math.max(g.n - 1, 1)) * 2.6;
        el('line', { x1: g.openW, y1: y, x2: g.openW + this.frets * g.fretW, y2: y, class: 'fb-string', 'stroke-width': width.toFixed(2) }, svg);
        const label = el('text', { x: 6, y: y + 4, class: 'fb-open' }, svg);
        // the highest string is lowercase when it shares its name with the lowest (e over E)
        label.textContent = s === g.n && g.n > 1 && nameOf(s) === nameOf(1) ? nameOf(s).toLowerCase() : nameOf(s);
      }

      this.markLayer = el('g', {}, svg);
      this.focusRing = el('circle', { r: 13, class: 'fb-focus' }, svg);
      this.focusRing.style.display = 'none';
      this.hover = el('g', { class: 'fb-hover' }, svg);
      el('circle', { r: 10 }, this.hover);
      this.hoverText = el('text', { y: 4 }, this.hover);
      this.hover.style.display = 'none';

      svg.addEventListener('pointermove', (e) => this.onMove(e));
      svg.addEventListener('pointerleave', () => { this.hover.style.display = 'none'; });
      svg.addEventListener('click', (e) => {
        this.hover.style.display = 'none';
        const pos = this.posFromEvent(e);
        if (pos && this.onPick) this.onPick(pos.string, pos.fret, e, false);
      });
      svg.addEventListener('contextmenu', (e) => {
        const pos = this.posFromEvent(e);
        if (pos && this.onPick && this.editable) { e.preventDefault(); this.onPick(pos.string, pos.fret, e, true); }
      });
      svg.addEventListener('keydown', (e) => this.onKey(e));
      svg.addEventListener('focus', () => {
        if (this.cursorString) this.focus.string = this.cursorString;
        this.moveFocus(0, 0);
      });
      svg.addEventListener('blur', () => { this.focusRing.style.display = 'none'; });
      this.drawMarks();
    }

    openPitch(s) {
      return this.tuning[this.strings - s];
    }

    pitch(s, fret) {
      return this.openPitch(s) + fret + this.capo;
    }

    posFromEvent(e) {
      if (!this.svg) return null;
      const g = this.geometry();
      const r = this.svg.getBoundingClientRect();
      const x = (e.clientX - r.left) * (g.width / r.width);
      const y = (e.clientY - r.top) * (g.height / r.height);
      const s = g.n - Math.round((y - g.top) / g.gap);
      if (s < 1 || s > g.n) return null;
      const fret = x < g.openW ? 0 : Math.floor((x - g.openW) / g.fretW) + 1;
      if (fret > this.frets) return null;
      return { string: s, fret };
    }

    onMove(e) {
      const pos = this.posFromEvent(e);
      if (!pos) { this.hover.style.display = 'none'; return; }
      this.hover.style.display = '';
      this.hover.setAttribute('transform', `translate(${this.fretX(pos.fret)},${this.stringY(pos.string)})`);
      this.hoverText.textContent = pos.fret;
      this.host.title = this.describe(pos.string, pos.fret);
    }

    // keyboard: arrows move, Enter/Space places a note, Delete removes the note on that string
    onKey(e) {
      if (!this.editable) return;
      const k = e.key;
      if (k === 'ArrowLeft') this.moveFocus(0, -1);
      else if (k === 'ArrowRight') this.moveFocus(0, 1);
      else if (k === 'ArrowUp') this.moveFocus(1, 0);
      else if (k === 'ArrowDown') this.moveFocus(-1, 0);
      else if (k === 'Home') this.moveFocus(0, -this.frets);
      else if (k === 'End') this.moveFocus(0, this.frets);
      else if (k === 'Enter' || k === ' ') { if (this.onPick) this.onPick(this.focus.string, this.focus.fret, e, false); }
      else if (k === 'Delete' || k === 'Backspace') { if (this.onPick) this.onPick(this.focus.string, this.focus.fret, e, true); }
      else return;
      e.preventDefault();
      e.stopPropagation();
    }

    moveFocus(ds, df) {
      const f = this.focus;
      f.string = Math.min(Math.max(f.string + ds, 1), this.strings);
      f.fret = Math.min(Math.max(f.fret + df, 0), this.frets);
      this.focusRing.style.display = '';
      this.focusRing.setAttribute('cx', this.fretX(f.fret));
      this.focusRing.setAttribute('cy', this.stringY(f.string));
      this.svg.setAttribute('aria-label', 'Fretboard. ' + this.describe(f.string, f.fret) + '. Enter places a note, Delete removes it.');
      this.scrollToX(this.fretX(f.fret), this.fretX(f.fret));
    }

    // on narrow screens keep the notes being shown inside the visible part of the board
    revealMarks() {
      if (!this.svg || !this.marks.length) return;
      const xs = this.marks.map((m) => this.fretX(Math.min(m.fret, this.frets)));
      this.scrollToX(Math.min(...xs), Math.max(...xs));
    }

    scrollToX(minX, maxX) {
      const sc = this.scroller;
      if (!sc || sc.scrollWidth <= sc.clientWidth) return;
      const pad = 40;
      const left = sc.scrollLeft, right = left + sc.clientWidth;
      if (minX - pad >= left && maxX + pad <= right) return;
      const target = (minX + maxX) / 2 - sc.clientWidth / 2;
      sc.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
    }

    drawMarks() {
      if (!this.svg) return;
      this.markLayer.innerHTML = '';
      this.cursorLayer.innerHTML = '';
      const g = this.geometry();
      if (this.cursorString >= 1 && this.cursorString <= g.n) {
        const y = this.stringY(this.cursorString);
        el('rect', { x: 0, y: y - g.gap / 2 + 2, width: g.width, height: g.gap - 4, rx: 4, class: 'fb-cursor' }, this.cursorLayer);
      }
      for (const m of this.marks) {
        if (m.string < 1 || m.string > g.n) continue;
        const grp = el('g', { class: 'fb-mark fb-' + (m.kind || 'play'), transform: `translate(${this.fretX(Math.min(m.fret, this.frets))},${this.stringY(m.string)})` }, this.markLayer);
        el('circle', { r: 11 }, grp);
        const t = el('text', { y: 4 }, grp);
        t.textContent = m.dead ? 'x' : noteName(this.pitch(m.string, m.fret)).replace(/-?\d+$/, '');
      }
    }
  }

  window.Fretboard = Fretboard;
  window.Fretboard.noteName = noteName;
})();
