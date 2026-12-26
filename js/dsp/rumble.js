// Régime moteur par le « grondement » : dans l'habitacle, la répétition des
// explosions s'entend surtout comme une raie grave à la fréquence d'allumage
// (4 cylindres : 25 Hz au ralenti, 100 Hz à 3000 tr/min). Mesuré sur une Twingo
// 1.2 16V : raie très nette entre 25 et 120 Hz, aucun claquement périodique
// exploitable vers 4 kHz.
//
//   1. passe-bas puis décimation à environ 1 kHz
//   2. spectre sur une grille logarithmique de fréquences, avec une fenêtre plus
//      longue dans le grave (12 périodes, entre 0,25 et 0,6 s)
//   3. score = dépassement de la raie (dB) sur le bruit voisin, plus une part
//      de celui de son double : au ralenti le double est souvent plus fort que
//      la fondamentale, c'est pourtant elle qui donne le régime
//   4. suivi dans le temps (Viterbi sans retour arrière) : le régime varie de
//      façon continue, ce qui écarte les parasites et les sauts d'harmonique
//
// Module pur, même interface que RpmEstimator (js/dsp/rpm.js).
import { firingHz } from './rpm.js';

export const RUMBLE_DEFAULTS = Object.freeze({
  cylinders: 4,
  strokes: 4,
  rpmMin: 600,
  rpmMax: 7500,
  cycles: 12,           // longueur de fenêtre en périodes d'allumage...
  winMin: 0.25,         // ...bornée (s)
  winMax: 0.6,
  harmonic: 0.3,        // poids du double de la fréquence
  maxLine: 25,          // dépassement maximal compté (dB)
  hopSec: 0.05,
  step: 0.015,          // pas relatif de la grille de fréquences
  slewPerSec: 2,        // variation « gratuite » du régime (log/s)
  jumpCost: 60,         // coût (dB) par unité de log au-delà
  memory: 0.9,          // oubli du score cumulé
  minConfidence: 0.3,
});

class LowPass {
  constructor(fs, fc, q) {
    const w = (2 * Math.PI * fc) / fs, a = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + a;
    this.b0 = (1 - c) / 2 / a0; this.b1 = (1 - c) / a0; this.a1 = (-2 * c) / a0; this.a2 = (1 - a) / a0;
    this.reset();
  }
  reset() { this.z1 = this.z2 = 0; }
  process(x) {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b0 * x - this.a2 * y;
    return y;
  }
}

export class RumbleEstimator {
  constructor(sampleRate, options = {}) {
    this.fs = sampleRate;
    this.opts = { ...RUMBLE_DEFAULTS };
    this.configure(options);
  }

  configure(options = {}) {
    const o = (this.opts = { ...this.opts, ...options });
    const fLo = firingHz(o.rpmMin, o.cylinders, o.strokes);
    const fHi = firingHz(o.rpmMax, o.cylinders, o.strokes);
    const fTop = 2 * fHi;                 // jusqu'au double du régime maxi
    this.decim = Math.max(1, Math.floor(this.fs / (3.2 * fTop)));
    this.rate = this.fs / this.decim;
    this.lps = [0.52, 0.71, 1.93].map((q) => new LowPass(this.fs, Math.min(1.1 * fTop, this.fs * 0.45), q));

    const n = (this.n = Math.round(o.winMax * this.rate));
    this.hop = Math.max(1, Math.round(o.hopSec * this.rate));
    // Grille élargie de part et d'autre, pour estimer le bruit voisin aux extrémités.
    const pad = (this.pad = Math.round(0.6 / o.step));
    this.m = Math.ceil(Math.log(fHi / fLo) / o.step) + 1;
    this.octave = Math.round(Math.log(2) / o.step);
    this.lobe = Math.round(0.2 / o.step);   // demi-largeur d'une raie, exclue du bruit
    const total = this.m + this.octave + pad;
    this.freqs = Float64Array.from({ length: total }, (_, i) => fLo * Math.exp((i - pad) * o.step));
    // Une fenêtre de Hann par fréquence, calée sur les échantillons les plus récents.
    this.cos = []; this.sin = [];
    for (const f of this.freqs) {
      const len = Math.round(Math.max(o.winMin, Math.min(o.winMax, o.cycles / f)) * this.rate);
      const c = new Float32Array(len), s = new Float32Array(len);
      for (let k = 0; k < len; k++) {
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (k + 0.5)) / len);
        c[k] = (w * Math.cos((2 * Math.PI * f * k) / this.rate) * 4) / len;
        s[k] = (w * Math.sin((2 * Math.PI * f * k) / this.rate) * 4) / len;
      }
      this.cos.push(c); this.sin.push(s);
    }
    this.ring = new Float32Array(n);
    this.win = new Float32Array(n);
    this.reset();
  }

  reset() {
    for (const f of this.lps) f.reset();
    this.ring.fill(0);
    this.pos = 0; this.filled = 0; this.dec = 0; this.hopCount = 0;
    this.cum = null;
    this.conf = 0;
    this.last = null;
  }

  process(chunk) {
    let updated = null, sumIn = 0, sumBand = 0;
    const [l1, l2, l3] = this.lps;
    for (let i = 0; i < chunk.length; i++) {
      const y = l3.process(l2.process(l1.process(chunk[i])));
      sumIn += chunk[i] * chunk[i];
      sumBand += y * y;
      if (++this.dec < this.decim) continue;
      this.dec = 0;
      this.ring[this.pos] = y;
      this.pos = (this.pos + 1) % this.n;
      if (this.filled < this.n) this.filled++;
      if (++this.hopCount >= this.hop) {
        this.hopCount = 0;
        if (this.filled === this.n) updated = this.estimate();
      }
    }
    if (chunk.length) {
      this.inputRms = Math.sqrt(sumIn / chunk.length);
      this.bandRms = Math.sqrt(sumBand / chunk.length);
    }
    return updated;
  }

  estimate() {
    const { n, m, pad, win } = this;
    const o = this.opts;
    let mean = 0;
    for (let k = 0; k < n; k++) { win[k] = this.ring[(this.pos + k) % n]; mean += win[k] / n; }
    for (let k = 0; k < n; k++) win[k] -= mean;

    // Spectre (puissance) sur la grille.
    const M = this.freqs.length;
    const pow = new Float64Array(M);
    const db = new Float64Array(M);
    for (let j = 0; j < M; j++) {
      const c = this.cos[j], s = this.sin[j], len = c.length, off = n - len;
      let a = 0, b = 0;
      for (let k = 0; k < len; k++) { a += win[off + k] * c[k]; b += win[off + k] * s[k]; }
      pow[j] = a * a + b * b + 1e-14;
      db[j] = 10 * Math.log10(pow[j]);
    }

    // Dépassement de chaque raie sur le bruit voisin (moyenne en dB, raie exclue).
    const acc = new Float64Array(M + 1);
    for (let j = 0; j < M; j++) acc[j + 1] = acc[j] + db[j];
    const line = (j) => {
      const l0 = Math.max(0, j - pad), l1 = Math.max(0, j - this.lobe);
      const r0 = Math.min(M, j + this.lobe + 1), r1 = Math.min(M, j + pad + 1);
      const noise = (acc[l1] - acc[l0] + acc[r1] - acc[r0]) / (l1 - l0 + r1 - r0);
      return Math.max(-5, Math.min(o.maxLine, db[j] - noise));
    };
    const score = new Float64Array(m), own = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      own[i] = line(i + pad);
      score[i] = own[i] + o.harmonic * Math.max(0, line(i + pad + this.octave));
    }

    // Suivi : meilleur chemin arrivant à chaque fréquence.
    const free = o.slewPerSec * o.hopSec;
    const cum = new Float64Array(m);
    let best = 0;
    if (this.cum) {
      const prev = this.cum;
      const reach = Math.ceil(free / o.step);
      let top = -Infinity;
      for (let i = 0; i < m; i++) top = Math.max(top, prev[i]);
      const cost = o.jumpCost * o.step;
      // Propagation « gratuite » dans la limite reach, puis coût linéaire (deux passes).
      const p = new Float64Array(m);
      for (let i = 0; i < m; i++) {
        let v = -Infinity;
        for (let d = -reach; d <= reach; d++) {
          const q = i + d;
          if (q >= 0 && q < m) v = Math.max(v, prev[q] - 0.05 * Math.abs(d));
        }
        p[i] = v;
      }
      for (let i = 1; i < m; i++) p[i] = Math.max(p[i], p[i - 1] - cost);
      for (let i = m - 2; i >= 0; i--) p[i] = Math.max(p[i], p[i + 1] - cost);
      for (let i = 0; i < m; i++) cum[i] = score[i] + o.memory * (p[i] - top);
    } else cum.set(score);
    for (let i = 1; i < m; i++) if (cum[i] > cum[best]) best = i;
    this.cum = cum;

    // Pic exact dans le voisinage du chemin retenu.
    let j = best + pad;
    while (j + 1 < M - 1 && pow[j + 1] > pow[j]) j++;
    while (j - 1 > 0 && pow[j - 1] > pow[j]) j--;
    if (Math.abs(j - best - pad) > 5) j = best + pad;
    const a = Math.log(pow[j - 1]), b = Math.log(pow[j]), c = Math.log(pow[j + 1]);
    const den = a - 2 * b + c;
    const d = den < -1e-9 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0;
    const hz = this.freqs[j] * Math.exp(d * o.step);
    const rawRpm = hz / firingHz(1, o.cylinders, o.strokes);

    // Force de la raie, lissée sur 0,2 s. Sur du bruit seul, le suivi trouve toujours
    // une « meilleure » raie d'environ 10 dB (0,5) : la confiance part de là.
    const inst = Math.max(0, Math.min(1, score[best] / 20));
    this.conf += 0.25 * (inst - this.conf);
    const confidence = Math.max(0, (this.conf - 0.51) / 0.49);
    this.last = {
      rpm: confidence >= o.minConfidence ? rawRpm : null,
      rawRpm, hz, confidence,
      freqs: this.freqs, pow, wave: Float32Array.from(win),
    };
    return this.last;
  }
}
