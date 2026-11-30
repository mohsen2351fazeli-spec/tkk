/* Animated atlas of the Three Kingdoms, 184–280.
   Territory is painted on a raster: when a province changes hands the new
   colour soaks in from the border where the invader stands, like ink in paper,
   instead of the whole province flipping at once. */
(() => {
  "use strict";
  const D = window.TKMAP;
  if (!D) return;

  const $ = (s, r = document) => r.querySelector(s);
  const el = {
    vp: $("#viewport"), world: $("#world"), own: $("#own"), hi: $("#hi"), ov: $("#overlay"),
    clockY: $("#clock-year"), clockE: $("#clock-era"), tip: $("#tip"),
    zin: $("#zin"), zout: $("#zout"), zfit: $("#zfit"),
    play: $("#play"), next: $("#next"), prev: $("#prev"), range: $("#year"), ticks: $("#ticks"),
    home: $("#p-home"), detail: $("#p-detail"), back: $("#back"), dbody: $("#detail"),
    eraT: $("#era-t"), eraD: $("#era-d"), legend: $("#legend"), yev: $("#year-events"),
    yempty: $("#year-empty"), rsel: $("#region-select"), panel: $("#panel"), atlas: $("#atlas"),
  };
  if (!el.vp || !el.own || !el.world) return;

  /* ------------------------------------------------------------ data */
  const W = D.w, H = D.h, SC = D.S, RW = D.rw, RH = D.rh, N = RW * RH;
  const Y0 = D.y0, Y1 = D.y1, NY = Y1 - Y0 + 1;
  const CELLS = D.cells, NC = CELLS.length, FAC = D.factions, NF = FAC.length, EVS = D.events;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const fa = (n) => String(n).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[d]);
  const mqRM = window.matchMedia("(prefers-reduced-motion: reduce)");
  const mqNarrow = window.matchMedia("(max-width: 960px)");
  let RM = mqRM.matches;
  mqRM.addEventListener && mqRM.addEventListener("change", (m) => (RM = m.matches));

  const nameOf = (f, y) => {
    let n = FAC[f].n[0][1];
    for (const [yy, t] of FAC[f].n) if (yy <= y) n = t;
    return n;
  };

  // owner of every region in every year, and each power's share of the mapped land
  const owners = [];
  const shares = [];
  for (let y = Y0; y <= Y1; y++) {
    const a = new Uint8Array(NC);
    const sh = new Float32Array(NF);
    CELLS.forEach((c, i) => {
      let f = c.h[0][1];
      for (const [yy, fi] of c.h) { if (yy <= y) f = fi; else break; }
      a[i] = f;
      sh[f] += c.a / D.total;
    });
    owners.push(a);
    shares.push(sh);
  }
  const evById = {};
  EVS.forEach((e) => (evById[e.id] = e));
  const majorYear = new Set(EVS.filter((e) => e.m).map((e) => e.y));
  const evCount = new Uint8Array(NY);
  EVS.forEach((e) => evCount[e.y - Y0]++);
  const changedCount = new Uint16Array(NY);
  for (let i = 1; i < NY; i++) for (let c = 0; c < NC; c++) if (owners[i][c] !== owners[i - 1][c]) changedCount[i]++;
  const eraIndex = (y) => D.eras.findIndex((e) => y >= e.a && y <= e.b);

  /* ------------------------------------------------------------ state */
  let year = Y0;               // logical year shown by clock, panel, markers
  let shownYi = 0;             // what the raster currently shows (index)
  let selCell = -1, hoverCell = -1, selEvent = null, spotFac = -1;
  let playing = false, speed = 1, nextAt = 0;
  let labelsReady = false;
  let pendingYear = null;

  /* ------------------------------------------------------------ view (zoom / pan) */
  let Vw = 1000, Vh = 924, s0 = 1, ls = 1;
  const view = { k: 1, cx: W / 2, cy: H / 2 };
  const KMAX = 7;
  const Sw = () => s0 * view.k;

  function clampView(v) {
    const S = s0 * v.k, hw = Vw / (2 * S), hh = Vh / (2 * S);
    v.cx = hw * 2 >= W ? W / 2 : clamp(v.cx, hw, W - hw);
    v.cy = hh * 2 >= H ? H / 2 : clamp(v.cy, hh, H - hh);
  }
  let labelsDirty = true, lastK = -1;
  function apply() {
    const S = Sw();
    const tx = Vw / 2 - view.cx * S, ty = Vh / 2 - view.cy * S;
    el.world.style.transform = `translate(${tx.toFixed(2)}px,${ty.toFixed(2)}px) scale(${S.toFixed(5)})`;
    el.world.style.setProperty("--iz", (1 / S).toFixed(5));
    el.world.style.setProperty("--lz", (ls / S).toFixed(5));
    el.world.style.setProperty("--is", (1 / Math.pow(S, 0.6)).toFixed(5));
    el.world.classList.toggle("z2", view.k >= 1.9);
    el.vp.classList.toggle("is-zoomed", view.k > 1.03);
    if (view.k !== lastK) { lastK = view.k; labelsDirty = true; kick(); }
  }
  function measure() {
    const r = el.vp.getBoundingClientRect();
    Vw = r.width || 1000; Vh = r.height || 924; s0 = Vw / W; ls = clamp(Vw / 860, 0.62, 1.12);
    clampView(view); apply();
  }
  function toWorld(cx, cy) {
    const r = el.vp.getBoundingClientRect(), S = Sw();
    return [(cx - r.left - (Vw / 2 - view.cx * S)) / S, (cy - r.top - (Vh / 2 - view.cy * S)) / S];
  }
  function zoomAt(k, cx, cy) {
    k = clamp(k, 1, KMAX);
    const r = el.vp.getBoundingClientRect();
    const sx = cx - r.left, sy = cy - r.top;
    const [wx, wy] = toWorld(cx, cy);
    view.k = k;
    const S = s0 * k;
    view.cx = wx - (sx - Vw / 2) / S;
    view.cy = wy - (sy - Vh / 2) / S;
    clampView(view); apply();
  }
  let movingTimer = 0;
  function moving() {
    el.world.classList.add("is-moving");
    clearTimeout(movingTimer);
    movingTimer = setTimeout(() => el.world.classList.remove("is-moving"), 180);
  }
  let flight = null;
  function flyTo(cx, cy, k, ms = 700) {
    k = clamp(k, 1, KMAX);
    const to = { k, cx, cy };
    clampViewTo(to);
    if (RM) { Object.assign(view, to); apply(); return; }
    flight = { t0: performance.now(), ms, from: { ...view }, to };
    el.world.classList.add("is-moving");
    kick();
  }
  function clampViewTo(v) { clampView(v); }

  /* ------------------------------------------------------------ pixel painting */
  let labels = null, disp = null, ce = null, img = null, buf = null, ctx = null, hctx = null;
  let cellOff = null, cellPix = null, bbox = null;
  const FR = new Float32Array(256), FG = new Float32Array(256), FB = new Float32Array(256), FAl = new Float32Array(256);
  const HT = new Uint8Array(256);
  FAC.forEach((f, i) => {
    const n = parseInt(f.c.slice(1), 16);
    FR[i] = (n >> 16) & 255; FG[i] = (n >> 8) & 255; FB[i] = n & 255;
    FAl[i] = f.h ? 120 : 176;
    HT[i] = f.h ? 1 : 0;
  });

  function paint(p, x, y, o0, o1, s, wet) {
    let r, g, b, a;
    if (s >= 1) { r = FR[o1]; g = FG[o1]; b = FB[o1]; a = FAl[o1]; }
    else if (s <= 0) { r = FR[o0]; g = FG[o0]; b = FB[o0]; a = FAl[o0]; }
    else {
      r = FR[o0] + (FR[o1] - FR[o0]) * s; g = FG[o0] + (FG[o1] - FG[o0]) * s;
      b = FB[o0] + (FB[o1] - FB[o0]) * s; a = FAl[o0] + (FAl[o1] - FAl[o0]) * s;
    }
    const od = disp[p];
    if (od === 255 || a === 0) { buf[p] = 0; return; }
    if (HT[od] && (x + y) % 7 === 0) { r *= 0.74; g *= 0.74; b *= 0.74; a = a + 60; }
    if (wet > 0) { const k = 1 - 0.17 * wet; r *= k; g *= k; b *= k; a += 26 * wet; }
    const l = x > 0 ? disp[p - 1] : 255, rr = x < RW - 1 ? disp[p + 1] : 255;
    const u = y > 0 ? disp[p - RW] : 255, d = y < RH - 1 ? disp[p + RW] : 255;
    if ((l < 250 && l !== od) || (rr < 250 && rr !== od) || (u < 250 && u !== od) || (d < 250 && d !== od)) {
      r *= 0.56; g *= 0.52; b *= 0.5; a = a + 78;
    } else if (ce[p]) { r *= 0.92; g *= 0.92; b *= 0.92; }
    if (a > 255) a = 255;
    buf[p] = ((a << 24) | ((b | 0) << 16) | ((g | 0) << 8) | (r | 0)) >>> 0;
  }
  const paintStatic = (p) => { const o = disp[p]; paint(p, p % RW, (p / RW) | 0, o, o, 1, 0); };

  function renderAll(yi) {
    const A = owners[yi];
    for (let p = 0; p < N; p++) { const c = labels[p]; disp[p] = c < NC ? A[c] : 255; }
    buf.fill(0);
    for (let y = 0, p = 0; y < RH; y++) for (let x = 0; x < RW; x++, p++) { const o = disp[p]; if (o !== 255) paint(p, x, y, o, o, 1, 0); }
    ctx.putImageData(img, 0, 0);
    shownYi = yi;
  }

  function showYearInstant(yi) {
    cancelWaiting();
    if (trans) finishTransition();
    if (yi === shownYi) return;
    const A = owners[shownYi], B = owners[yi];
    const ch = [];
    for (let c = 0; c < NC; c++) if (A[c] !== B[c]) ch.push(c);
    if (ch.length > NC * 0.35) { renderAll(yi); return; }
    let x0 = RW, y0 = RH, x1 = 0, y1 = 0;
    for (const c of ch) for (let k = cellOff[c]; k < cellOff[c + 1]; k++) disp[cellPix[k]] = B[c];
    for (const c of ch) {
      if (bbox[c * 4] < x0) x0 = bbox[c * 4]; if (bbox[c * 4 + 1] < y0) y0 = bbox[c * 4 + 1];
      if (bbox[c * 4 + 2] > x1) x1 = bbox[c * 4 + 2]; if (bbox[c * 4 + 3] > y1) y1 = bbox[c * 4 + 3];
      for (let k = cellOff[c]; k < cellOff[c + 1]; k++) {
        const p = cellPix[k]; paintStatic(p);
        const x = p % RW;
        if (x > 0 && labels[p - 1] !== c && labels[p - 1] < NC) paintStatic(p - 1);
        if (x < RW - 1 && labels[p + 1] !== c && labels[p + 1] < NC) paintStatic(p + 1);
        if (p >= RW && labels[p - RW] !== c && labels[p - RW] < NC) paintStatic(p - RW);
        if (p < N - RW && labels[p + RW] !== c && labels[p + RW] < NC) paintStatic(p + RW);
      }
    }
    x0 = Math.max(0, x0 - 2); y0 = Math.max(0, y0 - 2); x1 = Math.min(RW - 1, x1 + 2); y1 = Math.min(RH - 1, y1 + 2);
    ctx.putImageData(img, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
    shownYi = yi;
  }

  /* ------------------------------------------------------------ ink transition
     The expensive part (working out, for every changing pixel, when the new colour reaches it)
     lives in engineFactory. It runs in a worker so that playback never stutters, and the same
     function runs on the main thread if workers are not available. It must stay self-contained. */
  function engineFactory(init) {
    "use strict";
    const { RW, RH, NC, NF, SC, labels, owners, cells, routes, evPts, Y0 } = init;
    const N = RW * RH;
    const F = 2, CW = Math.ceil(RW / F), CH = Math.ceil(RH / F), CN = CW * CH, NB = 512;

    const cellOff = new Int32Array(NC + 1);
    for (let p = 0; p < N; p++) { const c = labels[p]; if (c < NC) cellOff[c + 1]++; }
    for (let c = 0; c < NC; c++) cellOff[c + 1] += cellOff[c];
    const cellPix = new Int32Array(cellOff[NC]);
    { const cur = cellOff.slice(); for (let p = 0; p < N; p++) { const c = labels[p]; if (c < NC) cellPix[cur[c]++] = p; } }
    const mark = new Uint8Array(N), hdl = new Float32Array(N);

    function noiseTable(w, h, cell, seed) {
      const gw = Math.ceil(w / cell) + 2, gh = Math.ceil(h / cell) + 2, g = new Float32Array(gw * gh);
      let s = seed >>> 0;
      for (let i = 0; i < g.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; g[i] = s / 4294967296; }
      return { gw, g, cell };
    }
    function noiseAt(t, x, y) {
      const u = x / t.cell, v = y / t.cell, i = u | 0, j = v | 0;
      let fu = u - i, fv = v - j;
      fu = fu * fu * (3 - 2 * fu); fv = fv * fv * (3 - 2 * fv);
      const o = j * t.gw + i, g = t.g;
      const a = g[o], b = g[o + 1], c = g[o + t.gw], d = g[o + t.gw + 1];
      return (a + (b - a) * fu) * (1 - fv) + (c + (d - c) * fu) * fv;
    }
    const nzC1 = noiseTable(CW, CH, 9, 11), nzC2 = noiseTable(CW, CH, 21, 29);
    const cnz = new Float32Array(CN);
    for (let y = 0, i = 0; y < CH; y++) for (let x = 0; x < CW; x++, i++) { const v = 0.62 * noiseAt(nzC1, x, y) + 0.38 * noiseAt(nzC2, x, y); cnz[i] = v < 0 ? 0 : v > 1 ? 1 : v; }
    const nzF1 = noiseTable(RW, RH, 7, 41), nzF2 = noiseTable(RW, RH, 17, 53);

    function Heap(cap) { this.k = new Float32Array(cap); this.v = new Int32Array(cap); this.n = 0; this.key = 0; }
    Heap.prototype.push = function (key, val) {
      if (this.n === this.k.length) {
        const nk = new Float32Array(this.n * 2), nv = new Int32Array(this.n * 2);
        nk.set(this.k); nv.set(this.v); this.k = nk; this.v = nv;
      }
      const k = this.k, v = this.v;
      let i = this.n++;
      while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
      k[i] = key; v[i] = val;
    };
    Heap.prototype.pop = function () {
      const k = this.k, v = this.v, top = v[0];
      this.key = k[0];
      const n = --this.n;
      if (n > 0) {
        const key = k[n], val = v[n];
        let i = 0;
        for (;;) {
          let c = 2 * i + 1;
          if (c >= n) break;
          if (c + 1 < n && k[c + 1] < k[c]) c++;
          if (k[c] >= key) break;
          k[i] = k[c]; v[i] = v[c]; i = c;
        }
        k[i] = key; v[i] = val;
      }
      return top;
    };

    function build(a, b) {
      const A = owners[a], B = owners[b];
      const changed = new Uint8Array(NC);
      let nch = 0;
      for (let c = 0; c < NC; c++) if (A[c] !== B[c]) { changed[c] = 1; nch++; }
      if (!nch) return null;
      const forward = b > a;

      // coarse grid: a node exists wherever a 2x2 block holds a changing pixel
      const nodeCell = new Uint8Array(CN).fill(255);
      let sCount = 0;
      for (let c = 0; c < NC; c++) {
        if (!changed[c]) continue;
        for (let k = cellOff[c]; k < cellOff[c + 1]; k++) {
          const p = cellPix[k], x = p % RW, y = (p - x) / RW;
          const n = (y >> 1) * CW + (x >> 1);
          if (nodeCell[n] === 255) nodeCell[n] = c;
          sCount++;
        }
      }
      let mcount = 0;
      for (let n = 0; n < CN; n++) if (nodeCell[n] !== 255) mcount++;
      const mask = new Int32Array(mcount);
      for (let n = 0, i = 0; n < CN; n++) if (nodeCell[n] !== 255) mask[i++] = n;

      // components of equal new owner
      const comp = new Int32Array(CN).fill(-1);
      const stack = new Int32Array(mcount + 1);
      const comps = [];
      for (let mi = 0; mi < mcount; mi++) {
        const n = mask[mi];
        if (comp[n] >= 0) continue;
        const nb = B[nodeCell[n]], id = comps.length;
        const cp = { nb, count: 0, sx: 0, sy: 0, seeds: [], maxd: 0, lx: 0, ly: 0, cx: 0, cy: 0, nodes: [] };
        comps.push(cp);
        let sp = 0; stack[sp++] = n; comp[n] = id;
        while (sp) {
          const m = stack[--sp], mx = m % CW, my = (m - mx) / CW;
          cp.count++; cp.sx += mx; cp.sy += my; cp.nodes.push(m);
          let q;
          if (mx > 0) { q = m - 1; if (comp[q] < 0 && nodeCell[q] !== 255 && B[nodeCell[q]] === nb) { comp[q] = id; stack[sp++] = q; } }
          if (mx < CW - 1) { q = m + 1; if (comp[q] < 0 && nodeCell[q] !== 255 && B[nodeCell[q]] === nb) { comp[q] = id; stack[sp++] = q; } }
          if (my > 0) { q = m - CW; if (comp[q] < 0 && nodeCell[q] !== 255 && B[nodeCell[q]] === nb) { comp[q] = id; stack[sp++] = q; } }
          if (my < CH - 1) { q = m + CW; if (comp[q] < 0 && nodeCell[q] !== 255 && B[nodeCell[q]] === nb) { comp[q] = id; stack[sp++] = q; } }
        }
      }
      // heartland of every power (regions it holds in both years), in coarse units
      const hx = new Float64Array(NF), hy = new Float64Array(NF), hw = new Float64Array(NF);
      for (let c = 0; c < NC; c++) if (A[c] === B[c]) { const f = A[c]; hx[f] += cells[c * 3] * cells[c * 3 + 2]; hy[f] += cells[c * 3 + 1] * cells[c * 3 + 2]; hw[f] += cells[c * 3 + 2]; }
      const k2 = SC / F;
      for (const cp of comps) {
        const cx = cp.sx / cp.count, cy = cp.sy / cp.count;
        cp.cx = cx; cp.cy = cy;
        let lx = cx, ly = cy, found = false, best = 1e18;
        if (forward) {
          for (const r of routes) {
            if (r.y !== Y0 + b || r.f !== cp.nb) continue;
            const px = r.x * k2, py = r.yy * k2, d = (px - cx) * (px - cx) + (py - cy) * (py - cy);
            if (d < best) { best = d; lx = px; ly = py; found = true; }
          }
        }
        if (!found && hw[cp.nb] > 0) { lx = (hx[cp.nb] / hw[cp.nb]) * k2; ly = (hy[cp.nb] / hw[cp.nb]) * k2; found = true; }
        cp.lx = lx; cp.ly = ly;
      }

      // seeds: nodes touching territory the new owner already held
      const dist = new Float32Array(CN).fill(Infinity);
      const heap = new Heap(1 << 15);
      const touches = (q, nb) => {
        if (nodeCell[q] !== 255) return false;
        const qx = q % CW, qy = (q - qx) / CW;
        const c2 = labels[Math.min(RH - 1, qy * F) * RW + Math.min(RW - 1, qx * F)];
        return c2 < NC && A[c2] === nb && B[c2] === nb;
      };
      for (let mi = 0; mi < mcount; mi++) {
        const n = mask[mi], cp = comps[comp[n]], nb = cp.nb, mx = n % CW, my = (n - mx) / CW;
        if ((mx > 0 && touches(n - 1, nb)) || (mx < CW - 1 && touches(n + 1, nb)) || (my > 0 && touches(n - CW, nb)) || (my < CH - 1 && touches(n + CW, nb))) cp.seeds.push(n);
      }
      for (let id = 0; id < comps.length; id++) {
        const cp = comps[id];
        let init0;
        if (!cp.seeds.length) {
          // no border with the new owner: the change starts at the event's place if there is one, else from the middle
          let best = -1, bd = 1e18;
          if (forward) {
            for (const e of evPts) {
              if (e.y !== Y0 + b) continue;
              const ex = e.x * k2, ey = e.yy * k2;
              for (const n of cp.nodes) {
                const mx = n % CW, my = (n - mx) / CW, d = (mx - ex) * (mx - ex) + (my - ey) * (my - ey);
                if (d < bd && d < 45 * 45) { bd = d; best = n; }
              }
            }
          }
          if (best < 0) {
            bd = 1e18;
            for (const n of cp.nodes) {
              const mx = n % CW, my = (n - mx) / CW;
              const d = hw[cp.nb] > 0 ? (mx - cp.lx) * (mx - cp.lx) + (my - cp.ly) * (my - cp.ly) : (mx - cp.cx) * (mx - cp.cx) + (my - cp.cy) * (my - cp.cy);
              if (d < bd) { bd = d; best = n; }
            }
          }
          cp.seeds.push(best);
          init0 = [0];
        } else {
          let mn = 1e18;
          const raw = cp.seeds.map((n) => {
            const mx = n % CW, my = (n - mx) / CW, d = 0.55 * Math.hypot(mx - cp.lx, my - cp.ly);
            if (d < mn) mn = d;
            return d;
          });
          init0 = raw.map((d) => d - mn);
        }
        cp.seeds.forEach((n, i) => { dist[n] = init0[i]; heap.push(init0[i], n); });
      }
      // Dijkstra over the coarse nodes, with a noisy cost so that the front has fingers and bays
      const DX = [-1, 1, 0, 0, -1, 1, -1, 1], DY = [0, 0, -1, 1, -1, -1, 1, 1], DC = [1, 1, 1, 1, 1.414, 1.414, 1.414, 1.414];
      while (heap.n) {
        const n = heap.pop(), d0 = heap.key;
        if (d0 > dist[n]) continue;
        const mx = n % CW, my = (n - mx) / CW, id = comp[n];
        for (let i = 0; i < 8; i++) {
          const qx = mx + DX[i], qy = my + DY[i];
          if (qx < 0 || qy < 0 || qx >= CW || qy >= CH) continue;
          const q = qy * CW + qx;
          if (comp[q] !== id) continue;
          const nd = d0 + DC[i] * (0.45 + 1.1 * cnz[q]);
          if (nd < dist[q]) { dist[q] = nd; heap.push(nd, q); }
        }
      }
      let gmax = 1e-6;
      for (let mi = 0; mi < mcount; mi++) { const n = mask[mi], cp = comps[comp[n]]; if (dist[n] < Infinity && dist[n] > cp.maxd) cp.maxd = dist[n]; }
      for (const cp of comps) if (cp.maxd > gmax) gmax = cp.maxd;
      const gscale = comps.map((cp) => 0.3 + 0.7 * Math.min(1, Math.sqrt(cp.maxd / gmax)));
      const nodeDl = new Float32Array(CN);
      for (let mi = 0; mi < mcount; mi++) {
        const n = mask[mi], id = comp[n], cp = comps[id];
        nodeDl[n] = cp.maxd > 0 && dist[n] < Infinity ? (dist[n] / cp.maxd) * gscale[id] : 0;
      }

      // fine delays for every changing pixel (bilinear over the coarse field + small jitter)
      const sPix = new Int32Array(sCount), sDl = new Float32Array(sCount), sO0 = new Uint8Array(sCount), sO1 = new Uint8Array(sCount);
      let si = 0;
      for (let c = 0; c < NC; c++) {
        if (!changed[c]) continue;
        const o0 = A[c], o1 = B[c];
        for (let k = cellOff[c]; k < cellOff[c + 1]; k++) {
          const p = cellPix[k], x = p % RW, y = (p - x) / RW;
          const n = (y >> 1) * CW + (x >> 1), id = comp[n];
          const u = (x + 0.5) / F - 0.5, v = (y + 0.5) / F - 0.5;
          const i0 = Math.floor(u), j0 = Math.floor(v), fu = u - i0, fv = v - j0;
          let sw = 0, sv = 0;
          for (let dj = 0; dj < 2; dj++) for (let di = 0; di < 2; di++) {
            const ii = i0 + di, jj = j0 + dj;
            if (ii < 0 || jj < 0 || ii >= CW || jj >= CH) continue;
            const q = jj * CW + ii;
            if (comp[q] !== id) continue;
            const w = (di ? fu : 1 - fu) * (dj ? fv : 1 - fv);
            sw += w; sv += w * nodeDl[q];
          }
          let dl = sw > 0 ? sv / sw : nodeDl[n];
          dl += (noiseAt(nzF1, x, y) - 0.5) * 0.05 + (noiseAt(nzF2, x, y) - 0.5) * 0.022;
          sPix[si] = p; sDl[si] = dl < 0 ? 0 : dl > 1 ? 1 : dl; sO0[si] = o0; sO1[si] = o1; si++;
        }
      }
      // halo: neighbours that keep their owner but whose border line moves
      for (let i = 0; i < sCount; i++) mark[sPix[i]] = 1;
      const halo = [];
      const addHalo = (q, dl) => {
        const c = labels[q];
        if (c >= NC || changed[c]) return;
        if (mark[q] === 0) { mark[q] = 2; halo.push(q); hdl[q] = dl; } else if (mark[q] === 2 && dl < hdl[q]) hdl[q] = dl;
      };
      for (let i = 0; i < sCount; i++) {
        const p = sPix[i], x = p % RW, dl = sDl[i];
        if (x > 0) addHalo(p - 1, dl);
        if (x < RW - 1) addHalo(p + 1, dl);
        if (p >= RW) addHalo(p - RW, dl);
        if (p < N - RW) addHalo(p + RW, dl);
      }
      const M = sCount + halo.length;
      const bucket = new Uint16Array(M), cnt = new Int32Array(NB + 1);
      const pix0 = new Int32Array(M), dl0 = new Float32Array(M), a0 = new Uint8Array(M), b0 = new Uint8Array(M), s0f = new Uint8Array(M);
      for (let i = 0; i < sCount; i++) { pix0[i] = sPix[i]; dl0[i] = sDl[i]; a0[i] = sO0[i]; b0[i] = sO1[i]; s0f[i] = 1; }
      for (let j = 0; j < halo.length; j++) {
        const q = halo[j], i = sCount + j;
        pix0[i] = q; dl0[i] = hdl[q]; a0[i] = b0[i] = A[labels[q]]; s0f[i] = 0;
      }
      for (let i = 0; i < M; i++) { let bk = (dl0[i] * NB) | 0; if (bk >= NB) bk = NB - 1; bucket[i] = bk; cnt[bk + 1]++; }
      for (let i = 0; i < NB; i++) cnt[i + 1] += cnt[i];
      const bstart = cnt.slice();
      const pix = new Int32Array(M), dl = new Float32Array(M), o0 = new Uint8Array(M), o1 = new Uint8Array(M), inS = new Uint8Array(M);
      for (let i = 0; i < M; i++) {
        const j = cnt[bucket[i]]++;
        pix[j] = pix0[i]; dl[j] = dl0[i]; o0[j] = a0[i]; o1[j] = b0[i]; inS[j] = s0f[i];
      }
      for (let i = 0; i < sCount; i++) mark[sPix[i]] = 0;
      for (const q of halo) mark[q] = 0;
      return { pix, dl, o0, o1, inS, bstart, M, pl: 0 };
    }
    return { build };
  }

  const BW = 0.14;
  let trans = null, waiting = null, worker = null, engine = null, engineInit = null;
  const tcache = new Map(), pendingT = new Map();
  function storeTransition(key, t) {
    tcache.set(key, t);
    if (tcache.size > 8) tcache.delete(tcache.keys().next().value);
    const cbs = pendingT.get(key) || [];
    pendingT.delete(key);
    cbs.forEach((f) => f(t));
  }
  function wantTransition(a, b, cb) {
    const key = a + ">" + b;
    if (tcache.has(key)) { if (cb) cb(tcache.get(key)); return; }
    const p = pendingT.get(key);
    if (p) { if (cb) p.push(cb); return; }
    pendingT.set(key, cb ? [cb] : []);
    if (worker) worker.postMessage({ type: "build", a, b });
    else setTimeout(() => { if (!engine) engine = engineFactory(engineInit); storeTransition(key, engine.build(a, b)); }, 0);
  }
  function setupEngine(L) {
    engineInit = {
      RW, RH, NC, NF, SC, Y0, labels: L, owners,
      cells: Float32Array.from(CELLS.flatMap((c) => [c.ax, c.ay, c.a])),
      routes: EVS.flatMap((e) => e.ro.map((r) => { const m = /^M([\d.]+) ([\d.]+)/.exec(r.d); return m ? { y: e.y, f: r.f, x: +m[1], yy: +m[2] } : null; }).filter(Boolean)),
      evPts: EVS.map((e) => ({ y: e.y, x: e.x, yy: e.yy })),
    };
    try {
      const src = "const factory=" + engineFactory.toString() + ";let eng=null;onmessage=function(e){var m=e.data;if(m.type==='init'){eng=factory(m.init);postMessage({type:'ready'});return}var t=eng.build(m.a,m.b);if(!t){postMessage({type:'built',a:m.a,b:m.b,t:null});return}postMessage({type:'built',a:m.a,b:m.b,t:t},[t.pix.buffer,t.dl.buffer,t.o0.buffer,t.o1.buffer,t.inS.buffer,t.bstart.buffer])};";
      const url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
      worker = new Worker(url);
      worker.onmessage = (e) => { const m = e.data; if (m.type === "built") storeTransition(m.a + ">" + m.b, m.t); };
      worker.onerror = () => { const keys = [...pendingT.keys()]; worker = null; keys.forEach((k) => { const [a, b] = k.split(">").map(Number); setTimeout(() => { if (!engine) engine = engineFactory(engineInit); storeTransition(k, engine.build(a, b)); }, 0); }); };
      worker.postMessage({ type: "init", init: { ...engineInit, labels: L.slice() } });
    } catch (_) { worker = null; }
  }
  function prefetch() {
    if (!labelsReady) return;
    const yi = year - Y0;
    if (yi + 1 < NY) wantTransition(yi, yi + 1);
    if (yi > 0) wantTransition(yi, yi - 1);
  }

  function stepTransition(t, P) {
    const NB = t.bstart.length - 1;
    let hiB = Math.floor(P * NB) + 1; if (hiB > NB) hiB = NB;
    let loB = Math.floor((P - BW) * NB) - 1; if (loB < 0) loB = 0;
    const i0 = t.bstart[t.pl], i1 = t.bstart[hiB];
    const { pix, dl, o0, o1, inS } = t;
    for (let i = i0; i < i1; i++) {
      if (!inS[i]) continue;
      const s = (P - dl[i]) / BW;
      disp[pix[i]] = s >= 0.5 ? o1[i] : o0[i];
    }
    let x0 = RW, y0 = RH, x1 = 0, y1 = 0;
    for (let i = i0; i < i1; i++) {
      const p = pix[i], x = p % RW, y = (p - x) / RW;
      let s = inS[i] ? (P - dl[i]) / BW : 1;
      s = s < 0 ? 0 : s > 1 ? 1 : s;
      paint(p, x, y, o0[i], o1[i], s, s > 0 && s < 1 ? 4 * s * (1 - s) : 0);
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (loB > t.pl) t.pl = loB;
    if (x1 >= x0) ctx.putImageData(img, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
  }

  function finishTransition(natural) {
    if (!trans) return;
    const { t, b } = trans;
    trans = null;
    t.pl = 0;
    if (!natural) {
      // interrupted: jump to the final picture
      let x0 = RW, y0 = RH, x1 = 0, y1 = 0;
      for (let i = 0; i < t.M; i++) if (t.inS[i]) disp[t.pix[i]] = t.o1[i];
      for (let i = 0; i < t.M; i++) {
        const p = t.pix[i], x = p % RW, y = (p - x) / RW;
        paint(p, x, y, t.o1[i], t.o1[i], 1, 0);
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      if (x1 >= x0) ctx.putImageData(img, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
    }
    shownYi = b;
  }

  function beginTransition(t, a, b, ms) {
    if (!t) { shownYi = b; return; }
    t.pl = 0;
    trans = { t, a, b, t0: performance.now(), ms };
    kick();
  }
  function startTransition(a, b, ms) {
    cancelWaiting();
    if (trans) finishTransition();
    if (shownYi !== a) showYearInstant(a);
    const key = a + ">" + b;
    if (tcache.has(key)) { beginTransition(tcache.get(key), a, b, ms); return; }
    waiting = { key };
    wantTransition(a, b, (t) => { if (waiting && waiting.key === key) { waiting = null; beginTransition(t, a, b, ms); } });
  }
  function cancelWaiting() { waiting = null; }

  /* ------------------------------------------------------------ labels, legend, markers */
  const svgNS = "http://www.w3.org/2000/svg";
  const gFl = document.createElementNS(svgNS, "g");
  gFl.setAttribute("class", "g-fl");
  gFl.setAttribute("aria-hidden", "true");
  const gLabels = $(".g-labels", el.ov);
  if (gLabels) gLabels.parentNode.insertBefore(gFl, gLabels);
  const flEls = FAC.map(() => {
    const t = document.createElementNS(svgNS, "text");
    t.setAttribute("class", "fl");
    gFl.appendChild(t);
    return t;
  });
  const rlEls = Array.from(el.ov.querySelectorAll(".rl"));
  const medoidCache = new Map();
  function medoid(yi, f) {
    const key = yi * 64 + f;
    if (medoidCache.has(key)) return medoidCache.get(key);
    const A = owners[yi], idx = [];
    for (let c = 0; c < NC; c++) if (A[c] === f) idx.push(c);
    let best = -1;
    if (idx.length === 1) best = idx[0];
    else if (idx.length) {
      let bs = Infinity;
      for (const i of idx) {
        let s = 0;
        for (const j of idx) { const dx = CELLS[i].ax - CELLS[j].ax, dy = CELLS[i].ay - CELLS[j].ay; s += CELLS[j].a * (dx * dx + dy * dy); }
        if (s < bs) { bs = s; best = i; }
      }
    }
    medoidCache.set(key, best);
    return best;
  }
  const overlaps = (r, list) => list.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]);
  const cityList = Array.from(el.ov.querySelectorAll(".city")).map((g) => {
    const m = /translate\(([\d.]+) ([\d.]+)\)/.exec(g.getAttribute("transform") || "");
    return m ? { x: +m[1], y: +m[2], n: g.textContent.length, c2: g.classList.contains("c2") } : null;
  }).filter(Boolean);
  const areaOrder = CELLS.map((c, i) => i).sort((p, q) => CELLS[q].a - CELLS[p].a);

  function layoutLabels() {
    labelsDirty = false;
    const S = Sw(), k = view.k, yi = year - Y0, sh = shares[yi];
    const placed = [];
    const facFade = clamp((2.8 - k) / 0.7, 0, 1);
    gFl.style.opacity = facFade.toFixed(2);
    const minShare = k < 1.4 ? 0.04 : k < 2.2 ? 0.022 : 0.008;
    const order = FAC.map((f, i) => i).filter((i) => sh[i] > 0).sort((p, q) => sh[q] - sh[p]);
    flEls.forEach((t) => t.classList.remove("is-on"));
    if (facFade > 0.02) {
      for (const f of order) {
        if (sh[f] < minShare || FAC[f].h) continue;
        const c = medoid(yi, f);
        if (c < 0) continue;
        const name = nameOf(f, year), fs = (13 + 30 * Math.sqrt(sh[f])) * ls;
        const w = name.length * fs * 0.6 + 10, h = fs * 1.5;
        const cx = CELLS[c].ax * S, cy = CELLS[c].ay * S;
        const r = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
        const t = flEls[f];
        if (overlaps(r, placed)) continue;
        placed.push(r);
        if (t.textContent !== name) t.textContent = name;
        t.style.setProperty("--fs", fs.toFixed(1));
        t.style.transform = `translate(${CELLS[c].ax}px,${CELLS[c].ay}px)`;
        t.classList.add("is-on");
      }
    }
    // region names appear as the map is zoomed in; city names keep their place
    for (const c of cityList) {
      if (c.c2 && k < 1.9) continue;
      const cx = c.x * S, cy = c.y * S, w = (c.n * 6.4 + 6) * ls;
      placed.push([cx + 7 - w, cy - 8, cx + 8, cy + 8]);
    }
    const rl = new Set();
    if (k >= 1.25) {
      for (const i of areaOrder) {
        const c = CELLS[i];
        if (c.r * S < 9 * ls) continue;
        const w = (CELLS[i].fa.length * 6.4 + 10) * ls, h = 16 * ls;
        const cx = c.ax * S, cy = c.ay * S;
        const r = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
        if (overlaps(r, placed)) continue;
        placed.push(r); rl.add(i);
      }
    }
    rlEls.forEach((t, i) => { t.classList.toggle("is-on", rl.has(i)); t.classList.toggle("is-sel", i === selCell); });
  }

  /* legend */
  const legRows = FAC.map((f, i) => {
    const li = document.createElement("li"), b = document.createElement("button");
    b.type = "button"; b.className = "lg";
    const sw = document.createElement("i"); sw.style.setProperty("--c", f.c); if (f.h) sw.className = "is-hatch";
    const nm = document.createElement("span"), pc = document.createElement("em"), bar = document.createElement("b");
    bar.style.setProperty("--c", f.c); if (f.h) bar.className = "is-hatch";
    b.append(sw, nm, pc, bar); li.appendChild(b); li.hidden = true;
    b.addEventListener("pointerenter", () => setSpot(i));
    b.addEventListener("pointerleave", () => setSpot(-1));
    b.addEventListener("focus", () => setSpot(i));
    b.addEventListener("blur", () => setSpot(-1));
    b.addEventListener("click", () => showFaction(i));
    if (el.legend) el.legend.appendChild(li);
    return { li, nm, pc, bar };
  });
  const pctText = (v) => (v < 0.01 ? "کمتر از ۱٪" : fa(Math.round(v * 100)) + "٪");
  function updateLegend() {
    const sh = shares[year - Y0];
    let max = 0;
    for (let f = 0; f < NF; f++) if (sh[f] > max) max = sh[f];
    FAC.map((f, i) => i).sort((p, q) => sh[q] - sh[p]).forEach((f, rank) => {
      const r = legRows[f], v = sh[f];
      r.li.hidden = v <= 0.00001;
      r.li.style.order = rank;
      r.nm.textContent = nameOf(f, year);
      r.pc.textContent = pctText(v);
      r.bar.style.setProperty("--p", (max ? v / max : 0).toFixed(3));
    });
  }

  /* markers and routes */
  const evEls = {}, routeEls = {};
  el.ov.querySelectorAll(".ev").forEach((g) => (evEls[g.dataset.e] = g));
  el.ov.querySelectorAll(".route").forEach((g) => (routeEls[g.dataset.e] = g));
  function updateMarkers(animate) {
    for (const e of EVS) {
      const g = evEls[e.id];
      if (!g) continue;
      const now = e.y === year, past = e.y === year - 1 && !now, sel = e.id === selEvent;
      g.classList.toggle("is-now", now);
      g.classList.toggle("is-past", past);
      g.classList.toggle("is-selected", sel);
      g.classList.toggle("is-pulse", now && animate);
      g.setAttribute("tabindex", now || sel ? "0" : "-1");
      const r = routeEls[e.id];
      if (r) {
        const show = now || sel;
        r.classList.toggle("on", show);
        r.classList.toggle("done", show && !animate);
      }
    }
  }

  /* ------------------------------------------------------------ highlights (hover, selection, legend spotlight) */
  const maskCache = new Map();
  function cellMask(c, kind) {
    const key = c * 4 + kind;
    let m = maskCache.get(key);
    if (m) return m;
    const x0 = bbox[c * 4], y0 = bbox[c * 4 + 1], x1 = bbox[c * 4 + 2], y1 = bbox[c * 4 + 3];
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    const cx = cv.getContext("2d"), id = cx.createImageData(w, h), u = new Uint32Array(id.data.buffer);
    const edgeA = kind === 2 ? 235 : kind === 1 ? 150 : 0, fillA = kind === 2 ? 64 : kind === 1 ? 40 : 96;
    const edge = ((edgeA << 24) | (28 << 16) | (26 << 8) | 23) >>> 0, fill = ((fillA << 24) | (236 << 16) | (242 << 8) | 241) >>> 0;
    const at = (x, y) => (x < 0 || y < 0 || x >= RW || y >= RH ? 255 : labels[y * RW + x]);
    for (let k = cellOff[c]; k < cellOff[c + 1]; k++) {
      const p = cellPix[k], x = p % RW, y = (p - x) / RW;
      let e = false;
      if (edgeA) e = at(x - 1, y) !== c || at(x + 1, y) !== c || at(x, y - 1) !== c || at(x, y + 1) !== c || at(x - 2, y) !== c || at(x + 2, y) !== c || at(x, y - 2) !== c || at(x, y + 2) !== c;
      u[(y - y0) * w + (x - x0)] = e ? edge : fill;
    }
    cx.putImageData(id, 0, 0);
    m = { cv, x: x0, y: y0 };
    maskCache.set(key, m);
    return m;
  }
  let hiQueued = false;
  function drawHi() {
    hiQueued = false;
    if (!hctx) return;
    hctx.clearRect(0, 0, RW, RH);
    if (spotFac >= 0) { const A = owners[year - Y0]; for (let c = 0; c < NC; c++) if (A[c] === spotFac) { const m = cellMask(c, 0); hctx.drawImage(m.cv, m.x, m.y); } }
    if (hoverCell >= 0 && hoverCell !== selCell) { const m = cellMask(hoverCell, 1); hctx.drawImage(m.cv, m.x, m.y); }
    if (selCell >= 0) { const m = cellMask(selCell, 2); hctx.drawImage(m.cv, m.x, m.y); }
  }
  function queueHi() { if (!hiQueued) { hiQueued = true; requestAnimationFrame(drawHi); } }
  function setSpot(f) { if (spotFac !== f) { spotFac = f; queueHi(); } }

  /* ------------------------------------------------------------ panel */
  const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  function showHome() {
    selCell = -1; selEvent = null; selFac = -1;
    el.detail.hidden = true; el.home.hidden = false;
    updateMarkers(false); queueHi(); labelsDirty = true; kick(); updateHash();
  }
  let selFac = -1;
  function openDetail(node) {
    el.dbody.replaceChildren(node);
    el.home.hidden = true; el.detail.hidden = false;
    el.detail.scrollTop = 0;
    if (mqNarrow.matches) el.panel.scrollIntoView({ behavior: RM ? "auto" : "smooth", block: "nearest" });
  }
  function eventButton(e, withYear) {
    const b = mk("button", "ye" + (e.m ? " is-major" : ""));
    b.type = "button"; b.dataset.e = e.id;
    b.append(mk("span", "kd", withYear ? fa(e.y) : e.k === "b" ? "نبرد" : "رویداد"), mk("span", "", e.t));
    return b;
  }
  function renderYearEvents() {
    const list = EVS.filter((e) => e.y === year);
    el.yev.replaceChildren(...list.map((e) => eventButton(e, false)));
    el.yempty.hidden = list.length > 0;
  }
  let eraShown = -1;
  function renderEra() {
    const i = eraIndex(year);
    if (i === eraShown) return;
    eraShown = i;
    const e = D.eras[i];
    el.eraT.textContent = e ? e.t : "";
    el.eraD.textContent = e ? e.d : "";
    el.clockE.textContent = e ? e.t : "";
  }
  const cellEvents = CELLS.map(() => []);
  function ownerSpans(c) {
    const h = CELLS[c].h, out = [];
    h.forEach(([y, f], i) => out.push([y, i + 1 < h.length ? h[i + 1][0] - 1 : Y1, f]));
    return out;
  }
  function ownerAtYear(c, y) { return owners[y - Y0][c]; }

  function showRegion(c, fly) {
    selCell = c; selEvent = null; selFac = -1;
    renderRegion();
    updateMarkers(false); queueHi(); labelsDirty = true; kick(); updateHash();
    if (fly) flyTo(CELLS[c].ax, CELLS[c].ay, Math.max(view.k, 2.3));
  }
  function renderRegion() {
    const c = selCell; if (c < 0) return;
    const C = CELLS[c], zh = D.zhou[C.z] || ["", ""];
    const box = mk("div");
    box.append(mk("h2", "dt-title", C.fa), mk("p", "dt-zh", C.zh), mk("p", "dt-meta", `استان: ${zh[0]}${zh[1] ? " (" + zh[1] + ")" : ""}`));
    const f = ownerAtYear(c, year);
    const ow = mk("p", "dt-owner"); const sw = mk("i"); sw.style.setProperty("--c", FAC[f].c);
    ow.append(sw, mk("span", "", `${fa(year)}: ${nameOf(f, year)}`));
    box.appendChild(ow);
    box.appendChild(mk("h3", "dt-sub", "دست‌به‌دست شدن"));
    for (const [a, b, ff] of ownerSpans(c)) {
      const row = mk("div", "hs" + (year >= a && year <= b ? " is-now" : ""));
      const s = mk("i"); s.style.setProperty("--c", FAC[ff].c);
      row.append(s, mk("span", "", a === b ? fa(a) : `${fa(a)}–${fa(b)}`), mk("span", "", nameOf(ff, a)));
      box.appendChild(row);
    }
    const evs = cellEvents[c];
    if (evs.length) {
      box.appendChild(mk("h3", "dt-sub", "رویدادها در این منطقه"));
      const l = mk("div", "dt-evs");
      for (const i of evs) l.appendChild(eventButton(EVS[i], true));
      box.appendChild(l);
    }
    openDetail(box);
  }
  function showFaction(f) {
    selFac = f; selCell = -1; selEvent = null;
    const A = owners[year - Y0], sh = shares[year - Y0][f];
    const box = mk("div");
    box.append(mk("h2", "dt-title", nameOf(f, year)));
    box.appendChild(mk("p", "dt-meta", `${fa(year)} · ${pctText(sh)} از سرزمین نقشه`));
    box.appendChild(mk("p", "dt-body", FAC[f].d));
    const regs = [];
    for (let c = 0; c < NC; c++) if (A[c] === f) regs.push(c);
    if (regs.length) {
      box.appendChild(mk("h3", "dt-sub", "منطقه‌ها در این سال"));
      const l = mk("div", "dt-evs");
      for (const c of regs) {
        const b = mk("button", "ye"); b.type = "button"; b.dataset.r = c;
        const zh = D.zhou[CELLS[c].z];
        b.append(mk("span", "kd", zh ? zh[0] : ""), mk("span", "", CELLS[c].fa));
        l.appendChild(b);
      }
      box.appendChild(l);
    }
    openDetail(box);
    queueHi(); updateMarkers(false);
  }
  function renderEvent(e) {
    const li = document.getElementById("ev-" + e.id);
    const box = mk("div");
    box.append(mk("h2", "dt-title", e.t));
    if (li) {
      box.appendChild(mk("p", "dt-meta", li.querySelector(".when").textContent));
      box.appendChild(mk("p", "dt-body", li.querySelector(".d").textContent));
      const note = li.querySelector(".note");
      if (note) { const n = mk("p", "dt-note"); n.innerHTML = note.innerHTML; box.appendChild(n); }
      const links = li.querySelector(".links");
      if (links) { const n = mk("div", "dt-links"); n.innerHTML = links.innerHTML; box.appendChild(n); }
    }
    const act = mk("div", "dt-actions"), btn = mk("button", "", "نمایش روی نقشه");
    btn.type = "button"; btn.addEventListener("click", () => flyTo(e.x, e.yy, Math.max(view.k, 2.6)));
    act.appendChild(btn); box.appendChild(act);
    openDetail(box);
  }

  function selectEvent(id, opts = {}) {
    const e = evById[id];
    if (!e) return;
    stop();
    if (e.y !== year) goYear(e.y, { animate: Math.abs(e.y - year) === 1 });
    selEvent = id; selCell = -1; selFac = -1;
    updateMarkers(false);
    renderEvent(e);
    queueHi(); updateHash();
    if (opts.fly !== false) flyTo(e.x, e.yy, Math.max(view.k, 2.2));
  }

  /* ------------------------------------------------------------ time */
  function yearDuration(y) {
    let d = 2700 / speed;
    d *= 1 + Math.min(1, changedCount[y - Y0] / 60);
    if (majorYear.has(y)) d *= 1.5;
    else if (!evCount[y - Y0] && !changedCount[y - Y0]) d *= 0.42;
    return d;
  }
  function refreshYearUI(animate) {
    el.clockY.textContent = fa(year);
    el.range.value = year;
    el.range.setAttribute("aria-valuetext", fa(year) + " میلادی");
    renderEra(); updateLegend(); renderYearEvents(); updateMarkers(animate);
    labelsDirty = true;
    if (selCell >= 0 && !el.detail.hidden) renderRegion();
    if (selFac >= 0 && !el.detail.hidden) showFaction(selFac);
    if (selEvent && evById[selEvent].y !== year) { selEvent = null; if (selCell < 0 && selFac < 0) { el.detail.hidden = true; el.home.hidden = false; } }
    markTicks();
    kick();
  }
  function goYear(y, opts = {}) {
    y = clamp(Math.round(y), Y0, Y1);
    if (y === year && !opts.force) return;
    const prev = year;
    year = y;
    const yi = y - Y0;
    if (!labelsReady) pendingYear = yi;
    else if (opts.animate && !RM && Math.abs(y - prev) === 1) {
      if (trans) finishTransition();
      startTransition(prev - Y0, yi, opts.ms || Math.min(3400, yearDuration(y) * 0.82));
    } else showYearInstant(yi);
    refreshYearUI(!!opts.animate && !RM);
    prefetch();
    if (!playing) updateHash();
  }

  function setPlaying(on) {
    playing = on;
    el.play.setAttribute("aria-pressed", on ? "true" : "false");
    el.play.setAttribute("aria-label", on ? "توقف" : "پخش");
    const lbl = el.play.querySelector(".tr-label"); if (lbl) lbl.textContent = on ? "توقف" : "پخش";
  }
  function play() {
    if (!labelsReady) return;
    if (year >= Y1) goYear(Y0, { force: true });
    setPlaying(true);
    nextAt = performance.now() + 350;
    kick();
  }
  function stop() { if (playing) { setPlaying(false); updateHash(); } }

  /* ------------------------------------------------------------ main loop */
  let raf = 0;
  function kick() { if (!raf) raf = requestAnimationFrame(loop); }
  function loop(now) {
    raf = 0;
    let more = false;
    if (flight) {
      const u = clamp((now - flight.t0) / flight.ms, 0, 1), e = u * u * (3 - 2 * u);
      const f = flight.from, t = flight.to;
      view.k = Math.exp(Math.log(f.k) + (Math.log(t.k) - Math.log(f.k)) * e);
      view.cx = f.cx + (t.cx - f.cx) * e; view.cy = f.cy + (t.cy - f.cy) * e;
      clampView(view); apply();
      if (u >= 1) { flight = null; el.world.classList.remove("is-moving"); } else more = true;
    }
    if (trans) {
      const u = clamp((now - trans.t0) / trans.ms, 0, 1), e = u * u * (3 - 2 * u);
      stepTransition(trans.t, e * (1 + BW));
      if (u >= 1) finishTransition(true); else more = true;
    }
    if (playing) {
      if (now >= nextAt) {
        if (year >= Y1) setPlaying(false);
        else { goYear(year + 1, { animate: true }); nextAt = now + yearDuration(year); }
      }
      more = more || playing;
      if (!playing) updateHash();
    }
    if (labelsDirty) layoutLabels();
    if (more) raf = requestAnimationFrame(loop);
  }

  /* ------------------------------------------------------------ hash */
  const startHash = location.hash.slice(1);
  function updateHash() {
    if (playing || !labelsReady) return;
    let h = "#y=" + year;
    if (selEvent) h += "&e=" + selEvent;
    else if (selCell >= 0) h += "&r=" + CELLS[selCell].id;
    try { if (location.hash !== h) history.replaceState(null, "", h); } catch (_) { /* ignore */ }
  }
  function applyHash(scroll, raw) {
    const q = new URLSearchParams(raw != null ? raw : location.hash.slice(1));
    const y = parseInt(q.get("y"), 10), e = q.get("e"), r = q.get("r");
    if (!Number.isNaN(y)) goYear(y);
    if (e && evById[e]) { selectEvent(e, { fly: true }); if (scroll && el.atlas) el.atlas.scrollIntoView({ behavior: RM ? "auto" : "smooth", block: "start" }); }
    else if (r) { const i = CELLS.findIndex((c) => c.id === r); if (i >= 0) showRegion(i, true); }
  }

  /* ------------------------------------------------------------ pointer interaction */
  const ptrs = new Map();
  let down = null, drag = null, pinch = null;
  function regionAt(wx, wy) {
    if (!labelsReady) return -1;
    const px = Math.floor(wx * SC), py = Math.floor(wy * SC);
    if (px < 0 || py < 0 || px >= RW || py >= RH) return -1;
    const c = labels[py * RW + px];
    return c < NC ? c : -1;
  }
  function hideTip() { el.tip.hidden = true; }
  function showTip(cx, cy, title, sub) {
    const r = el.vp.getBoundingClientRect();
    el.tip.replaceChildren(mk("b", "", title), ...(sub ? [mk("span", "", sub)] : []));
    el.tip.hidden = false;
    const w = el.tip.offsetWidth, h = el.tip.offsetHeight;
    let x = cx - r.left + 14, y = cy - r.top + 16;
    if (x + w > r.width - 6) x = cx - r.left - w - 14;
    if (y + h > r.height - 6) y = cy - r.top - h - 12;
    el.tip.style.left = Math.max(4, x) + "px"; el.tip.style.top = Math.max(4, y) + "px";
  }
  function hover(e) {
    const mkEl = e.target.closest && e.target.closest(".ev");
    if (mkEl) { const ev = evById[mkEl.dataset.e]; showTip(e.clientX, e.clientY, ev.t, fa(ev.y)); setHover(-1); return; }
    const [wx, wy] = toWorld(e.clientX, e.clientY), c = regionAt(wx, wy);
    setHover(c);
    if (c >= 0) { const f = ownerAtYear(c, year); showTip(e.clientX, e.clientY, CELLS[c].fa, nameOf(f, year)); } else hideTip();
  }
  function setHover(c) { if (c !== hoverCell) { hoverCell = c; queueHi(); } }

  function startPinch() {
    const [a, b] = [...ptrs.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, k: view.k };
    drag = null;
  }
  function doPinch() {
    const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    zoomAt(pinch.k * (d / pinch.d), (a.x + b.x) / 2, (a.y + b.y) / 2);
    moving();
  }
  el.vp.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 1) {
      down = { x: e.clientX, y: e.clientY, t: e.target, id: e.pointerId, moved: false };
      drag = { cx: view.cx, cy: view.cy };
      flight = null;
    } else if (ptrs.size === 2) { if (down) down.moved = true; startPinch(); }
  });
  el.vp.addEventListener("pointermove", (e) => {
    const p = ptrs.get(e.pointerId);
    if (p) { p.x = e.clientX; p.y = e.clientY; }
    if (ptrs.size === 2 && pinch) { doPinch(); return; }
    if (down && ptrs.size === 1 && e.pointerId === down.id) {
      const dx = e.clientX - down.x, dy = e.clientY - down.y;
      if (!down.moved && Math.hypot(dx, dy) > 6) {
        down.moved = true;
        try { el.vp.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
        el.vp.classList.add("is-drag"); el.world.classList.add("is-moving");
        hideTip(); setHover(-1);
      }
      if (down.moved && drag) { const S = Sw(); view.cx = drag.cx - dx / S; view.cy = drag.cy - dy / S; clampView(view); apply(); }
      return;
    }
    if (e.pointerType === "mouse" && !down) hover(e);
  });
  function endPtr(e) {
    const was = down && e.pointerId === down.id ? down : null;
    ptrs.delete(e.pointerId);
    if (ptrs.size < 2) pinch = null;
    if (was) {
      if (!was.moved && e.type === "pointerup") clickAt(was.t, e.clientX, e.clientY);
      down = null; drag = null;
      el.vp.classList.remove("is-drag");
      setTimeout(() => el.world.classList.remove("is-moving"), 120);
    } else if (!ptrs.size) { down = null; el.vp.classList.remove("is-drag"); setTimeout(() => el.world.classList.remove("is-moving"), 120); }
  }
  el.vp.addEventListener("pointerup", endPtr);
  el.vp.addEventListener("pointercancel", endPtr);
  el.vp.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !down) { hideTip(); setHover(-1); } });
  function clickAt(target, cx, cy) {
    const m = target && target.closest && target.closest(".ev");
    if (m) { selectEvent(m.dataset.e); return; }
    const [wx, wy] = toWorld(cx, cy), c = regionAt(wx, wy);
    if (c >= 0) showRegion(c, false);
    else if (selCell >= 0 || selEvent || selFac >= 0) showHome();
  }
  el.vp.addEventListener("wheel", (e) => {
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    zoomAt(view.k * Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0017)), e.clientX, e.clientY);
    moving();
  }, { passive: false });
  el.vp.addEventListener("dblclick", (e) => { zoomAt(view.k * 1.8, e.clientX, e.clientY); moving(); });
  el.ov.addEventListener("keydown", (e) => {
    const m = e.target.closest && e.target.closest(".ev");
    if (m && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); selectEvent(m.dataset.e); }
  });
  el.vp.addEventListener("keydown", (e) => {
    if (e.target !== el.vp) return;
    const S = Sw(), st = 60 / S;
    let used = true;
    switch (e.key) {
      case "ArrowLeft": view.cx -= st; break;
      case "ArrowRight": view.cx += st; break;
      case "ArrowUp": view.cy -= st; break;
      case "ArrowDown": view.cy += st; break;
      case "+": case "=": view.k = clamp(view.k * 1.4, 1, KMAX); break;
      case "-": case "_": view.k = clamp(view.k / 1.4, 1, KMAX); break;
      case "0": view.k = 1; break;
      case " ": playing ? stop() : play(); break;
      default: used = false;
    }
    if (used) { e.preventDefault(); clampView(view); apply(); }
  });
  const zoomBtn = (f) => () => { const r = el.vp.getBoundingClientRect(); zoomAt(view.k * f, r.left + r.width / 2, r.top + r.height / 2); };
  el.zin.addEventListener("click", zoomBtn(1.6));
  el.zout.addEventListener("click", zoomBtn(1 / 1.6));
  el.zfit.addEventListener("click", () => flyTo(W / 2, H / 2, 1));

  /* ------------------------------------------------------------ controls */
  el.play.addEventListener("click", () => (playing ? stop() : play()));
  el.next.addEventListener("click", () => { stop(); goYear(year + 1, { animate: true }); });
  el.prev.addEventListener("click", () => { stop(); goYear(year - 1, { animate: true }); });
  el.range.addEventListener("input", () => { stop(); goYear(+el.range.value); });
  document.querySelectorAll(".tr-speed button").forEach((b) => b.addEventListener("click", () => {
    speed = +b.dataset.speed;
    document.querySelectorAll(".tr-speed button").forEach((o) => o.setAttribute("aria-pressed", o === b ? "true" : "false"));
  }));
  el.back.addEventListener("click", showHome);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && (selCell >= 0 || selEvent || selFac >= 0)) showHome(); });
  function delegate(root) {
    root.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-e],button[data-r]");
      if (!b) return;
      if (b.dataset.e) selectEvent(b.dataset.e);
      else showRegion(+b.dataset.r, true);
    });
  }
  delegate(el.yev); delegate(el.dbody);
  // chronicle links jump the map to the event
  document.querySelectorAll('.evlist a[href^="#y="]').forEach((a) => a.addEventListener("click", (e) => {
    e.preventDefault();
    const q = new URLSearchParams(a.getAttribute("href").slice(1));
    selectEvent(q.get("e"));
    if (el.atlas) el.atlas.scrollIntoView({ behavior: RM ? "auto" : "smooth", block: "start" });
  }));
  window.addEventListener("hashchange", () => applyHash(true));

  /* region menu */
  {
    const groups = {};
    CELLS.forEach((c, i) => { (groups[c.z] = groups[c.z] || []).push(i); });
    for (const z of Object.keys(D.zhou)) {
      if (!groups[z]) continue;
      const og = document.createElement("optgroup"); og.label = D.zhou[z][0];
      for (const i of groups[z]) { const o = document.createElement("option"); o.value = i; o.textContent = CELLS[i].fa; og.appendChild(o); }
      el.rsel.appendChild(og);
    }
    el.rsel.addEventListener("change", () => { if (el.rsel.value !== "") showRegion(+el.rsel.value, true); el.rsel.value = ""; });
  }

  /* year ticks */
  function buildTicks() {
    const eraStart = new Set(D.eras.map((e) => e.a)), frag = document.createDocumentFragment();
    for (let y = Y0; y <= Y1; y++) {
      const f = (y - Y0) / (Y1 - Y0), pos = `calc(7px + (100% - 14px) * ${f.toFixed(4)})`;
      const t = document.createElement("i"); t.className = "tick" + (majorYear.has(y) ? " is-major" : ""); t.style.right = pos; frag.appendChild(t);
      if (eraStart.has(y)) { const u = document.createElement("i"); u.className = "tick is-era"; u.style.right = pos; frag.appendChild(u); }
    }
    el.ticks.appendChild(frag);
  }
  function markTicks() { /* reserved: ticks are static */ }

  /* ------------------------------------------------------------ start */
  function init(L) {
    labels = L;
    disp = new Uint8Array(N).fill(255);
    ce = new Uint8Array(N);
    el.own.width = RW; el.own.height = RH; el.hi.width = RW; el.hi.height = RH;
    ctx = el.own.getContext("2d"); hctx = el.hi.getContext("2d");
    img = ctx.createImageData(RW, RH); buf = new Uint32Array(img.data.buffer);
    // per-region pixel lists, bounding boxes and the faint province lines
    const cnt = new Int32Array(NC + 1);
    bbox = new Int32Array(NC * 4);
    for (let c = 0; c < NC; c++) { bbox[c * 4] = RW; bbox[c * 4 + 1] = RH; bbox[c * 4 + 2] = 0; bbox[c * 4 + 3] = 0; }
    for (let y = 0, p = 0; y < RH; y++) for (let x = 0; x < RW; x++, p++) {
      const c = L[p];
      if (c >= NC) continue;
      cnt[c + 1]++;
      const b = c * 4;
      if (x < bbox[b]) bbox[b] = x; if (y < bbox[b + 1]) bbox[b + 1] = y; if (x > bbox[b + 2]) bbox[b + 2] = x; if (y > bbox[b + 3]) bbox[b + 3] = y;
      if (x < RW - 1) { const d = L[p + 1]; if (d !== c && d < NC) { ce[p] = 1; ce[p + 1] = 1; } }
      if (y < RH - 1) { const d = L[p + RW]; if (d !== c && d < NC) { ce[p] = 1; ce[p + RW] = 1; } }
    }
    for (let c = 0; c < NC; c++) cnt[c + 1] += cnt[c];
    cellOff = cnt; cellPix = new Int32Array(cnt[NC]);
    const cur = cnt.slice();
    for (let p = 0; p < N; p++) { const c = L[p]; if (c < NC) cellPix[cur[c]++] = p; }
    // which region does each event marker sit in
    EVS.forEach((e, i) => {
      const px = Math.round(e.x * SC), py = Math.round(e.yy * SC);
      let found = -1;
      for (let r = 0; r < 14 && found < 0; r += 2) for (let dy = -r; dy <= r && found < 0; dy += 2) for (let dx = -r; dx <= r; dx += 2) {
        const x = px + dx, y = py + dy;
        if (x < 0 || y < 0 || x >= RW || y >= RH) continue;
        const c = L[y * RW + x];
        if (c < NC) { found = c; break; }
      }
      if (found >= 0) cellEvents[found].push(i);
    });
    setupEngine(L);
    labelsReady = true;
    renderAll(pendingYear != null ? pendingYear : year - Y0);
    el.vp.classList.add("is-ready");
    prefetch();
    labelsDirty = true; kick();
  }

  function boot() {
    buildTicks();
    measure();
    if ("ResizeObserver" in window) new ResizeObserver(measure).observe(el.vp); else window.addEventListener("resize", measure);
    refreshYearUI(false);
    const im = new Image();
    im.onload = () => {
      const cv = document.createElement("canvas"); cv.width = RW; cv.height = RH;
      const cx = cv.getContext("2d", { willReadFrequently: true }); cx.drawImage(im, 0, 0);
      const d = cx.getImageData(0, 0, RW, RH).data, L = new Uint8Array(N);
      for (let i = 0, j = 0; i < N; i++, j += 4) L[i] = d[j];
      init(L);
      if (startHash.length > 1) applyHash(false, startHash);
    };
    im.src = D.img.regions;
    if (startHash.length > 1) { const y = parseInt(new URLSearchParams(startHash).get("y"), 10); if (!Number.isNaN(y)) goYear(y); }
    apply();
  }
  boot();
})();
