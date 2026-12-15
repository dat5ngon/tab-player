// SVG fretboard. Strings use alphaTab numbering: 1 = lowest string, drawn at the bottom like tablature.
(function () {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const INLAYS = [3, 5, 7, 9, 15, 17, 19, 21];
  const DOUBLE_INLAYS = [12, 24];
  const RIGHT_PAD = 6;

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
      this.openW = 60;
      this.gap = 26;          // distance between strings
      this.vertical = false;  // nut at the top, low string on the left (portrait phones)
      this.focus = { string: 1, fret: 0 }; // keyboard position
      this.build();
      // always span the long edge of the panel; rebuild when it changes
      if (window.ResizeObserver) {
        let t = 0;
        new ResizeObserver(() => {
          clearTimeout(t);
          t = setTimeout(() => {
            const gap = this.gap;
            if (Math.abs(this.calcFretW() - this.fretW) > 0.5 || gap !== this.gap) this.build();
          }, 60);
        }).observe(this.scroller);
      }
    }

    get strings() { return this.tuning.length; }

    // The frets share the long edge of the panel (its width, or its height when vertical).
    calcFretW() {
      const cs = getComputedStyle(this.scroller);
      const inner = this.vertical
        ? (this.scroller.clientHeight || 600) - parseFloat(cs.paddingTop || 0) - parseFloat(cs.paddingBottom || 0)
        : (this.scroller.clientWidth || 1300) - parseFloat(cs.paddingLeft || 0) - parseFloat(cs.paddingRight || 0);
      // short screens (landscape phones) get closer strings so the score keeps some height
      this.gap = this.vertical ? 22 : (window.innerHeight < 500 ? 18 : 26);
      this.openW = this.vertical ? 50 : (inner < 700 ? 34 : 60);
      return Math.max(8, (inner - this.openW - RIGHT_PAD) / this.frets);
    }

    setVertical(on) {
      if (this.vertical === !!on) return;
      this.vertical = !!on;
      this.build();
    }

    // sizes that follow the fret width so marks never overlap on narrow boards
    sizes() {
      const w = this.fretW;
      return {
        markR: Math.max(5, Math.min(11, w * 0.42, this.gap * 0.45)),
        font: Math.max(7, Math.min(11, w * 0.4, this.gap * 0.42)),
        inlayR: Math.max(2.5, Math.min(6, w * 0.22)),
        numEvery: w < 18 ? 'inlays' : 'all',
      };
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
      const fretW = this.fretW, top = 16, gap = this.gap;
      const width = this.openW + this.frets * fretW + RIGHT_PAD;
      const height = top * 2 + gap * Math.max(n - 1, 1) + 18;
      return { n, openW: this.openW, fretW, top, gap, width, height };
    }

    // x center of a fret cell; fret 0 sits left of the nut
    fretX(f) {
      return f === 0 ? this.openW / 2 : this.openW + (f - 0.5) * this.fretW;
    }

    // y of a string; string n (highest) at the top
    stringY(s) {
      return 16 + (this.strings - s) * this.gap;
    }

    // Text that stays upright when the board is turned: a group at (x, y), counter-rotated when vertical
    text(parent, x, y, content, cls, size) {
      const grp = el('g', { transform: `translate(${x},${y})` + (this.vertical ? ' rotate(-90)' : '') }, parent);
      const t = el('text', { y: (size || 11) * 0.36, class: cls, 'text-anchor': 'middle' }, grp);
      if (size) t.setAttribute('font-size', size);
      t.textContent = content;
      return t;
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
      const z = this.sizes();
      const [vw, vh] = this.vertical ? [g.height, g.width] : [g.width, g.height];
      const outer = el('svg', {
        viewBox: `0 0 ${vw} ${vh}`, width: vw, height: vh, class: 'fb-svg' + (this.vertical ? ' fb-vertical' : ''),
        role: 'application', 'aria-roledescription': 'fretboard', 'aria-label': 'Fretboard',
        tabindex: this.editable ? '0' : '-1',
      }, this.host);
      this.svg = outer;
      // everything is drawn horizontally; when vertical this quarter turn puts the nut at the top and the low string on the left
      const svg = el('g', { transform: this.vertical ? `matrix(0 1 -1 0 ${g.height} 0)` : '' }, outer);
      const boardTop = g.top - 8, boardBottom = g.top + (g.n - 1) * g.gap + 8;
      el('rect', { x: g.openW, y: boardTop, width: this.frets * g.fretW, height: boardBottom - boardTop, class: 'fb-wood', rx: 3 }, svg);

      const midY = (boardTop + boardBottom) / 2;
      for (const f of INLAYS) if (f <= this.frets) el('circle', { cx: this.fretX(f), cy: midY, r: z.inlayR, class: 'fb-inlay' }, svg);
      for (const f of DOUBLE_INLAYS) if (f <= this.frets) {
        el('circle', { cx: this.fretX(f), cy: midY - g.gap, r: z.inlayR, class: 'fb-inlay' }, svg);
        el('circle', { cx: this.fretX(f), cy: midY + g.gap, r: z.inlayR, class: 'fb-inlay' }, svg);
      }

      for (let f = 1; f <= this.frets; f++) {
        const x = g.openW + f * g.fretW;
        el('line', { x1: x, y1: boardTop, x2: x, y2: boardBottom, class: 'fb-fret' }, svg);
        // on narrow boards number only the inlay frets
        if (z.numEvery === 'all' || INLAYS.includes(f) || DOUBLE_INLAYS.includes(f) || f === 1) {
          this.text(svg, this.fretX(f), g.height - 8, f, 'fb-fretnum');
        }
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
        // the highest string is lowercase when it shares its name with the lowest (e over E)
        const name = s === g.n && g.n > 1 && nameOf(s) === nameOf(1) ? nameOf(s).toLowerCase() : nameOf(s);
        this.text(svg, this.vertical ? 9 : (this.openW < 50 ? 8 : 11), y, name, 'fb-open', 12);
      }

      this.markLayer = el('g', {}, svg);
      this.focusRing = el('circle', { r: z.markR + 2, class: 'fb-focus' }, svg);
      this.focusRing.style.display = 'none';
      this.hover = el('g', { class: 'fb-hover' }, svg);
      el('circle', { r: z.markR - 1 }, this.hover);
      this.hoverText = el('text', { y: z.font * 0.36, 'font-size': z.font, transform: this.vertical ? 'rotate(-90)' : '' }, this.hover);
      this.hover.style.display = 'none';

      outer.addEventListener('pointermove', (e) => this.onMove(e));
      outer.addEventListener('pointerleave', () => { this.hover.style.display = 'none'; });
      outer.addEventListener('click', (e) => {
        this.hover.style.display = 'none';
        const pos = this.posFromEvent(e);
        if (pos && this.onPick) this.onPick(pos.string, pos.fret, e, false);
      });
      outer.addEventListener('contextmenu', (e) => {
        const pos = this.posFromEvent(e);
        if (pos && this.onPick && this.editable) { e.preventDefault(); this.onPick(pos.string, pos.fret, e, true); }
      });
      outer.addEventListener('keydown', (e) => this.onKey(e));
      outer.addEventListener('focus', () => {
        // the keyboard position ring is for keyboard users only, not after a tap or click
        if (!outer.matches(':focus-visible')) return;
        if (this.cursorString) this.focus.string = this.cursorString;
        this.moveFocus(0, 0);
      });
      outer.addEventListener('blur', () => { this.focusRing.style.display = 'none'; });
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
      const [vw, vh] = this.vertical ? [g.height, g.width] : [g.width, g.height];
      const px = (e.clientX - r.left) * (vw / r.width);
      const py = (e.clientY - r.top) * (vh / r.height);
      // undo the quarter turn: screen down is along the frets, screen left is toward the low string
      const x = this.vertical ? py : px;
      const y = this.vertical ? g.height - px : py;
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
      // first key press: start from the selected string if the ring is not showing yet
      if (this.focusRing.style.display === 'none' && this.cursorString) this.focus.string = this.cursorString;
      const k = e.key;
      const v = this.vertical;
      if (k === 'ArrowLeft') v ? this.moveFocus(-1, 0) : this.moveFocus(0, -1);
      else if (k === 'ArrowRight') v ? this.moveFocus(1, 0) : this.moveFocus(0, 1);
      else if (k === 'ArrowUp') v ? this.moveFocus(0, -1) : this.moveFocus(1, 0);
      else if (k === 'ArrowDown') v ? this.moveFocus(0, 1) : this.moveFocus(-1, 0);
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
      const z = this.sizes();
      if (this.cursorString >= 1 && this.cursorString <= g.n) {
        const y = this.stringY(this.cursorString);
        el('rect', { x: 0, y: y - g.gap / 2 + 2, width: g.width, height: g.gap - 4, rx: 4, class: 'fb-cursor' }, this.cursorLayer);
      }
      for (const m of this.marks) {
        if (m.string < 1 || m.string > g.n) continue;
        const grp = el('g', { class: 'fb-mark fb-' + (m.kind || 'play'), transform: `translate(${this.fretX(Math.min(m.fret, this.frets))},${this.stringY(m.string)})` }, this.markLayer);
        el('circle', { r: z.markR }, grp);
        const t = el('text', { y: z.font * 0.36, 'font-size': z.font, transform: this.vertical ? 'rotate(-90)' : '' }, grp);
        t.textContent = m.dead ? 'x' : noteName(this.pitch(m.string, m.fret)).replace(/-?\d+$/, '');
      }
    }
  }

  window.Fretboard = Fretboard;
  window.Fretboard.noteName = noteName;
})();
