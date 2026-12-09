/* Clunossys weboldal: futtató a komponensekhez.
   A komponensek sablonja és kódja a design canvasból jön, változtatás nélkül. Ez a fájl adja alájuk azt,
   amit a canvason a szerkesztő ad: kitölti a sablon {{...}} helyeit, kezeli a feltételes részeket (sc-if),
   a beágyazott komponenseket (dc-import), az eseményeket és az állapotot (setState). */
(function () {
  'use strict';
  var REG = window.__CNS_COMPONENTS = window.__CNS_COMPONENTS || {};
  var SSR = !!window.__CNS_SSR;
  var EVENTS = { change: 'input' };

  function DCLogic() { this.props = {}; }
  DCLogic.prototype.setState = function (part) {
    var next = {}, k, cur = this.state || {};
    for (k in cur) { next[k] = cur[k]; }
    for (k in part) { next[k] = part[k]; }
    this.state = next;
    if (this.__inst) { this.__inst.update(); }
  };
  window.DCLogic = DCLogic;

  // Egy {{...}} hely értéke: szó szerinti érték (true, false, null, szám, 'szöveg') vagy útvonal a renderVals eredményében
  function ev(expr, vals) {
    expr = expr.trim();
    if (expr === 'true') { return true; }
    if (expr === 'false') { return false; }
    if (expr === 'null' || expr === 'undefined') { return null; }
    if (/^-?\d+(\.\d+)?$/.test(expr)) { return parseFloat(expr); }
    var q = expr.charAt(0);
    if ((q === '"' || q === "'") && expr.charAt(expr.length - 1) === q) { return expr.slice(1, -1); }
    var parts = expr.split('.'), v = vals;
    for (var i = 0; i < parts.length; i++) {
      if (v === null || v === undefined) { return null; }
      v = v[parts[i]];
    }
    return v === undefined ? null : v;
  }
  // "szöveg {{a}} szöveg" darabokra: [szöveg, {expr}, szöveg]
  function split(str) {
    var out = [], re = /\{\{([^}]*)\}\}/g, last = 0, m;
    while ((m = re.exec(str))) {
      if (m.index > last) { out.push(str.slice(last, m.index)); }
      out.push({ expr: m[1] });
      last = re.lastIndex;
    }
    if (last < str.length) { out.push(str.slice(last)); }
    return out;
  }
  function whole(parts) { return parts.length === 1 && typeof parts[0] !== 'string'; }
  function join(parts, vals) {
    var s = '';
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (typeof p === 'string') { s += p; } else { var v = ev(p.expr, vals); s += (v === null || v === false) ? '' : String(v); }
    }
    return s;
  }
  function parse(html) {
    var t = document.createElement('template');
    t.innerHTML = html;
    return t.content;
  }

  // Egy hatókör: a sablon egy darabjának kötései. Az sc-if tartalma saját hatókört kap, ami a feltétellel együtt él.
  function Scope(inst) { this.inst = inst; this.ups = []; this.kids = []; this.blocks = []; }
  Scope.prototype.run = function (vals) { for (var i = 0; i < this.ups.length; i++) { this.ups[i](vals); } };
  Scope.prototype.each = function (fn) {
    this.kids.forEach(function (k) { k.each(fn); });
    this.blocks.forEach(function (b) { if (b.scope) { b.scope.each(fn); } });
  };

  function walk(parent, scope) {
    var inst = scope.inst;
    Array.prototype.slice.call(parent.childNodes).forEach(function (n) {
      if (n.nodeType === 3) {
        if (n.nodeValue.indexOf('{{') < 0) { return; }
        var tp = split(n.nodeValue), lastT = null;
        scope.ups.push(function (vals) { var s = join(tp, vals); if (s !== lastT) { lastT = s; n.nodeValue = s; } });
        return;
      }
      if (n.nodeType !== 1) { return; }
      var tag = n.localName;
      if (tag === 'sc-if') {
        var cond = split(n.getAttribute('value') || '')[0];
        var anchor = document.createComment('');
        var tpl = document.createDocumentFragment();
        while (n.firstChild) { tpl.appendChild(n.firstChild); }
        parent.replaceChild(anchor, n);
        var block = { nodes: [], scope: null };
        scope.blocks.push(block);
        scope.ups.push(function (vals) {
          var on = !!(cond && ev(cond.expr, vals));
          if (on && !block.scope) {
            var frag = tpl.cloneNode(true);
            block.scope = new Scope(inst);
            walk(frag, block.scope);
            block.scope.run(vals);
            block.nodes = Array.prototype.slice.call(frag.childNodes);
            anchor.parentNode.insertBefore(frag, anchor);
            if (inst.mounted) { block.scope.each(function (c) { c.didMount(); }); }
          } else if (!on && block.scope) {
            block.scope.each(function (c) { c.willUnmount(); });
            block.nodes.forEach(function (x) { if (x.parentNode) { x.parentNode.removeChild(x); } });
            block.nodes = []; block.scope = null;
          } else if (on) {
            block.scope.run(vals);
          }
        });
        return;
      }
      if (tag === 'dc-import') {
        var name = n.getAttribute('name');
        var spec = [];
        Array.prototype.slice.call(n.attributes).forEach(function (a) {
          if (a.name === 'name' || a.name.indexOf('hint-') === 0) { return; }
          spec.push({ name: a.name.replace(/-([a-z])/g, function (m0, c) { return c.toUpperCase(); }), parts: split(a.value) });
        });
        var props = function (vals) {
          var p = {};
          spec.forEach(function (s) { p[s.name] = whole(s.parts) ? ev(s.parts[0].expr, vals) : join(s.parts, vals); });
          return p;
        };
        var child = new Inst(name, props(inst.vals));
        parent.replaceChild(child.build(), n);
        scope.kids.push(child);
        scope.ups.push(function (vals) {
          if (!child.built) { return; }
          var np = props(vals), ch = false, k;
          for (k in np) { if (np[k] !== child.comp.props[k]) { ch = true; } }
          if (ch) { child.comp.props = np; child.update(); }
        });
        return;
      }
      Array.prototype.slice.call(n.attributes).forEach(function (a) {
        var an = a.name, av = a.value;
        if (an.indexOf('hint-') === 0) { n.removeAttribute(an); return; }
        if (av.indexOf('{{') < 0) { return; }
        var parts = split(av);
        if (/^on[a-z]+$/.test(an) && whole(parts)) {
          n.removeAttribute(an);
          var type = an.slice(2); type = EVENTS[type] || type;
          n.addEventListener(type, function (e) { var f = ev(parts[0].expr, inst.vals); if (typeof f === 'function') { f(e); } });
          return;
        }
        var lastA;
        n.removeAttribute(an);
        scope.ups.push(function (vals) {
          var v = whole(parts) ? ev(parts[0].expr, vals) : join(parts, vals);
          if (v === true) { v = ''; }
          if (v === false || v === undefined) { v = null; }
          if (v !== null) { v = String(v); }
          if (v === lastA) { return; }
          lastA = v;
          if (v === null) { n.removeAttribute(an); } else { n.setAttribute(an, v); }
        });
      });
      walk(n, scope);
    });
  }

  function Inst(name, props) {
    var def = REG[name];
    if (!def) { throw new Error('Nincs ilyen komponens: ' + name); }
    this.name = name; this.def = def;
    this.comp = new def.cls();
    this.comp.props = props || {};
    this.comp.__inst = this;
    this.built = false; this.mounted = false;
  }
  Inst.prototype.build = function () {
    this.vals = this.comp.renderVals() || {};
    var frag = parse(this.def.tpl);
    this.scope = new Scope(this);
    walk(frag, this.scope);
    this.scope.run(this.vals);
    this.built = true;
    return frag;
  };
  Inst.prototype.update = function () {
    if (!this.built) { return; }
    this.vals = this.comp.renderVals() || {};
    this.scope.run(this.vals);
    if (this.mounted && !SSR && this.comp.componentDidUpdate) { this.comp.componentDidUpdate(); }
    if (window.__CNS_AFTER) { window.__CNS_AFTER(); }
  };
  Inst.prototype.each = function (fn) { this.scope.each(fn); fn(this); };
  Inst.prototype.didMount = function () {
    if (this.mounted) { return; }
    this.mounted = true;
    if (!SSR && this.comp.componentDidMount) { this.comp.componentDidMount(); }
  };
  Inst.prototype.willUnmount = function () {
    if (!this.mounted) { return; }
    this.mounted = false;
    if (!SSR && this.comp.componentWillUnmount) { this.comp.componentWillUnmount(); }
  };
  Inst.prototype.setProps = function (part) {
    var np = {}, k;
    for (k in this.comp.props) { np[k] = this.comp.props[k]; }
    for (k in part) { np[k] = part[k]; }
    this.comp.props = np;
    this.update();
  };

  // Egy oldal felépítése a megadott elembe: az előre renderelt tartalom helyére a működő komponensek kerülnek
  window.__CNS_MOUNT = function (el, name, props) {
    var root = new Inst(name, props);
    var frag = root.build();
    while (el.firstChild) { el.removeChild(el.firstChild); }
    el.appendChild(frag);
    root.each(function (c) { c.didMount(); });
    if (window.__CNS_AFTER) { window.__CNS_AFTER(); }
    return root;
  };
})();

/* ---- Fejlec (a canvasból) ---- */
(function () {
var DCLogic = window.DCLogic;
class Component extends DCLogic {
  // Logó-animáció görgetésre ("Clunossys logó: görgetős átalakulás"), csak élő módban (live).
  // Időzítés változatlan: 260 ms út, 260 ms összehúzódás, 440 ms átadás, 140 ms után 320 ms C-ből c, összesen 720 ms.
  componentDidMount() {
    if (!this.props.live) { return; }
    this.onScroll = this.onScroll.bind(this);
    this.onWheel = this.onWheel.bind(this);
    this.onTouchStart = this.onTouchStart.bind(this);
    this.onTouchMove = this.onTouchMove.bind(this);
    this.measure = this.measure.bind(this);
    this.step = this.step.bind(this);
    var T = { travel: 260, collapse: 260, handover: 440, caseDelay: 140, caseMs: 320 };
    var dur = T.travel + Math.max(T.collapse, T.caseDelay + T.caseMs, T.handover);
    this.K = {
      DURATION: dur,
      TRAVEL_END: T.travel / dur,
      HANDOVER_END: (T.travel + T.handover) / dur,
      COLLAPSE_END: (T.travel + T.collapse) / dur,
      CASE_START: (T.travel + T.caseDelay) / dur,
      CASE_END: (T.travel + T.caseDelay + T.caseMs) / dur,
      CNS_LIFT: 0.09, C_BEARING: 0.045, C_HIDE: 0.135, HALF: 5, SWIPE_MIN: 12
    };
    this.progress = 0; this.target = 0; this.lastTime = null; this.frame = null; this.touchY = null;
    this.caseRatio = 0.75; this.points = []; this.lengths = []; this.total = 0; this.exitX = 0; this.underDist = 20;
    this.attach(0);
  }
  attach(tries) {
    var self = this;
    var root = document.getElementById(this.uid);
    if (!root || !root.querySelector('.lw')) {
      if (tries < 60) { requestAnimationFrame(function () { self.attach(tries + 1); }); }
      return;
    }
    this.rootEl = root;
    this.logoEl = root.querySelector('.logo');
    this.markEl = root.querySelector('.logo-mark');
    this.clewEl = root.querySelector('.logo-run');
    this.homeEl = root.querySelector('.logo-home');
    this.wordEl = root.querySelector('.lw');
    this.reduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    window.addEventListener('scroll', this.onScroll, { passive: true });
    window.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('touchstart', this.onTouchStart, { passive: true });
    window.addEventListener('touchmove', this.onTouchMove, { passive: true });
    window.addEventListener('resize', this.measure);
    if (document.fonts && document.fonts.ready) { document.fonts.ready.then(this.measure); }
    if (!this.atTop()) { this.target = 1; this.progress = 1; }
    this.measure();
  }
  componentWillUnmount() {
    clearTimeout(this.closeT);
    clearTimeout(this.settleT);
    if (!this.rootEl) { return; }
    window.removeEventListener('scroll', this.onScroll);
    window.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('touchstart', this.onTouchStart);
    window.removeEventListener('touchmove', this.onTouchMove);
    window.removeEventListener('resize', this.measure);
    if (this.frame !== null) { cancelAnimationFrame(this.frame); }
  }
  clamp(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  smooth(v) { return v * v * (3 - 2 * v); }
  atTop() {
    var sc = document.scrollingElement || document.documentElement;
    return sc.scrollTop <= 0 && (window.scrollY || 0) <= 0;
  }
  measure() {
    var logo = this.logoEl, mark = this.markEl, word = this.wordEl;
    if (!logo || !mark || !word || !word.isConnected) { return; }
    logo.style.transform = 'none';
    var groups = Array.prototype.slice.call(word.querySelectorAll('.x'));
    var caps = Array.prototype.slice.call(word.querySelectorAll('.sw')).map(function (el) {
      return { el: el, lo: el.querySelector('.a'), up: el.querySelector('.b') };
    });
    groups.forEach(function (el) { el.style.width = ''; el.style.opacity = ''; el.style.visibility = ''; });
    caps.forEach(function (c) { c.el.style.width = ''; c.lo.style.transform = ''; c.up.style.transform = ''; });
    this.groups = groups;
    this.caps = caps;
    this.widths = groups.map(function (el) { return el.getBoundingClientRect().width; });
    this.capWidths = caps.map(function (c) { return [c.lo.getBoundingClientRect().width, c.up.getBoundingClientRect().width]; });
    var ws = getComputedStyle(word);
    var fsize = parseFloat(ws.fontSize);
    var lineH = parseFloat(ws.lineHeight) || fsize * 1.3;
    this.ctx = this.ctx || document.createElement('canvas').getContext('2d');
    this.ctx.font = ws.fontWeight + ' ' + ws.fontSize + ' ' + ws.fontFamily;
    var big = this.ctx.measureText('C');
    var small = this.ctx.measureText('c');
    var ratio = small.actualBoundingBoxAscent / big.actualBoundingBoxAscent;
    this.caseRatio = isFinite(ratio) && ratio > 0.4 && ratio < 1 ? ratio : 0.75;
    var asc = big.fontBoundingBoxAscent, desc = big.fontBoundingBoxDescent;
    var baseline = asc && desc ? (lineH - (asc + desc)) / 2 + asc : lineH * 0.76;
    caps.forEach(function (c) {
      c.lo.style.transformOrigin = '0 ' + baseline.toFixed(2) + 'px';
      c.up.style.transformOrigin = '0 ' + baseline.toFixed(2) + 'px';
    });
    var m = mark.getBoundingClientRect();
    var first = caps.length ? caps[0].el.getBoundingClientRect() : word.getBoundingClientRect();
    var scale = m.width / 96;
    var hitX = (first.left - m.left + fsize * this.K.C_BEARING) / scale;
    this.exitX = hitX - this.K.HALF;
    // A kifutó négyzet a C bal szára alatt tűnik el: a szár közepénél (a betű bal szélétől 0,135 em-re; a Sora 700 C szára
    // 0,04 és 0,21 em között van) levágjuk, így a betű belső nyílásában már nem bukkan fel. A vágás éle a szár alatt van, nem látszik.
    this.hideX = (first.left - m.left + fsize * this.K.C_HIDE) / scale;
    this.underDist = (first.width / scale) * 0.5;
    this.points = [[48, 48], [23.5, 48], [23.5, 72.5], [72.5, 72.5], [72.5, 48], [hitX - this.K.HALF, 48]];
    this.lengths = [];
    this.total = 0;
    for (var i = 1; i < this.points.length; i++) {
      var d = Math.abs(this.points[i][0] - this.points[i - 1][0]) + Math.abs(this.points[i][1] - this.points[i - 1][1]);
      this.lengths.push(d);
      this.total += d;
    }
    logo.style.transform = '';
    this.paint(this.progress);
  }
  pointAt(t) {
    var dist = t * this.total;
    for (var i = 0; i < this.lengths.length; i++) {
      if (dist <= this.lengths[i] || i === this.lengths.length - 1) {
        var f = this.lengths[i] ? this.clamp(dist / this.lengths[i]) : 1;
        return [this.points[i][0] + (this.points[i + 1][0] - this.points[i][0]) * f, this.points[i][1] + (this.points[i + 1][1] - this.points[i][1]) * f];
      }
      dist -= this.lengths[i];
    }
    return this.points[this.points.length - 1];
  }
  paint(p) {
    var K = this.K, self = this;
    if (!this.rootEl || !this.groups) { return; }
    var t = this.clamp(p / K.TRAVEL_END);
    var q = this.clamp((p - K.TRAVEL_END) / (K.COLLAPSE_END - K.TRAVEL_END));
    var u = this.smooth(this.clamp((p - K.CASE_START) / (K.CASE_END - K.CASE_START)));
    this.rootEl.style.setProperty('--p', p.toFixed(4));
    var h = this.clamp((p - K.TRAVEL_END) / (K.HANDOVER_END - K.TRAVEL_END));
    var fade = this.smooth(h);
    var pos = h > 0 ? [this.exitX + this.underDist * (1 - Math.pow(1 - h, 3)), 48] : this.pointAt(t);
    this.clewEl.setAttribute('transform', 'translate(' + (pos[0] - 48).toFixed(2) + ' ' + (pos[1] - 48).toFixed(2) + ')');
    // ami a négyzetből a C szárának közepén túl lenne, az nem látszik: a négyzet a szár alá csúszva fogy el
    var side = 2 * K.HALF;
    var vis = this.hideX === undefined ? side : this.hideX - (pos[0] - K.HALF);
    this.clewEl.setAttribute('width', (vis < 0 ? 0 : (vis > side ? side : vis)).toFixed(2));
    this.clewEl.style.opacity = (1 - fade).toFixed(3);
    var homeX = 23.5 + (48 - 23.5) * this.smooth(h);
    this.homeEl.setAttribute('transform', 'translate(' + (homeX - 48).toFixed(2) + ' 0)');
    this.homeEl.style.opacity = fade.toFixed(3);
    this.caps.forEach(function (c, i) {
      var w = self.capWidths[i];
      c.el.style.width = (w[0] + (w[1] - w[0]) * u).toFixed(2) + 'px';
      var bigScale = 1 + (self.caseRatio - 1) * u;
      var smallScale = 1 / self.caseRatio + (1 - 1 / self.caseRatio) * u;
      var mix = self.clamp((u - 0.2) / 0.6);
      c.lo.style.transform = u > 0 ? 'scale(' + bigScale.toFixed(4) + ')' : '';
      c.up.style.transform = u < 1 ? 'scale(' + smallScale.toFixed(4) + ')' : '';
      c.lo.style.opacity = (1 - mix).toFixed(3);
      c.up.style.opacity = mix.toFixed(3);
    });
    var lift = K.CNS_LIFT * u;
    this.wordEl.style.transform = lift ? 'translateY(' + (-lift).toFixed(4) + 'em)' : '';
    var stagger = 0.16, n = this.groups.length;
    this.groups.forEach(function (el, i) {
      var e = self.smooth(self.clamp((q - i * stagger) / (1 - (n - 1) * stagger)));
      el.style.width = (self.widths[i] * (1 - e)).toFixed(2) + 'px';
      el.style.opacity = self.clamp(1 - e * 1.35).toFixed(3);
      el.style.visibility = e >= 1 ? 'hidden' : '';
    });
  }
  step(now) {
    if (this.lastTime === null) { this.lastTime = now; }
    var delta = (now - this.lastTime) / this.K.DURATION;
    this.lastTime = now;
    this.progress = this.progress < this.target ? Math.min(this.target, this.progress + delta) : Math.max(this.target, this.progress - delta);
    this.paint(this.progress);
    if (this.progress !== this.target) { this.frame = requestAnimationFrame(this.step); }
    else { this.frame = null; this.lastTime = null; this.settle(); }
  }
  // Az átalakulás alatt a logó saját rétegen fut; a végén a réteg megszűnik, így a böngésző az egész területet újrarajzolja.
  // E nélkül tört nagyításnál (pl. 67 vagy 80%-os zoom) a halványuló betűk utolsó képpontoszlopa vékony vonalként ott ragadhat.
  settle() {
    var self = this, logo = this.logoEl;
    if (!logo) { return; }
    logo.style.willChange = '';
    var bar = logo.parentNode;
    if (!bar) { return; }
    bar.style.transform = 'translateZ(0)';
    clearTimeout(this.settleT);
    this.settleT = setTimeout(function () { bar.style.transform = ''; }, 120);
  }
  setTarget(v) {
    if (v === this.target) { return; }
    this.target = v;
    if (this.reduce && this.reduce.matches) { this.progress = v; this.paint(v); this.settle(); return; }
    if (this.frame === null) {
      if (this.logoEl) { clearTimeout(this.settleT); this.logoEl.style.willChange = 'transform'; this.logoEl.parentNode.style.transform = ''; }
      this.lastTime = null; this.frame = requestAnimationFrame(this.step);
    }
  }
  onScroll() { if (this.atTop()) { this.setTarget(0); } else { this.setTarget(1); } }
  onWheel(e) { if (e.deltaY > 0) { this.setTarget(1); } else if (e.deltaY < 0 && this.atTop()) { this.setTarget(0); } }
  onTouchStart(e) { this.touchY = e.touches.length ? e.touches[0].clientY : null; }
  onTouchMove(e) {
    if (this.touchY === null || !e.touches.length) { return; }
    var dy = this.touchY - e.touches[0].clientY;
    if (dy > this.K.SWIPE_MIN) { this.setTarget(1); this.touchY = null; }
    else if (dy < -this.K.SWIPE_MIN) { if (this.atTop()) { this.setTarget(0); } this.touchY = null; }
  }
  // Szolgáltatások és Referenciák közti váltás: a panel ablaka helyben marad, a magassága
  // finoman igazodik, a tartalom oldalról úszik be (a CSS végzi, itt csak a magasságot mérjük).
  switchTo(next, cur) {
    this.prevH = null;
    if (cur && next) {
      var root = document.getElementById(this.uid);
      var st = root ? root.querySelector('.panel-stage') : null;
      if (st) { this.prevH = st.getBoundingClientRect().height; }
    }
    this.setState({ open: next });
  }
  currentOpen() {
    var s = this.state || {};
    var p = this.props;
    return s.open !== undefined ? s.open : (p.open || (p.panel ? 'szolg' : ''));
  }
  openPanel(k) {
    clearTimeout(this.closeT);
    var cur = this.currentOpen();
    if (cur !== k) { this.switchTo(k, cur); }
  }
  closePanel(delay) {
    var self = this;
    clearTimeout(this.closeT);
    var run = function () { var cur = self.currentOpen(); if (cur) { self.switchTo('', cur); } };
    if (delay) { this.closeT = setTimeout(run, delay); } else { run(); }
  }
  componentDidUpdate() {
    if (this.prevH === null || this.prevH === undefined) { return; }
    var prev = this.prevH;
    this.prevH = null;
    var root = document.getElementById(this.uid);
    var st = root ? root.querySelector('.panel-stage') : null;
    if (!st) { return; }
    var next = st.getBoundingClientRect().height;
    if (Math.abs(next - prev) < 1) { return; }
    st.style.height = prev + 'px';
    void st.offsetHeight;
    st.style.height = next + 'px';
    var done = function () { st.style.height = ''; st.removeEventListener('transitionend', done); };
    st.addEventListener('transitionend', done);
  }
  // egérrel vagy érintéssel jött kattintás (detail > 0) után a gomb leadja a fókuszt; billentyűzetről jött kattintásnál (detail 0) nem
  unfocus(e) {
    var ev = e && e.nativeEvent ? e.nativeEvent : e;
    var el = e ? (e.currentTarget || (e.target && e.target.closest ? e.target.closest('button') : null)) : null;
    if (ev && ev.detail > 0 && el && typeof el.blur === 'function') { el.blur(); }
  }
  renderVals() {
    const p = this.props;
    const s = this.state || {};
    if (!this.uid) { this.uid = 'fejlec-' + Math.random().toString(36).slice(2, 9); }
    const live = !!p.live;
    const home = p.home ?? true;
    const cur = p.current ?? '';
    const scrolled = !live && (p.state ?? 'full') === 'scrolled';
    const open = s.open ?? (p.open || (p.panel ? 'szolg' : ''));
    const menu = s.menu ?? (p.menu ?? false);
    // Téma: az oldal adja (theme), és az oldal váltja (onTheme). Ha a fejléc magában áll, saját magán vált.
    const theme = s.theme ?? (p.theme ?? 'dark');
    const mark = (k) => (cur === k ? 'page' : null);
    const pre = home ? '' : '/';
    return {
      uid: this.uid,
      theme: theme,
      isLight: theme === 'light',
      isDark: theme !== 'light',
      themeLabel: theme === 'light' ? 'Váltás sötét témára' : 'Váltás világos témára',
      live: live,
      liveClass: live ? 'hdr-live' : '',
      hstate: scrolled ? 'scrolled' : 'full',
      staticFull: !live && !scrolled,
      staticCns: !live && scrolled,
      anyOpen: open === 'szolg' || open === 'ref',
      paneSzolg: open === 'ref' ? 'is-left' : 'is-on',
      paneRef: open === 'ref' ? 'is-on' : 'is-right',
      hideSzolg: open === 'ref' ? 'true' : null,
      hideRef: open === 'ref' ? null : 'true',
      szolgExp: open === 'szolg' ? 'true' : 'false',
      refExp: open === 'ref' ? 'true' : 'false',
      menu: menu,
      menuClosed: !menu,
      menuExp: menu ? 'true' : 'false',
      menuLabel: menu ? 'Menü bezárása' : 'Menü',
      menuClass: menu ? 'is-menu' : '',
      logoHref: home ? '#top' : '/',
      logoLabel: home ? 'Clunossys, ugrás az oldal tetejére' : 'Clunossys, főoldal',
      h: {
        minden: '/services',
        rolunk: home ? '#about' : '/#about',
        hogyan: pre + '#how-we-work',
        adat: pre + '#data-security',
        gyik: pre + '#faq',
        refKiv: pre + '#references',
        refKli: pre + '#references',
        refSaj: pre + '#references',
        cta: cur === 'kapcsolat' ? '#form' : '/contact'
      },
      c: {
        asszisztens: mark('asszisztens'),
        ugyfelszolgalat: mark('ugyfelszolgalat'),
        integracio: mark('integracio'),
        egyedi: mark('egyedi'),
        web: mark('web'),
        optimalizalas: mark('optimalizalas'),
        uzemeltetes: mark('uzemeltetes'),
        tanacsadas: mark('tanacsadas'),
        kinek: mark('kinek'),
        rolunk: mark('rolunk')
      },
      // Rámutatásra nyílik (kattintásra is, érintőképernyőn és billentyűzettel), a fejlécből kilépve 150 ms után zárul.
      openSzolg: () => this.openPanel('szolg'),
      openRef: () => this.openPanel('ref'),
      closeNow: () => this.closePanel(0),
      enterBar: () => { clearTimeout(this.closeT); },
      leaveBar: () => this.closePanel(150),
      onKey: (e) => {
        var cur = this.currentOpen();
        if (e.key === 'Escape' && cur) {
          this.closePanel(0);
          var root = document.getElementById(this.uid);
          var btn = root ? root.querySelector('[aria-controls="' + (cur === 'ref' ? 'referenciak-panel' : 'szolgaltatasok-panel') + '"]') : null;
          if (btn) { btn.focus(); }
        }
      },
      // A menügomb és a témaváltó egérrel vagy érintéssel kattintva nem tartja meg a fókuszt (unfocus): különben a következő
      // billentyűnél (például nyíllal vagy Page Down-nal görgetve) a böngésző fókuszkeretet, zöld karikát rajzolna köré.
      // Billentyűzetről (Enter, szóköz) a fókusz és a keret megmarad.
      toggleMenu: (e) => { this.unfocus(e); this.setState({ menu: !menu }); },
      // Világos témában hold látszik (sötétre vált), sötétben nap (világosra vált). Automatikus, napszak szerinti állás nincs.
      toggleTheme: (e) => {
        this.unfocus(e);
        if (typeof p.onTheme === 'function') { p.onTheme(); }
        else { this.setState({ theme: theme === 'light' ? 'dark' : 'light' }); }
      }
    };
  }
}
window.__CNS_COMPONENTS["Fejlec"] = { tpl: "<header class=\"site hdr {{liveClass}} {{menuClass}}\" id=\"{{uid}}\" data-theme=\"{{theme}}\" data-state=\"{{hstate}}\" onKeyDown=\"{{onKey}}\">\n<a class=\"skip\" href=\"#content\">Ugrás a tartalomra</a>\n<div class=\"hdr-bar\" onMouseEnter=\"{{enterBar}}\" onMouseLeave=\"{{leaveBar}}\">\n<a class=\"logo\" href=\"{{logoHref}}\" aria-label=\"{{logoLabel}}\" onMouseEnter=\"{{closeNow}}\">\n<svg class=\"logo-mark\" viewBox=\"0 0 96 96\" aria-hidden=\"true\"><path class=\"logo-wall\" d=\"M82 38V14H14V82H82V58\"></path><path class=\"logo-wall\" d=\"M33 41V33H63V63H33V55\"></path><rect class=\"logo-clew logo-home\" x=\"43\" y=\"43\" width=\"10\" height=\"10\"></rect><rect class=\"logo-clew logo-run\" x=\"43\" y=\"43\" width=\"10\" height=\"10\"></rect></svg>\n<sc-if value=\"{{staticFull}}\" hint-placeholder-val=\"{{true}}\"><span class=\"logo-word\" aria-hidden=\"true\">Clunossys</span></sc-if>\n<sc-if value=\"{{staticCns}}\" hint-placeholder-val=\"{{false}}\"><span class=\"logo-word logo-cns\" aria-hidden=\"true\">cns</span></sc-if>\n<sc-if value=\"{{live}}\" hint-placeholder-val=\"{{false}}\"><span class=\"logo-word lw\" aria-hidden=\"true\"><span class=\"k sw\"><span class=\"a\">C</span><span class=\"b\">c</span></span><span class=\"x\">lu</span><span class=\"k\">n</span><span class=\"x\">os</span><span class=\"k\">s</span><span class=\"x\">ys</span></span></sc-if>\n</a>\n<nav class=\"hdr-nav\" aria-label=\"Fő menü\">\n<button class=\"nav-item\" type=\"button\" aria-expanded=\"{{szolgExp}}\" aria-controls=\"szolgaltatasok-panel\" onMouseEnter=\"{{openSzolg}}\" onClick=\"{{openSzolg}}\">Szolgáltatások</button>\n<button class=\"nav-item\" type=\"button\" aria-expanded=\"{{refExp}}\" aria-controls=\"referenciak-panel\" onMouseEnter=\"{{openRef}}\" onClick=\"{{openRef}}\">Referenciák</button>\n<a class=\"nav-item\" href=\"/who-its-for\" aria-current=\"{{c.kinek}}\" onMouseEnter=\"{{closeNow}}\">Kinek?</a>\n<a class=\"nav-item\" href=\"{{h.rolunk}}\" aria-current=\"{{c.rolunk}}\" onMouseEnter=\"{{closeNow}}\">Rólunk</a>\n<span class=\"nav-sep\" aria-hidden=\"true\"></span>\n<a class=\"btn btn-sm btn-pill hdr-cta\" href=\"{{h.cta}}\" onMouseEnter=\"{{closeNow}}\">Konzultáció</a>\n</nav>\n<div class=\"hdr-tools\">\n<sc-if value=\"{{menu}}\" hint-placeholder-val=\"{{false}}\"><a class=\"btn btn-sm btn-pill hdr-cta mm-cta\" href=\"{{h.cta}}\">Konzultáció</a></sc-if>\n<button class=\"hdr-theme\" type=\"button\" aria-label=\"{{themeLabel}}\" title=\"{{themeLabel}}\" onClick=\"{{toggleTheme}}\" onMouseEnter=\"{{closeNow}}\">\n<sc-if value=\"{{isLight}}\" hint-placeholder-val=\"{{false}}\"><svg width=\"16\" height=\"16\" viewBox=\"0 0 16 16\" aria-hidden=\"true\"><path d=\"M13.25 9.6A5.5 5.5 0 0 1 6.4 2.75a5.5 5.5 0 1 0 6.85 6.85z\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\" stroke-linejoin=\"round\"></path></svg></sc-if>\n<sc-if value=\"{{isDark}}\" hint-placeholder-val=\"{{true}}\"><svg width=\"16\" height=\"16\" viewBox=\"0 0 16 16\" aria-hidden=\"true\"><circle cx=\"8\" cy=\"8\" r=\"3\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></circle><path d=\"M8 1v2M8 13v2M1 8h2M13 8h2M3.05 3.05l1.4 1.4M11.55 11.55l1.4 1.4M3.05 12.95l1.4-1.4M11.55 4.45l1.4-1.4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></sc-if>\n</button>\n<button class=\"hdr-menu-btn\" type=\"button\" aria-expanded=\"{{menuExp}}\" aria-controls=\"mobil-menu\" aria-label=\"{{menuLabel}}\" onClick=\"{{toggleMenu}}\">\n<sc-if value=\"{{menuClosed}}\" hint-placeholder-val=\"{{true}}\"><svg width=\"20\" height=\"20\" viewBox=\"0 0 20 20\" aria-hidden=\"true\"><path d=\"M3 7h14M3 13h14\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></sc-if>\n<sc-if value=\"{{menu}}\" hint-placeholder-val=\"{{false}}\"><svg width=\"20\" height=\"20\" viewBox=\"0 0 20 20\" aria-hidden=\"true\"><path d=\"M5 5l10 10M15 5L5 15\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></sc-if>\n</button>\n</div>\n\n<sc-if value=\"{{anyOpen}}\" hint-placeholder-val=\"{{false}}\">\n<div class=\"panel\">\n<div class=\"panel-stage\">\n<div class=\"pane {{paneSzolg}}\" id=\"szolgaltatasok-panel\" aria-hidden=\"{{hideSzolg}}\">\n<div class=\"panel-main\">\n<ul class=\"panel-col\">\n<li><a class=\"pi\" href=\"/services/ai-assistant\" aria-current=\"{{c.asszisztens}}\"><span class=\"pi-t\">AI asszisztens</span><span class=\"pi-d\">Átveszi a napi adminisztrációt: levelet ír, naptárat kezel.</span></a></li>\n<li><a class=\"pi\" href=\"/services/ai-customer-service\" aria-current=\"{{c.ugyfelszolgalat}}\"><span class=\"pi-t\">AI ügyfélszolgálat</span><span class=\"pi-d\">7/24 válaszol az ügyfeleknek a weboldalon, chaten, e-mailben.</span></a></li>\n</ul>\n<ul class=\"panel-col\">\n<li><a class=\"pi\" href=\"/services/integration\" aria-current=\"{{c.integracio}}\"><span class=\"pi-t\">Integráció</span><span class=\"pi-d\">Foglalás, számlázó és fizetés egy rendszerként, másolgatás nélkül.</span></a></li>\n<li><a class=\"pi\" href=\"/services/custom-development\" aria-current=\"{{c.egyedi}}\"><span class=\"pi-t\">Egyedi fejlesztés</span><span class=\"pi-d\">A cég folyamataira szabott szoftver, portál vagy app, ha a dobozos kevés.</span></a></li>\n</ul>\n<ul class=\"panel-col panel-side\">\n<li><a class=\"ps\" href=\"/services/web-development\" aria-current=\"{{c.web}}\">Webfejlesztés</a></li>\n<li><a class=\"ps\" href=\"/services/optimization\" aria-current=\"{{c.optimalizalas}}\">Optimalizálás</a></li>\n<li><a class=\"ps\" href=\"/services/operations\" aria-current=\"{{c.uzemeltetes}}\">Üzemeltetés</a></li>\n<li><a class=\"ps\" href=\"/services/consulting\" aria-current=\"{{c.tanacsadas}}\">Tanácsadás</a></li>\n</ul>\n</div>\n<a class=\"panel-strip\" href=\"{{h.minden}}\"><span><strong>Megoldásainkról</strong> <span class=\"panel-strip-sub\">bővebben</span></span><span class=\"panel-more\">Tovább <svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\" aria-hidden=\"true\"><path d=\"M2 7h10M8 3l4 4-4 4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span></a>\n</div>\n<div class=\"pane {{paneRef}}\" id=\"referenciak-panel\" aria-hidden=\"{{hideRef}}\">\n<div class=\"panel-main\">\n<ul class=\"panel-col\">\n<li><a class=\"pi\" href=\"{{h.refKiv}}\"><span class=\"pi-t\">Építőipar</span><span class=\"pi-d\">Saját tudásbázis a cég dokumentumaiból, és egy belső</span></a></li>\n<li><a class=\"pi\" href=\"{{h.refKli}}\"><span class=\"pi-t\">Magánklinika</span><span class=\"pi-d\">Beérkező megkeresések kezelése és ismétlődő adminisztráció.</span></a></li>\n</ul>\n<ul class=\"panel-col\">\n<li><a class=\"pi\" href=\"{{h.refSaj}}\"><span class=\"pi-t\">A saját rendszereink</span><span class=\"pi-d\">A rendszert először magunkra építettük.</span></a></li>\n</ul>\n<ul class=\"panel-col panel-side\">\n<li><a class=\"ps\" href=\"{{h.hogyan}}\">Hogyan dolgozunk</a></li>\n<li><a class=\"ps\" href=\"{{h.adat}}\">Adatbiztonság</a></li>\n<li><a class=\"ps\" href=\"{{h.gyik}}\">Gyakori kérdések</a></li>\n</ul>\n</div>\n</div>\n</div>\n</div>\n</sc-if>\n</div>\n\n<sc-if value=\"{{menu}}\" hint-placeholder-val=\"{{false}}\">\n<div class=\"mm\" id=\"mobil-menu\">\n<nav class=\"mm-nav\" aria-label=\"Mobil menü\">\n<div class=\"mm-group\">\n<p class=\"mm-label\">Szolgáltatások</p>\n<ul class=\"mm-list\">\n<li><a href=\"/services/ai-assistant\" aria-current=\"{{c.asszisztens}}\">AI asszisztens</a></li>\n<li><a href=\"/services/ai-customer-service\" aria-current=\"{{c.ugyfelszolgalat}}\">AI ügyfélszolgálat</a></li>\n<li><a href=\"/services/integration\" aria-current=\"{{c.integracio}}\">Integráció</a></li>\n<li><a href=\"/services/custom-development\" aria-current=\"{{c.egyedi}}\">Egyedi fejlesztés</a></li>\n<li><a href=\"/services/web-development\" aria-current=\"{{c.web}}\">Webfejlesztés</a></li>\n<li><a href=\"/services/optimization\" aria-current=\"{{c.optimalizalas}}\">Optimalizálás</a></li>\n<li><a href=\"/services/operations\" aria-current=\"{{c.uzemeltetes}}\">Üzemeltetés</a></li>\n<li><a href=\"/services/consulting\" aria-current=\"{{c.tanacsadas}}\">Tanácsadás</a></li>\n</ul>\n<a class=\"mm-more\" href=\"{{h.minden}}\">Megoldásainkról bővebben <svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\" aria-hidden=\"true\"><path d=\"M2 7h10M8 3l4 4-4 4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></a>\n</div>\n<div class=\"mm-group\">\n<p class=\"mm-label\">Referenciák</p>\n<ul class=\"mm-list\">\n<li><a href=\"{{h.refKiv}}\">Építőipar</a></li>\n<li><a href=\"{{h.refKli}}\">Magánklinika</a></li>\n<li><a href=\"{{h.refSaj}}\">A saját rendszereink</a></li>\n<li><a href=\"{{h.hogyan}}\">Hogyan dolgozunk</a></li>\n<li><a href=\"{{h.adat}}\">Adatbiztonság</a></li>\n<li><a href=\"{{h.gyik}}\">Gyakori kérdések</a></li>\n</ul>\n</div>\n<div class=\"mm-group\">\n<ul class=\"mm-list\">\n<li><a href=\"/who-its-for\" aria-current=\"{{c.kinek}}\">Kinek?</a></li>\n<li><a href=\"{{h.rolunk}}\" aria-current=\"{{c.rolunk}}\">Rólunk</a></li>\n</ul>\n</div>\n</nav>\n</div>\n</sc-if>\n</header>", cls: Component };
})();

/* ---- Lablec (a canvasból) ---- */
(function () {
var DCLogic = window.DCLogic;
class Component extends DCLogic {
  // Az alsó két sor (a nagy logó és a jogi sor) egy egységként a felső, háromcellás sor alól bukkan elő: görgetés közben
  // a képernyő alján áll (CSS: sticky), a felső sor pedig felfelé lecsúszik róla. Az egységen kezdetben teljes árnyék van
  // (.ftr-shade), ami az előbukkanással arányosan tűnik el: a --ftr-p 0-tól 1-ig megy, ezt írja ez a script.
  // Mobil nézetben (1024 px alatt) ugyanez történik: ott a felső sor három cellája egymás alatt áll, az egység a legalsó
  // (Elérhetőségek) cella alól bukkan elő, az árnyék ugyanúgy az előbukkanással arányosan tűnik el róla.
  // Álló keretben (a canvas áttekintője), csökkentett mozgásnál, vagy ha az egység nem fér el a képernyőn,
  // nincs előbukkanás: a sorok egyszerűen egymás alatt állnak, árnyék nélkül.
  componentDidMount() {
    this.onScroll = this.onScroll.bind(this);
    this.measure = this.measure.bind(this);
    this.update = this.update.bind(this);
    this.frame = null;
    this.attach(0);
  }
  attach(tries) {
    var self = this;
    var root = document.querySelector('[data-ftr="' + this.uid + '"]');
    if (!root) {
      if (tries < 60) { requestAnimationFrame(function () { self.attach(tries + 1); }); }
      return;
    }
    this.rootEl = root;
    window.addEventListener('scroll', this.onScroll, { passive: true });
    window.addEventListener('resize', this.measure);
    if (document.fonts && document.fonts.ready) { document.fonts.ready.then(this.measure); }
    this.measure();
    // a lap magassága utólag is változhat (a rögzített szakaszok pályái): kis késéssel újramérünk
    this.later = setTimeout(this.measure, 800);
    this.reveal(root);
  }
  // A felső sor címei betűnként jelennek meg, a zöld négyzetek helyben tűnnek fel, amikor a cellájuk a képernyőre ér.
  // A cellák előbb várakozóra állnak (.is-wait: a cím és a négyzet rejtve), aztán egyenként indulnak (.is-in).
  // Álló keretben (a canvas áttekintője) és csökkentett mozgásnál nincs megjelenés: a címek egyszerűen ott vannak.
  reveal(root) {
    var rm = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    var cells = root.querySelectorAll('.ftr-cell');
    if (!cells.length || window.innerHeight >= 2000 || (rm && rm.matches) || !('IntersectionObserver' in window)) { return; }
    var self = this;
    var show = function (c) { c.classList.remove('is-wait'); c.classList.add('is-in'); };
    this.io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) { return; }
        show(e.target);
        self.io.unobserve(e.target);
      });
    }, { rootMargin: '0px 0px -10% 0px', threshold: 0.15 });
    cells.forEach(function (c) { c.classList.add('is-wait'); self.io.observe(c); });
    // tartalék: ha a figyelő valamiért nem szólna, a képernyőn lévő cellák 2,5 mp múlva akkor is megjelennek
    this.safe = setTimeout(function () {
      cells.forEach(function (c) {
        var r = c.getBoundingClientRect();
        if (c.classList.contains('is-wait') && r.top < window.innerHeight && r.bottom > 0) { show(c); }
      });
    }, 2500);
  }
  componentWillUnmount() {
    window.removeEventListener('scroll', this.onScroll);
    window.removeEventListener('resize', this.measure);
    clearTimeout(this.later);
    clearTimeout(this.safe);
    if (this.io) { this.io.disconnect(); this.io = null; }
    if (this.frame) { cancelAnimationFrame(this.frame); }
  }
  measure() {
    var root = this.rootEl;
    var unit = root ? root.querySelector('.ftr-unit') : null;
    if (!unit) { return; }
    var sc = document.scrollingElement || document.documentElement;
    var vh = window.innerHeight;
    // tört képpontra is pontosan: a lábléc alsó belső köze ennyi helyet tart fenn az egységnek
    var u = Math.round(unit.getBoundingClientRect().height * 100) / 100;
    var rm = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    // az egységnek ki kell férnie a képernyőn: asztali nézetben 160 px, mobilon (ahol a fejléc 64 px) 96 px marad fölötte
    var room = root.offsetWidth >= 1024 ? 160 : 96;
    var live = vh < 2000 && (sc.scrollHeight - vh) > 200 && u <= vh - room && !(rm && rm.matches);
    root.classList.toggle('is-live', live);
    this.u = live ? u : 0;
    if (!live) { root.style.removeProperty('--ftr-u'); root.style.removeProperty('--ftr-p'); return; }
    root.style.setProperty('--ftr-u', u + 'px');
    this.update();
  }
  onScroll() {
    if (this.frame || !this.u) { return; }
    this.frame = requestAnimationFrame(this.update);
  }
  update() {
    this.frame = null;
    if (!this.u || !this.rootEl) { return; }
    // ennyi látszik az egységből: a felső sor alja és a képernyő alja közti rész
    var top = this.rootEl.querySelector('.ftr-top');
    var seen = window.innerHeight - top.getBoundingClientRect().bottom;
    var p = seen / this.u;
    p = p < 0 ? 0 : (p > 0.995 ? 1 : p);
    this.rootEl.style.setProperty('--ftr-p', p.toFixed(4));
  }
  renderVals() {
    if (!this.uid) { this.uid = 'ftr-' + Math.random().toString(36).slice(2, 9); }
    return { uid: this.uid, theme: this.props.theme ?? 'dark' };
  }
}
window.__CNS_COMPONENTS["Lablec"] = { tpl: "<footer class=\"site ftr\" data-theme=\"{{theme}}\" data-ftr=\"{{uid}}\">\n<div class=\"ftr-top\">\n<nav class=\"ftr-cell\" aria-labelledby=\"ftr-szolg\">\n<div class=\"ftr-head\">\n<h2 id=\"ftr-szolg\"><span class=\"sr-only\">Szolgáltatások</span><span class=\"ftr-t\" aria-hidden=\"true\"><i style=\"--c:0\">S</i><i style=\"--c:1\">z</i><i style=\"--c:2\">o</i><i style=\"--c:3\">l</i><i style=\"--c:4\">g</i><i style=\"--c:5\">á</i><i style=\"--c:6\">l</i><i style=\"--c:7\">t</i><i style=\"--c:8\">a</i><i style=\"--c:9\">t</i><i style=\"--c:10\">á</i><i style=\"--c:11\">s</i><i style=\"--c:12\">o</i><i style=\"--c:13\">k</i></span></h2>\n<i class=\"ftr-sq\" aria-hidden=\"true\"></i>\n</div>\n<ul class=\"ftr-two\">\n<li><a href=\"/services/ai-assistant\">AI asszisztens</a></li>\n<li><a href=\"/services/ai-customer-service\">AI ügyfélszolgálat</a></li>\n<li><a href=\"/services/integration\">Integráció</a></li>\n<li><a href=\"/services/custom-development\">Egyedi fejlesztés</a></li>\n<li><a href=\"/services/web-development\">Webfejlesztés</a></li>\n<li><a href=\"/services/optimization\">Optimalizálás</a></li>\n<li><a href=\"/services/operations\">Üzemeltetés</a></li>\n<li><a href=\"/services/consulting\">Tanácsadás</a></li>\n</ul>\n</nav>\n<nav class=\"ftr-cell\" aria-labelledby=\"ftr-ceg\">\n<div class=\"ftr-head\">\n<h2 id=\"ftr-ceg\"><span class=\"sr-only\">Cég</span><span class=\"ftr-t\" aria-hidden=\"true\"><i style=\"--c:0\">C</i><i style=\"--c:1\">é</i><i style=\"--c:2\">g</i></span></h2>\n<i class=\"ftr-sq\" aria-hidden=\"true\"></i>\n</div>\n<ul>\n<li><a href=\"/who-its-for\">Kinek?</a></li>\n<li><a href=\"/#about\">Rólunk</a></li>\n<li><a href=\"/#references\">Referenciák</a></li>\n<li><a href=\"/contact\">Kapcsolat</a></li>\n</ul>\n</nav>\n<div class=\"ftr-cell\">\n<div class=\"ftr-head\">\n<h2><span class=\"sr-only\">Elérhetőségek</span><span class=\"ftr-t\" aria-hidden=\"true\"><i style=\"--c:0\">E</i><i style=\"--c:1\">l</i><i style=\"--c:2\">é</i><i style=\"--c:3\">r</i><i style=\"--c:4\">h</i><i style=\"--c:5\">e</i><i style=\"--c:6\">t</i><i style=\"--c:7\">ő</i><i style=\"--c:8\">s</i><i style=\"--c:9\">é</i><i style=\"--c:10\">g</i><i style=\"--c:11\">e</i><i style=\"--c:12\">k</i></span></h2>\n<i class=\"ftr-sq\" aria-hidden=\"true\"></i>\n</div>\n<ul>\n<li><a href=\"mailto:info@clunossys.hu\">info@clunossys.hu</a></li>\n<li><a href=\"tel:+36300993897\">+36 30 099 3897</a></li>\n</ul>\n</div>\n</div>\n<div class=\"ftr-under\">\n<div class=\"ftr-unit\">\n<div class=\"ftr-brand\">\n<a class=\"ftr-logo\" href=\"/\" aria-label=\"Clunossys, főoldal\"><svg viewBox=\"6.229 6.229 234.351 39.729\" aria-hidden=\"true\" focusable=\"false\"><g transform=\"scale(0.541667)\"><path class=\"logo-wall\" d=\"M82 38V14H14V82H82V58\"></path><path class=\"logo-wall\" d=\"M33 41V33H63V63H33V55\"></path><rect class=\"logo-clew\" x=\"43\" y=\"43\" width=\"10\" height=\"10\"></rect></g><path class=\"ftr-word\" d=\"M72.178 39.226Q68.812 39.226 66.398 38.053Q63.984 36.88 62.454 34.959Q60.924 33.038 60.193 30.811Q59.462 28.584 59.462 26.476V25.728Q59.462 23.416 60.21 21.155Q60.958 18.894 62.505 17.058Q64.052 15.222 66.415 14.117Q68.778 13.012 72.008 13.012Q75.374 13.012 77.958 14.27Q80.542 15.528 82.089 17.755Q83.636 19.982 83.908 22.974H78.298Q78.06 21.478 77.21 20.424Q76.36 19.37 75.017 18.792Q73.674 18.214 72.008 18.214Q70.342 18.214 69.05 18.792Q67.758 19.37 66.891 20.424Q66.024 21.478 65.565 22.923Q65.106 24.368 65.106 26.136Q65.106 27.87 65.565 29.315Q66.024 30.76 66.925 31.831Q67.826 32.902 69.152 33.463Q70.478 34.024 72.178 34.024Q74.762 34.024 76.547 32.766Q78.332 31.508 78.706 29.298H84.282Q83.976 32.018 82.463 34.279Q80.95 36.54 78.349 37.883Q75.748 39.226 72.178 39.226ZM88.26 38.58V13.76H93.734V38.58ZM86.05 17.772V13.76H93.734V17.772ZM105.362 39.158Q102.132 39.158 100.398 37.067Q98.664 34.976 98.664 30.76V19.948H104.104V31.032Q104.104 32.528 104.954 33.412Q105.804 34.296 107.232 34.296Q108.694 34.296 109.612 33.378Q110.53 32.46 110.53 30.896V19.948H115.97V38.58H111.652V30.726H112.026Q112.026 33.548 111.295 35.435Q110.564 37.322 109.136 38.24Q107.708 39.158 105.6 39.158ZM121.342 38.58V19.948H125.66V27.938H125.354Q125.354 25.082 126.085 23.178Q126.816 21.274 128.312 20.322Q129.808 19.37 131.95 19.37H132.188Q135.452 19.37 137.169 21.495Q138.886 23.62 138.886 27.938V38.58H133.446V27.632Q133.446 26.136 132.562 25.184Q131.678 24.232 130.182 24.232Q128.652 24.232 127.717 25.201Q126.782 26.17 126.782 27.734V38.58ZM152.928 39.226Q150.48 39.226 148.576 38.461Q146.672 37.696 145.363 36.37Q144.054 35.044 143.374 33.327Q142.694 31.61 142.694 29.706V28.924Q142.694 26.986 143.391 25.235Q144.088 23.484 145.431 22.158Q146.774 20.832 148.678 20.067Q150.582 19.302 152.928 19.302Q155.342 19.302 157.229 20.067Q159.116 20.832 160.442 22.158Q161.768 23.484 162.482 25.235Q163.196 26.986 163.196 28.924V29.706Q163.196 31.61 162.516 33.327Q161.836 35.044 160.527 36.37Q159.218 37.696 157.314 38.461Q155.41 39.226 152.928 39.226ZM152.928 34.636Q154.526 34.636 155.58 33.956Q156.634 33.276 157.195 32.052Q157.756 30.828 157.756 29.332Q157.756 27.734 157.178 26.527Q156.6 25.32 155.529 24.606Q154.458 23.892 152.928 23.892Q151.432 23.892 150.344 24.606Q149.256 25.32 148.695 26.527Q148.134 27.734 148.134 29.332Q148.134 30.828 148.678 32.052Q149.222 33.276 150.31 33.956Q151.398 34.636 152.928 34.636ZM174.416 39.158Q170.438 39.158 168.194 37.526Q165.95 35.894 165.814 32.936H170.642Q170.778 33.82 171.713 34.517Q172.648 35.214 174.518 35.214Q175.946 35.214 176.881 34.721Q177.816 34.228 177.816 33.31Q177.816 32.494 177.102 32.001Q176.388 31.508 174.552 31.304L173.09 31.168Q169.724 30.828 168.041 29.298Q166.358 27.768 166.358 25.388Q166.358 23.416 167.344 22.09Q168.33 20.764 170.081 20.084Q171.832 19.404 174.076 19.404Q177.68 19.404 179.89 20.985Q182.1 22.566 182.202 25.558H177.374Q177.238 24.64 176.422 24.011Q175.606 23.382 174.008 23.382Q172.75 23.382 172.002 23.858Q171.254 24.334 171.254 25.15Q171.254 25.932 171.9 26.34Q172.546 26.748 174.008 26.918L175.47 27.054Q178.904 27.428 180.808 28.958Q182.712 30.488 182.712 33.072Q182.712 34.942 181.692 36.319Q180.672 37.696 178.802 38.427Q176.932 39.158 174.416 39.158ZM193.66 39.158Q189.682 39.158 187.438 37.526Q185.194 35.894 185.058 32.936H189.886Q190.022 33.82 190.957 34.517Q191.892 35.214 193.762 35.214Q195.19 35.214 196.125 34.721Q197.06 34.228 197.06 33.31Q197.06 32.494 196.346 32.001Q195.632 31.508 193.796 31.304L192.334 31.168Q188.968 30.828 187.285 29.298Q185.602 27.768 185.602 25.388Q185.602 23.416 186.588 22.09Q187.574 20.764 189.325 20.084Q191.076 19.404 193.32 19.404Q196.924 19.404 199.134 20.985Q201.344 22.566 201.446 25.558H196.618Q196.482 24.64 195.666 24.011Q194.85 23.382 193.252 23.382Q191.994 23.382 191.246 23.858Q190.498 24.334 190.498 25.15Q190.498 25.932 191.144 26.34Q191.79 26.748 193.252 26.918L194.714 27.054Q198.148 27.428 200.052 28.958Q201.956 30.488 201.956 33.072Q201.956 34.942 200.936 36.319Q199.916 37.696 198.046 38.427Q196.176 39.158 193.66 39.158ZM205.628 45.958V41.334H209.504Q210.388 41.334 211 41.113Q211.612 40.892 211.986 40.382Q212.36 39.872 212.598 38.988L217.188 19.948H222.356L217.154 40.076Q216.61 42.252 215.641 43.544Q214.672 44.836 213.057 45.397Q211.442 45.958 208.96 45.958ZM211.476 38.172V33.922H215.42V38.172ZM209.232 38.172 203.52 19.948H208.994L214.4 38.172ZM232.624 39.158Q228.646 39.158 226.402 37.526Q224.158 35.894 224.022 32.936H228.85Q228.986 33.82 229.921 34.517Q230.856 35.214 232.726 35.214Q234.154 35.214 235.089 34.721Q236.024 34.228 236.024 33.31Q236.024 32.494 235.31 32.001Q234.596 31.508 232.76 31.304L231.298 31.168Q227.932 30.828 226.249 29.298Q224.566 27.768 224.566 25.388Q224.566 23.416 225.552 22.09Q226.538 20.764 228.289 20.084Q230.04 19.404 232.284 19.404Q235.888 19.404 238.098 20.985Q240.308 22.566 240.41 25.558H235.582Q235.446 24.64 234.63 24.011Q233.814 23.382 232.216 23.382Q230.958 23.382 230.21 23.858Q229.462 24.334 229.462 25.15Q229.462 25.932 230.108 26.34Q230.754 26.748 232.216 26.918L233.678 27.054Q237.112 27.428 239.016 28.958Q240.92 30.488 240.92 33.072Q240.92 34.942 239.9 36.319Q238.88 37.696 237.01 38.427Q235.14 39.158 232.624 39.158Z\"></path></svg></a>\n</div>\n<div class=\"ftr-base\">\n<p class=\"ftr-copy\">© 2026 Clunossys</p>\n<nav class=\"ftr-links\" aria-label=\"Jogi\">\n<ul>\n<li><a href=\"/imprint\">Impresszum</a></li>\n<li><a href=\"/privacy\">Adatkezelési tájékoztató</a></li>\n<li><a href=\"/cookies\">Süti tájékoztató</a></li>\n</ul>\n</nav>\n<div class=\"ftr-legal\">\n<p>Gellai Tamás István EV</p>\n<p class=\"ftr-tax\"><span class=\"sr-only\">Adószám: </span>92571293-1-24</p>\n</div>\n</div>\n<div class=\"ftr-shade\" aria-hidden=\"true\"></div>\n</div>\n</div>\n</footer>", cls: Component };
})();

/* ---- Hiba404 (a canvasból) ---- */
(function () {
var DCLogic = window.DCLogic;
class Component extends DCLogic {
  // A témát a fejléc ikonja váltja: az állást az oldal tartja, és adja tovább a fejlécnek, a láblécnek és a többi résznek.
  renderVals() {
    const theme = (this.state || {}).theme ?? (this.props.theme ?? 'dark');
    return { theme: theme, toggleTheme: () => this.setState({ theme: theme === 'light' ? 'dark' : 'light' }) };
  }
}
window.__CNS_COMPONENTS["Hiba404"] = { tpl: "<div class=\"site\" data-theme=\"{{theme}}\">\n<div class=\"hdr-slot\"><dc-import name=\"Fejlec\" theme=\"{{theme}}\" on-theme=\"{{toggleTheme}}\" state=\"full\" home=\"{{false}}\" live=\"{{true}}\" hint-size=\"100%,64px\"></dc-import></div>\n<main id=\"content\" class=\"wrap nf\">\n<div class=\"nf-text\">\n<h1 class=\"t-display\">Zsákutca</h1>\n<p class=\"t-lead\">Ez az oldal nem létezik, vagy máshová került. A fonal a főoldalra vezet vissza.</p>\n<a class=\"btn\" href=\"/\">Vissza a főoldalra</a>\n<nav class=\"nf-links\" aria-label=\"Szolgáltatások\">\n<ul>\n<li><a href=\"/services/ai-assistant\">AI asszisztens</a></li>\n<li><a href=\"/services/ai-customer-service\">AI ügyfélszolgálat</a></li>\n<li><a href=\"/services/integration\">Integráció</a></li>\n<li><a href=\"/services/custom-development\">Egyedi fejlesztés</a></li>\n</ul>\n</nav>\n</div>\n<div class=\"nf-maze\" aria-hidden=\"true\">\n<svg viewBox=\"0 0 172 172\"><path class=\"maze-wall\" d=\"M158 76V14H14V158H158V96\"></path><path class=\"maze-wall\" d=\"M33 76V33H139V139H33V96\"></path><path class=\"maze-wall\" d=\"M120 76V52H52V120H120V96\"></path><path class=\"maze-wall\" d=\"M71 79V71H101V101H71V93\"></path><rect class=\"maze-clew\" x=\"81\" y=\"81\" width=\"10\" height=\"10\"></rect></svg>\n</div>\n</main>\n<dc-import name=\"Lablec\" theme=\"{{theme}}\" hint-size=\"100%,740px\"></dc-import>\n</div>", cls: Component };
})();

/* ---- Urlap (a canvasból) ---- */
(function () {
var DCLogic = window.DCLogic;
class Component extends DCLogic {
  renderVals() {
    const p = this.props;
    const st = p.state ?? 'alap';
    const f = p.pfx ?? 'form';
    const isErr = st === 'hiba';
    return {
      theme: p.theme ?? 'dark',
      pfx: f,
      isErr: isErr,
      done: st === 'kesz',
      notDone: st !== 'kesz',
      inv: isErr ? 'true' : null,
      id: {
        nev: f + '-nev',
        nevErr: isErr ? f + '-nev-hiba' : null,
        nevErrEl: f + '-nev-hiba',
        ceg: f + '-ceg',
        email: f + '-email',
        tel: f + '-tel',
        mivel: f + '-mivel',
        meret: f + '-meret',
        folyamat: f + '-folyamat',
        folyamatErr: isErr ? f + '-folyamat-hiba' : null,
        folyamatErrEl: f + '-folyamat-hiba',
        programok: f + '-programok',
        programokHint: f + '-programok-sugo',
        hp: f + '-weboldal'
      }
    };
  }
}
window.__CNS_COMPONENTS["Urlap"] = { tpl: "<div class=\"ui form-panel\" data-theme=\"{{theme}}\" id=\"{{pfx}}\">\n<sc-if value=\"{{notDone}}\" hint-placeholder-val=\"{{true}}\">\n<form class=\"form\" action=\"/contact\" method=\"post\" novalidate aria-label=\"Időpontkérés\">\n<div class=\"field\">\n<label class=\"lbl\" for=\"{{id.nev}}\">Név</label>\n<input class=\"input\" id=\"{{id.nev}}\" name=\"nev\" type=\"text\" autocomplete=\"name\" required aria-invalid=\"{{inv}}\" aria-describedby=\"{{id.nevErr}}\">\n<sc-if value=\"{{isErr}}\" hint-placeholder-val=\"{{false}}\"><p class=\"err\" id=\"{{id.nevErrEl}}\"><span class=\"err-ic\" aria-hidden=\"true\">!</span><span>A név megadása kötelező.</span></p></sc-if>\n</div>\n<div class=\"field\">\n<label class=\"lbl\" for=\"{{id.ceg}}\">Cég</label>\n<input class=\"input\" id=\"{{id.ceg}}\" name=\"ceg\" type=\"text\" autocomplete=\"organization\" required>\n</div>\n<div class=\"field\">\n<label class=\"lbl\" for=\"{{id.email}}\">Email</label>\n<input class=\"input\" id=\"{{id.email}}\" name=\"email\" type=\"email\" autocomplete=\"email\" required>\n</div>\n<div class=\"field\">\n<label class=\"lbl\" for=\"{{id.tel}}\">Telefon <span class=\"opt\">nem kötelező</span></label>\n<input class=\"input\" id=\"{{id.tel}}\" name=\"telefon\" type=\"tel\" autocomplete=\"tel\">\n</div>\n<div class=\"field field-wide\">\n<label class=\"lbl\" for=\"{{id.mivel}}\">Mivel foglalkozik a cég? <span class=\"opt\">nem kötelező</span></label>\n<input class=\"input\" id=\"{{id.mivel}}\" name=\"tevekenyseg\" type=\"text\">\n</div>\n<fieldset class=\"field field-wide\">\n<legend class=\"lbl\" style=\"margin-bottom: 8px\">Hányan dolgoznak ott? <span class=\"opt\">nem kötelező</span></legend>\n<div class=\"chips\">\n<label class=\"chip\"><input type=\"radio\" name=\"{{id.meret}}\" value=\"1-5\"><span>1–5</span></label>\n<label class=\"chip\"><input type=\"radio\" name=\"{{id.meret}}\" value=\"6-20\"><span>6–20</span></label>\n<label class=\"chip\"><input type=\"radio\" name=\"{{id.meret}}\" value=\"21-50\"><span>21–50</span></label>\n<label class=\"chip\"><input type=\"radio\" name=\"{{id.meret}}\" value=\"50+\"><span>50+</span></label>\n</div>\n</fieldset>\n<div class=\"field field-wide\">\n<label class=\"lbl\" for=\"{{id.folyamat}}\">Melyik folyamat viszi most a legtöbb időt?</label>\n<textarea class=\"input\" id=\"{{id.folyamat}}\" name=\"folyamat\" rows=\"4\" required aria-invalid=\"{{inv}}\" aria-describedby=\"{{id.folyamatErr}}\"></textarea>\n<sc-if value=\"{{isErr}}\" hint-placeholder-val=\"{{false}}\"><p class=\"err\" id=\"{{id.folyamatErrEl}}\"><span class=\"err-ic\" aria-hidden=\"true\">!</span><span>Ez a mező kötelező.</span></p></sc-if>\n</div>\n<div class=\"field field-wide\">\n<label class=\"lbl\" for=\"{{id.programok}}\">Milyen programokat használnak ma? <span class=\"opt\">nem kötelező</span></label>\n<textarea class=\"input\" id=\"{{id.programok}}\" name=\"programok\" rows=\"3\" aria-describedby=\"{{id.programokHint}}\"></textarea>\n<p class=\"hint\" id=\"{{id.programokHint}}\">levelezés, naptár, számlázó, tárhely, ágazati program</p>\n</div>\n<div class=\"hp\" aria-hidden=\"true\">\n<label for=\"{{id.hp}}\">Weboldal</label>\n<input id=\"{{id.hp}}\" name=\"weboldal\" type=\"text\" tabindex=\"-1\" autocomplete=\"off\">\n</div>\n<div class=\"form-foot\">\n<button class=\"btn\" type=\"submit\">Időpontot kérek</button>\n<p class=\"t-small muted\">Az első, bemutatkozó beszélgetés díjmentes, kb. egy óra.</p>\n</div>\n<p class=\"form-legal t-small muted\">A megadott adatokat kizárólag a megkeresés megválaszolására és az időpont egyeztetésére használjuk. <a class=\"link\" href=\"/privacy\">Adatkezelési tájékoztató</a></p>\n</form>\n</sc-if>\n<sc-if value=\"{{done}}\" hint-placeholder-val=\"{{false}}\">\n<div class=\"form-done\" role=\"status\">\n<span class=\"form-done-mark\" aria-hidden=\"true\"></span>\n<p class=\"t-lead\">Köszönjük, megkaptuk. Hamarosan jelentkezünk a megadott email-címen, és egyeztetjük az időpontot.</p>\n</div>\n</sc-if>\n</div>", cls: Component };
})();

/* ---- Kapcsolat (a canvasból) ---- */
(function () {
var DCLogic = window.DCLogic;
class Component extends DCLogic {
  // A témát a fejléc ikonja váltja: az állást az oldal tartja, és adja tovább a fejlécnek, a láblécnek és a többi résznek.
  renderVals() {
    const theme = (this.state || {}).theme ?? (this.props.theme ?? 'dark');
    return { theme: theme, toggleTheme: () => this.setState({ theme: theme === 'light' ? 'dark' : 'light' }) };
  }
}
window.__CNS_COMPONENTS["Kapcsolat"] = { tpl: "<div class=\"site\" data-theme=\"{{theme}}\">\n<div class=\"hdr-slot\"><dc-import name=\"Fejlec\" theme=\"{{theme}}\" on-theme=\"{{toggleTheme}}\" state=\"full\" home=\"{{false}}\" current=\"kapcsolat\" live=\"{{true}}\" hint-size=\"100%,64px\"></dc-import></div>\n<main id=\"content\" class=\"wrap contact\">\n<div class=\"contact-l\">\n<h1 class=\"t-display\">Beszéljünk</h1>\n<div class=\"prose t-lead\">\n<p>Az első beszélgetés díjmentes, kb. egy óra, és arról szól, van-e itt egyáltalán dolgunk. Nem prezentálunk: kérdezni fogunk arról, hogyan működik most a cég.</p>\n<p>Ha azt látjuk, hogy nem tudunk segíteni, megmondjuk. Az rövidebb beszélgetés lesz, de mindkettőnknek jobb így.</p>\n</div>\n<dl class=\"contact-list\">\n<div>\n<dt>Elérhetőség</dt>\n<dd><a href=\"mailto:info@clunossys.hu\">info@clunossys.hu</a><a href=\"tel:+36300993897\">+36 30 099 3897</a></dd>\n</div>\n</dl>\n</div>\n<div class=\"contact-r\">\n<dc-import name=\"Urlap\" theme=\"{{theme}}\" state=\"alap\" pfx=\"form\" hint-size=\"100%,1100px\"></dc-import>\n</div>\n</main>\n<dc-import name=\"Lablec\" theme=\"{{theme}}\" hint-size=\"100%,740px\"></dc-import>\n</div>", cls: Component };
})();

/* ---- Keszul (a canvasból) ---- */
(function () {
var DCLogic = window.DCLogic;
class Component extends DCLogic {
  renderVals() {
    const theme = (this.state || {}).theme ?? (this.props.theme ?? 'dark');
    return { theme: theme, title: this.props.title ?? '', current: this.props.current ?? '',
      toggleTheme: () => this.setState({ theme: theme === 'light' ? 'dark' : 'light' }) };
  }
}
window.__CNS_COMPONENTS["Keszul"] = { tpl: "<div class=\"site\" data-theme=\"{{theme}}\">\n<div class=\"hdr-slot\"><dc-import name=\"Fejlec\" theme=\"{{theme}}\" on-theme=\"{{toggleTheme}}\" state=\"full\" home=\"{{false}}\" current=\"{{current}}\" live=\"{{true}}\"></dc-import></div>\n<main id=\"content\" class=\"wrap nf\">\n<div class=\"nf-text\">\n<h1 class=\"t-display\">{{title}}</h1>\n<p class=\"t-lead\">Ez az oldal még készül.</p>\n<a class=\"btn\" href=\"/\">Vissza a főoldalra</a>\n</div>\n<div class=\"nf-maze\" aria-hidden=\"true\">\n<svg viewBox=\"0 0 172 172\"><path class=\"maze-wall\" d=\"M158 76V14H14V158H158V96\"></path><path class=\"maze-wall\" d=\"M33 76V33H139V139H33V96\"></path><path class=\"maze-wall\" d=\"M120 76V52H52V120H120V96\"></path><path class=\"maze-wall\" d=\"M71 79V71H101V101H71V93\"></path><rect class=\"maze-clew\" x=\"81\" y=\"81\" width=\"10\" height=\"10\"></rect></svg>\n</div>\n</main>\n<dc-import name=\"Lablec\" theme=\"{{theme}}\"></dc-import>\n</div>", cls: Component };
})();

/* ---- Hero (a canvasból) ---- */
(function () {
var DCLogic = window.DCLogic;
class Component extends DCLogic {
  words() {
    return ['jövőjéért', 'növekedéséért', 'sikeréért'];
  }
  // A kocka útja egységben, a rajz közepétől: a labirintus járatai, a kapu, majd egy kockányira a faltól megáll
  pathPts() {
    return [[0, 0], [-24.5, 0], [-24.5, 24.5], [24.5, 24.5], [24.5, 0], [51.5, 0]];
  }
  componentDidMount() {
    this.step = this.step.bind(this);
    this.tick = this.tick.bind(this);
    var pts = this.pathPts();
    this.segs = []; this.total = 0;
    for (var i = 1; i < pts.length; i++) {
      var len = Math.abs(pts[i][0] - pts[i - 1][0]) + Math.abs(pts[i][1] - pts[i - 1][1]);
      this.segs.push(len); this.total += len;
    }
    this.pos = 0; this.goal = 0; this.frame = null; this.last = null;
    this.SPEED = 35; // egység/s: a régi animáció kapun kívüli tempója
    var rm = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    this.reduce = !!(rm && rm.matches);
    if (this.reduce) { return; }
    this.setState({ wi: 0, n: this.words()[0].length, del: true });
    this.timer = setTimeout(this.step, 1800);
    this.autoLoop = this.autoLoop.bind(this);
    this.autoAttach(0);
  }
  componentWillUnmount() {
    clearTimeout(this.timer);
    clearTimeout(this.autoT);
    if (this.autoIO) { this.autoIO.disconnect(); }
    if (this.onResize) { window.removeEventListener('resize', this.onResize); }
    if (this.frame) { cancelAnimationFrame(this.frame); }
  }
  // Mobil nézetben (1024 px alatt) nincs rámutatás: a kocka magától jár ki a labirintusból és vissza,
  // amíg az ábra legalább félig a képernyőn van. Asztali nézetben marad a rámutatás.
  autoAttach(tries) {
    var self = this;
    var el = document.querySelector('[data-hero="' + this.uid + '"]');
    if (!el) {
      if (tries < 60) { requestAnimationFrame(function () { self.autoAttach(tries + 1); }); }
      return;
    }
    if (!('IntersectionObserver' in window)) { return; }
    this.heroEl = el;
    this.autoIO = new IntersectionObserver(function (entries) {
      self.seen = entries[0].isIntersecting && entries[0].intersectionRatio >= 0.5;
      self.autoCheck();
    }, { threshold: [0, 0.5, 1] });
    this.autoIO.observe(el);
    this.onResize = function () { self.autoCheck(); };
    window.addEventListener('resize', this.onResize);
  }
  autoCheck() {
    var site = this.heroEl && this.heroEl.closest ? this.heroEl.closest('.site') : null;
    // a nyitó animáció alatt (a lap gyökerén .is-intro) a kocka a helyén marad; a végén a lap átméretezés-jelzést küld, ekkor újra ellenőrzünk
    var intro = !!(site && site.classList.contains('is-intro'));
    var on = !!this.seen && !intro && (site ? site.offsetWidth : window.innerWidth) < 1024;
    if (on === !!this.autoOn) { return; }
    this.autoOn = on;
    clearTimeout(this.autoT);
    if (on) { this.autoT = setTimeout(this.autoLoop, 600); } else { this.setGoal(0); }
  }
  autoLoop() {
    if (!this.autoOn) { return; }
    // ki a kapun, 1,5 s várakozás, vissza a középre, 1,5 s várakozás, és újra
    this.setGoal(this.goal > 0 ? 0 : (this.total || 0));
    this.autoT = setTimeout(this.autoLoop, (this.total / this.SPEED) * 1000 + 1500);
  }
  step() {
    // amíg a nyitó animáció tart, a gépelés nem indul el: a szöveg a teljes első szóval érkezik
    // utána még 1,8 s-ig áll, mint máskor az első szó
    if (this.heroEl && this.heroEl.closest && this.heroEl.closest('.is-intro')) { this.introWait = true; this.timer = setTimeout(this.step, 250); return; }
    if (this.introWait) { this.introWait = false; this.timer = setTimeout(this.step, 1800); return; }
    var s = this.state || {};
    var wi = s.wi || 0;
    var n = s.n || 0;
    var del = !!s.del;
    var words = this.words();
    var word = words[wi];
    var delay;
    if (!del) {
      n = n + 1;
      if (n >= word.length) { n = word.length; del = true; delay = 1800; } else { delay = 85; }
    } else {
      n = n - 1;
      if (n <= 0) { n = 0; del = false; wi = (wi + 1) % words.length; delay = 400; } else { delay = 45; }
    }
    this.setState({ wi: wi, n: n, del: del });
    this.timer = setTimeout(this.step, delay);
  }
  setGoal(goal) {
    if (this.reduce || !this.segs) { return; }
    this.goal = goal;
    if (!this.frame) { this.last = null; this.frame = requestAnimationFrame(this.tick); }
  }
  tick(now) {
    var dt = this.last === null ? 0 : Math.min(64, now - this.last);
    this.last = now;
    var d = this.SPEED * dt / 1000;
    if (this.pos < this.goal) { this.pos = Math.min(this.goal, this.pos + d); } else { this.pos = Math.max(this.goal, this.pos - d); }
    this.paintCube();
    this.frame = this.pos === this.goal ? null : requestAnimationFrame(this.tick);
  }
  paintCube() {
    var el = document.querySelector('[data-hero="' + this.uid + '"] .hl-clew');
    if (!el) { return; }
    var pts = this.pathPts();
    var left = this.pos, x = pts[0][0], y = pts[0][1];
    for (var i = 0; i < this.segs.length; i++) {
      var t = this.segs[i] > 0 ? Math.min(1, left / this.segs[i]) : 1;
      x = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t;
      y = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t;
      left -= this.segs[i];
      if (left <= 0) { break; }
    }
    el.style.setProperty('--cx', x.toFixed(3));
    el.style.setProperty('--cy', y.toFixed(3));
  }
  renderVals() {
    if (!this.uid) { this.uid = 'hero-' + Math.random().toString(36).slice(2, 9); }
    var s = this.state || {};
    var wi = s.wi || 0;
    var words = this.words();
    var n = (s.n === undefined) ? words[0].length : s.n;
    var self = this;
    return {
      uid: this.uid,
      theme: this.props.theme ?? 'dark',
      typed: words[wi].slice(0, n),
      enter: function () { self.setGoal(self.total || 0); },
      leave: function () { self.setGoal(0); }
    };
  }
}
window.__CNS_COMPONENTS["Hero"] = { tpl: "<section class=\"ui intro-band\" data-theme=\"{{theme}}\" aria-labelledby=\"intro-cim\">\n<div class=\"wrap g12 intro\">\n<div class=\"intro-text\">\n<svg class=\"intro-shade\" aria-hidden=\"true\" focusable=\"false\" width=\"1000\" height=\"840\" viewBox=\"-200 -210 1000 840\"><path d=\"M150 -190C167 -181 220 -151 250 -135C280 -119 308 -106 328 -96C348 -86 356 -82 370 -75C384 -68 403 -59 414 -51C425 -43 430 -35 436 -27C442 -19 446 -11 451 -3C456 5 461 13 464 21C467 29 469 35 470 45C471 55 471 69 470 81C469 93 468 107 466 117C464 127 461 133 456 141C451 149 442 157 434 165C426 173 417 181 411 189C405 197 397 205 398 213C399 221 409 229 418 237C427 245 445 253 454 261C463 269 470 275 474 285C478 295 478 309 478 321C478 333 477 347 474 357C471 367 464 373 458 381C452 389 444 397 439 405C434 413 428 421 430 429C432 437 437 445 448 453C459 461 474 469 494 477C514 485 548 494 570 501C592 508 591 507 626 518C661 529 754 558 780 566L780 620L150 620Z\"></path></svg>\n<h1 class=\"t-display intro-h\" id=\"intro-cim\"><span class=\"intro-l\">AI megoldások</span> <span class=\"intro-l\">és automatizálás</span> <span class=\"intro-l\">a vállalkozásod</span> <span class=\"tw\" aria-hidden=\"true\">{{typed}}<span class=\"tw-caret\"></span></span><span class=\"sr-only\">jövőjéért, növekedéséért, sikeréért</span></h1>\n<p class=\"t-lead intro-lead\">Segítünk csökkenteni az ismétlődő, időrabló tevékenységeket, gyorsítjuk a belső folyamatokat, hatékonyabbá tesszük a céged, kivezetünk az útvesztőből.</p>\n<div class=\"intro-cta\">\n<a class=\"rbtn\" href=\"/contact\"><span class=\"rbtn-text\"><span class=\"rbtn-t1\">Időpontot kérek</span><span class=\"rbtn-t2\" aria-hidden=\"true\">Időpontot kérek</span></span><span class=\"rbtn-icon\" aria-hidden=\"true\"><span class=\"rbtn-i1\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M2 7h10M8 3l4 4-4 4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span><span class=\"rbtn-i2\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M2 7h10M8 3l4 4-4 4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span></span></a>\n</div>\n</div>\n<div class=\"intro-art\" onMouseEnter=\"{{enter}}\" onMouseLeave=\"{{leave}}\">\n<div class=\"hero-logo\" data-hero=\"{{uid}}\" aria-hidden=\"true\">\n<div class=\"hl-board\"><i class=\"hl-floor\"></i><svg class=\"hl-base\" viewBox=\"0 0 96 96\"><path class=\"hl-edge\" d=\"M84.5 38L84.5 11.5L11.5 11.5L11.5 84.5L84.5 84.5L84.5 58L79.5 58L79.5 79.5L16.5 79.5L16.5 16.5L79.5 16.5L79.5 38Z\"></path><path class=\"hl-edge\" d=\"M30.5 41L30.5 30.5L65.5 30.5L65.5 65.5L30.5 65.5L30.5 55L35.5 55L35.5 60.5L60.5 60.5L60.5 35.5L35.5 35.5L35.5 41Z\"></path></svg><i class=\"hl-side\" style=\"--x:84.5;--y:11.5;--l:26.5;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:11.5;--y:11.5;--l:73;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:11.5;--y:84.5;--l:73;--r:270deg\"></i><i class=\"hl-side\" style=\"--x:84.5;--y:84.5;--l:73;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:84.5;--y:58;--l:26.5;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:79.5;--y:58;--l:5;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:79.5;--y:79.5;--l:21.5;--r:270deg\"></i><i class=\"hl-side\" style=\"--x:16.5;--y:79.5;--l:63;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:16.5;--y:16.5;--l:63;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:79.5;--y:16.5;--l:63;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:79.5;--y:38;--l:21.5;--r:270deg\"></i><i class=\"hl-side\" style=\"--x:84.5;--y:38;--l:5;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:30.5;--y:41;--l:10.5;--r:270deg\"></i><i class=\"hl-side\" style=\"--x:30.5;--y:30.5;--l:35;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:65.5;--y:30.5;--l:35;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:65.5;--y:65.5;--l:35;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:30.5;--y:65.5;--l:10.5;--r:270deg\"></i><i class=\"hl-side\" style=\"--x:30.5;--y:55;--l:5;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:35.5;--y:55;--l:5.5;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:35.5;--y:60.5;--l:25;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:60.5;--y:60.5;--l:25;--r:270deg\"></i><i class=\"hl-side\" style=\"--x:60.5;--y:35.5;--l:25;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:35.5;--y:35.5;--l:5.5;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:35.5;--y:41;--l:5;--r:180deg\"></i><i class=\"hl-cap-fill\"></i><svg class=\"hl-cap\" viewBox=\"0 0 96 96\"><path class=\"hl-edge\" d=\"M84.5 38L84.5 11.5L11.5 11.5L11.5 84.5L84.5 84.5L84.5 58L79.5 58L79.5 79.5L16.5 79.5L16.5 16.5L79.5 16.5L79.5 38Z\"></path><path class=\"hl-edge\" d=\"M30.5 41L30.5 30.5L65.5 30.5L65.5 65.5L30.5 65.5L30.5 55L35.5 55L35.5 60.5L60.5 60.5L60.5 35.5L35.5 35.5L35.5 41Z\"></path></svg><div class=\"hl-cube hl-clew\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:10;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:10;--y:0;--l:10;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:10;--y:10;--l:10;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:10;--l:10;--r:270deg\"></i><i class=\"hl-top\"></i></div></div>\n<svg class=\"hi-logo\" viewBox=\"0 0 96 96\" aria-hidden=\"true\" focusable=\"false\"><rect class=\"hi-sq\" x=\"43\" y=\"43\" width=\"10\" height=\"10\"></rect><path class=\"hi-in\" d=\"M33 41V33H63V63H33V55\"></path><path class=\"hi-out\" d=\"M82 38V14H14V82H82V58\"></path></svg>\n<svg class=\"intro-shade-r\" aria-hidden=\"true\" focusable=\"false\" viewBox=\"0 0 460 386.4\"><path d=\"M200 -190C207 -181 229 -149 240 -135C251 -121 260 -114 268 -107C276 -100 281 -100 288 -96C295 -92 298 -87 308 -85C318 -83 335 -85 348 -85C361 -85 375 -85 388 -84C401 -83 415 -80 428 -77C441 -74 455 -72 468 -68C481 -64 495 -60 508 -56C521 -52 535 -47 548 -41C561 -35 575 -28 588 -21C601 -14 617 -6 628 0C639 6 650 10 654 12L648 25C646 28 641 37 638 43C635 49 634 56 632 63C630 70 628 76 626 83C624 90 624 96 622 103C620 110 615 116 612 123C609 130 605 136 602 143C599 150 598 156 596 163C594 170 593 175 592 183C591 191 592 203 592 213C592 223 591 231 590 243C589 255 588 270 586 283C584 296 581 310 578 323C575 336 570 350 566 363C562 376 559 390 554 403C549 416 545 430 538 443C531 456 520 473 514 483C508 493 506 492 500 502C494 512 490 522 478 545C466 568 438 624 430 640L3400 640L3400 -190Z\"></path></svg>\n</div>\n</div>\n</div>\n</section>", cls: Component };
})();

/* ---- Kijelentes (a canvasból) ---- */
(function () {
var DCLogic = window.DCLogic;
// Görgetésre kivilágosodó kijelentés, a structureengineering.com.au nyitó bekezdésének logikájával:
// 1. a szöveg alulról feljön, és a látható terület közepén megáll (sticky);
// 2. egy képernyőnyi görgetés alatt szavanként kivilágosodik (wall -> text);
// 3. utána még addig áll, amíg a következő szakasz alulról a szöveg aljáig ér, majd együtt mennek tovább.
// Ha a szöveg magasabb, mint a fejléc alatti hely (keskeny és alacsony ablak), ugyanígy rögzül és világosodik ki, csak közben
// lassan felfelé csúszik a rögzített dobozban, hogy az éppen soron lévő szó mindig látsszon (.is-tall).
class Component extends DCLogic {
  componentDidMount() {
    this.measure = this.measure.bind(this);
    this.onScroll = this.onScroll.bind(this);
    this.update = this.update.bind(this);
    this.frame = null; this.geo = null;
    this.attach(0);
  }
  attach(tries) {
    var self = this;
    var root = document.querySelector('[data-stmt="' + this.uid + '"]');
    if (!root || !root.querySelector('.w')) {
      if (tries < 60) { requestAnimationFrame(function () { self.attach(tries + 1); }); }
      return;
    }
    this.rootEl = root;
    this.pinEl = root.querySelector('.stmt-pin');
    this.textEl = root.querySelector('.stmt-text');
    this.count = root.querySelectorAll('.w').length;
    window.addEventListener('scroll', this.onScroll, { passive: true });
    window.addEventListener('resize', this.measure);
    if (document.fonts && document.fonts.ready) { document.fonts.ready.then(this.measure); }
    this.measure();
    // a lap többi része (például egy másik kijelentés pályája) utólag is nyúlhat: kis késéssel újramérünk
    this.later = setTimeout(this.measure, 500);
  }
  componentWillUnmount() {
    clearTimeout(this.later);
    window.removeEventListener('scroll', this.onScroll);
    window.removeEventListener('resize', this.measure);
    if (this.frame) { cancelAnimationFrame(this.frame); }
  }
  measure() {
    var root = this.rootEl;
    if (!root) { return; }
    var st = root.style;
    var sc = document.scrollingElement || document.documentElement;
    var vh = window.innerHeight;
    var site = root.closest ? root.closest('.site') : null;
    var slot = (site || document).querySelector('.hdr-slot');
    var hh = slot ? slot.offsetHeight : 0;
    var textH = this.textEl.offsetHeight;
    var rm = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    var canScroll = vh < 2000 && (sc.scrollHeight - vh) > 200;
    var still = !canScroll || (rm && rm.matches);
    // tall: a szöveg nem fér ki a fejléc alatt (48 px ráhagyással)
    var tall = !still && textH > vh - hh - 48;
    root.classList.toggle('is-tall', tall);
    if (still) {
      // álló keret (pl. a canvas áttekintője) vagy csökkentett mozgás: nincs rögzítés
      this.geo = null;
      st.removeProperty('--stmt-h'); st.removeProperty('--stmt-padb'); st.removeProperty('--stmt-top'); st.removeProperty('--stmt-extra');
      st.removeProperty('--stmt-view'); st.removeProperty('--stmt-shift');
      st.setProperty('--p', (rm && rm.matches) || canScroll ? '999' : String(Math.floor(this.count * 0.45)));
      return;
    }
    // görgethető lapon a szöveg lejjebb kezd: asztalon 100 px-rel (kb. 1 görgetés), mobilon 40 px-rel
    st.setProperty('--stmt-extra', root.offsetWidth < 1024 ? '40px' : '100px');
    var pad = parseFloat(getComputedStyle(root).paddingTop) || 0;
    // P: a szöveg alja és a pálya alja közti térköz nyugalomban (a pálya alatt 55 px-rel jön a következő cím vonala: együtt 160 px).
    // H: az utolsó szó kivilágosodása után ennyi görgetésig áll még a szöveg (250 px: a harmadik 100 px-es görgetés közben enged el).
    var P = 105, H = 250;
    // span: ennyi görgetés alatt világosodik ki a teljes szöveg (alapból egy képernyőnyi; a rövid címnél 300 px)
    var span = this.spanPx ? Math.min(vh, this.spanPx) : vh;
    var top, over = 0, boxH = textH;
    if (tall) {
      // a rögzített doboz a fejléc alatti teljes terület; a szöveg fölött 24, a végén alatta 32 px marad.
      // over: ennyit csúszik felfelé a szöveg, mire az utolsó szó kivilágosodik (legfeljebb a görgetés 60%-ának ütemében).
      var view = vh - hh;
      top = hh;
      over = textH + 24 + 32 - view;
      span = Math.max(span, Math.round(over / 0.6));
      boxH = view;
      st.setProperty('--stmt-view', view + 'px');
    } else {
      st.removeProperty('--stmt-view'); st.removeProperty('--stmt-shift');
      var center = Math.round(hh + (vh - hh - textH) / 2);
      top = Math.max(center - 60, Math.min(center + 60, vh - textH - P - H));
      top = Math.max(hh + 16, top);
    }
    // lead: a rögzítés után ennyi görgetés múlva indul az első szó. Úgy igazítjuk, hogy az utolsó szó egész 100 px-es
    // görgetési helyzetben világosodjon ki, így a következő görgetések kiszámíthatóan lépnek (1.: feljön a cím, 3.: enged a szöveg).
    var lead = 120;
    var docTop = root.getBoundingClientRect().top + (window.pageYOffset || sc.scrollTop || 0);
    var sEnd = Math.round(docTop - top + pad + lead + span);
    lead += (100 - (sEnd % 100)) % 100;
    // a pálya akkora, hogy az utolsó szó akkor világosodjon ki, amikor a pálya alja a képernyő aljához ér.
    // Alacsony ablakban a rögzített doboz alja ennél lejjebb érne (a szöveg a kivilágosodás vége előtt elindulna felfelé):
    // ilyenkor a pálya annyival hosszabb, hogy a szöveg végig álljon, és a végén még 100 px-ig a helyén maradjon.
    var more = Math.max(0, top + boxH + P - vh + 100);
    var trackH = Math.round(vh + span - top + pad + lead + more);
    st.setProperty('--stmt-top', top + 'px');
    st.setProperty('--stmt-padb', P + 'px');
    st.setProperty('--stmt-h', trackH + 'px');
    this.geo = { span: span, start: top - pad - lead, over: over };
    this.update();
  }
  onScroll() {
    if (!this.geo || this.frame) { return; }
    this.frame = requestAnimationFrame(this.update);
  }
  update() {
    this.frame = null;
    var g = this.geo;
    if (!g || !this.rootEl) { return; }
    var T = this.rootEl.getBoundingClientRect().top;
    var p = (g.start - T) / g.span;
    p = p < 0 ? 0 : (p > 1 ? 1 : p);
    this.rootEl.style.setProperty('--p', (p * this.count).toFixed(3));
    if (g.over) { this.rootEl.style.setProperty('--stmt-shift', (-p * g.over).toFixed(1) + 'px'); }
  }
  renderVals() {
    if (!this.uid) { this.uid = 'stmt-' + Math.random().toString(36).slice(2, 9); }
    // variant: melyik kijelentés. rolunk: a főoldal második blokkja; kivalthato: a négy probléma utáni összegzés;
    // ujceg: a referenciák előtt; lepesek: a „Három lépés” címe (rövid, ezért 300 px alatt világosodik ki).
    var v = this.props.variant ?? 'rolunk';
    var V = {
      rolunk: { sec: 'about', head: 'rolunk-cim', cls: '' },
      kivalthato: { sec: 'kivalthato', head: 'kivalthato-cim', cls: 'stmt-join' },
      ujceg: { sec: 'ujceg', head: 'ujceg-cim', cls: 'stmt-join' },
      lepesek: { sec: 'how-we-work', head: 'lepes-cim', cls: 'stmt-join', span: 300 }
    };
    var o = V[v] || V.rolunk;
    this.spanPx = o.span || 0;
    return {
      uid: this.uid, theme: this.props.theme ?? 'dark',
      isRolunk: o === V.rolunk, isKivalthato: o === V.kivalthato, isUjceg: o === V.ujceg, isLepesek: o === V.lepesek,
      secId: o.sec, headId: o.head, cls: o.cls
    };
  }
}
window.__CNS_COMPONENTS["Kijelentes"] = { tpl: "<section class=\"ui stmt {{cls}}\" id=\"{{secId}}\" data-stmt=\"{{uid}}\" data-theme=\"{{theme}}\" aria-labelledby=\"{{headId}}\">\n<div class=\"stmt-pin\">\n<div class=\"wrap\">\n<sc-if value=\"{{isRolunk}}\"><h2 class=\"t-h1 stmt-text\" id=\"rolunk-cim\"><span class=\"w\" style=\"--i:0\">Az</span> <span class=\"w\" style=\"--i:1\">AI</span> <span class=\"w\" style=\"--i:2\">nem</span> <span class=\"w\" style=\"--i:3\">egy</span> <span class=\"w\" style=\"--i:4\">újabb</span> <span class=\"w\" style=\"--i:5\">informatikai</span> <span class=\"w\" style=\"--i:6\">projekt.</span> <span class=\"w\" style=\"--i:7\">Olyan,</span> <span class=\"w\" style=\"--i:8\">mint</span> <span class=\"w\" style=\"--i:9\">egy</span> <span class=\"w\" style=\"--i:10\">új</span> <span class=\"w\" style=\"--i:11\">munkatárs,</span> <span class=\"w\" style=\"--i:12\">aki</span> <span class=\"w\" style=\"--i:13\">átveszi</span> <span class=\"w\" style=\"--i:14\">az</span> <span class=\"w\" style=\"--i:15\">időrabló</span> <span class=\"w\" style=\"--i:16\">feladatokat,</span> <span class=\"w\" style=\"--i:17\">megválaszolja</span> <span class=\"w\" style=\"--i:18\">a</span> <span class=\"w\" style=\"--i:19\">gyakori</span> <span class=\"w\" style=\"--i:20\">kérdéseket,</span> <span class=\"w\" style=\"--i:21\">előkészíti</span> <span class=\"w\" style=\"--i:22\">a</span> <span class=\"w\" style=\"--i:23\">leveleket,</span> <span class=\"w\" style=\"--i:24\">jegyzetel.</span> <span class=\"w\" style=\"--i:25\">Nem</span> <span class=\"w\" style=\"--i:26\">fárad</span> <span class=\"w\" style=\"--i:27\">és</span> <span class=\"w\" style=\"--i:28\">nem</span> <span class=\"w\" style=\"--i:29\">feled</span> <span class=\"w\" style=\"--i:30\">semmit.</span> <span class=\"w\" style=\"--i:31\">A</span> <span class=\"w\" style=\"--i:32\">csapat</span> <span class=\"w\" style=\"--i:33\">pedig</span> <span class=\"w\" style=\"--i:34\">arra</span> <span class=\"w\" style=\"--i:35\">figyelhet,</span> <span class=\"w\" style=\"--i:36\">ami</span> <span class=\"w\" style=\"--i:37\">igazán</span> <span class=\"w\" style=\"--i:38\">számít.</span></h2></sc-if>\n<sc-if value=\"{{isKivalthato}}\"><h2 class=\"t-h1 stmt-text\" id=\"kivalthato-cim\"><span class=\"w\" style=\"--i:0\">Mind</span> <span class=\"w\" style=\"--i:1\">a</span> <span class=\"w\" style=\"--i:2\">négy</span> <span class=\"w\" style=\"--i:3\">problémánál</span> <span class=\"w\" style=\"--i:4\">ugyanaz</span> <span class=\"w\" style=\"--i:5\">történik.</span><br><span class=\"w\" style=\"--i:6\">A</span> <span class=\"w\" style=\"--i:7\">feladat</span> <span class=\"w\" style=\"--i:8\">egy</span> <span class=\"w\" style=\"--i:9\">emberre</span> <span class=\"w\" style=\"--i:10\">vár,</span> <span class=\"w\" style=\"--i:11\">hogy</span> <span class=\"w\" style=\"--i:12\">lökjön</span> <span class=\"w\" style=\"--i:13\">rajta</span> <span class=\"w\" style=\"--i:14\">egyet.</span><br><span class=\"w\" style=\"--i:15\">Új</span> <span class=\"w\" style=\"--i:16\">státusz,</span> <span class=\"w\" style=\"--i:17\">új</span> <span class=\"w\" style=\"--i:18\">állapot.</span><br><span class=\"w\" style=\"--i:19\">A</span> <span class=\"w\" style=\"--i:20\">lényeg:</span> <span class=\"w\" style=\"--i:21\">ez</span> <span class=\"w\" style=\"--i:22\">a</span> <span class=\"w\" style=\"--i:23\">tevékenység</span> <span class=\"w\" style=\"--i:24\">kiváltható.</span></h2></sc-if>\n<sc-if value=\"{{isUjceg}}\"><h2 class=\"t-h1 stmt-text\" id=\"ujceg-cim\"><span class=\"w\" style=\"--i:0\">Új</span> <span class=\"w\" style=\"--i:1\">cég</span> <span class=\"w\" style=\"--i:2\">vagyunk.</span><br><span class=\"w\" style=\"--i:3\">Mért,</span> <span class=\"w\" style=\"--i:4\">előtte-utána</span> <span class=\"w\" style=\"--i:5\">számokkal</span> <span class=\"w\" style=\"--i:6\">alátámasztott</span> <span class=\"w\" style=\"--i:7\">esettanulmányunk</span> <span class=\"w\" style=\"--i:8\">még</span> <span class=\"w\" style=\"--i:9\">nincs,</span> <span class=\"w\" style=\"--i:10\">ezért</span> <span class=\"w\" style=\"--i:11\">ilyet</span> <span class=\"w\" style=\"--i:12\">nem</span> <span class=\"w\" style=\"--i:13\">is</span> <span class=\"w\" style=\"--i:14\">írunk</span> <span class=\"w\" style=\"--i:15\">ide.</span><br><span class=\"w\" style=\"--i:16\">Azt</span> <span class=\"w\" style=\"--i:17\">viszont</span> <span class=\"w\" style=\"--i:18\">leírjuk,</span> <span class=\"w\" style=\"--i:19\">mi</span> <span class=\"w\" style=\"--i:20\">fut</span> <span class=\"w\" style=\"--i:21\">most</span> <span class=\"w\" style=\"--i:22\">élesben,</span> <span class=\"w\" style=\"--i:23\">és</span> <span class=\"w\" style=\"--i:24\">mit</span> <span class=\"w\" style=\"--i:25\">mondanak</span> <span class=\"w\" style=\"--i:26\">róla.</span></h2></sc-if>\n<sc-if value=\"{{isLepesek}}\"><h2 class=\"t-h1 stmt-text\" id=\"lepes-cim\"><span class=\"w\" style=\"--i:0\">Három</span> <span class=\"w\" style=\"--i:1\">lépés,</span> <span class=\"w\" style=\"--i:2\">nem</span> <span class=\"w\" style=\"--i:3\">egy</span> <span class=\"w\" style=\"--i:4\">nagy</span> <span class=\"w\" style=\"--i:5\">projekt</span></h2></sc-if>\n</div>\n</div>\n</section>", cls: Component };
})();

/* ---- Main (a canvasból) ---- */
(function () {
var DCLogic = window.DCLogic;
class Component extends DCLogic {
  // Nézetbe érkezés figyelése: a [data-inview] elemek .is-in osztályt kapnak, amikor a tetejük a képernyő
  // magasságának 75%-a fölé ér, és elveszítik, amikor visszagörgetve alá kerül (a structureengineering.com.au logikája).
  componentDidMount() {
    this.check = this.check.bind(this);
    this.onScroll = this.onScroll.bind(this);
    this.frame = null;
    this.attach(0);
  }
  attach(tries) {
    var self = this;
    var root = document.querySelector('[data-page="' + this.uid + '"]');
    if (!root) {
      if (tries < 60) { requestAnimationFrame(function () { self.attach(tries + 1); }); }
      return;
    }
    this.rootEl = root;
    this.stepsMeasure = this.stepsMeasure.bind(this);
    this.layout = this.layout.bind(this);
    this.onWheel = this.onWheel.bind(this);
    this.rest = this.rest.bind(this);
    this.onFocusIn = this.onFocusIn.bind(this);
    // egy görgetés hossza (px) és a rögzítés utáni első megállás távolsága; mindkettőt a lap méri ki menet közben
    this.tick = 100;
    this.lead = 50;
    var sc0 = document.scrollingElement || document.documentElement;
    this.gest = { y: sc0.scrollTop, n: 0, d: 0, dir: 0, bad: false, t: 0, sc: false, tw: 0 };
    window.addEventListener('scroll', this.onScroll, { passive: true });
    window.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('resize', this.onScroll);
    window.addEventListener('resize', this.layout);
    root.addEventListener('focusin', this.onFocusIn);
    if (document.fonts && document.fonts.ready) { document.fonts.ready.then(this.layout); }
    this.layout();
    // a kijelentések pályája utólag nyúlik meg: kis késéssel újramérünk
    this.later = setTimeout(this.layout, 700);
    this.check();
    this.autoAttach();
    if (this.introOn) { this.introStart(0); }
  }
  componentWillUnmount() {
    this.glideStop();
    this.solUnmute();
    window.removeEventListener('scroll', this.onScroll);
    window.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('resize', this.onScroll);
    window.removeEventListener('resize', this.layout);
    if (this.rootEl) { this.rootEl.removeEventListener('focusin', this.onFocusIn); }
    clearTimeout(this.later);
    clearTimeout(this.restT);
    this.autoStop();
    this.introEnd();
    if (this.frame) { cancelAnimationFrame(this.frame); }
  }
  // ---- Nyitó animáció: a főoldal első betöltésekor és újratöltéskor a lap üres háttérrel indul, középen a jel épül fel
  // (négyzet, belső fal, külső fal, a falak elfordulnak, a négyzet zöldre vált), aztán pontozott, térbeli labirintussá válik,
  // és a helyére úszik a nyitó szakaszban; közben megérkezik a fejléc, a szöveg és a szakasz alsó vonala.
  // Maga az animáció CSS (a lap gyökerén az .is-intro, .is-intro-run és .is-intro-land osztály); ez a script dönti el,
  // hogy lejátsszuk-e, kiméri, honnan indul a jel (a képernyő közepe), és a végén leveszi az osztályokat.
  // Nem játsszuk le: csökkentett mozgásnál, álló keretben (a canvas áttekintője), ha a látogató az oldal egy aloldaláról
  // érkezik vagy a böngésző vissza gombjával tér vissza, és ha a cím a lap egy szakaszára mutat (pl. /#about).
  introWanted() {
    try {
      var rm = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
      if ((rm && rm.matches) || window.innerHeight >= 2000) { return false; }
      var nav = window.performance && performance.getEntriesByType ? performance.getEntriesByType('navigation')[0] : null;
      var type = nav && nav.type ? nav.type : 'navigate';
      if (type === 'back_forward') { return false; }
      var hash = (window.location.hash || '').replace('#', '');
      if (['about', 'solutions', 'references', 'how-we-work', 'data-security', 'faq'].indexOf(hash) >= 0) { return false; }
      if (type === 'navigate' && document.referrer) {
        var ref = new URL(document.referrer);
        if (ref.origin === window.location.origin && ref.pathname !== window.location.pathname) { return false; }
      }
      return true;
    } catch (err) { return false; }
  }
  introStart(tries) {
    var self = this;
    var root = this.rootEl;
    var logo = root ? root.querySelector('.hero-logo') : null;
    var flat = logo ? logo.querySelector('.hi-logo') : null;
    if (!logo || !flat) {
      // a nyitó szakasz még nem épült fel: pár képkockáig várunk rá, utána animáció nélkül megy tovább a lap
      if (tries < 30) { requestAnimationFrame(function () { self.introStart(tries + 1); }); } else { this.introEnd(); }
      return;
    }
    this.introLogo = logo;
    // bármilyen beavatkozásra (görgő, érintés, billentyű, kattintás) az animáció azonnal véget ér
    this.introSkip = function () { self.introEnd(); };
    ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(function (ev) { window.addEventListener(ev, self.introSkip, { passive: true }); });
    var started = false;
    var go = function () {
      if (started || !self.introOn) { return; }
      started = true;
      // újratöltéskor a böngésző visszaállíthatja a görgetés helyét: az animáció a lap tetején játszódik
      if ((document.scrollingElement || document.documentElement).scrollTop > 0) { window.scrollTo(0, 0); }
      // a jel a képernyő közepéről indul: ennyivel kell eltolni a végleges helyéhez képest
      var r = flat.getBoundingClientRect();
      var vw = document.documentElement.clientWidth, vh = window.innerHeight;
      var ty = vh / 2;
      logo.style.setProperty('--hi-dx', (vw / 2 - (r.left + r.width / 2)).toFixed(1) + 'px');
      logo.style.setProperty('--hi-dy', (ty - (r.top + r.height / 2)).toFixed(1) + 'px');
      root.classList.add('is-intro-run');
      // 4,5 s: a jel a helyére ért; 5,15 s: minden a végleges helyén, az osztályok lekerülnek
      self.introT1 = setTimeout(function () { root.classList.add('is-intro-land'); }, 4500);
      self.introT2 = setTimeout(function () { self.introEnd(); }, 5150);
    };
    // a betűk betöltését megvárjuk (legfeljebb 0,4 s-ig), hogy a jel helye már végleges legyen
    if (document.fonts && document.fonts.ready) { document.fonts.ready.then(function () { requestAnimationFrame(go); }); }
    this.introT0 = setTimeout(go, 400);
  }
  introEnd() {
    if (!this.introOn) { return; }
    this.introOn = false;
    clearTimeout(this.introT0); clearTimeout(this.introT1); clearTimeout(this.introT2);
    var self = this;
    if (this.introSkip) { ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(function (ev) { window.removeEventListener(ev, self.introSkip); }); }
    if (this.rootEl) { this.rootEl.classList.remove('is-intro', 'is-intro-run', 'is-intro-land'); }
    if (this.introLogo) { this.introLogo.style.removeProperty('--hi-dx'); this.introLogo.style.removeProperty('--hi-dy'); }
    // a nyitó szakasz (a kocka automatikus járása) és a lap mérései ebből értesülnek arról, hogy vége
    try { window.dispatchEvent(new Event('resize')); } catch (err) {}
  }
  layout() {
    this.solMeasure();
    this.stepsMeasure();
    this.autoRefresh();
  }
  // Megoldások: a blokk teljes képernyős (a fejléc alatt), és amíg rögzítve áll, a görgetés viszi a --sol-p értékét 0-tól 4-ig.
  // 0: a nagy ábra kitölti a képernyőt. 0-1: az első kártya jobbról a képernyő közepéig csúszik, és maga előtt tolja az ábrát.
  // 1-2, 2-3, 3-4: a következő kártyák sorban becsúsznak, és teljesen ráfednek az előzőre. A címkék közben is látszanak:
  // amikor egy kártya a helyére ér, a korábbi címkék blokkja eggyel lejjebb csúszik a bal sávban (ehhez mérjük a blokkok magasságát: --h0 ... --h3).
  // Egy kártya útja 400 px görgetés; az utolsó után a blokk még 150 px-ig áll. Álló keretben (a canvas áttekintője) és
  // csökkentett mozgásnál nincs rögzítés: balra az ábra, jobbra a négy kártya egymás alatt. Keskeny vagy alacsony képernyőn
  // sincs rögzítés, de a kis ábrák ott is görgetésre jelennek meg (solFlow).
  // A címkék gombok (.sol-go): rögzített blokkban a címkére kattintva a lap a címke kártyájához gördül (solGo). Egy címke
  // csak akkor él, ha már rácsúszott és rögzült egy újabb kártya (solUpdate). Ahol nincs rögzítés, ott nincs hova ugrani:
  // a gombok le vannak tiltva, a címke sima felirat.
  solMeasure() {
    var root = this.rootEl;
    var sol = root ? root.querySelector('[data-sol]') : null;
    if (!sol) { return; }
    var sc = document.scrollingElement || document.documentElement;
    var vh = window.innerHeight;
    var slot = root.querySelector('.hdr-slot');
    var hh = slot ? slot.offsetHeight : 0;
    var stage = vh - hh;
    var rm = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    var can = vh < 2000 && (sc.scrollHeight - vh) > 200 && !(rm && rm.matches);
    var live = can && root.offsetWidth >= 1024 && stage >= 520;
    // Ha az ábra nem fér a kártyák mellé (keskeny képernyő), vagy a színpad túl alacsony: nincs rögzített színpad, de a kis ábrák
    // ugyanúgy görgetésre jelennek meg (.is-flow, lásd solFlow)
    var flow = can && !live;
    sol.classList.toggle('is-live', live);
    sol.classList.toggle('is-flow', flow);
    var gos = sol.querySelectorAll('.sol-go');
    var cards = sol.querySelectorAll('.sol-card');
    if (!flow) { this.solFlowOff(cards); }
    if (!live) {
      for (var k = 0; k < gos.length; k++) { gos[k].disabled = true; cards[k].classList.remove('is-fixed'); }
      this.sol = null;
      sol.style.removeProperty('--sol-p'); sol.style.removeProperty('--sol-h'); sol.style.removeProperty('--sol-track');
      if (flow) { this.solFlow(sol, cards, hh); }
      return;
    }
    var len = 400, hold = 150;
    sol.style.setProperty('--sol-h', stage + 'px');
    sol.style.setProperty('--sol-track', (stage + 4 * len + hold) + 'px');
    // a címkék blokkjának magassága (a felirat hossza, a belső köz és az alsó vonal): ennyivel csúszik lejjebb a korábbi
    // címke blokkja, amikor az új a helyére ér
    var tags = sol.querySelectorAll('.sol-tag');
    for (var i = 0; i < tags.length; i++) { sol.style.setProperty('--h' + i, tags[i].getBoundingClientRect().height.toFixed(2) + 'px'); }
    this.sol = { el: sol, top: hh, len: len, hold: hold, n: tags.length, cards: cards, gos: gos, fixed: -1 };
    this.solUpdate();
  }
  // Rögzítés nélküli mód: az ábra a fejléc alatt megáll (CSS: sticky), a kártyák alatta (széles, de alacsony ablakban mellette)
  // a lappal együtt gördülnek. Egy kártya jobbról úszik a helyére, amikor a képernyőre ér (.is-wait, majd .is-in), a kis ábrája
  // pedig a kártya érkezésével arányosan jelenik meg: a --sol-p itt a kártyák helyéből számol (solUpdate).
  solFlow(sol, cards, hh) {
    var fig = sol.querySelector('.sol-fig');
    if (!fig || !cards.length) { return; }
    var pin = fig.parentElement;
    var beside = fig.offsetWidth < pin.offsetWidth - 1;   // az ábra a kártyák mellett áll (nem fölöttük)
    // top: eddig takar a fejléc és a megálló ábra; lead: az ábra a kártyák fölött áll, az első kártya vele együtt érkezik
    this.sol = { el: sol, flow: true, cards: cards, top: beside ? hh : hh + fig.offsetHeight, lead: !beside };
    for (var i = 0; i < cards.length; i++) { if (!cards[i].classList.contains('is-in')) { cards[i].classList.add('is-wait'); } }
    this.solUpdate();
  }
  solFlowOff(cards) {
    for (var i = 0; i < cards.length; i++) { cards[i].classList.remove('is-wait'); cards[i].classList.remove('is-in'); }
  }
  solUpdate() {
    var s = this.sol;
    if (!s) { return; }
    if (s.flow) {
      // egy kártya akkor "érkezik", amikor a teteje a látható rész (a megálló ábra alatti, illetve a fejléc alatti hely)
      // alsó negyedéből a közepe fölé ér; a négy kártya érkezése adja a 0 és 4 közötti állást.
      // Ha az ábra a kártyák fölött áll, az első kártya az ábrával együtt érkezik: az útja a képernyő aljától addig tart,
      // amíg az ábra megáll a fejléc alatt (így az első kis ábra éppen a megállásra készül el).
      // A kártya akkor úszik be, amikor a teteje a képernyő alja fölé ért (a látható rész 12%-ával); utána a helyén marad.
      var vh = window.innerHeight;
      var area = Math.max(160, vh - s.top);
      var line = s.top + area * 0.78, ramp = Math.max(120, area * 0.5), show = vh - area * 0.12;
      var v = 0;
      for (var j = 0; j < s.cards.length; j++) {
        var y = s.cards[j].getBoundingClientRect().top;
        var t = j === 0 && s.lead ? (vh - y) / area : (line - y) / ramp;
        v += t < 0 ? 0 : (t > 1 ? 1 : t);
        if (y < show && s.cards[j].classList.contains('is-wait')) { s.cards[j].classList.remove('is-wait'); s.cards[j].classList.add('is-in'); }
      }
      s.el.style.setProperty('--sol-p', v.toFixed(4));
      return;
    }
    // ennyit görgettünk azóta, hogy a blokk a fejléc alá ért
    var p = (s.top - s.el.getBoundingClientRect().top) / s.len;
    p = p < 0 ? 0 : (p > 4 ? 4 : p);
    // egész állás közelében (másfél képponton belül) pontosan az egészre áll: így a kártya a címkére kattintva is hajszálra a helyére ér
    var whole = Math.round(p);
    if (Math.abs(p - whole) < 0.004) { p = whole; }
    s.el.style.setProperty('--sol-p', p.toFixed(4));
    // Ennyi kártya áll már rögzítve a helyén. A rögzült kártya címkéje alatt kihúzódik az elválasztó vonal (.is-fixed);
    // egy címke gombja pedig csak akkor él (rámutatás, kattintás), ha már egy újabb kártya is rögzült fölötte.
    var fixed = Math.floor(p + 0.0005);
    if (fixed !== s.fixed) {
      s.fixed = fixed;
      for (var i = 0; i < s.n; i++) {
        s.cards[i].classList.toggle('is-fixed', i < fixed);
        s.gos[i].disabled = !(i + 1 < fixed);
      }
    }
  }
  // Kattintás egy címkére: a lap oda gördül, ahol a címke kártyája van legfelül, mintha odáig görgettünk volna vissza
  // (például a negyedik kártyánál a REDUNDANCIA címkére kattintva a második kártyáig). A kártyák és a címkék a görgetéssel
  // együtt mozdulnak a helyükre, ezért külön animáció nem kell.
  solGo(i, smooth) {
    var s = this.sol;
    if (!s || s.flow) { return; }
    var sc = document.scrollingElement || document.documentElement;
    var now = sc.scrollTop;
    // itt ér a blokk a fejléc alá, és innen ennyi görgetésre áll a helyén az i-edik kártya
    var y = now + s.el.getBoundingClientRect().top - s.top + (i + 1) * s.len;
    // az utolsó kártya után a blokk még áll egy darabig: ezen belül nincs hova gördülni
    if (i === s.n - 1) { y = Math.min(Math.max(now, y), y + s.hold); }
    if (Math.abs(y - now) < 1) { return; }
    // ez a mozgás nem egérgörgetés: a görgetés hosszának mérésébe nem számít bele
    if (this.gest) { this.gest.bad = true; }
    if (smooth) { this.solMute(); this.glide(now, y); } else { window.scrollTo(0, y); }
  }
  // Kattintás után a címkék elcsúsznak, és az álló egér alá másik címke kerül: azon ne induljon el a zöld áttűnés (.is-mute).
  // A némítás addig tart, amíg az egér tényleg el nem mozdul, és le nem megy a címkékről; utána újra rámutatva a szokott módon vált.
  // (Görgetés után a böngésző ugyanarra a pontra is küld egérmozgást: az nem számít elmozdulásnak.)
  solMute() {
    var s = this.sol, self = this;
    if (!s || !s.el) { return; }
    this.solUnmute();
    // az egér helye a kattintáskor (billentyűről indítva nincs: akkor az első egérmozgás helye számít)
    var ev = window.event;
    var ref = ev && ev.type === 'click' && ev.detail > 0 ? [ev.clientX, ev.clientY] : null;
    var mv = function (e) {
      if (!ref) { ref = [e.clientX, e.clientY]; return; }
      if (e.clientX === ref[0] && e.clientY === ref[1]) { return; }
      if (e.target && e.target.closest && e.target.closest('.sol-go')) { return; }
      self.solUnmute();
    };
    s.el.classList.add('is-mute');
    document.addEventListener('mousemove', mv, true);
    this.mute = { el: s.el, mv: mv };
  }
  solUnmute() {
    var m = this.mute;
    if (!m) { return; }
    m.el.classList.remove('is-mute');
    document.removeEventListener('mousemove', m.mv, true);
    this.mute = null;
  }
  // Gördülés saját időzítéssel (a böngésző beépített sima görgetése ehhez lassú volt): egy kártyányi út kb. 0,23 s,
  // három kártyányi kb. 0,32 s, gyors indulással és lassuló érkezéssel. Ha a látogató közben görget, koppint
  // vagy billentyűt nyom, a mozgás megáll, és onnantól ő irányít.
  glide(from, to) {
    var self = this;
    var dur = Math.max(220, Math.min(340, 180 + Math.abs(to - from) * 0.12));
    var t0 = null;
    this.glideStop();
    var g = { on: true, frame: null };
    g.stop = function () { g.on = false; };
    this.gl = g;
    window.addEventListener('wheel', g.stop, { passive: true });
    window.addEventListener('touchstart', g.stop, { passive: true });
    window.addEventListener('keydown', g.stop);
    var step = function (ts) {
      if (!g.on) { self.glideStop(); return; }
      if (t0 === null) { t0 = ts; }
      var k = Math.min(1, (ts - t0) / dur);
      var e = 1 - Math.pow(1 - k, 3);
      if (self.gest) { self.gest.bad = true; }
      window.scrollTo({ top: from + (to - from) * e, behavior: 'instant' });
      if (k < 1) { g.frame = requestAnimationFrame(step); } else { self.glideStop(); }
    };
    g.frame = requestAnimationFrame(step);
  }
  glideStop() {
    var g = this.gl;
    if (!g) { return; }
    g.on = false;
    if (g.frame) { cancelAnimationFrame(g.frame); }
    window.removeEventListener('wheel', g.stop);
    window.removeEventListener('touchstart', g.stop);
    window.removeEventListener('keydown', g.stop);
    this.gl = null;
  }
  // Billentyűzettel (Tab) olyan elemre is lehet lépni, amelyik kártyája még nem ért be, vagy már egy másik fedi: ilyenkor
  // a lap a kártyájához ugrik, hogy a kijelölt elem látsszon. Egérrel kattintva ez nem lép életbe.
  onFocusIn(e) {
    var s = this.sol;
    var t = e.target;
    if (!s || s.flow || !t || !t.closest || !s.el.contains(t)) { return; }
    var card = t.closest('.sol-card');
    if (!card) { return; }
    var kb = true;
    try { kb = t.matches(':focus-visible'); } catch (err) { kb = true; }
    if (!kb) { return; }
    // régebbi böngészőben a színpad magától elgördülhet a kijelölt elemhez: ezt visszaállítjuk
    var pin = s.el.querySelector('.sol-pin');
    if (pin) { pin.scrollLeft = 0; pin.scrollTop = 0; }
    this.solUpdate();
    var i = Array.prototype.indexOf.call(card.parentElement.children, card);
    var p = parseFloat(s.el.style.getPropertyValue('--sol-p')) || 0;
    // a címke akkor látszik, ha a kártyája már beért; a kártya többi része akkor, ha épp ez a kártya van legfelül
    var seen = t.classList.contains('sol-go') ? p >= i + 1 : (p >= i + 1 && p <= i + 1.3);
    if (!seen) { this.solGo(i, false); }
  }
  // Mobil nézetben (1024 px alatt) nincs rámutatás: az ábrák maguktól játszanak, amíg legalább félig a képernyőn vannak.
  // A sávok ábrái: lejátszás (a cella data-play értéke másodpercben), 2 s tartás a végállapotban, visszaállás, majd újra.
  // A "loop" jelű ábra magától ismétlődik. A lépcsőn a kocka járja végig a fokokat. Csökkentett mozgásnál nincs automatikus lejátszás.
  autoAttach() {
    var self = this;
    var rm = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    if (!this.rootEl || !('IntersectionObserver' in window) || (rm && rm.matches)) { return; }
    this.autoMap = new Map();
    this.autoIO = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) { self.autoSet(entries[i].target, entries[i].isIntersecting && entries[i].intersectionRatio >= 0.5); }
    }, { threshold: [0, 0.5, 1] });
    this.autoRefresh();
  }
  // átméretezéskor újra megfigyeljük az ábrákat: így a mobil és az asztali nézet közti váltás is érvényre jut
  autoRefresh() {
    if (!this.autoIO) { return; }
    var els = this.rootEl.querySelectorAll('.stk-fig[data-play], .steps-fig');
    this.autoIO.disconnect();
    for (var i = 0; i < els.length; i++) {
      if (this.rootEl.offsetWidth >= 1024) { this.autoSet(els[i], false); }
      this.autoIO.observe(els[i]);
    }
  }
  autoSet(el, on) {
    on = !!on && this.rootEl.offsetWidth < 1024;
    // a lépcső kockáját a lépések állása viszi, ha azok görgetésre váltanak: ilyenkor nem jár magától
    if (el.classList.contains('steps-fig') && this.steps) { on = false; }
    var st = this.autoMap.get(el);
    if (!st) { st = { on: false, timer: null }; this.autoMap.set(el, st); }
    if (on === st.on) { return; }
    st.on = on;
    clearTimeout(st.timer);
    var cube = el.classList.contains('steps-fig');
    if (!on) {
      el.classList.remove('is-play'); el.classList.remove('is-auto');
      if (cube) { el.style.removeProperty('--sp'); }
      return;
    }
    if (cube) { this.autoCube(el, st); } else { this.autoPlay(el, st); }
  }
  autoPlay(el, st) {
    var self = this;
    var d = el.getAttribute('data-play');
    el.classList.add('is-play');
    if (d === 'loop') { return; }
    st.timer = setTimeout(function () {
      el.classList.remove('is-play');
      st.timer = setTimeout(function () { if (st.on) { self.autoPlay(el, st); } }, 900);
    }, ((parseFloat(d) || 1) + 2) * 1000);
  }
  // A lépcső kockája: a levegőből az első fokra (1), onnan a másodikra (3), majd a harmadikra (5) lép; egy fokról a következőre
  // egyetlen ívben megy át (1-ről 3-ra, 3-ról 5-re). A lépések kerete közben zöld marad.
  autoCube(el, st) {
    var self = this;
    var jump = function (v) { el.classList.remove('is-auto'); el.style.setProperty('--sp', String(v)); void el.offsetWidth; el.classList.add('is-auto'); };
    var seq = [[1, 900], [3, 900], [5, 2600]];
    var i = 0;
    jump(0);
    var step = function () {
      if (!st.on) { return; }
      if (i >= seq.length) { self.autoCube(el, st); return; }
      jump(i === 0 ? 0 : seq[i][0] - 2);
      el.style.setProperty('--sp', String(seq[i][0]));
      st.timer = setTimeout(step, seq[i][1]);
      i++;
    };
    st.timer = setTimeout(step, 500);
  }
  autoStop() {
    if (this.autoIO) { this.autoIO.disconnect(); this.autoIO = null; }
    if (this.autoMap) { this.autoMap.forEach(function (st) { clearTimeout(st.timer); }); this.autoMap = null; }
  }
  // Három lépés: amikor a blokk a fejléc alá ér, rögzül (.is-live), és onnantól még öt görgetésig a helyén marad.
  // A --sp görgetésenként eggyel nő: 1 = az 1-es kerete zöld, 2 = az 1-2 közti vonal, 3 = a 2-es kerete, 4 = a 2-3 közti vonal,
  // 5 = a 3-as kerete. A lépcső kockája az 1. görgetésre az első fokra lép; a 2. és a 4. görgetésnél (zöld vonal) félúton van
  // a levegőben a két fok között, a 3. és az 5. görgetésre érkezik meg a következő fokra (a site.css-ben a --sp-ből számol).
  // Alacsony ablakban a blokk előbb feljebb áll meg (--steps-top), aztán a lépések közei szűkülnek (--steps-gap), hogy kiférjen;
  // ha így sem fér ki, a három lépésnek kell látszania, a zárómondat lejjebb marad. Ha még az sem fér ki, nincs rögzítés,
  // de a zöld ugyanúgy végigfut: a lépések akkor váltanak, amikor görgetés közben a képernyő közepe tájára érnek (.is-flow).
  // Keskeny képernyőn (1024 px alatt) sincs rögzítés: az ábra a lépések fölött megáll a fejléc alatt, és a lépések ugyanígy váltanak.
  // Álló keretben (a canvas áttekintője) és csökkentett mozgásnál nincs mozgás, minden zöld (--sp: 5).
  stepsMeasure() {
    var root = this.rootEl;
    var pin = root ? root.querySelector('[data-steps]') : null;
    if (!pin) { return; }
    var sc = document.scrollingElement || document.documentElement;
    var vh = window.innerHeight;
    var slot = root.querySelector('.hdr-slot');
    var hh = slot ? slot.offsetHeight : 0;
    var rm = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    var can = vh < 2000 && (sc.scrollHeight - vh) > 200 && !(rm && rm.matches);
    var wide = root.offsetWidth >= 1024;
    var fit = can && wide ? this.stepsFit(pin, vh - hh) : null;
    var live = !!fit;
    var flow = can && !fit;
    pin.classList.toggle('is-live', live);
    pin.classList.toggle('is-flow', flow);
    if (live) {
      pin.style.setProperty('--steps-top', fit.top + 'px');
      if (fit.gap < 56) { pin.style.setProperty('--steps-gap', fit.gap + 'px'); } else { pin.style.removeProperty('--steps-gap'); }
    } else {
      pin.style.removeProperty('--steps-top');
      pin.style.removeProperty('--steps-gap');
    }
    if (!can) { this.steps = null; pin.style.removeProperty('--sp'); return; }
    this.steps = { pin: pin, space: pin.nextElementSibling, top: hh + (live ? fit.top : 0), pad: parseFloat(getComputedStyle(pin.parentElement).paddingTop) || 0, done: 0, sp: -1, run: '',
      flow: flow, items: flow ? pin.querySelectorAll('.step') : null, hh: hh,
      // keskeny képernyőn az ábra a lépések fölött megáll (CSS: sticky): a jelölővonal ilyenkor az ábra alatti helyhez igazodik
      fig: flow && !wide ? pin.querySelector('.steps-fig') : null };
    if (this.autoRefresh) { this.autoRefresh(); }
    this.stepsRun();
    this.stepsUpdate();
  }
  // Kifér-e a blokk a fejléc alatt (avail: a fejléc alatti hely)? A válasz a megállás helye (top: 40 és 16 px között a fejléc alatt)
  // és a lépések köze (gap: 56 és 28 px között), vagy null, ha a három lépés a legszűkebb állásban sem fér ki.
  stepsFit(pin, avail) {
    pin.style.removeProperty('--steps-gap');
    var list = pin.querySelector('.steps');
    var spare = avail - pin.offsetHeight;
    if (spare >= 64) { return { top: 40, gap: 56 }; }
    if (spare >= 24) { return { top: Math.round(16 + (spare - 24) * 0.6), gap: 56 }; }
    // három köz szűkül egyformán: kettő a lépések között, egy a zárómondat fölött
    var gap = 56 - Math.ceil((24 - spare) / 3);
    if (gap >= 28) { return { top: 16, gap: gap }; }
    if (list && avail - (list.offsetHeight - 2 * 28) >= 24) { return { top: 16, gap: 28 }; }
    return null;
  }
  // A rögzítés útja: öt görgetés, plusz az a darab, amennyivel az első megállás a rögzítés pontja után van (lead).
  // Így az ötödik görgetés végén a blokk még éppen áll, a hatodik viszi tovább.
  stepsRun() {
    var s = this.steps;
    if (!s || !s.space || s.flow) { return; }
    var h = (5 * this.tick + this.lead + 1).toFixed(1) + 'px';
    if (h !== s.run) { s.run = h; s.space.style.setProperty('--steps-run', h); }
  }
  stepsUpdate() {
    var s = this.steps;
    if (!s) { return; }
    var sp;
    if (s.flow) {
      // rögzítés nélkül: egy lépés akkor vált, amikor a teteje a jelölővonal (a fejléc, illetve a megálló ábra alatti hely
      // 55%-a) fölé ér; a köztük lévő vonal félúton
      var vh0 = window.innerHeight;
      var from = s.fig ? Math.max(s.hh, Math.min(vh0 - 160, s.fig.getBoundingClientRect().bottom)) : s.hh;
      s.line = from + 0.55 * (vh0 - from);
      var t = [];
      for (var i = 0; i < s.items.length; i++) { t.push(s.items[i].getBoundingClientRect().top); }
      var marks = t.length === 3 ? [t[0], (t[0] + t[1]) / 2, t[1], (t[1] + t[2]) / 2, t[2]] : [];
      sp = 0;
      for (var k = 0; k < marks.length; k++) { if (marks[k] <= s.line) { sp++; } }
    } else {
      // ennyit görgettünk azóta, hogy a blokk a helyére ért; 4 px-en belül már a helyén lévőnek számít
      s.done = s.top - (s.pin.parentElement.getBoundingClientRect().top + s.pad);
      sp = Math.floor((s.done + 4) / this.tick);
      sp = sp < 0 ? 0 : (sp > 5 ? 5 : sp);
    }
    if (sp !== s.sp) { s.sp = sp; s.pin.style.setProperty('--sp', String(sp)); }
  }
  // Az egérgörgő kattanásait számoljuk: megálláskor a megtett út és a kattanások száma adja egy görgetés hosszát.
  // Érintőpadnál (sok apró lépés) nincs kattanás: ott marad a legutóbb mért érték, alapból 100 px.
  onWheel(e) {
    var g = this.gest;
    // ha a korábbi kattanásokra a lap nem mozdult (pl. a görgő egy nyitott panel fölött járt), azok nem számítanak
    if ((g.n > 0 || g.bad) && !g.sc && e.timeStamp - g.tw > 400) { g.n = 0; g.d = 0; g.dir = 0; g.bad = false; }
    g.tw = e.timeStamp;
    var d = Math.abs(e.deltaY);
    var dir = e.deltaY > 0 ? 1 : -1;
    var notch = !e.ctrlKey && (e.deltaMode !== 0 || d >= 40);
    if (!notch || (g.d && Math.abs(g.d - d) > 0.5) || (g.dir && g.dir !== dir)) { g.bad = true; return; }
    g.d = d; g.dir = dir; g.n++;
  }
  // Megállás (140 ms-ig nem volt görgetés)
  rest() {
    var sc = document.scrollingElement || document.documentElement;
    var y = sc.scrollTop;
    var g = this.gest;
    if (g.n > 0 && !g.bad && y > 1 && y < sc.scrollHeight - window.innerHeight - 1) {
      var t = Math.abs(y - g.y) / g.n;
      // csak akkor fogadjuk el, ha kétszer egymás után ugyanaz jön ki
      if (t >= 40 && t <= 400) {
        if (Math.abs(t - g.t) < 1.5) { this.tick = t; }
        g.t = t;
      }
    }
    g.y = y; g.n = 0; g.d = 0; g.dir = 0; g.bad = false; g.sc = false;
    var s = this.steps;
    if (!s) { return; }
    this.stepsUpdate();
    if (s.flow) { return; }
    // A rögzítés hosszát csak addig igazítjuk, amíg a blokk a helyére nem ért, vagy épp most ért oda: ekkor a változás
    // még a képernyő alatt történik. Ha itt állt meg a görgetés, ehhez a megálláshoz mérjük az öt görgetést.
    if (s.done < this.tick - 4) {
      if (s.done >= -4) { this.lead = Math.max(0, s.done); }
      this.stepsRun();
    }
  }
  onScroll() {
    if (this.gest) { this.gest.sc = true; }
    clearTimeout(this.restT);
    this.restT = setTimeout(this.rest, 140);
    if (this.frame) { return; }
    this.frame = requestAnimationFrame(this.check);
  }
  check() {
    this.frame = null;
    if (!this.rootEl) { return; }
    this.solUpdate();
    this.stepsUpdate();
    var vh = window.innerHeight;
    var els = this.rootEl.querySelectorAll('[data-inview]');
    // A fejléc alsó vonalának helye (a fejlécsáv alja): ha egy cím fölötti vonal ide kerül (pl. a menüből a megoldásokhoz ugorva),
    // a cím .is-docked osztályt kap. Ilyenkor a fejléc alsó vonala átlátszó, és alatta a cím vonala látszik; a fejléc lenyíló
    // panelje a vonal fölött marad. Az érkezés tört képponttal eltérhet: ezt a --dock-dy viszi rá pontosan a fejléc vonalára.
    var bar = this.rootEl.querySelector('.hdr-bar');
    var edge = bar ? bar.getBoundingClientRect().bottom : -9999;
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      // data-inview="195": az elem akkor lép be, amikor a teteje 195 px-rel a képernyő alja fölé ér; érték nélkül a magasság 75%-ánál
      var px = parseFloat(el.getAttribute('data-inview'));
      var limit = px > 0 ? vh - px : vh * 0.75;
      var top = el.getBoundingClientRect().top;
      var on = top < limit;
      var docked = Math.abs(top - edge) < 0.75;
      if (docked) { el.style.setProperty('--dock-dy', (edge - top).toFixed(3) + 'px'); }
      if (docked !== el.classList.contains('is-docked')) { el.classList.toggle('is-docked', docked); }
      if (!el.classList.contains('is-armed')) {
        // első mérés: az állapot átmenet nélkül áll be, az animáció csak ezután él
        if (on) { el.classList.add('is-in'); }
        el.classList.add('is-armed');
        void el.offsetWidth;
        el.classList.add('is-live');
      } else if (on !== el.classList.contains('is-in')) {
        el.classList.toggle('is-in', on);
      }
    }
  }
  renderVals() {
    if (!this.uid) { this.uid = 'page-' + Math.random().toString(36).slice(2, 9); }
    // A témát a fejléc ikonja váltja: az állást az oldal tartja, és adja tovább minden résznek.
    const theme = (this.state || {}).theme ?? (this.props.theme ?? 'dark');
    // a nyitó animációról az első rajzolás előtt döntünk, hogy a lap ne villanjon fel előtte
    if (this.introOn === undefined) { this.introOn = this.introWanted(); }
    return {
      introCls: this.introOn ? ' is-intro' : '',
      uid: this.uid, theme: theme, toggleTheme: () => this.setState({ theme: theme === 'light' ? 'dark' : 'light' }),
      // a megoldások címkéinek gombjai
      solGo0: () => this.solGo(0, true), solGo1: () => this.solGo(1, true), solGo2: () => this.solGo(2, true), solGo3: () => this.solGo(3, true)
    };
  }
}
window.__CNS_COMPONENTS["Main"] = { tpl: "<div class=\"site{{introCls}}\" data-theme=\"{{theme}}\" id=\"top\" data-page=\"{{uid}}\">\n<div class=\"hdr-slot\"><dc-import name=\"Fejlec\" theme=\"{{theme}}\" on-theme=\"{{toggleTheme}}\" state=\"full\" home=\"{{true}}\" live=\"{{true}}\" hint-size=\"100%,64px\"></dc-import></div>\n<main id=\"content\">\n\n<!-- 1. Nyitó szakasz: rövid bemutatkozó, balra szöveg, jobbra a nagy logó -->\n<dc-import name=\"Hero\" theme=\"{{theme}}\" hint-size=\"100%,680px\"></dc-import>\n\n<!-- 2. Rólunk (a fejléc Rólunk menüpontja ide ugrik): kijelentés, ami görgetésre szavanként kivilágosodik -->\n<dc-import name=\"Kijelentes\" theme=\"{{theme}}\" hint-size=\"100%,560px\"></dc-import>\n\n<!-- 2. Ismerős helyzetek -->\n<section class=\"sec-figs\" aria-labelledby=\"ismeros-cim\">\n<div class=\"wrap\"><h2 class=\"spread-h sit-head\" id=\"ismeros-cim\" data-inview=\"195\"><span>Ismerős helyzetek</span> <span>Valós problémák</span></h2></div>\n<ol class=\"stk\">\n<li class=\"stk-item\" style=\"--n:0\"><div class=\"stk-grid\"><p class=\"stk-no\" aria-hidden=\"true\">01 <span>/</span><b class=\"stk-no-tag only-m\">Elakadás</b></p><div class=\"stk-fig\" data-play=\"1\"><div class=\"fig fig-snap\" style=\"--fig-mx:0.013;--hl-d:9;--mt:0.85s;--ct:0.6s;--hl-el:32deg;--fig-dy:0.1;--fl-x0:-280;--fl-x1:130;--fl-y0:-470;--fl-y1:170\" aria-hidden=\"true\"><div class=\"hl-board\"><i class=\"hl-floor\"></i><div class=\"dbox is-thread to-alert\" style=\"--bx:28;--by:20;--bw:40;--bd:56;--bh:0;--cdelay:0.2s\"><i class=\"hl-bot\"></i></div><div class=\"dbox\" style=\"--bx:28;--by:20;--bw:40;--bd:56;--bh:0;--bz:3;--hz:9;--delay:0.15s\"><i class=\"hl-bot\"></i></div><div class=\"dbox\" style=\"--bx:28;--by:20;--bw:40;--bd:56;--bh:0;--bz:6;--hz:18;--delay:0.075s\"><i class=\"hl-bot\"></i></div><div class=\"dbox\" style=\"--bx:28;--by:20;--bw:40;--bd:56;--bh:0;--bz:9;--hz:27\"><i class=\"hl-bot\"></i></div></div></div></div><div class=\"stk-body\"><p class=\"stk-tag\">Elakadás</p><h3 class=\"stk-title\">A megválaszolatlan megkeresés várakozik.</h3><p class=\"stk-desc\">A beérkezett ügyfélmegkeresés napokig válaszra vár. Nem idő, hanem információ hiány miatt, mert a válaszadás előtt össze kell szedni azokat.</p><a class=\"rbtn\" href=\"/services/ai-customer-service\" aria-label=\"Megoldás: AI ügyfélszolgálat\"><span class=\"rbtn-text\"><span class=\"rbtn-t1\">Megoldás</span><span class=\"rbtn-t2\" aria-hidden=\"true\">Megoldás</span></span><span class=\"rbtn-icon\" aria-hidden=\"true\"><span class=\"rbtn-i1\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M2 7h10M8 3l4 4-4 4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span><span class=\"rbtn-i2\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M2 7h10M8 3l4 4-4 4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span></span></a></div></div></li>\n<li class=\"stk-item\" style=\"--n:1\"><div class=\"stk-grid\"><p class=\"stk-no\" aria-hidden=\"true\">02 <span>/</span><b class=\"stk-no-tag only-m\">Redundancia</b></p><div class=\"stk-fig\" data-play=\"loop\"><div class=\"fig\" style=\"--fig-mx:0.022;--hl-d:10;--hl-az:112.5deg;--hl-el:32deg;--fl-x0:-380;--fl-x1:200;--fl-y0:-140;--fl-y1:280\" aria-hidden=\"true\"><div class=\"hl-board\"><i class=\"hl-floor\"></i><div class=\"dbox\" style=\"--bx:5;--by:36;--bw:24;--bd:24;--bh:0\"><i class=\"hl-bot\"></i></div><div class=\"dbox\" style=\"--bx:36;--by:36;--bw:24;--bd:24;--bh:0\"><i class=\"hl-bot\"></i></div><div class=\"dbox\" style=\"--bx:67;--by:36;--bw:24;--bd:24;--bh:0\"><i class=\"hl-bot\"></i></div><div class=\"dbox is-alert cube-a\" style=\"--bx:12;--by:43;--bw:10;--bd:10;--bh:10\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:10;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:10;--y:0;--l:10;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:10;--y:10;--l:10;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:10;--l:10;--r:270deg\"></i><i class=\"hl-top\"></i></div><div class=\"dbox is-alert cube-b\" style=\"--bx:43;--by:43;--bw:10;--bd:10;--bh:10\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:10;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:10;--y:0;--l:10;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:10;--y:10;--l:10;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:10;--l:10;--r:270deg\"></i><i class=\"hl-top\"></i></div><div class=\"dbox is-alert cube-c\" style=\"--bx:74;--by:43;--bw:10;--bd:10;--bh:10\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:10;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:10;--y:0;--l:10;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:10;--y:10;--l:10;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:10;--l:10;--r:270deg\"></i><i class=\"hl-top\"></i></div></div></div></div><div class=\"stk-body\"><p class=\"stk-tag\">Redundancia</p><h3 class=\"stk-title\">Az adatok többszörösen kerülnek rögzítésre.</h3><p class=\"stk-desc\">Az ügyfél e-mailben érkező adatai manuálisan kerülnek rögzítésre egy táblázatba, aztán a számlázóba, majd a többi programba.</p><a class=\"rbtn\" href=\"/services/integration\" aria-label=\"Megoldás: Integráció\"><span class=\"rbtn-text\"><span class=\"rbtn-t1\">Megoldás</span><span class=\"rbtn-t2\" aria-hidden=\"true\">Megoldás</span></span><span class=\"rbtn-icon\" aria-hidden=\"true\"><span class=\"rbtn-i1\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M2 7h10M8 3l4 4-4 4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span><span class=\"rbtn-i2\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M2 7h10M8 3l4 4-4 4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span></span></a></div></div></li>\n<li class=\"stk-item\" style=\"--n:2\"><div class=\"stk-grid\"><p class=\"stk-no\" aria-hidden=\"true\">03 <span>/</span><b class=\"stk-no-tag only-m\">Emberi függőség</b></p><div class=\"stk-fig\" data-play=\"1\"><div class=\"fig fig-snap\" style=\"--fig-mx:0.005;--hl-d:24;--mt:0.39s;--ct:0.28s;--hl-el:32deg;--fl-x0:-280;--fl-x1:130;--fl-y0:-380;--fl-y1:170\" aria-hidden=\"true\"><div class=\"hl-board\"><i class=\"hl-floor\"></i><div class=\"dbox\" style=\"--bx:16;--by:44;--bw:8;--bd:8;--bh:24;--hx:-36\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:8;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:8;--y:0;--l:8;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:8;--y:8;--l:8;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:8;--l:8;--r:270deg\"></i><i class=\"hl-top\"></i></div><div class=\"dbox\" style=\"--bx:72;--by:44;--bw:8;--bd:8;--bh:24;--hry:90deg;--to:100% 50% 0;--delay:0.53s\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:8;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:8;--y:0;--l:8;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:8;--y:8;--l:8;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:8;--l:8;--r:270deg\"></i><i class=\"hl-top\"></i></div><div class=\"dbox is-thread to-alert f3-sheet\" style=\"--bx:16;--by:28;--bw:64;--bd:40;--bh:0;--bz:24;--cdelay:0.72s\"><i class=\"hl-bot\"></i></div></div></div></div><div class=\"stk-body\"><p class=\"stk-tag\">Emberi függőség</p><h3 class=\"stk-title\">A teljes adminisztrációs folyamat egy kézben van.</h3><p class=\"stk-desc\">A dokumentum bekérést, időpont egyeztetést és a napló megírást is egyetlen ember végzi. Az ő hiányában azonban a folyamat megáll.</p><a class=\"rbtn\" href=\"/services/ai-assistant\" aria-label=\"Megoldás: AI asszisztens\"><span class=\"rbtn-text\"><span class=\"rbtn-t1\">Megoldás</span><span class=\"rbtn-t2\" aria-hidden=\"true\">Megoldás</span></span><span class=\"rbtn-icon\" aria-hidden=\"true\"><span class=\"rbtn-i1\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M2 7h10M8 3l4 4-4 4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span><span class=\"rbtn-i2\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M2 7h10M8 3l4 4-4 4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span></span></a></div></div></li>\n<li class=\"stk-item\" style=\"--n:3\"><div class=\"stk-grid\"><p class=\"stk-no\" aria-hidden=\"true\">04 <span>/</span><b class=\"stk-no-tag only-m\">Fragmentáltság</b></p><div class=\"stk-fig\" data-play=\"1\"><div class=\"fig fig-snap\" style=\"--fig-mx:0.0441;--hl-d:18;--fig-zoom:0.85;--fig-dx:0.07\" aria-hidden=\"true\"><div class=\"hl-board\"><i class=\"hl-floor\"></i><i class=\"f4-line\" style=\"--p1x:34;--p1y:21;--d1x:-4;--d1y:-4;--p2x:54;--p2y:16;--d2x:4;--d2y:-5\"></i><i class=\"f4-line\" style=\"--p1x:62;--p1y:24;--d1x:4;--d1y:-5;--p2x:74;--p2y:44;--d2x:5;--d2y:3\"></i><i class=\"f4-line\" style=\"--p1x:62;--p1y:54;--d1x:5;--d1y:3;--p2x:32;--p2y:71;--d2x:-5;--d2y:5\"></i><i class=\"f4-line\" style=\"--p1x:23;--p1y:58;--d1x:-5;--d1y:5;--p2x:23;--p2y:30;--d2x:-4;--d2y:-4\"></i><i class=\"f4-line\" style=\"--p1x:43;--p1y:40;--d1x:0;--d1y:0;--p2x:28.5;--p2y:30;--d2x:-4;--d2y:-4\"></i><i class=\"f4-line\" style=\"--p1x:49;--p1y:40;--d1x:0;--d1y:0;--p2x:58;--p2y:24;--d2x:4;--d2y:-5\"></i><i class=\"f4-line\" style=\"--p1x:52;--p1y:46;--d1x:0;--d1y:0;--p2x:62;--p2y:49;--d2x:5;--d2y:3\"></i><i class=\"f4-line\" style=\"--p1x:46;--p1y:52;--d1x:0;--d1y:0;--p2x:27.5;--p2y:58;--d2x:-5;--d2y:5\"></i><div class=\"dbox\" style=\"--bx:12;--by:12;--bw:22;--bd:18;--bh:14;--hx:-4;--hy:-4\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:22;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:22;--y:0;--l:18;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:22;--y:18;--l:22;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:18;--l:18;--r:270deg\"></i><i class=\"hl-top\"></i></div><div class=\"dbox\" style=\"--bx:54;--by:8;--bw:16;--bd:16;--bh:8;--hx:4;--hy:-5\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:16;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:16;--y:0;--l:16;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:16;--y:16;--l:16;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:16;--l:16;--r:270deg\"></i><i class=\"hl-top\"></i></div><div class=\"dbox\" style=\"--bx:62;--by:44;--bw:24;--bd:20;--bh:18;--hx:5;--hy:3\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:24;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:24;--y:0;--l:20;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:24;--y:20;--l:24;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:20;--l:20;--r:270deg\"></i><i class=\"hl-top\"></i></div><div class=\"dbox\" style=\"--bx:14;--by:58;--bw:18;--bd:26;--bh:10;--hx:-5;--hy:5\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:18;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:18;--y:0;--l:26;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:18;--y:26;--l:18;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:26;--l:26;--r:270deg\"></i><i class=\"hl-top\"></i></div><div class=\"dbox\" style=\"--bx:40;--by:40;--bw:12;--bd:12;--bh:6\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:12;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:12;--y:0;--l:12;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:12;--y:12;--l:12;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:12;--l:12;--r:270deg\"></i><i class=\"hl-top\"></i></div></div></div></div><div class=\"stk-body\"><p class=\"stk-tag\">Fragmentáltság</p><h3 class=\"stk-title\">Programok, melyek nem kommunikálnak egymással.</h3><p class=\"stk-desc\">A levelezés, a naptár, a táblázatkezelő, a számlázó és a tárhely külön-külön működik. A közöttük lévő kapcsolatot pedig egy kolléga pótolja.</p><a class=\"rbtn\" href=\"/services/custom-development\" aria-label=\"Megoldás: Egyedi fejlesztés\"><span class=\"rbtn-text\"><span class=\"rbtn-t1\">Megoldás</span><span class=\"rbtn-t2\" aria-hidden=\"true\">Megoldás</span></span><span class=\"rbtn-icon\" aria-hidden=\"true\"><span class=\"rbtn-i1\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M2 7h10M8 3l4 4-4 4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span><span class=\"rbtn-i2\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M2 7h10M8 3l4 4-4 4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span></span></a></div></div></li>\n</ol>\n</section>\n\n<!-- 2/c. Összegzés a négy probléma után: ugyanolyan görgetésre kivilágosodó kijelentés, mint a második blokk -->\n<dc-import name=\"Kijelentes\" theme=\"{{theme}}\" variant=\"kivalthato\" hint-size=\"100%,520px\"></dc-import>\n\n<!-- 2/d. Megoldások: kétszavas cím, alatta teljes képernyős, 1:1 arányú blokk: balra a nagy ábra (egyelőre helykitöltő),\n     jobbról csúsznak be a megoldások kártyái, a probléma címkéje a kártya bal szélén áll elforgatva -->\n<section class=\"sec-figs sol-sec\" aria-labelledby=\"megoldas-cim\">\n<span class=\"jump\" id=\"solutions\" aria-hidden=\"true\"></span>\n<div class=\"wrap\"><h2 class=\"spread-h sit-head\" id=\"megoldas-cim\" data-inview=\"195\"><span>Minden problémára</span> <span>Van megoldás</span></h2></div>\n<div class=\"sol\" data-sol=\"1\">\n<div class=\"sol-pin\">\n<div class=\"sol-fig\" aria-hidden=\"true\" style=\"--sfx-w:168;--sfx-h:138;--sfx-wn:168;--sfx-hn:150\"><div class=\"sfx\" style=\"--sfx-w:168;--sfx-h:138;--fl-x0:-116;--fl-x1:124;--fl-y0:-116;--fl-y1:108;--b1x:-28.7;--b1y:0.7;--b1rx:37.3;--b1ry:33.2;--b2x:71.8;--b2y:-33.9;--b2rx:44.8;--b2ry:31.3;--b3x:123.6;--b3y:86.4;--b3rx:44.6;--b3ry:28.1;--b4x:25.7;--b4y:118.9;--b4rx:32.6;--b4ry:33.6\"><div class=\"hl-board\"><i class=\"hl-floor\"></i><svg class=\"hl-base\" viewBox=\"0 0 96 96\"><path class=\"hl-edge\" d=\"M84.5 38L84.5 11.5L11.5 11.5L11.5 84.5L84.5 84.5L84.5 58L79.5 58L79.5 79.5L16.5 79.5L16.5 16.5L79.5 16.5L79.5 38Z\"></path><path class=\"hl-edge\" d=\"M30.5 41L30.5 30.5L65.5 30.5L65.5 65.5L30.5 65.5L30.5 55L35.5 55L35.5 60.5L60.5 60.5L60.5 35.5L35.5 35.5L35.5 41Z\"></path></svg><i class=\"hl-side\" style=\"--x:84.5;--y:11.5;--l:26.5;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:11.5;--y:11.5;--l:73;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:11.5;--y:84.5;--l:73;--r:270deg\"></i><i class=\"hl-side\" style=\"--x:84.5;--y:84.5;--l:73;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:84.5;--y:58;--l:26.5;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:79.5;--y:58;--l:5;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:79.5;--y:79.5;--l:21.5;--r:270deg\"></i><i class=\"hl-side\" style=\"--x:16.5;--y:79.5;--l:63;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:16.5;--y:16.5;--l:63;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:79.5;--y:16.5;--l:63;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:79.5;--y:38;--l:21.5;--r:270deg\"></i><i class=\"hl-side\" style=\"--x:84.5;--y:38;--l:5;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:30.5;--y:41;--l:10.5;--r:270deg\"></i><i class=\"hl-side\" style=\"--x:30.5;--y:30.5;--l:35;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:65.5;--y:30.5;--l:35;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:65.5;--y:65.5;--l:35;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:30.5;--y:65.5;--l:10.5;--r:270deg\"></i><i class=\"hl-side\" style=\"--x:30.5;--y:55;--l:5;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:35.5;--y:55;--l:5.5;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:35.5;--y:60.5;--l:25;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:60.5;--y:60.5;--l:25;--r:270deg\"></i><i class=\"hl-side\" style=\"--x:60.5;--y:35.5;--l:25;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:35.5;--y:35.5;--l:5.5;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:35.5;--y:41;--l:5;--r:180deg\"></i><i class=\"hl-cap-fill\"></i><svg class=\"hl-cap\" viewBox=\"0 0 96 96\"><path class=\"hl-edge\" d=\"M84.5 38L84.5 11.5L11.5 11.5L11.5 84.5L84.5 84.5L84.5 58L79.5 58L79.5 79.5L16.5 79.5L16.5 16.5L79.5 16.5L79.5 38Z\"></path><path class=\"hl-edge\" d=\"M30.5 41L30.5 30.5L65.5 30.5L65.5 65.5L30.5 65.5L30.5 55L35.5 55L35.5 60.5L60.5 60.5L60.5 35.5L35.5 35.5L35.5 41Z\"></path></svg><div class=\"hl-cube\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:10;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:10;--y:0;--l:10;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:10;--y:10;--l:10;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:10;--l:10;--r:270deg\"></i><i class=\"hl-top\"></i></div><i class=\"sfx-ln\" style=\"--x:10.33;--y:23.27;--len:26.47;--ang:-146.71deg;--i:0\"></i><i class=\"sfx-ln\" style=\"--x:57.12;--y:10.14;--len:29.60;--ang:-76.46deg;--i:1\"></i><i class=\"sfx-ln\" style=\"--x:85.63;--y:75.53;--len:16.41;--ang:36.19deg;--i:2\"></i><i class=\"sfx-ln\" style=\"--x:36.64;--y:85.84;--len:17.56;--ang:106.71deg;--i:3\"></i><div class=\"sfx-sat\" data-sfx=\"ai-customer-service\" style=\"--sx:-46.5;--sy:-12.5;--i:0\"><svg class=\"sfx-g\" viewBox=\"-0.5 -0.5 29 23\" style=\"--bx:-0.65;--by:-0.65;--bw:37.7;--bd:29.9;--bz:0\"><path class=\"e\" d=\"M0 3.5L0.27 2.16L1.03 1.03L2.16 0.27L3.5 0L24.5 0L25.84 0.27L26.97 1.03L27.73 2.16L28 3.5L28 12.5L27.73 13.84L26.97 14.97L25.84 15.73L24.5 16L12.5 16L6.5 22L6.5 16L3.5 16L2.16 15.73L1.03 14.97L0.27 13.84L0 12.5Z\"></path></svg><svg class=\"sfx-g\" viewBox=\"-0.5 -0.5 29 23\" style=\"--bx:-0.65;--by:-0.65;--bw:37.7;--bd:29.9;--bz:1.3\"><path class=\"m\" d=\"M0 3.5L0.27 2.16L1.03 1.03L2.16 0.27L3.5 0L24.5 0L25.84 0.27L26.97 1.03L27.73 2.16L28 3.5L28 12.5L27.73 13.84L26.97 14.97L25.84 15.73L24.5 16L12.5 16L6.5 22L6.5 16L3.5 16L2.16 15.73L1.03 14.97L0.27 13.84L0 12.5Z\"></path></svg><svg class=\"sfx-g\" viewBox=\"-0.5 -0.5 29 23\" style=\"--bx:-0.65;--by:-0.65;--bw:37.7;--bd:29.9;--bz:2.6\"><path class=\"f\" d=\"M3.85 0.77h21.56M2.31 2.31h24.64M0.77 3.85h4.64M19.23 3.85h7.71M0.77 5.38h3.1M20.77 5.38h6.17M0.77 6.92h3.1M20.77 6.92h6.17M0.77 8.46h3.1M26.92 8.46h0.02M0.77 10h3.1M0.77 11.54h3.1M19.23 11.54h0.02M0.77 13.08h18.48M2.31 14.62h18.48M8.46 16.15h3.1M8.46 17.69h1.56M8.46 19.23h0.02\"></path><path class=\"e\" d=\"M0 3.5L0.27 2.16L1.03 1.03L2.16 0.27L3.5 0L24.5 0L25.84 0.27L26.97 1.03L27.73 2.16L28 3.5L28 12.5L27.73 13.84L26.97 14.97L25.84 15.73L24.5 16L12.5 16L6.5 22L6.5 16L3.5 16L2.16 15.73L1.03 14.97L0.27 13.84L0 12.5Z\"></path><path class=\"p\" d=\"M5 6L5.27 5L6 4.27L7 4L17 4L18 4.27L18.73 5L19 6L19 10L18.73 11L18 11.73L17 12L7 12L6 11.73L5.27 11L5 10Z\"></path><path class=\"e k\" d=\"M5 6L5.27 5L6 4.27L7 4L17 4L18 4.27L18.73 5L19 6L19 10L18.73 11L18 11.73L17 12L7 12L6 11.73L5.27 11L5 10Z\"></path><path class=\"g t\" d=\"M8.3 10.3L10.6 5.7L12.9 10.3M9.2 8.6H12M15.7 5.7V10.3\"></path><path class=\"p\" d=\"M20.5 10L20.7 9.25L21.25 8.7L22 8.5L25 8.5L25.75 8.7L26.3 9.25L26.5 10L26.5 13L26.3 13.75L25.75 14.3L25 14.5L22 14.5L21.25 14.3L20.7 13.75L20.5 13Z\"></path><path class=\"e k\" d=\"M20.5 10L20.7 9.25L21.25 8.7L22 8.5L25 8.5L25.75 8.7L26.3 9.25L26.5 10L26.5 13L26.3 13.75L25.75 14.3L25 14.5L22 14.5L21.25 14.3L20.7 13.75L20.5 13Z\"></path><path class=\"g t\" d=\"M22 11.6L23.2 12.8L25.2 10.2\"></path></svg></div><div class=\"sfx-sat\" data-sfx=\"optimization\" style=\"--sx:49;--sy:-46;--i:1\"><svg class=\"sfx-g\" viewBox=\"0 0 38 22\" style=\"--bw:49.4;--bd:28.6\"><path d=\"M4 4H9M4 18H9M13 4H15C19.5 4 18.5 11 22 11M13 18H15C19.5 18 18.5 11 22 11\"></path><path class=\"g\" d=\"M28 11H36.5M33.9 8.4L36.5 11L33.9 13.6\"></path></svg><div class=\"dbox\" style=\"--bx:0;--by:2.6;--bw:5.2;--bd:5.2;--bh:5.2\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:5.2;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:5.2;--y:0;--l:5.2;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:5.2;--y:5.2;--l:5.2;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:5.2;--l:5.2;--r:270deg\"></i><i class=\"hl-top\"></i></div><div class=\"dbox\" style=\"--bx:11.7;--by:2.6;--bw:5.2;--bd:5.2;--bh:5.2\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:5.2;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:5.2;--y:0;--l:5.2;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:5.2;--y:5.2;--l:5.2;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:5.2;--l:5.2;--r:270deg\"></i><i class=\"hl-top\"></i></div><div class=\"dbox\" style=\"--bx:0;--by:20.8;--bw:5.2;--bd:5.2;--bh:5.2\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:5.2;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:5.2;--y:0;--l:5.2;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:5.2;--y:5.2;--l:5.2;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:5.2;--l:5.2;--r:270deg\"></i><i class=\"hl-top\"></i></div><div class=\"dbox\" style=\"--bx:11.7;--by:20.8;--bw:5.2;--bd:5.2;--bh:5.2\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:5.2;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:5.2;--y:0;--l:5.2;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:5.2;--y:5.2;--l:5.2;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:5.2;--l:5.2;--r:270deg\"></i><i class=\"hl-top\"></i></div><div class=\"dbox is-thread\" style=\"--bx:28.6;--by:10.4;--bw:7.8;--bd:7.8;--bh:7.8\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:7.8;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:7.8;--y:0;--l:7.8;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:7.8;--y:7.8;--l:7.8;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:7.8;--l:7.8;--r:270deg\"></i><i class=\"hl-top\"></i></div></div><div class=\"sfx-sat\" data-sfx=\"ai-assistant\" style=\"--sx:100;--sy:77.5;--i:2\"><svg class=\"sfx-g\" viewBox=\"0 0 37 18\" style=\"--bw:48.1;--bd:23.4\"><path class=\"d\" d=\"M9.4 9H12\"></path><path class=\"g\" d=\"M24.2 9H27.6M25.8 7.2L27.6 9L25.8 10.8\"></path></svg><svg class=\"sfx-g\" viewBox=\"-0.5 2.7 9 12.8\" style=\"--bx:-0.65;--by:3.51;--bw:11.7;--bd:16.64;--bz:0\"><path class=\"e\" d=\"M0 15L0 13L0.2 11.83L0.76 10.77L1.65 9.93L2.76 9.39L4 9.2L5.24 9.39L6.35 9.93L7.24 10.77L7.8 11.83L8 13L8 15Z\"></path><path class=\"e\" d=\"M6.7 5.9L6.49 6.93L5.91 7.81L5.03 8.39L4 8.6L2.97 8.39L2.09 7.81L1.51 6.93L1.3 5.9L1.51 4.87L2.09 3.99L2.97 3.41L4 3.2L5.03 3.41L5.91 3.99L6.49 4.87Z\"></path></svg><svg class=\"sfx-g\" viewBox=\"-0.5 2.7 9 12.8\" style=\"--bx:-0.65;--by:3.51;--bw:11.7;--bd:16.64;--bz:1.3\"><path class=\"m\" d=\"M0 15L0 13L0.2 11.83L0.76 10.77L1.65 9.93L2.76 9.39L4 9.2L5.24 9.39L6.35 9.93L7.24 10.77L7.8 11.83L8 13L8 15Z\"></path><path class=\"m\" d=\"M6.7 5.9L6.49 6.93L5.91 7.81L5.03 8.39L4 8.6L2.97 8.39L2.09 7.81L1.51 6.93L1.3 5.9L1.51 4.87L2.09 3.99L2.97 3.41L4 3.2L5.03 3.41L5.91 3.99L6.49 4.87Z\"></path></svg><svg class=\"sfx-g\" viewBox=\"-0.5 2.7 9 12.8\" style=\"--bx:-0.65;--by:3.51;--bw:11.7;--bd:16.64;--bz:2.6\"><path class=\"f\" d=\"M3.85 10h0.02M2.31 11.54h4.64M0.77 13.08h6.17\"></path><path class=\"e\" d=\"M0 15L0 13L0.2 11.83L0.76 10.77L1.65 9.93L2.76 9.39L4 9.2L5.24 9.39L6.35 9.93L7.24 10.77L7.8 11.83L8 13L8 15Z\"></path><path class=\"f\" d=\"M3.85 3.85h0.02M2.31 5.38h3.1M2.31 6.92h3.1\"></path><path class=\"e\" d=\"M6.7 5.9L6.49 6.93L5.91 7.81L5.03 8.39L4 8.6L2.97 8.39L2.09 7.81L1.51 6.93L1.3 5.9L1.51 4.87L2.09 3.99L2.97 3.41L4 3.2L5.03 3.41L5.91 3.99L6.49 4.87Z\"></path></svg><div class=\"dbox\" style=\"--bx:16.9;--by:3.25;--bw:13;--bd:16.9;--bh:0;--bz:0.52\"><i class=\"hl-bot\"></i></div><div class=\"dbox\" style=\"--bx:16.9;--by:3.25;--bw:13;--bd:16.9;--bh:0;--bz:2.6\"><i class=\"hl-bot\"></i></div><div class=\"dbox\" style=\"--bx:16.9;--by:3.25;--bw:13;--bd:16.9;--bh:0;--bz:4.68\"><i class=\"hl-bot\"></i></div><div class=\"dbox\" style=\"--bx:16.9;--by:3.25;--bw:13;--bd:16.9;--bh:0;--bz:6.76\"><i class=\"hl-bot\"></i></div><svg class=\"sfx-g\" viewBox=\"28.5 4.5 9 9\" style=\"--bx:37.05;--by:5.85;--bw:11.7;--bd:11.7;--bz:0\"><path class=\"e k\" d=\"M29 7L29.27 6L30 5.27L31 5L35 5L36 5.27L36.73 6L37 7L37 11L36.73 12L36 12.73L35 13L31 13L30 12.73L29.27 12L29 11Z\"></path></svg><svg class=\"sfx-g\" viewBox=\"28.5 4.5 9 9\" style=\"--bx:37.05;--by:5.85;--bw:11.7;--bd:11.7;--bz:1.95\"><path class=\"m k\" d=\"M29 7L29.27 6L30 5.27L31 5L35 5L36 5.27L36.73 6L37 7L37 11L36.73 12L36 12.73L35 13L31 13L30 12.73L29.27 12L29 11Z\"></path></svg><svg class=\"sfx-g\" viewBox=\"28.5 4.5 9 9\" style=\"--bx:37.05;--by:5.85;--bw:11.7;--bd:11.7;--bz:3.9\"><path class=\"p\" d=\"M29 7L29.27 6L30 5.27L31 5L35 5L36 5.27L36.73 6L37 7L37 11L36.73 12L36 12.73L35 13L31 13L30 12.73L29.27 12L29 11Z\"></path><path class=\"e k\" d=\"M29 7L29.27 6L30 5.27L31 5L35 5L36 5.27L36.73 6L37 7L37 11L36.73 12L36 12.73L35 13L31 13L30 12.73L29.27 12L29 11Z\"></path><path class=\"g t\" d=\"M30.7 10.6L32 7.4L33.3 10.6M31.2 9.5H32.8M35 7.4V10.6\"></path></svg></div><div class=\"sfx-sat\" data-sfx=\"integration\" style=\"--sx:12;--sy:106;--i:3\"><svg class=\"sfx-g\" viewBox=\"-0.5 -0.5 23 23\" style=\"--bx:-0.65;--by:-0.65;--bw:29.9;--bd:29.9;--bz:0\"><path class=\"e\" d=\"M11 0L19.5 0L20.46 0.19L21.27 0.73L21.81 1.54L22 2.5L22 11\"></path><path class=\"e\" d=\"M11 22L2.5 22L1.54 21.81L0.73 21.27L0.19 20.46L0 19.5L0 11\"></path><path class=\"e k\" d=\"M0 2.5L0.19 1.54L0.73 0.73L1.54 0.19L2.5 0L11 0L11 3.6L11.95 3.85L12.65 4.55L12.9 5.5L12.65 6.45L11.95 7.15L11 7.4L11 11L7.4 11L7.15 10.05L6.45 9.35L5.5 9.1L4.55 9.35L3.85 10.05L3.6 11L0 11Z\"></path><path class=\"e k\" d=\"M22 11L22 19.5L21.81 20.46L21.27 21.27L20.46 21.81L19.5 22L11 22L11 18.4L10.05 18.15L9.35 17.45L9.1 16.5L9.35 15.55L10.05 14.85L11 14.6L11 11L14.6 11L14.85 11.95L15.55 12.65L16.5 12.9L17.45 12.65L18.15 11.95L18.4 11Z\"></path></svg><svg class=\"sfx-g\" viewBox=\"-0.5 -0.5 23 23\" style=\"--bx:-0.65;--by:-0.65;--bw:29.9;--bd:29.9;--bz:1.625\"><path class=\"m\" d=\"M11 0L19.5 0L20.46 0.19L21.27 0.73L21.81 1.54L22 2.5L22 11\"></path><path class=\"m\" d=\"M11 22L2.5 22L1.54 21.81L0.73 21.27L0.19 20.46L0 19.5L0 11\"></path><path class=\"m k\" d=\"M0 2.5L0.19 1.54L0.73 0.73L1.54 0.19L2.5 0L11 0L11 3.6L11.95 3.85L12.65 4.55L12.9 5.5L12.65 6.45L11.95 7.15L11 7.4L11 11L7.4 11L7.15 10.05L6.45 9.35L5.5 9.1L4.55 9.35L3.85 10.05L3.6 11L0 11Z\"></path><path class=\"m k\" d=\"M22 11L22 19.5L21.81 20.46L21.27 21.27L20.46 21.81L19.5 22L11 22L11 18.4L10.05 18.15L9.35 17.45L9.1 16.5L9.35 15.55L10.05 14.85L11 14.6L11 11L14.6 11L14.85 11.95L15.55 12.65L16.5 12.9L17.45 12.65L18.15 11.95L18.4 11Z\"></path></svg><svg class=\"sfx-g\" viewBox=\"-0.5 -0.5 23 23\" style=\"--bx:-0.65;--by:-0.65;--bw:29.9;--bd:29.9;--bz:3.25\"><path class=\"f\" d=\"M13.08 0.77h6.17M13.08 2.31h7.71M13.08 3.85h7.71M14.62 5.38h6.17M13.08 6.92h7.71M13.08 8.46h7.71M13.08 10h7.71M16.15 11.54h0.02\"></path><path class=\"e\" d=\"M11 0L19.5 0L20.46 0.19L21.27 0.73L21.81 1.54L22 2.5L22 11\"></path><path class=\"f\" d=\"M5.38 10h0.02M3.85 11.54h3.1M0.77 13.08h9.25M0.77 14.62h7.71M0.77 16.15h7.71M0.77 17.69h7.71M0.77 19.23h9.25M2.31 20.77h7.71\"></path><path class=\"e\" d=\"M11 22L2.5 22L1.54 21.81L0.73 21.27L0.19 20.46L0 19.5L0 11\"></path><path class=\"f k\" d=\"M2.31 0.77h7.71M0.77 2.31h9.25M0.77 3.85h9.25M0.77 5.38h10.79M0.77 6.92h9.25M0.77 8.46h9.25M0.77 10h1.56M8.46 10h1.56\"></path><path class=\"e k\" d=\"M0 2.5L0.19 1.54L0.73 0.73L1.54 0.19L2.5 0L11 0L11 3.6L11.95 3.85L12.65 4.55L12.9 5.5L12.65 6.45L11.95 7.15L11 7.4L11 11L7.4 11L7.15 10.05L6.45 9.35L5.5 9.1L4.55 9.35L3.85 10.05L3.6 11L0 11Z\"></path><path class=\"f k\" d=\"M13.08 13.08h1.56M19.23 13.08h1.56M13.08 14.62h7.71M10 16.15h10.79M11.54 17.69h9.25M13.08 19.23h7.71M13.08 20.77h7.71\"></path><path class=\"e k\" d=\"M22 11L22 19.5L21.81 20.46L21.27 21.27L20.46 21.81L19.5 22L11 22L11 18.4L10.05 18.15L9.35 17.45L9.1 16.5L9.35 15.55L10.05 14.85L11 14.6L11 11L14.6 11L14.85 11.95L15.55 12.65L16.5 12.9L17.45 12.65L18.15 11.95L18.4 11Z\"></path></svg></div></div><span class=\"sfx-name\" style=\"--nx:-49.0;--ny:-64.7;--i:0\">AI ügyfélszolgálat</span><span class=\"sfx-name\" style=\"--nx:49.3;--ny:-62.0;--i:1\">Optimalizálás</span><span class=\"sfx-name is-below\" style=\"--nx:55.8;--ny:69.6;--i:2\">AI asszisztens</span><span class=\"sfx-name is-below\" style=\"--nx:-49.3;--ny:66.2;--i:3\">Integráció</span></div></div>\n<ol class=\"sol-cards\">\n<li class=\"sol-card\" style=\"--i:0\"><h3 class=\"sol-tag\"><button class=\"sol-go\" type=\"button\" data-go=\"0\" onClick=\"{{solGo0}}\"><span class=\"sol-go-a\"><span class=\"sol-go-t\">Elakadás</span></span><span class=\"sol-go-b\" aria-hidden=\"true\"><span class=\"sol-go-t\">Elakadás</span></span></button></h3><div class=\"sol-body\"><h4 class=\"stk-tag\">AI ügyfélszolgálat</h4><p class=\"stk-title\">A megkeresés azonnal választ kap.</p><p class=\"stk-desc\">Éjjel-nappal válaszol a beérkező kérdésekre a weboldalon, chaten és e-mailben, a cég saját dokumentumai alapján. Amire nem tud felelni, azt összefoglalva továbbadja egy kollégának.</p><a class=\"rbtn\" href=\"/services#ai-customer-service\" aria-label=\"Bővebben: AI ügyfélszolgálat\"><span class=\"rbtn-text\"><span class=\"rbtn-t1\">Bővebben</span><span class=\"rbtn-t2\" aria-hidden=\"true\">Bővebben</span></span><span class=\"rbtn-icon\" aria-hidden=\"true\"><span class=\"rbtn-i1\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M2 7h10M8 3l4 4-4 4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span><span class=\"rbtn-i2\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M2 7h10M8 3l4 4-4 4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span></span></a></div></li>\n<li class=\"sol-card\" style=\"--i:1\"><h3 class=\"sol-tag\"><button class=\"sol-go\" type=\"button\" data-go=\"1\" onClick=\"{{solGo1}}\"><span class=\"sol-go-a\"><span class=\"sol-go-t\">Redundancia</span></span><span class=\"sol-go-b\" aria-hidden=\"true\"><span class=\"sol-go-t\">Redundancia</span></span></button></h3><div class=\"sol-body\"><h4 class=\"stk-tag\">Optimalizálás</h4><p class=\"stk-title\">Az adatok egyszer kerülnek rögzítésre.</p><p class=\"stk-desc\">Végigkövetjük, hogyan halad egy ügy a cégen belül, és megkeressük a felesleges, ismétlődő lépéseket. Ezeket a meglévő programokban egyszerűsítjük vagy automatizáljuk, új rendszer bevezetése nélkül.</p><a class=\"rbtn\" href=\"/services#optimization\" aria-label=\"Bővebben: Optimalizálás\"><span class=\"rbtn-text\"><span class=\"rbtn-t1\">Bővebben</span><span class=\"rbtn-t2\" aria-hidden=\"true\">Bővebben</span></span><span class=\"rbtn-icon\" aria-hidden=\"true\"><span class=\"rbtn-i1\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M2 7h10M8 3l4 4-4 4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span><span class=\"rbtn-i2\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M2 7h10M8 3l4 4-4 4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span></span></a></div></li>\n<li class=\"sol-card\" style=\"--i:2\"><h3 class=\"sol-tag\"><button class=\"sol-go\" type=\"button\" data-go=\"2\" onClick=\"{{solGo2}}\"><span class=\"sol-go-a\"><span class=\"sol-go-t\">Emberi függőség</span></span><span class=\"sol-go-b\" aria-hidden=\"true\"><span class=\"sol-go-t\">Emberi függőség</span></span></button></h3><div class=\"sol-body\"><h4 class=\"stk-tag\">AI asszisztens</h4><p class=\"stk-title\">Az adminisztráció több lábon áll.</p><p class=\"stk-desc\">Átveszi a napi adminisztrációt: előkészíti a leveleket, egyezteti az időpontokat, bekéri a hiányzó dokumentumokat és jegyzetel. Ami kimegy a cégből, azt előbb egy ember hagyja jóvá.</p><a class=\"rbtn\" href=\"/services#ai-assistant\" aria-label=\"Bővebben: AI asszisztens\"><span class=\"rbtn-text\"><span class=\"rbtn-t1\">Bővebben</span><span class=\"rbtn-t2\" aria-hidden=\"true\">Bővebben</span></span><span class=\"rbtn-icon\" aria-hidden=\"true\"><span class=\"rbtn-i1\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M2 7h10M8 3l4 4-4 4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span><span class=\"rbtn-i2\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M2 7h10M8 3l4 4-4 4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span></span></a></div></li>\n<li class=\"sol-card\" style=\"--i:3\"><h3 class=\"sol-tag\"><button class=\"sol-go\" type=\"button\" data-go=\"3\" onClick=\"{{solGo3}}\"><span class=\"sol-go-a\"><span class=\"sol-go-t\">Fragmentáltság</span></span><span class=\"sol-go-b\" aria-hidden=\"true\"><span class=\"sol-go-t\">Fragmentáltság</span></span></button></h3><div class=\"sol-body\"><h4 class=\"stk-tag\">Integráció</h4><p class=\"stk-title\">Programok, melyek egy rendszerként működnek.</p><p class=\"stk-desc\">Egy rendszerré köti össze a meglévő programokat: a levelezést, a naptárat, a foglalást, a számlázót és a fizetést. Az adatot elég egyszer rögzíteni, onnan magától jut el mindenhová, ahol kell.</p><a class=\"rbtn\" href=\"/services#integration\" aria-label=\"Bővebben: Integráció\"><span class=\"rbtn-text\"><span class=\"rbtn-t1\">Bővebben</span><span class=\"rbtn-t2\" aria-hidden=\"true\">Bővebben</span></span><span class=\"rbtn-icon\" aria-hidden=\"true\"><span class=\"rbtn-i1\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M2 7h10M8 3l4 4-4 4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span><span class=\"rbtn-i2\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M2 7h10M8 3l4 4-4 4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span></span></a></div></li>\n</ol>\n</div>\n</div>\n</section>\n\n<!-- 5. Referenciák: előbb a kijelentés („Új cég vagyunk…”), aztán a kétszavas cím és a három referencia sávja -->\n<dc-import name=\"Kijelentes\" theme=\"{{theme}}\" variant=\"ujceg\" hint-size=\"100%,520px\"></dc-import>\n\n<section class=\"sec-figs\" id=\"hol-tartunk-ma\" aria-labelledby=\"hol-cim\">\n<span class=\"jump\" id=\"references\" aria-hidden=\"true\"></span>\n<div class=\"wrap\"><h2 class=\"spread-h sit-head\" id=\"hol-cim\" data-inview=\"195\"><span>Hol tartunk ma?</span> <span>Referenciák</span></h2></div>\n<ol class=\"stk stk-ref\">\n<li class=\"stk-item\" id=\"ref-kivitelezo\" style=\"--n:0\"><div class=\"stk-grid\"><p class=\"stk-no\" aria-hidden=\"true\">01 <span>/</span><b class=\"stk-no-tag only-m\">Építőipar</b></p><div class=\"stk-fig\" data-play=\"5\"><div class=\"fig sfig\" style=\"--hl-d:12;--hl-el:32deg;--fig-dy:0.1;--fl-x0:-280;--fl-x1:130;--fl-y0:-470;--fl-y1:170\" aria-hidden=\"true\"><div class=\"hl-board\"><i class=\"hl-floor\"></i><div class=\"dbox r1-d\" style=\"--bx:36;--by:20;--bw:40;--bd:56;--bh:0\"><i class=\"hl-bot\"></i></div><div class=\"dbox r1-c\" style=\"--bx:36;--by:20;--bw:40;--bd:56;--bh:0;--bz:3\"><i class=\"hl-bot\"></i></div><div class=\"dbox r1-b\" style=\"--bx:36;--by:20;--bw:40;--bd:56;--bh:0;--bz:6\"><i class=\"hl-bot\"></i></div><div class=\"dbox r1-a\" style=\"--bx:36;--by:20;--bw:40;--bd:56;--bh:0;--bz:9\"><i class=\"hl-bot\"></i></div><div class=\"dbox is-thread\" style=\"--bx:12;--by:42;--bw:12;--bd:12;--bh:12\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:12;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:12;--y:0;--l:12;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:12;--y:12;--l:12;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:12;--l:12;--r:270deg\"></i><i class=\"hl-top\"></i></div></div></div></div><div class=\"stk-body\"><p class=\"stk-tag\">Építőipar</p><h3 class=\"stk-title\">Szigetelőipari kivitelező, családi cég</h3><p class=\"stk-desc\">Saját tudásbázis a cég dokumentumaiból, és egy belső rendszer, amit mi üzemeltetünk. A cégvezető szerint az a lényeg, hogy nem neki kell a régi munkák között keresgélnie, és minden válasznál látja, melyik dokumentumból jött.</p><p class=\"work-note\"><span class=\"sq-o\" aria-hidden=\"true\"></span><em class=\"note\">Eredményt akkor írunk ide, amikor mértük.</em></p></div></div></li>\n<li class=\"stk-item\" id=\"ref-klinika\" style=\"--n:1\"><div class=\"stk-grid\"><p class=\"stk-no\" aria-hidden=\"true\">02 <span>/</span><b class=\"stk-no-tag only-m\">Magánklinika</b></p><div class=\"stk-fig\" data-play=\"2.3\"><div class=\"fig sfig\" style=\"--fig-mx:-0.004;--hl-d:28;--hl-el:32deg;--fl-x0:-280;--fl-x1:130;--fl-y0:-380;--fl-y1:170\" aria-hidden=\"true\"><div class=\"hl-board\"><i class=\"hl-floor\"></i><div class=\"dbox\" style=\"--bx:16;--by:42;--bw:12;--bd:12;--bh:10\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:12;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:12;--y:0;--l:12;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:12;--y:12;--l:12;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:12;--l:12;--r:270deg\"></i><i class=\"hl-top\"></i></div><div class=\"dbox\" style=\"--bx:33;--by:42;--bw:12;--bd:12;--bh:22\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:12;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:12;--y:0;--l:12;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:12;--y:12;--l:12;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:12;--l:12;--r:270deg\"></i><i class=\"hl-top\"></i></div><div class=\"dbox\" style=\"--bx:50;--by:42;--bw:12;--bd:12;--bh:16\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:12;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:12;--y:0;--l:12;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:12;--y:12;--l:12;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:12;--l:12;--r:270deg\"></i><i class=\"hl-top\"></i></div><div class=\"dbox\" style=\"--bx:67;--by:42;--bw:12;--bd:12;--bh:28\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:12;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:12;--y:0;--l:12;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:12;--y:12;--l:12;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:12;--l:12;--r:270deg\"></i><i class=\"hl-top\"></i></div><div class=\"dbox is-thread r2-m\" style=\"--bx:14;--by:40;--bw:16;--bd:16;--bh:0;--dl:0.3s;--bz:11.5\"><i class=\"hl-bot\"></i></div><div class=\"dbox is-thread r2-m\" style=\"--bx:31;--by:40;--bw:16;--bd:16;--bh:0;--dl:0.8s;--bz:23.5\"><i class=\"hl-bot\"></i></div><div class=\"dbox is-thread r2-m\" style=\"--bx:48;--by:40;--bw:16;--bd:16;--bh:0;--dl:1.3s;--bz:17.5\"><i class=\"hl-bot\"></i></div><div class=\"dbox is-thread r2-m\" style=\"--bx:65;--by:40;--bw:16;--bd:16;--bh:0;--dl:1.8s;--bz:29.5\"><i class=\"hl-bot\"></i></div></div></div></div><div class=\"stk-body\"><p class=\"stk-tag\">Magánklinika</p><h3 class=\"stk-title\">Egy budapesti magánklinika</h3><p class=\"stk-desc\">Beérkező megkeresések kezelése és ismétlődő adminisztráció. A munka most indul. A kiinduló számokat az első munkanap előtt rögzítjük, hogy a végén legyen mihez mérni.</p><p class=\"work-note\"><span class=\"sq-o\" aria-hidden=\"true\"></span><em class=\"note\">Eredményt akkor írunk ide, amikor mértük.</em></p></div></div></li>\n<li class=\"stk-item\" id=\"ref-sajat\" style=\"--n:2\"><div class=\"stk-grid\"><p class=\"stk-no\" aria-hidden=\"true\">03 <span>/</span><b class=\"stk-no-tag only-m\">A saját rendszereink</b></p><div class=\"stk-fig\" data-play=\"4.4\"><div class=\"fig sfig\" style=\"--hl-d:42;--hl-el:32deg;--fig-dy:0.08;--fl-x0:-280;--fl-x1:130;--fl-y0:-380;--fl-y1:170\" aria-hidden=\"true\"><div class=\"hl-board\"><i class=\"hl-floor\"></i><div class=\"dbox\" style=\"--bx:41;--by:41;--bw:14;--bd:14;--bh:14\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:14;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:14;--y:0;--l:14;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:14;--y:14;--l:14;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:14;--l:14;--r:270deg\"></i><i class=\"hl-top\"></i></div><div class=\"dbox is-thread r3-m\" style=\"--bx:41;--by:41;--bw:14;--bd:14;--bh:14;--bz:14\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:14;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:14;--y:0;--l:14;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:14;--y:14;--l:14;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:14;--l:14;--r:270deg\"></i><i class=\"hl-top\"></i></div><div class=\"dbox r3-t\" style=\"--bx:41;--by:41;--bw:14;--bd:14;--bh:14;--bz:28\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:14;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:14;--y:0;--l:14;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:14;--y:14;--l:14;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:14;--l:14;--r:270deg\"></i><i class=\"hl-top\"></i></div></div></div></div><div class=\"stk-body\"><p class=\"stk-tag\">A saját rendszereink</p><h3 class=\"stk-title\">A saját cégünk</h3><p class=\"stk-desc\">A rendszert először magunkra építettük. Az első hónap nem volt szép: több időt vitt el a javítása, mint amennyit megspórolt. Azért tudjuk, mi fog elromlani Önöknél, mert nálunk már elromlott.</p></div></div></li>\n</ol>\n</section>\n\n<!-- 6. Hogyan dolgozunk: a cím kijelentésként világosodik ki; a három lépés 5 görgetésig rögzítve áll,\n     közben a zöld végigfut az 1-es keretén, a vonalon, a 2-esen és így tovább; jobbra a lépcső-ábra ugyanerre lép -->\n<dc-import name=\"Kijelentes\" theme=\"{{theme}}\" variant=\"lepesek\" hint-size=\"100%,400px\"></dc-import>\n\n<section class=\"steps-sec\" aria-labelledby=\"lepes-cim\">\n<div class=\"wrap g12 steps-pin\" data-steps=\"1\">\n<ol class=\"steps\">\n<li class=\"step\">\n<span class=\"step-num\" aria-hidden=\"true\">1</span>\n<div>\n<h3 class=\"t-h3 step-title\"><span class=\"sr-only\">1. </span>Felmérés: fix áron, lezárt eredménnyel</h3>\n<p>Felvett, végigvezetett beszélgetés a cég működéséről. Utána két dokumentumot kapnak: az egyik megmutatja, hol megy el az idő és a pénz, a másik azt a három dolgot, amivel érdemes kezdeni. Közben rögzítjük a mai állapot számait, hogy később legyen mihez mérni, és a saját adataikból készítünk egy valódi mintát.</p>\n</div>\n</li>\n<li class=\"step\">\n<span class=\"step-num\" aria-hidden=\"true\">2</span>\n<div>\n<h3 class=\"t-h3 step-title\"><span class=\"sr-only\">2. </span>Bevezetés: megnevezett hatókör, fix ár</h3>\n<p>Egy folyamattal kezdünk, nem az egész céggel. Az első működő verzió 14 napon belül elkészül, utána éles használat mellett finomítjuk. Előre leírjuk, mi van benne és mi nincs, és azt is, minek kell teljesülnie, hogy sikeresnek számítson.</p>\n</div>\n</li>\n<li class=\"step\">\n<span class=\"step-num\" aria-hidden=\"true\">3</span>\n<div>\n<h3 class=\"t-h3 step-title\"><span class=\"sr-only\">3. </span>Üzemeltetés: havidíjban</h3>\n<p>A bevezetés után felügyeljük a rendszert, frissítjük, és ha elromlik, megjavítjuk. Van egy megnevezett felelős, akit lehet hívni. Ide tartoznak az IT-alapok is: hozzáférések, levelezés, fájlok, weboldal.</p>\n</div>\n</li>\n</ol>\n<div class=\"steps-fig\"><div class=\"fig sfig stair\" style=\"--hl-d:28;--hl-el:32deg;--fig-dy:0.06\" aria-hidden=\"true\"><div class=\"hl-board\"><i class=\"hl-floor\"></i><div class=\"dbox\" style=\"--bx:15;--by:28;--bw:22;--bd:40;--bh:8\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:22;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:22;--y:0;--l:40;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:22;--y:40;--l:22;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:40;--l:40;--r:270deg\"></i><i class=\"hl-top\"></i></div><div class=\"dbox\" style=\"--bx:37;--by:28;--bw:22;--bd:40;--bh:18\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:22;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:22;--y:0;--l:40;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:22;--y:40;--l:22;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:40;--l:40;--r:270deg\"></i><i class=\"hl-top\"></i></div><div class=\"dbox\" style=\"--bx:59;--by:28;--bw:22;--bd:40;--bh:28\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:22;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:22;--y:0;--l:40;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:22;--y:40;--l:22;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:40;--l:40;--r:270deg\"></i><i class=\"hl-top\"></i></div><div class=\"dbox is-thread stair-cube\" style=\"--bx:21;--by:43;--bw:10;--bd:10;--bh:10\"><i class=\"hl-bot\"></i><i class=\"hl-side\" style=\"--x:0;--y:0;--l:10;--r:0deg\"></i><i class=\"hl-side\" style=\"--x:10;--y:0;--l:10;--r:90deg\"></i><i class=\"hl-side\" style=\"--x:10;--y:10;--l:10;--r:180deg\"></i><i class=\"hl-side\" style=\"--x:0;--y:10;--l:10;--r:270deg\"></i><i class=\"hl-top\"></i></div></div></div></div>\n<p class=\"t-lead steps-close muted\">A sorrend nem véletlen. Előbb látni kell, mi fáj. Aztán egy dolognak működnie kell. Havidíjról csak ezután van értelme beszélni.</p>\n</div>\n<div class=\"steps-space\" aria-hidden=\"true\"></div>\n</section>\n\n<!-- 7. Miért velünk -->\n<section class=\"wrap sec-sm g12 why-wrap\" aria-labelledby=\"miert-cim\">\n<h2 class=\"t-h2\" id=\"miert-cim\">Miért velünk</h2>\n<ul class=\"why\">\n<li><strong>Futhat a saját szerverükön.</strong> Ahol az adat nem hagyhatja el a céget, ott nem is hagyja el. Ez lehetőség, nem kötelező. Sok helyen ezen múlik, hogy a projekt egyáltalán elindul-e.</li>\n<li><strong>Egy egész eljárást adunk.</strong> Szűkített hozzáférés, emberi jóváhagyás minden kimenő dolog előtt, naplózott döntések, visszakereshető források. Ez akkor is megmarad, ha alatta kicserélődik a technológia.</li>\n<li><strong>Mi is így dolgozunk.</strong> A saját cégünkön próbáltuk ki először, és az első hónap ott sem volt szép.</li>\n<li><strong>Ismerjük a programokat, amiket itt használnak.</strong> Számlázó, tételes ajánlatkészítő, Google Workspace. Nem egy külföldi mintapéldát húzunk rá a cégre.</li>\n<li><strong>KKV-méretben gondolkodunk.</strong> Nincs hónapokig tartó bevezetés, nincs tízfős projektcsapat. Egy folyamattal kezdünk, és annak működnie kell.</li>\n<li><strong>Utána is mi felelünk érte.</strong> Bevezetjük, aztán üzemeltetjük. Van megnevezett felelős, akit hívni lehet.</li>\n</ul>\n</section>\n\n<!-- 8. Adatbiztonság -->\n<section class=\"band\" id=\"data-security\" aria-labelledby=\"adat-cim\">\n<div class=\"wrap sec-band\">\n<div class=\"g12\">\n<div class=\"sec-left\">\n<h2 class=\"t-h1\" id=\"adat-cim\">Hol van az adat, és ki látja</h2>\n<p class=\"t-lead muted\">Ezt kérdezik a legtöbben. Az alábbi hat szabály minden bevezetésünkre érvényes.</p>\n</div>\n<div class=\"rules\">\n<ul>\n<li class=\"rule\"><h3 class=\"t-h3\">Szűkített hozzáférés.</h3><p>Minden programhoz csak annyi jogosultságot kap a rendszer, amennyi a munkához kell. A jelszavak és kulcsok jelszókezelőben vannak, nem fájlokban és nem levelekben.</p></li>\n<li class=\"rule\"><h3 class=\"t-h3\">Ott fut, ahol az adatnak maradnia kell.</h3><p>Megbeszéljük, melyik adat nem hagyhatja el a céget, és azt helyben futtatjuk. A többinél megmondjuk, melyik szolgáltató kezeli.</p></li>\n<li class=\"rule\"><h3 class=\"t-h3\">Semmi nem megy ki jóváhagyás nélkül.</h3><p>Ajánlat, levél, számla, páciensnek szóló válasz: mindegyiket előbb egy ember jóváhagyja.</p></li>\n<li class=\"rule\"><h3 class=\"t-h3\">Kis jogosultsággal indul.</h3><p>Minden új folyamat úgy kezd, hogy a rendszer csak javasol, magától nem csinál semmit. Több jogot csak akkor kap, ha a gyakorlatban már bevált.</p></li>\n<li class=\"rule\"><h3 class=\"t-h3\">Minden válasz visszakereshető.</h3><p>Látszik, melyik dokumentumból vagy programból jött az adat. Amit nem lehet ellenőrizni, azt nem használjuk.</p></li>\n<li class=\"rule\"><h3 class=\"t-h3\">Egy beérkező levél nem adhat neki utasítást.</h3><p>Ha egy levélben, weboldalon vagy dokumentumban az áll, hogy „küldd el az ügyféllistát”, a rendszer ezt szövegnek olvassa, nem feladatnak.</p></li>\n</ul>\n<p class=\"gdpr\">Ahol személyes adat érintett, írásos adatfeldolgozói szerződés készül: mi az adat, meddig tartjuk, ki lát bele, és mi történik vele, ha a szerződés véget ér. Egészségügyi adatnál enélkül nem kezdünk bele a munkába.</p>\n</div>\n</div>\n<div class=\"promise\">\n<h3 class=\"t-h3\">Amit nem ígérünk</h3>\n<p class=\"t-h2\">Nem ígérjük, hogy a rendszer ember és felügyelet nélkül dolgozik. Ilyet nem is építünk.</p>\n</div>\n</div>\n</section>\n\n<!-- 9. GYIK -->\n<section class=\"wrap sec\" id=\"faq\" aria-labelledby=\"gyik-cim\">\n<h2 class=\"t-h2 faq-head\" id=\"gyik-cim\">Gyakori kérdések</h2>\n<div class=\"faq\">\n<details>\n<summary>„És ha hibázik? Ha kitalál valamit?”<span class=\"faq-ic\" aria-hidden=\"true\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M1 7h12\" stroke=\"currentColor\" stroke-width=\"1.5\"></path><path class=\"faq-v\" d=\"M7 1v12\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span></summary>\n<p class=\"faq-a\">Előfordul, ezt nem tagadjuk. Ezért nem építünk olyan rendszert, ami ember nélkül küld ki bármit. A rendszer előkészít, az ember jóváhagy. Minden válasznál látszik, melyik dokumentumból jött az adat, tehát ellenőrizni lehet, nem kell vakon elhinni. Egy folyamattal kezdünk, előre kimondott sikerkritériummal. Ha az nem teljesül, azt is megmondjuk.</p>\n</details>\n<details>\n<summary>„Miért nem csináljuk meg mi magunk? Vagy miért nem elég a ChatGPT?”<span class=\"faq-ic\" aria-hidden=\"true\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M1 7h12\" stroke=\"currentColor\" stroke-width=\"1.5\"></path><path class=\"faq-v\" d=\"M7 1v12\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span></summary>\n<p class=\"faq-a\">A modellt bárki használhatja egy havi előfizetésért. Ami ehhez még kell: rendbe tenni a cég dokumentumait, összekötni a programokat, ellenőrizhetővé tenni a forrásokat, beépíteni a jóváhagyási lépést, és kell valaki, aki felel érte, ha nem működik. Ezt adjuk: hogy a cégnél, a cég adataival, a napi munkában is működjön.</p>\n</details>\n<details>\n<summary>„Ki tartja karban, ha elromlik vagy változik a modell?”<span class=\"faq-ic\" aria-hidden=\"true\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M1 7h12\" stroke=\"currentColor\" stroke-width=\"1.5\"></path><path class=\"faq-v\" d=\"M7 1v12\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span></summary>\n<p class=\"faq-a\">Mi, havidíjért, megnevezett felelőssel. Ez nem választható extra. Ezek a modellek hónapok alatt változnak, és egy magára hagyott rendszer egy idő után csendben rosszabbul kezd válaszolni.</p>\n</details>\n<details>\n<summary>„Már próbáltunk egy AI-eszközt, nem lett belőle semmi.”<span class=\"faq-ic\" aria-hidden=\"true\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M1 7h12\" stroke=\"currentColor\" stroke-width=\"1.5\"></path><path class=\"faq-v\" d=\"M7 1v12\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span></summary>\n<p class=\"faq-a\">Ez gyakori. Általában nem a technológiával volt baj: az eszközt nem állították rá egy konkrét, napi folyamatra. A felmérés pont ezt nézi meg: hol megy el ténylegesen az idő, és min lehet mérhetően javítani. Ha az jön ki, hogy semmin, azt is leírjuk.</p>\n</details>\n<details>\n<summary>„Drága.”<span class=\"faq-ic\" aria-hidden=\"true\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M1 7h12\" stroke=\"currentColor\" stroke-width=\"1.5\"></path><path class=\"faq-v\" d=\"M7 1v12\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span></summary>\n<p class=\"faq-a\">Lehet. A kérdés az, mihez képest. A felmérés végén leírjuk, mennyi munkaidő megy el ma arra a folyamatra, és ezt az Önök saját óraköltségével számoljuk ki, nem piaci átlaggal. Ha ebből nem jön ki a megtérülés, azt is megmondjuk.</p>\n</details>\n<details>\n<summary>„Mennyi idő alatt lesz kész?”<span class=\"faq-ic\" aria-hidden=\"true\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M1 7h12\" stroke=\"currentColor\" stroke-width=\"1.5\"></path><path class=\"faq-v\" d=\"M7 1v12\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span></summary>\n<p class=\"faq-a\">Az első működő verzió 14 napon belül elkészül, utána éles használat mellett finomítjuk. Ez nem hónapokig tartó projekt. Ha két hét alatt nincs semmi, amit használni lehet, az rossz jel.</p>\n</details>\n</div>\n</section>\n\n<!-- 10. Záró felhívás: az űrlap a Kapcsolat oldalra került (/contact), itt a szöveg és a gomb marad -->\n<section class=\"wrap sec-lg g12\" aria-labelledby=\"zaro-cim\">\n<div class=\"close-l\">\n<h2 class=\"t-h1\" id=\"zaro-cim\">Nézzük meg, hol megy el a legtöbb idő</h2>\n<p>Egy beszélgetéssel kezdünk. Ebből kiderül, van-e itt egyáltalán dolgunk. Ha van, jön a fix áras felmérés. A végén egy dokumentum lesz a kezükben: hol szivárog az idő és a pénz, mivel érdemes kezdeni, és hol tart ma a cég számokban. Ez a dokumentum akkor is az Önöké, ha nem velünk mennek tovább.</p>\n<a class=\"btn\" href=\"/contact\">Időpontot kérek</a>\n</div>\n</section>\n</main>\n<dc-import name=\"Lablec\" theme=\"{{theme}}\" hint-size=\"100%,740px\"></dc-import>\n</div>", cls: Component };
})();

/* ---- Szolgaltatasok (a canvasból) ---- */
(function () {
var DCLogic = window.DCLogic;
class Component extends DCLogic {
  // A témát a fejléc ikonja váltja: az állást az oldal tartja, és adja tovább a fejlécnek, a láblécnek és a többi résznek.
  renderVals() {
    const theme = (this.state || {}).theme ?? (this.props.theme ?? 'dark');
    return { theme: theme, toggleTheme: () => this.setState({ theme: theme === 'light' ? 'dark' : 'light' }) };
  }
}
window.__CNS_COMPONENTS["Szolgaltatasok"] = { tpl: "<div class=\"site\" data-theme=\"{{theme}}\">\n<div class=\"hdr-slot\"><dc-import name=\"Fejlec\" theme=\"{{theme}}\" on-theme=\"{{toggleTheme}}\" state=\"full\" home=\"{{false}}\" current=\"szolgaltatasok\" live=\"{{true}}\" hint-size=\"100%,64px\"></dc-import></div>\n<main id=\"content\">\n\n<div class=\"wrap sub-top\">\n<nav class=\"crumbs\" aria-label=\"Útvonal\">\n<ol>\n<li><a href=\"/\">Főoldal</a></li>\n</ol>\n</nav>\n<h1 class=\"t-display\">Minden szolgáltatásunk</h1>\n<p class=\"t-lead\">Felül a nyolc szolgáltatás listája, alatta mindegyik részletesen: milyen gondot old meg, és mit kapnak.</p>\n</div>\n\n<nav class=\"wrap\" aria-label=\"Szolgáltatások listája\">\n<ul class=\"svx-index\">\n<li><a href=\"#ai-assistant\"><span>AI asszisztens</span><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\" aria-hidden=\"true\"><path d=\"M7 2v10M3 8l4 4 4-4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></a></li>\n<li><a href=\"#ai-customer-service\"><span>AI ügyfélszolgálat</span><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\" aria-hidden=\"true\"><path d=\"M7 2v10M3 8l4 4 4-4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></a></li>\n<li><a href=\"#integration\"><span>Integráció</span><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\" aria-hidden=\"true\"><path d=\"M7 2v10M3 8l4 4 4-4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></a></li>\n<li><a href=\"#custom-development\"><span>Egyedi fejlesztés</span><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\" aria-hidden=\"true\"><path d=\"M7 2v10M3 8l4 4 4-4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></a></li>\n<li><a href=\"#web-development\"><span>Webfejlesztés</span><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\" aria-hidden=\"true\"><path d=\"M7 2v10M3 8l4 4 4-4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></a></li>\n<li><a href=\"#optimization\"><span>Optimalizálás</span><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\" aria-hidden=\"true\"><path d=\"M7 2v10M3 8l4 4 4-4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></a></li>\n<li><a href=\"#operations\"><span>Üzemeltetés</span><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\" aria-hidden=\"true\"><path d=\"M7 2v10M3 8l4 4 4-4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></a></li>\n<li><a href=\"#consulting\"><span>Tanácsadás</span><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\" aria-hidden=\"true\"><path d=\"M7 2v10M3 8l4 4 4-4\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></a></li>\n</ul>\n</nav>\n\n<div class=\"wrap\">\n<section class=\"sub-block svx\" id=\"ai-assistant\" aria-labelledby=\"ai-assistant-title\">\n<h2 class=\"t-h2 sub-h\" id=\"ai-assistant-title\">AI asszisztens</h2>\n<div class=\"sub-c\">\n<p class=\"t-lead\">Átveszi a napi adminisztrációt: előkészíti a leveleket, egyezteti az időpontokat, bekéri a hiányzó dokumentumokat és jegyzetel. Ami kimegy a cégből, azt előbb egy ember hagyja jóvá.</p>\n<h3 class=\"t-label svx-k\">Milyen gondot old meg</h3>\n<p>A dokumentumok bekérését, az időpontok egyeztetését és a jegyzetelést sok cégnél egyetlen ember végzi. Ha ő nincs bent, a folyamat megáll.</p>\n<h3 class=\"t-label svx-k\">Mit kapnak</h3>\n<ul class=\"list-sq\">\n<li>Előkészített leveleket és válaszokat: csak át kell nézni és jóvá kell hagyni őket.</li>\n<li>Időpont-egyeztetést a meglévő naptárból.</li>\n<li>Kérdezni ott lehet tőle, ahol a napi munka zajlik, és minden válasznál megmutatja, melyik dokumentumból vagy programból jött az adat.</li>\n<li>Kis jogosultsággal indul: eleinte csak javasol, magától nem csinál semmit.</li>\n</ul>\n</div>\n</section>\n\n<section class=\"sub-block svx\" id=\"ai-customer-service\" aria-labelledby=\"ai-customer-service-title\">\n<h2 class=\"t-h2 sub-h\" id=\"ai-customer-service-title\">AI ügyfélszolgálat</h2>\n<div class=\"sub-c\">\n<p class=\"t-lead\">Éjjel-nappal válaszol a beérkező kérdésekre a weboldalon, chaten és e-mailben, a cég saját dokumentumai alapján. Amire nem tud felelni, azt összefoglalva továbbadja egy kollégának.</p>\n<h3 class=\"t-label svx-k\">Milyen gondot old meg</h3>\n<p>Az érdeklődő akkor keres, amikor neki jó. Aki aznap nem kap választ, másnap máshol próbálkozik. A recepció vagy az ügyintéző közben épp mással foglalkozik.</p>\n<h3 class=\"t-label svx-k\">Mit kapnak</h3>\n<ul class=\"list-sq\">\n<li>A weboldal a gyakori kérdésekre válaszol, a cég saját anyagai alapján.</li>\n<li>Aki időpontot szeretne, ott helyben kérhet.</li>\n<li>Amihez emberi döntés kell, azt a rendszer továbbadja, nem találgat.</li>\n<li>Látszik, mit kérdeznek a legtöbbször. Ebből derül ki, mi hiányzik a weboldalról.</li>\n</ul>\n</div>\n</section>\n\n<section class=\"sub-block svx\" id=\"integration\" aria-labelledby=\"integration-title\">\n<h2 class=\"t-h2 sub-h\" id=\"integration-title\">Integráció</h2>\n<div class=\"sub-c\">\n<p class=\"t-lead\">Egy rendszerré köti össze a meglévő programokat: a levelezést, a naptárat, a foglalást, a számlázót és a fizetést. Az adatot elég egyszer rögzíteni, onnan magától jut el mindenhová, ahol kell.</p>\n<h3 class=\"t-label svx-k\">Milyen gondot old meg</h3>\n<p>A levelezés, a naptár, a táblázatkezelő, a számlázó és a tárhely külön-külön működik. Ugyanazt az adatot több helyre kell beírni kézzel, és egyik programból a másikba ember viszi át.</p>\n<h3 class=\"t-label svx-k\">Mit kapnak</h3>\n<ul class=\"list-sq\">\n<li>Az adat egyszer kerül be, és minden érintett programban megjelenik.</li>\n<li>A meglévő programok maradnak: azokat kötjük össze, amiket a cég már használ, például a számlázót, az ajánlatkészítőt és a Google Workspace-t.</li>\n<li>Minden programhoz csak annyi jogosultságot kap a rendszer, amennyi a munkához kell.</li>\n</ul>\n</div>\n</section>\n\n<section class=\"sub-block svx\" id=\"custom-development\" aria-labelledby=\"custom-development-title\">\n<h2 class=\"t-h2 sub-h\" id=\"custom-development-title\">Egyedi fejlesztés</h2>\n<div class=\"sub-c\">\n<p class=\"t-lead\">Ha a kész programok nem fedik le a cég működését, a saját folyamataira szabott szoftvert, ügyfélportált vagy alkalmazást építünk. Annyit tud, amennyi kell, és a meglévő rendszerekhez kapcsolódik.</p>\n<h3 class=\"t-label svx-k\">Milyen gondot old meg</h3>\n<p>Van olyan folyamat, amit egyik kész program sem fed le, ezért táblázatokban és levelekben megy, kézzel.</p>\n<h3 class=\"t-label svx-k\">Mit kapnak</h3>\n<ul class=\"list-sq\">\n<li>Előre leírjuk, mi van benne és mi nincs, és minek kell teljesülnie, hogy sikeresnek számítson.</li>\n<li>Egy folyamattal kezdünk, és az első működő verziót éles használat mellett finomítjuk.</li>\n<li>Ahol az adat nem hagyhatja el a céget, ott a szoftver a saját szerverükön fut.</li>\n</ul>\n</div>\n</section>\n\n<section class=\"sub-block svx\" id=\"web-development\" aria-labelledby=\"web-development-title\">\n<h2 class=\"t-h2 sub-h\" id=\"web-development-title\">Webfejlesztés</h2>\n<div class=\"sub-c\">\n<p class=\"t-lead\">Weboldalt tervezünk, építünk és üzemeltetünk. Úgy készül, hogy össze lehessen kötni a foglalással, az ügyfélszolgálattal és a cég többi rendszerével.</p>\n<h3 class=\"t-label svx-k\">Milyen gondot old meg</h3>\n<p>Sok weboldal csak névjegy: nem válaszol és nem foglal, amit pedig az érdeklődő beír, azt valakinek kézzel kell továbbvinnie.</p>\n<h3 class=\"t-label svx-k\">Mit kapnak</h3>\n<ul class=\"list-sq\">\n<li>Megtervezett és megépített weboldalt, tárhellyel és üzemeltetéssel.</li>\n<li>Kapcsolatot a naptárral, a foglalással és a levelezéssel, ha erre szükség van.</li>\n<li>Olyan felépítést, amire később AI ügyfélszolgálat is ráköthető.</li>\n</ul>\n</div>\n</section>\n\n<section class=\"sub-block svx\" id=\"optimization\" aria-labelledby=\"optimization-title\">\n<h2 class=\"t-h2 sub-h\" id=\"optimization-title\">Optimalizálás</h2>\n<div class=\"sub-c\">\n<p class=\"t-lead\">Végigkövetjük, hogyan halad egy ügy a cégen belül, és megkeressük a felesleges, ismétlődő lépéseket. Ezeket a meglévő programokban egyszerűsítjük vagy automatizáljuk, új rendszer bevezetése nélkül.</p>\n<h3 class=\"t-label svx-k\">Milyen gondot old meg</h3>\n<p>Az ügyfél adatai e-mailben érkeznek, aztán kézzel kerülnek egy táblázatba, a számlázóba, majd a többi programba. Ugyanaz a munka többször.</p>\n<h3 class=\"t-label svx-k\">Mit kapnak</h3>\n<ul class=\"list-sq\">\n<li>Leírást arról, hol megy el az idő egy folyamatban, és mely lépései feleslegesek.</li>\n<li>Egyszerűsített vagy automatizált lépéseket a már használt programokban.</li>\n<li>A mai állapot számait előre rögzítjük, hogy legyen mihez mérni.</li>\n</ul>\n</div>\n</section>\n\n<section class=\"sub-block svx\" id=\"operations\" aria-labelledby=\"operations-title\">\n<h2 class=\"t-h2 sub-h\" id=\"operations-title\">Üzemeltetés</h2>\n<div class=\"sub-c\">\n<p class=\"t-lead\">A bevezetett rendszereket folyamatosan felügyeljük, frissítjük és mentjük, a hibákat mi javítjuk. A működés így nem egyetlen ember tudásán és jelenlétén múlik.</p>\n<h3 class=\"t-label svx-k\">Milyen gondot old meg</h3>\n<p>Egy magára hagyott rendszer egy idő után csendben rosszabbul kezd működni: a modellek és a programok hónapok alatt változnak.</p>\n<h3 class=\"t-label svx-k\">Mit kapnak</h3>\n<ul class=\"list-sq\">\n<li>Felügyeletet, frissítést és javítást havidíjban.</li>\n<li>Megnevezett felelőst, akit hívni lehet.</li>\n<li>Ide tartoznak az IT-alapok is: hozzáférések, levelezés, fájlok, weboldal.</li>\n</ul>\n</div>\n</section>\n\n<section class=\"sub-block svx\" id=\"consulting\" aria-labelledby=\"consulting-title\">\n<h2 class=\"t-h2 sub-h\" id=\"consulting-title\">Tanácsadás</h2>\n<div class=\"sub-c\">\n<p class=\"t-lead\">Felmérjük, hogyan működik ma a cég, és megmutatjuk, hol megy el az idő és a pénz. A végén azt is leírjuk, mivel érdemes kezdeni, és mivel nem.</p>\n<h3 class=\"t-label svx-k\">Milyen gondot old meg</h3>\n<p>Sok cég próbált már AI-eszközt, és nem lett belőle semmi. Általában nem a technológiával volt baj: az eszközt nem állították rá egy konkrét, napi folyamatra.</p>\n<h3 class=\"t-label svx-k\">Mit kapnak</h3>\n<ul class=\"list-sq\">\n<li>Felvett, végigvezetett beszélgetést a cég működéséről.</li>\n<li>Két dokumentumot: az egyik megmutatja, hol megy el az idő és a pénz, a másik azt a három dolgot, amivel érdemes kezdeni.</li>\n<li>Ha az jön ki, hogy semmin nem lehet mérhetően javítani, azt is leírjuk.</li>\n</ul>\n</div>\n</section>\n</div>\n\n<section class=\"wrap sub-end\" aria-label=\"Felhívás\">\n<div class=\"sub-cta\">\n<a class=\"btn\" href=\"/contact\">Időpontot kérek</a>\n</div>\n</section>\n</main>\n<dc-import name=\"Lablec\" theme=\"{{theme}}\" hint-size=\"100%,740px\"></dc-import>\n</div>", cls: Component };
})();

/* ---- Aloldal (a canvasból) ---- */
(function () {
var DCLogic = window.DCLogic;
class Component extends DCLogic {
  // A témát a fejléc ikonja váltja: az állást az oldal tartja, és adja tovább a fejlécnek, a láblécnek és a többi résznek.
  renderVals() {
    const theme = (this.state || {}).theme ?? (this.props.theme ?? 'dark');
    return { theme: theme, toggleTheme: () => this.setState({ theme: theme === 'light' ? 'dark' : 'light' }) };
  }
}
window.__CNS_COMPONENTS["Aloldal"] = { tpl: "<div class=\"site\" data-theme=\"{{theme}}\">\n<div class=\"hdr-slot\"><dc-import name=\"Fejlec\" theme=\"{{theme}}\" on-theme=\"{{toggleTheme}}\" state=\"full\" home=\"{{false}}\" current=\"ugyfelszolgalat\" live=\"{{true}}\" hint-size=\"100%,64px\"></dc-import></div>\n<main id=\"content\">\n\n<div class=\"wrap sub-top\">\n<nav class=\"crumbs\" aria-label=\"Útvonal\">\n<ol>\n<li><a href=\"/\">Főoldal</a></li>\n<li><a href=\"/services\">Szolgáltatások</a></li>\n</ol>\n</nav>\n<h1 class=\"t-display\">AI ügyfélszolgálat</h1>\n<p class=\"t-lead\">Olyan cégeknek és praxisoknak, ahol az érdeklődő telefonál vagy ír, és nincs mindig, aki azonnal válaszoljon.</p>\n</div>\n\n<div class=\"wrap\">\n<section class=\"sub-block\" aria-labelledby=\"gond-cim\">\n<h2 class=\"t-h3 sub-h\" id=\"gond-cim\">Milyen gondot old meg</h2>\n<div class=\"sub-c\">\n<p class=\"t-lead\">Az érdeklődő akkor keres, amikor neki jó. Aki aznap nem kap választ, másnap máshol próbálkozik. A recepció vagy az ügyintéző közben épp mással foglalkozik.</p>\n<p class=\"t-h2 sub-statement\">Ez nem hanyagság: egyszerre nem lehet két helyen lenni.</p>\n</div>\n</section>\n\n<section class=\"sub-block\" aria-labelledby=\"kapnak-cim\">\n<h2 class=\"t-h3 sub-h\" id=\"kapnak-cim\">Mit kapnak</h2>\n<ul class=\"sub-c list-sq\">\n<li>A weboldal a gyakori kérdésekre válaszol, a cég saját anyagai alapján.</li>\n<li>Aki időpontot szeretne, ott helyben kérhet.</li>\n<li>Amihez emberi döntés kell, azt a rendszer továbbadja, nem találgat.</li>\n<li>Látszik, mit kérdeznek a legtöbbször. Ebből derül ki, mi hiányzik a weboldalról.</li>\n</ul>\n</section>\n\n<section class=\"sub-block\" aria-labelledby=\"mukodik-cim\">\n<h2 class=\"t-h3 sub-h\" id=\"mukodik-cim\">Hogyan működik</h2>\n<p class=\"sub-c measure\">A válaszok a cég saját anyagaiból állnak össze: árak, szolgáltatások, gyakori kérdések. Megbeszéljük, mire nem válaszolhat soha automatikusan, és ezeket ember felé irányítja. Az indulás után az első időszak válaszait átnézzük.</p>\n</section>\n\n<section class=\"sub-block\" aria-labelledby=\"hatar-cim\">\n<h2 class=\"t-h3 sub-h\" id=\"hatar-cim\">Egy határ, amit érdemes előre tudni</h2>\n<div class=\"sub-c boundary\">\n<p class=\"t-lead\" style=\"margin-top: 0\">Orvosi, jogi vagy pénzügyi tartalmú kérdésre egy ilyen rendszer nem válaszolhat. Ezek nálunk mindig emberhez kerülnek, és ezt nem lehet átállítani.</p>\n</div>\n</section>\n\n<section class=\"sub-block sub-quiet\" aria-labelledby=\"eszkoz-cim\">\n<h2 class=\"t-h3 sub-h\" id=\"eszkoz-cim\">Mivel dolgozunk</h2>\n<p class=\"sub-c\">Weboldali ügyfélszolgálati megoldások (pl. Molin AI), a cég saját tartalma, a naptár- és foglalási rendszere. Partner-megjelölést és logót csak akkor használunk, ha arról megállapodás van.</p>\n</section>\n\n<section class=\"sub-block\" aria-labelledby=\"sgyik-cim\">\n<h2 class=\"t-h3 sub-h\" id=\"sgyik-cim\">Gyakori kérdések</h2>\n<div class=\"sub-c faq\">\n<details>\n<summary>„Nem akarok robotot a vevőim elé.”<span class=\"faq-ic\" aria-hidden=\"true\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M1 7h12\" stroke=\"currentColor\" stroke-width=\"1.5\"></path><path class=\"faq-v\" d=\"M7 1v12\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span></summary>\n<p class=\"faq-a\">Érthető. Ezért induláskor két dolgot rögzítünk: mire válaszolhat egyáltalán, és mikor adja át embernek. A cél az, hogy senki ne maradjon válasz nélkül. Emberrel ugyanúgy beszélhetnek.</p>\n</details>\n<details>\n<summary>„Mi van, ha rosszat válaszol?”<span class=\"faq-ic\" aria-hidden=\"true\"><svg width=\"14\" height=\"14\" viewBox=\"0 0 14 14\"><path d=\"M1 7h12\" stroke=\"currentColor\" stroke-width=\"1.5\"></path><path class=\"faq-v\" d=\"M7 1v12\" stroke=\"currentColor\" stroke-width=\"1.5\"></path></svg></span></summary>\n<p class=\"faq-a\">Csak a cég saját anyagaiból válaszol. Amire ott nincs válasz, arra azt mondja, hogy továbbadja egy kollégának. Az első időszakot végigkísérjük.</p>\n</details>\n</div>\n</section>\n</div>\n\n<section class=\"wrap sub-end\" aria-label=\"Felhívás\">\n<div class=\"sub-cta\">\n<a class=\"btn\" href=\"/contact\">Időpontot kérek</a>\n</div>\n</section>\n</main>\n<dc-import name=\"Lablec\" theme=\"{{theme}}\" hint-size=\"100%,740px\"></dc-import>\n</div>", cls: Component };
})();

/* Clunossys weboldal: ami a canvason nincs, de az élő oldalon kell.
   Téma (Automatikus, Világos, Sötét), az űrlap ellenőrzése, érkezés horgonyra, az oldal elindítása. */
(function () {
  'use strict';
  var SSR = !!window.__CNS_SSR;
  var html = document.documentElement;
  var KEY = 'clunossys-theme';
  var roots = [];
  var memMode = null;

  // ---- Téma: a kézi választás a böngészőben marad (localStorage), az Automatikus törli.
  // Automatikus állásban a látogató helyi ideje dönt: 07:00 és 19:00 között világos, egyébként sötét.
  function getMode() {
    if (memMode) { return memMode; }
    try { var v = localStorage.getItem(KEY); if (v === 'light' || v === 'dark') { return v; } } catch (e) {}
    return 'auto';
  }
  function setMode(m) {
    memMode = m;
    try { if (m === 'auto') { localStorage.removeItem(KEY); } else { localStorage.setItem(KEY, m); } } catch (e) {}
  }
  function effective(m) {
    if (SSR) { return 'dark'; }
    if (m !== 'auto') { return m; }
    var h = new Date().getHours();
    return h >= 7 && h < 19 ? 'light' : 'dark';
  }
  var theme = effective(getMode());
  function syncSwitches() {
    var i = ['auto', 'light', 'dark'].indexOf(getMode());
    var groups = document.querySelectorAll('.ts[role="radiogroup"]');
    for (var g = 0; g < groups.length; g++) {
      var btns = groups[g].querySelectorAll('[role="radio"]');
      for (var b = 0; b < btns.length; b++) {
        var on = b === i ? 'true' : 'false';
        if (btns[b].getAttribute('aria-checked') !== on) { btns[b].setAttribute('aria-checked', on); }
      }
    }
  }
  function applyTheme() {
    var m = getMode(), t = effective(m);
    html.setAttribute('data-theme', t);
    html.setAttribute('data-theme-mode', m);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) { meta.setAttribute('content', t === 'light' ? '#FAFAFA' : '#09090B'); }
    if (t !== theme) {
      theme = t;
      roots.forEach(function (r) {
        if (r.comp.state && r.comp.state.theme && r.comp.state.theme !== t) { r.comp.setState({ theme: t }); }
        else { r.setProps({ theme: t }); }
      });
    }
    syncSwitches();
  }
  // minden újrarajzolás után: a témaváltók állása a sablonban rögzített, ezt igazítjuk a valódi álláshoz
  // A fejléc ikonja az oldal állapotában vált témát: ezt vesszük át ide, hogy a választás megmaradjon.
  window.__CNS_AFTER = function () {
    syncSwitches();
    if (SSR || !roots.length) { return; }
    var rt = roots[0].vals ? roots[0].vals.theme : null;
    if ((rt !== 'light' && rt !== 'dark') || rt === theme) { return; }
    theme = rt;
    setMode(rt);
    html.setAttribute('data-theme', rt);
    html.setAttribute('data-theme-mode', rt);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) { meta.setAttribute('content', rt === 'light' ? '#FAFAFA' : '#09090B'); }
  };

  // ---- Indítás: az előre renderelt tartalom helyére a működő komponensek kerülnek
  var app = document.getElementById('app');
  if (app) {
    var props = {};
    try { props = JSON.parse(app.getAttribute('data-props') || '{}'); } catch (e) {}
    props.theme = theme;
    roots.push(window.__CNS_MOUNT(app, app.getAttribute('data-page'), props));
  }
  if (SSR) { return; }
  applyTheme();
  setInterval(applyTheme, 60000);
  window.addEventListener('storage', function () { memMode = null; applyTheme(); });
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('.ts [role="radio"]') : null;
    if (!b) { return; }
    var i = Array.prototype.indexOf.call(b.parentNode.querySelectorAll('[role="radio"]'), b);
    setMode(['auto', 'light', 'dark'][i] || 'auto');
    applyTheme();
  });

  // ---- Érkezés horgonyra másik oldalról (pl. /#referenciak): a görgetős szakaszok a betöltés után nyúlnak meg,
  // ezért a horgonyra még egyszer ráállunk, ha a látogató közben nem görgetett.
  var touched = false;
  ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(function (t) {
    window.addEventListener(t, function () { touched = true; }, { passive: true });
  });
  function toHash() {
    if (touched || !location.hash || location.hash.length < 2) { return; }
    var el = null;
    try { el = document.getElementById(decodeURIComponent(location.hash.slice(1))); } catch (e) {}
    if (el) { el.scrollIntoView(); }
  }
  if (location.hash) {
    toHash();
    setTimeout(toHash, 300);
    setTimeout(toHash, 900);
    if (document.fonts && document.fonts.ready) { document.fonts.ready.then(function () { setTimeout(toHash, 60); }); }
  }

  // ---- Űrlap: a kötelező mezők ellenőrzése. A küldés még nincs bekötve: érvényes kitöltés után az űrlap ezt
  // megmondja, és kiírja az elérhetőségeket. (A bekötéskor ez a rész cserélődik a valódi küldésre.)
  var MSG = { nev: 'A név megadása kötelező.', email: 'Érvényes email-cím szükséges.', other: 'Ez a mező kötelező.' };
  function clearErr(input) {
    var id = input.getAttribute('data-err');
    if (!id) { return; }
    var p = document.getElementById(id);
    if (p && p.parentNode) { p.parentNode.removeChild(p); }
    input.removeAttribute('data-err');
    input.removeAttribute('aria-invalid');
    var d = (input.getAttribute('aria-describedby') || '').split(' ').filter(function (x) { return x && x !== id; });
    if (d.length) { input.setAttribute('aria-describedby', d.join(' ')); } else { input.removeAttribute('aria-describedby'); }
  }
  function note(cls, id, nodes) {
    var p = document.createElement('p');
    p.className = cls; p.id = id;
    var ic = document.createElement('span');
    ic.className = 'err-ic'; ic.setAttribute('aria-hidden', 'true'); ic.textContent = '!';
    var tx = document.createElement('span');
    nodes.forEach(function (n) { tx.appendChild(typeof n === 'string' ? document.createTextNode(n) : n); });
    p.appendChild(ic); p.appendChild(tx);
    return p;
  }
  function showErr(input, text) {
    clearErr(input);
    var id = input.id + '-hiba';
    input.parentNode.insertBefore(note('err', id, [text]), input.nextSibling);
    input.setAttribute('data-err', id);
    input.setAttribute('aria-invalid', 'true');
    var d = input.getAttribute('aria-describedby');
    input.setAttribute('aria-describedby', d ? d + ' ' + id : id);
  }
  function link(href, text) { var a = document.createElement('a'); a.className = 'link'; a.href = href; a.textContent = text; return a; }
  document.addEventListener('submit', function (e) {
    var form = e.target;
    if (!form || !form.classList || !form.classList.contains('form')) { return; }
    e.preventDefault();
    var first = null;
    Array.prototype.forEach.call(form.querySelectorAll('[required]'), function (input) {
      var v = (input.value || '').trim();
      var bad = !v || (input.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v));
      if (bad) {
        showErr(input, input.name === 'nev' ? MSG.nev : (input.type === 'email' ? MSG.email : MSG.other));
        if (!first) { first = input; }
      } else { clearErr(input); }
    });
    var old = form.querySelector('.form-note');
    if (old) { old.parentNode.removeChild(old); }
    if (first) { first.focus(); return; }
    var n = note('err form-note', form.parentNode.id + '-allapot', ['Az űrlap még nem küld üzenetet. Addig e-mailben és telefonon vagyunk elérhetők: ',
      link('mailto:info@clunossys.hu', 'info@clunossys.hu'), ', ', link('tel:+36300993897', '+36 30 099 3897'), '.']);
    n.setAttribute('role', 'status');
    var foot = form.querySelector('.form-foot');
    foot.parentNode.insertBefore(n, foot.nextSibling);
  });
  document.addEventListener('input', function (e) {
    var t = e.target;
    if (t && t.getAttribute && t.getAttribute('data-err')) { clearErr(t); }
  });
})();
