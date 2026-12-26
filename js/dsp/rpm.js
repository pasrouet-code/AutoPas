// Estimation du régime moteur à partir du son (micro).
//
// Principe : chaque explosion produit un claquement bref et large bande ; ces
// claquements se répètent à la période T = 60·(temps/2) / (tr/min · cylindres).
//   1. passe-bande autour d'une fréquence où les claquements ressortent du bruit
//   2. enveloppe : redressement |x| + passe-bas, puis décimation
//   3. période de l'enveloppe par autocorrélation normalisée sur une fenêtre
//      glissante (robuste aux explosions manquées ou aux parasites isolés)
//   4. conversion période -> tr/min, lissage par médiane
//
// Module pur (aucune dépendance au DOM ni à Web Audio) : testable hors ligne.

export const DEFAULTS = Object.freeze({
  cylinders: 4,
  strokes: 4,
  centerHz: 4000,     // centre du passe-bande
  q: 2,               // facteur de qualité (2 biquads en cascade)
  envCutoffHz: 600,   // passe-bas de l'enveloppe
  envRateHz: 4000,    // fréquence d'échantillonnage de l'enveloppe
  windowSec: 0.25,    // fenêtre d'autocorrélation
  hopSec: 0.05,       // une estimation toutes les 50 ms
  rpmMin: 600,
  rpmMax: 7500,
  peakRatio: 0.5,     // un sous-multiple du meilleur pic est retenu s'il atteint ratio * meilleur
  minConfidence: 0.3, // corrélation minimale pour accepter une mesure
  smoothing: 5,       // nombre d'estimations pour la médiane
});

export function rpmToPeriod(rpm, cylinders, strokes = 4) {
  return (60 * (strokes / 2)) / (rpm * cylinders);
}

export function periodToRpm(period, cylinders, strokes = 4) {
  return (60 * (strokes / 2)) / (period * cylinders);
}

export function firingHz(rpm, cylinders, strokes = 4) {
  return 1 / rpmToPeriod(rpm, cylinders, strokes);
}

/** Biquad RBJ, passe-bande à gain unitaire au centre. */
export class Biquad {
  constructor() {
    this.b0 = 1; this.b1 = 0; this.b2 = 0; this.a1 = 0; this.a2 = 0;
    this.reset();
  }
  reset() { this.x1 = this.x2 = this.y1 = this.y2 = 0; }
  setBandpass(fs, f0, q) {
    const f = Math.min(Math.max(f0, 10), fs * 0.45);
    const w0 = (2 * Math.PI * f) / fs;
    const alpha = Math.sin(w0) / (2 * q);
    const a0 = 1 + alpha;
    this.b0 = alpha / a0;
    this.b1 = 0;
    this.b2 = -alpha / a0;
    this.a1 = (-2 * Math.cos(w0)) / a0;
    this.a2 = (1 - alpha) / a0;
  }
  process(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x;
    this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

class OnePole {
  constructor() { this.a = 1; this.y = 0; }
  set(fs, fc) { this.a = 1 - Math.exp((-2 * Math.PI * fc) / fs); }
  reset() { this.y = 0; }
  process(x) { this.y += this.a * (x - this.y); return this.y; }
}

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
}

export class RpmEstimator {
  constructor(sampleRate, options = {}) {
    this.fs = sampleRate;
    this.opts = { ...DEFAULTS };
    this.bp1 = new Biquad();
    this.bp2 = new Biquad();
    this.lp1 = new OnePole();
    this.lp2 = new OnePole();
    this.last = null;
    this.configure(options);
  }

  configure(options = {}) {
    this.opts = { ...this.opts, ...options };
    const o = this.opts;
    const fs = this.fs;
    this.bp1.setBandpass(fs, o.centerHz, o.q);
    this.bp2.setBandpass(fs, o.centerHz, o.q);
    this.lp1.set(fs, o.envCutoffHz);
    this.lp2.set(fs, o.envCutoffHz);

    this.decim = Math.max(1, Math.round(fs / o.envRateHz));
    this.envRate = fs / this.decim;
    const n = Math.round(o.windowSec * this.envRate);
    if (!this.ring || this.ring.length !== n) {
      this.ring = new Float32Array(n);
      this.win = new Float64Array(n);
      this.energy = new Float64Array(n + 1);
      this.ringPos = 0;
      this.filled = 0;
    }
    this.hop = Math.max(1, Math.round(o.hopSec * this.envRate));
    this.minLag = Math.max(2, Math.floor(rpmToPeriod(o.rpmMax, o.cylinders, o.strokes) * this.envRate));
    this.maxLag = Math.min(
      Math.ceil(rpmToPeriod(o.rpmMin, o.cylinders, o.strokes) * this.envRate),
      Math.floor(n / 2),
    );
    this.acf = new Float32Array(this.maxLag + 2);
    this.history = [];
    this.decCount = 0;
    this.hopCount = 0;
  }

  reset() {
    this.bp1.reset(); this.bp2.reset(); this.lp1.reset(); this.lp2.reset();
    this.ring.fill(0);
    this.ringPos = 0; this.filled = 0;
    this.decCount = 0; this.hopCount = 0;
    this.history = [];
    this.last = null;
  }

  /**
   * Traite un bloc d'échantillons bruts.
   * @returns le dernier résultat si une estimation a été faite pendant ce bloc, sinon null.
   */
  process(chunk) {
    let updated = null;
    let sumIn = 0, sumBand = 0;
    const n = this.ring.length;
    for (let i = 0; i < chunk.length; i++) {
      const x = chunk[i];
      const y = this.bp2.process(this.bp1.process(x));
      sumIn += x * x;
      sumBand += y * y;
      const e = this.lp2.process(this.lp1.process(Math.abs(y)));
      if (++this.decCount >= this.decim) {
        this.decCount = 0;
        this.ring[this.ringPos] = e;
        this.ringPos = (this.ringPos + 1) % n;
        if (this.filled < n) this.filled++;
        if (++this.hopCount >= this.hop) {
          this.hopCount = 0;
          if (this.filled === n) updated = this.estimate();
        }
      }
    }
    if (chunk.length) {
      this.inputRms = Math.sqrt(sumIn / chunk.length);
      this.bandRms = Math.sqrt(sumBand / chunk.length);
    }
    return updated;
  }

  estimate() {
    const o = this.opts;
    const n = this.ring.length;
    const x = this.win;
    const en = this.energy;
    const acf = this.acf;

    let mean = 0;
    for (let k = 0; k < n; k++) {
      x[k] = this.ring[(this.ringPos + k) % n];
      mean += x[k];
    }
    mean /= n;
    en[0] = 0;
    for (let k = 0; k < n; k++) {
      x[k] -= mean;
      en[k + 1] = en[k] + x[k] * x[k];
    }

    // Autocorrélation normalisée (coefficient de corrélation entre la fenêtre
    // et sa copie décalée) : comprise entre -1 et 1 quel que soit le décalage.
    acf[0] = 1;
    for (let lag = 1; lag <= this.maxLag + 1; lag++) {
      let s = 0;
      for (let k = 0; k < n - lag; k++) s += x[k] * x[k + lag];
      const d = Math.sqrt(en[n - lag] * (en[n] - en[lag]));
      acf[lag] = d > 1e-20 ? s / d : 0;
    }

    // Pics locaux dans la plage de régime autorisée.
    const peaks = [];
    let best = 0;
    for (let lag = this.minLag; lag <= this.maxLag; lag++) {
      const v = acf[lag];
      if (v > 0 && v > acf[lag - 1] && v >= acf[lag + 1]) {
        peaks.push(lag);
        if (v > best) best = v;
      }
    }

    // Le pic le plus haut tombe souvent sur 2T ou 4T (un cycle moteur complet)
    // car les cylindres n'ont pas tous la même « signature ». On cherche donc
    // le plus petit sous-multiple du meilleur pic qui porte lui aussi un pic
    // suffisamment marqué.
    let lag = -1;
    let bestLag = -1;
    for (const p of peaks) if (acf[p] === best) { bestLag = p; break; }
    if (bestLag > 0) {
      lag = bestLag;
      for (const p of peaks) {               // ordre croissant de décalage
        if (p >= bestLag) break;
        if (acf[p] < o.peakRatio * best) continue;
        const k = Math.round(bestLag / p);
        if (Math.abs(bestLag - k * p) <= Math.max(1.5, 0.06 * bestLag)) { lag = p; break; }
      }
    }

    let rawRpm = null;
    let lagF = null;
    // Confiance = force de la périodicité (meilleur pic), la période retenue
    // étant un sous-multiple de ce pic.
    const confidence = lag > 0 ? best : 0;
    if (lag > 0 && confidence >= o.minConfidence) {
      const a = acf[lag - 1], b = acf[lag], c = acf[lag + 1];
      const den = a - 2 * b + c;
      let d = Math.abs(den) > 1e-12 ? (0.5 * (a - c)) / den : 0;
      d = Math.max(-0.5, Math.min(0.5, d));
      lagF = lag + d;
      rawRpm = periodToRpm(lagF / this.envRate, o.cylinders, o.strokes);
    }

    this.history.push(rawRpm);
    while (this.history.length > o.smoothing) this.history.shift();
    const valid = this.history.filter((v) => v !== null);
    const rpm = valid.length >= Math.ceil(o.smoothing / 2) ? median(valid) : null;

    this.last = {
      rpm,
      rawRpm,
      confidence,
      lag: lagF,
      envRate: this.envRate,
      minLag: this.minLag,
      maxLag: this.maxLag,
      acf: acf.slice(0, this.maxLag + 1),
      env: Float32Array.from(x),
    };
    return this.last;
  }
}
