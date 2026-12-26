// Cadrans ronds en SVG (repère -100..100, centre 0,0, y vers le bas).
const NS = 'http://www.w3.org/2000/svg';

function el(tag, attrs, parent) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  parent?.append(e);
  return e;
}

const f2 = (n) => n.toFixed(2);
const pt = (r, deg) => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)];

function arcPath(r, a0, a1) {
  const [x0, y0] = pt(r, a0);
  const [x1, y1] = pt(r, a1);
  return `M${f2(x0)} ${f2(y0)} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${f2(x1)} ${f2(y1)}`;
}

function init(svg) {
  svg.replaceChildren();
  svg.setAttribute('viewBox', '-100 -100 200 200');
  return svg;
}

/**
 * Arc de 270° (ouvert en bas), rempli de 0 à la valeur, valeur numérique au centre.
 * Vitesse : 0–200 km/h. Régime : 0–7000 tr/min avec zone rouge.
 */
export class ArcGauge {
  constructor(svg, { max, major, minor, unit, label = String, redFrom = null }) {
    init(svg);
    this.max = max;
    this.redFrom = redFrom;
    const A0 = 135, SWEEP = 270, R = 88;
    const ang = (v) => A0 + SWEEP * Math.min(1, Math.max(0, v / max));
    el('path', { d: arcPath(R, A0, A0 + SWEEP), class: 'g-track' }, svg);
    if (redFrom !== null) el('path', { d: arcPath(97, ang(redFrom), A0 + SWEEP), class: 'g-redzone' }, svg);
    this.fill = el('path', { d: arcPath(R, A0, A0 + SWEEP), class: 'g-fill', pathLength: 1000, 'stroke-dasharray': '0 1000' }, svg);

    const n = Math.round(max / minor);
    for (let i = 0; i <= n; i++) {
      const v = i * minor;
      const isMajor = Math.abs(v / major - Math.round(v / major)) < 1e-6;
      const a = ang(v);
      const [x1, y1] = pt(80, a);
      const [x2, y2] = pt(isMajor ? 70 : 75, a);
      const red = redFrom !== null && v >= redFrom;
      el('line', { x1: f2(x1), y1: f2(y1), x2: f2(x2), y2: f2(y2), class: `g-tick${isMajor ? ' maj' : ''}${red ? ' red' : ''}` }, svg);
      if (isMajor) {
        const [lx, ly] = pt(59, a);
        el('text', { x: f2(lx), y: f2(ly), class: `g-lbl${red ? ' red' : ''}` }, svg).textContent = label(v);
      }
    }
    this.value = el('text', { x: 0, y: 2, class: 'g-val' }, svg);
    el('text', { x: 0, y: 40, class: 'g-unit' }, svg).textContent = unit;
  }

  /** v : valeur (null = pas de mesure), text : affichage numérique. */
  set(v, text) {
    const p = v === null ? 0 : Math.min(1, Math.max(0, v / this.max));
    this.fill.setAttribute('stroke-dasharray', `${(p * 1000).toFixed(1)} 1000`);
    this.fill.style.visibility = v === null ? 'hidden' : '';
    this.fill.classList.toggle('red', v !== null && this.redFrom !== null && v >= this.redFrom);
    this.value.textContent = text;
    this.value.classList.toggle('stale', v === null);
  }
}

/** Conservateur de cap type aviation : la rose tourne, le cap est lu en haut et au centre. */
export class HeadingGauge {
  constructor(svg, { cardinal = null } = {}) {
    init(svg);
    this._cardinal = cardinal;
    el('circle', { r: 97, class: 'h-bezel' }, svg);
    this.card = el('g', { class: 'h-card' }, svg);
    for (let d = 0; d < 360; d += 5) {
      const len = d % 30 === 0 ? 13 : d % 10 === 0 ? 9 : 5;
      el('line', { x1: 0, y1: -86, x2: 0, y2: -86 + len, transform: `rotate(${d})`, class: `h-tick${d % 10 === 0 ? ' maj' : ''}` }, this.card);
    }
    const names = { 0: 'N', 90: 'E', 180: 'S', 270: 'O' };
    for (let d = 0; d < 360; d += 30) {
      el('text', { transform: `rotate(${d}) translate(0 -61)`, class: `h-lbl${d === 0 ? ' n' : d % 90 === 0 ? ' cardinal' : ''}` }, this.card)
        .textContent = names[d] ?? String(d / 10);
    }
    // Index fixes tous les 45° et repère de cap en haut.
    for (let d = 45; d < 360; d += 45) {
      el('path', { d: 'M0 -88 L-3 -96 L3 -96 Z', transform: `rotate(${d})`, class: 'h-index' }, svg);
    }
    el('path', { d: 'M0 -86 L-8 -99 L8 -99 Z', class: 'h-lubber' }, svg);
    this.value = el('text', { x: 0, y: -2, class: 'h-val' }, svg);
    this.cardinal = el('text', { x: 0, y: 26, class: 'h-sub' }, svg);
    this.angle = 0;  // angle de la rose, déroulé pour tourner par le plus court chemin
  }

  set(heading, stale) {
    if (heading !== null) {
      let d = -heading - this.angle;
      d = ((((d + 180) % 360) + 360) % 360) - 180;
      this.angle += d;
      this.card.style.transform = `rotate(${this.angle}deg)`;
      this.value.textContent = `${String(Math.round(heading) % 360).padStart(3, '0')}°`;
      this.cardinal.textContent = this._cardinal ? this._cardinal(heading) : '';
    } else {
      this.value.textContent = '–––';
      this.cardinal.textContent = '';
    }
    this.value.classList.toggle('stale', heading === null || stale);
  }
}

/**
 * Accélérations : une barre gauche/droite et une barre avant/arrière, de −1 à +1 g.
 * Barre verte = valeur instantanée ; rouge sombre derrière = maximum atteint dans chaque sens.
 */
export class GBarsGauge {
  constructor(svg, { scale = 1 } = {}) {
    init(svg);
    const K = 78, W = 16;
    this.k = K / scale;
    this.scale = scale;
    this.w = W;
    el('circle', { r: 97, class: 'gb-ring' }, svg);
    el('rect', { x: -K, y: -W / 2, width: 2 * K, height: W, class: 'gb-track' }, svg);
    el('rect', { x: -W / 2, y: -K, width: W, height: 2 * K, class: 'gb-track' }, svg);
    const rect = (cls) => el('rect', { x: 0, y: 0, width: 0, height: 0, class: cls }, svg);
    this.peak = { accel: rect('gb-peak'), brake: rect('gb-peak'), left: rect('gb-peak'), right: rect('gb-peak') };
    this.nowLat = rect('gb-now');
    this.nowLong = rect('gb-now');
    for (const q of [-1, -0.5, 0.5, 1]) {
      const p = q * K;
      el('line', { x1: p, y1: -W / 2 - 4, x2: p, y2: W / 2 + 4, class: 'gb-tick' }, svg);
      el('line', { x1: -W / 2 - 4, y1: p, x2: W / 2 + 4, y2: p, class: 'gb-tick' }, svg);
    }
    el('text', { x: 0, y: -88, class: 'gb-axis' }, svg).textContent = 'AV';
    el('text', { x: 0, y: 89, class: 'gb-axis' }, svg).textContent = 'AR';
    el('text', { x: -89, y: 0, class: 'gb-axis' }, svg).textContent = 'G';
    el('text', { x: 89, y: 0, class: 'gb-axis' }, svg).textContent = 'D';
    el('text', { x: 46, y: -58, class: 'gb-cap' }, svg).textContent = 'long.';
    this.longTxt = el('text', { x: 46, y: -40, class: 'gb-val' }, svg);
    el('text', { x: 46, y: 40, class: 'gb-cap' }, svg).textContent = 'lat.';
    this.latTxt = el('text', { x: 46, y: 58, class: 'gb-val' }, svg);
    // Maxima atteints, en petit au bout de chaque demi-axe.
    this.peakTxt = {
      accel: el('text', { x: -30, y: -66, class: 'gb-max' }, svg),
      brake: el('text', { x: -30, y: 66, class: 'gb-max' }, svg),
      left: el('text', { x: -62, y: 20, class: 'gb-max' }, svg),
      right: el('text', { x: 62, y: 20, class: 'gb-max' }, svg),
    };
  }

  _len(v) { return Math.min(Math.abs(v), this.scale) * this.k; }

  _vert(r, v) {   // v > 0 vers le haut (accélération)
    const l = this._len(v);
    r.setAttribute('x', -this.w / 2); r.setAttribute('width', this.w);
    r.setAttribute('y', v > 0 ? -l : 0); r.setAttribute('height', l);
  }

  _horiz(r, v) {  // v > 0 vers la droite
    const l = this._len(v);
    r.setAttribute('y', -this.w / 2); r.setAttribute('height', this.w);
    r.setAttribute('x', v > 0 ? 0 : -l); r.setAttribute('width', l);
  }

  /** g : {long, lat} en g ou null ; peaks : {accel ≥ 0, brake ≤ 0, left ≤ 0, right ≥ 0}. */
  set(g, peaks) {
    this._vert(this.peak.accel, peaks.accel);
    this._vert(this.peak.brake, peaks.brake);
    this._horiz(this.peak.left, peaks.left);
    this._horiz(this.peak.right, peaks.right);
    this._vert(this.nowLong, g ? g.long : 0);
    this._horiz(this.nowLat, g ? g.lat : 0);
    const fmt = (v) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2).replace('.', ',')}`;
    this.longTxt.textContent = g ? fmt(g.long) : '–';
    this.latTxt.textContent = g ? fmt(g.lat) : '–';
    for (const [k, t] of Object.entries(this.peakTxt)) {
      const v = Math.abs(peaks[k]);
      t.textContent = v >= 0.01 ? v.toFixed(2).replace('.', ',') : '';
    }
  }
}
