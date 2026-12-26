// Tracés canvas : spectrogramme défilant, enveloppe, autocorrélation.

export function fitCanvas(c) {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(c.clientWidth * dpr));
  const h = Math.max(1, Math.round(c.clientHeight * dpr));
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; return true; }
  return false;
}

// Palette « inferno » simplifiée, t dans [0,1].
const STOPS = [[0, 0, 4], [40, 11, 84], [101, 21, 110], [159, 42, 99], [212, 72, 66], [245, 125, 21], [250, 193, 39], [252, 255, 164]];
const LUT = new Uint8ClampedArray(256 * 3);
for (let i = 0; i < 256; i++) {
  const t = (i / 255) * (STOPS.length - 1);
  const k = Math.min(STOPS.length - 2, Math.floor(t));
  const f = t - k;
  for (let j = 0; j < 3; j++) LUT[i * 3 + j] = STOPS[k][j] + f * (STOPS[k + 1][j] - STOPS[k][j]);
}

export class Spectrogram {
  constructor(canvas, { fMin = 20, fMax = 12000, dbMin = -110, dbMax = -30 } = {}) {
    this.c = canvas;
    this.fMin = fMin; this.fMax = fMax; this.dbMin = dbMin; this.dbMax = dbMax;
    this.img = document.createElement('canvas');
    this.rowBins = null;
  }
  yOf(f, h) { return h * (1 - Math.log(f / this.fMin) / Math.log(this.fMax / this.fMin)); }

  _layout(binHz, nBins) {
    const h = this.c.height;
    if (this.img.width !== this.c.width || this.img.height !== h) {
      this.img.width = this.c.width; this.img.height = h;
      this.rowBins = null;
    }
    if (!this.rowBins || this.binHz !== binHz) {
      this.binHz = binHz;
      this.rowBins = new Int32Array(h);
      for (let y = 0; y < h; y++) {
        const f = this.fMin * Math.pow(this.fMax / this.fMin, 1 - (y + 0.5) / h);
        this.rowBins[y] = Math.min(nBins - 1, Math.round(f / binHz));
      }
    }
  }

  /** Ajoute une colonne (spectre en dB) et redessine avec les repères. */
  push(db, binHz, marks) {
    fitCanvas(this.c);
    this._layout(binHz, db.length);
    const w = this.img.width, h = this.img.height;
    const ictx = this.img.getContext('2d');
    const col = 2;
    ictx.drawImage(this.img, -col, 0);
    const id = ictx.createImageData(col, h);
    const span = this.dbMax - this.dbMin;
    for (let y = 0; y < h; y++) {
      const v = (db[this.rowBins[y]] - this.dbMin) / span;
      const li = Math.max(0, Math.min(255, Math.round(v * 255))) * 3;
      for (let x = 0; x < col; x++) {
        const o = (y * col + x) * 4;
        id.data[o] = LUT[li]; id.data[o + 1] = LUT[li + 1]; id.data[o + 2] = LUT[li + 2]; id.data[o + 3] = 255;
      }
    }
    ictx.putImageData(id, w - col, 0);
    this.draw(marks);
  }

  draw(marks = {}) {
    const ctx = this.c.getContext('2d');
    const w = this.c.width, h = this.c.height;
    const dpr = window.devicePixelRatio || 1;
    ctx.drawImage(this.img, 0, 0);

    // Graduations.
    ctx.font = `${11 * dpr}px system-ui`;
    ctx.textBaseline = 'middle';
    for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
      const y = this.yOf(f, h);
      ctx.fillStyle = 'rgba(255,255,255,.12)';
      ctx.fillRect(0, y, w, 1);
      ctx.fillStyle = 'rgba(230,237,243,.75)';
      ctx.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, 4 * dpr, y);
    }

    // Bande du filtre.
    if (marks.band) {
      const [lo, fc, hi] = marks.band;
      const y1 = this.yOf(hi, h), y2 = this.yOf(lo, h);
      ctx.fillStyle = 'rgba(63,185,80,.12)';
      ctx.fillRect(0, y1, w, y2 - y1);
      ctx.fillStyle = 'rgba(63,185,80,.9)';
      if (fc) ctx.fillRect(0, this.yOf(fc, h), w, 1.5 * dpr);
    }
    // Fréquence d'allumage estimée et harmoniques.
    if (marks.firing) {
      ctx.fillStyle = 'rgba(255,159,28,.9)';
      for (let k = 1; k <= 4; k++) {
        const f = marks.firing * k;
        if (f > this.fMax) break;
        const y = this.yOf(f, h);
        ctx.fillRect(w - 40 * dpr, y, 40 * dpr, (k === 1 ? 2 : 1) * dpr);
      }
    }
  }
}

function clear(c) {
  fitCanvas(c);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  return ctx;
}

export function drawEnvelope(c, env) {
  const ctx = clear(c);
  if (!env) return;
  const w = c.width, h = c.height;
  let max = 1e-12;
  for (const v of env) max = Math.max(max, Math.abs(v));
  ctx.strokeStyle = '#3fb950';
  ctx.lineWidth = 1.5 * (window.devicePixelRatio || 1);
  ctx.beginPath();
  for (let i = 0; i < env.length; i++) {
    const x = (i / (env.length - 1)) * w;
    const y = h / 2 - (env[i] / max) * (h * 0.45);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.stroke();
}

export function drawAcf(c, r, rpmOfLag) {
  const ctx = clear(c);
  if (!r) return;
  const dpr = window.devicePixelRatio || 1;
  const w = c.width, h = c.height;
  const n = r.acf.length;
  const xOf = (lag) => (lag / (n - 1)) * w;
  const yOf = (v) => h / 2 - v * (h * 0.45);

  // Zone de régime autorisée.
  ctx.fillStyle = 'rgba(255,255,255,.05)';
  ctx.fillRect(xOf(r.minLag), 0, xOf(r.maxLag) - xOf(r.minLag), h);
  ctx.fillStyle = 'rgba(255,255,255,.15)';
  ctx.fillRect(0, h / 2, w, 1);

  ctx.strokeStyle = '#8b98a8';
  ctx.lineWidth = 1.5 * dpr;
  ctx.beginPath();
  for (let i = 0; i < n; i++) i ? ctx.lineTo(xOf(i), yOf(r.acf[i])) : ctx.moveTo(xOf(i), yOf(r.acf[i]));
  ctx.stroke();

  ctx.font = `${11 * dpr}px system-ui`;
  if (r.lag) {
    ctx.fillStyle = '#ff9f1c';
    for (let k = 1; k * r.lag < n; k++) {
      ctx.globalAlpha = k === 1 ? 1 : 0.35;
      ctx.fillRect(xOf(k * r.lag) - dpr, 0, 2 * dpr, h);
    }
    ctx.globalAlpha = 1;
    const ms = (r.lag / r.envRate) * 1000;
    ctx.fillText(`T = ${ms.toFixed(2)} ms`, Math.min(xOf(r.lag) + 4 * dpr, w - 90 * dpr), 14 * dpr);
  }
  // Repères en tr/min sur l'axe.
  ctx.fillStyle = 'rgba(230,237,243,.6)';
  for (const rpm of [1000, 2000, 3000, 5000, 7000]) {
    const lag = rpmOfLag(rpm);
    if (lag > 0 && lag < n) ctx.fillText(`${rpm / 1000}k`, xOf(lag) - 6 * dpr, h - 4 * dpr);
  }
}

/** Spectre grave (dB) sur l'axe des fréquences d'allumage, raie retenue en orange. */
export function drawLines(c, r, hzOfRpm) {
  const ctx = clear(c);
  if (!r) return;
  const dpr = window.devicePixelRatio || 1;
  const w = c.width, h = c.height;
  const n = r.freqs.length;
  const f0 = r.freqs[0], f1 = r.freqs[n - 1];
  const xOf = (f) => (Math.log(f / f0) / Math.log(f1 / f0)) * w;
  const db = Array.from(r.pow, (p) => 10 * Math.log10(p));
  const top = Math.max(...db);
  const yOf = (v) => 18 * dpr + ((top - v) / 60) * (h - 36 * dpr);

  ctx.strokeStyle = '#8b98a8';
  ctx.lineWidth = 1.5 * dpr;
  ctx.beginPath();
  for (let i = 0; i < n; i++) i ? ctx.lineTo(xOf(r.freqs[i]), yOf(db[i])) : ctx.moveTo(0, yOf(db[0]));
  ctx.stroke();

  ctx.font = `${11 * dpr}px system-ui`;
  if (r.rpm) {
    const x = xOf(r.hz);
    ctx.fillStyle = '#ff9f1c';
    ctx.fillRect(x - dpr, 0, 2 * dpr, h);
    ctx.fillText(`${r.hz.toFixed(1)} Hz`, Math.min(x + 4 * dpr, w - 60 * dpr), 12 * dpr);
  }
  ctx.fillStyle = 'rgba(230,237,243,.6)';
  for (const rpm of [750, 1500, 3000, 6000]) {
    const f = hzOfRpm(rpm);
    if (f > f0 && f < f1) ctx.fillText(`${rpm}`, xOf(f) - 10 * dpr, h - 4 * dpr);
  }
}
