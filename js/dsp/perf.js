// Chronos de performances : 0–100 km/h, 400 m départ arrêté, reprise 80–120 km/h.
//
// Vitesse estimée par fusion :
//  - l'accéléromètre longitudinal (repère voiture, ~60 Hz) est intégré en continu,
//    ce qui donne la finesse temporelle ;
//  - chaque vitesse GPS (~1 Hz) recale l'estimation (gain gpsGain), ce qui évite
//    la dérive ;
//  - à l'arrêt (GPS < 0,5 m/s et accélération faible), la vitesse est forcée à 0 et
//    le biais de l'accéléromètre est réestimé.
// Sans accéléromètre récent, on passe en GPS seul (interpolation linéaire entre
// deux positions, précision moindre).
//
// Les franchissements de seuil sont interpolés entre deux échantillons.

import { G0 } from './gframe.js';

const KMH = 1 / 3.6;
const V_START = 0.3;       // m/s : franchissement qui marque le départ
const STOP_V = 0.3;        // m/s : en dessous, la voiture est considérée à l'arrêt
const ARM_STOP_S = 1;      // durée d'arrêt minimale avant un départ arrêté

export const PERF_TESTS = [
  { id: '0-100', label: '0–100 km/h' },
  { id: '400m', label: '400 m D.A.' },
  { id: '80-120', label: 'Reprise 80–120' },
];

export class PerfMeter {
  constructor({ onResult = () => {}, gpsGain = 0.15, latency = 0 } = {}) {
    this.onResult = onResult;
    this.gpsGain = gpsGain;
    this.latency = latency;   // retard supposé de la vitesse GPS (s)
    this.reset();
  }

  reset() {
    this.t = null; this.v = 0; this.d = 0;
    this.bias = 0;
    this.gpsSpeed = null; this.gpsT = -1e9;
    this.lastAccelT = -1e9;
    this.stoppedSince = null;
    this.armed = false;
    this.run = null;
    this.rep = null;
    this.hist = [];
    this.stableRef = undefined;
    this.stableSince = 0;
    this.lastStable = null;
  }

  /** Accélération longitudinale (g, repère voiture) à l'instant t (s). */
  accel(t, aG) {
    if (this.t === null || t - this.t > 0.2) {   // premier échantillon ou trou
      this.t = t;
      this.lastAccelT = t;
      return;
    }
    const dt = t - this.t;
    if (dt <= 0) return;
    this.lastAccelT = t;
    const gpsStopped = this.gpsSpeed !== null && this.gpsSpeed < 0.5 && t - this.gpsT < 2;
    let v;
    if (gpsStopped && Math.abs(aG - this.bias) < 0.05 && this.v < 1.5) {
      this.bias += 0.02 * (aG - this.bias);
      v = 0;
    } else {
      v = Math.max(0, this.v + (aG - this.bias) * G0 * dt);
    }
    this._step(t, v);
  }

  /** Vitesse GPS (m/s) à l'instant t (s). */
  gps(t, speed) {
    if (!Number.isFinite(speed)) return;
    this.gpsSpeed = speed;
    this.gpsT = t;
    if (t - this.lastAccelT < 0.5) {
      const err = speed - this._vAt(t - this.latency);
      this.v = Math.max(0, this.v + this.gpsGain * err);
      // Correction lente du biais de l'accéléromètre en roulant (terme intégral).
      if (speed > 2) this.bias -= 0.05 * err / G0;
      if (speed < STOP_V && this.v < 1) this.v = 0;
    } else if (this.t === null) {
      this.t = t; this.v = speed;
    } else {
      this._step(t, speed);
    }
  }

  /** Chronos en cours, pour affichage. */
  live() {
    return {
      launch: this.run && !this.run.done['0-100'] ? this.t - this.run.t0 : null,
      run400: this.run && !this.run.done['400m'] ? this.t - this.run.t0 : null,
      rep: this.rep ? this.t - this.rep.t80 : null,
      armed: this.armed,
      speedKmh: this.v * 3.6,
    };
  }

  _vAt(t) {
    const h = this.hist;
    for (let i = h.length - 1; i > 0; i--) {
      if (h[i - 1].t <= t) {
        const a = h[i - 1], b = h[i];
        return b.t > a.t ? a.v + ((t - a.t) / (b.t - a.t)) * (b.v - a.v) : b.v;
      }
    }
    return this.v;
  }

  _step(t, v) {
    const p = { t: this.t, v: this.v, d: this.d };
    const c = { t, v, d: this.d + 0.5 * (p.v + v) * (t - p.t) };
    this.t = c.t; this.v = c.v; this.d = c.d;
    this.hist.push({ t, v });
    while (this.hist.length && t - this.hist[0].t > 3) this.hist.shift();
    // Suivi des paliers de vitesse stabilisée.
    if (this.stableRef === undefined || Math.abs(v - this.stableRef) > 3 * KMH) {
      this.stableRef = v;
      this.stableSince = t;
    }
    if (t - this.stableSince >= 1) this.lastStable = { v: this.stableRef, end: t };
    this._events(p, c);
  }

  _emit(type, time, extra = {}) {
    this.onResult({ type, time, ...extra });
  }

  _events(p, c) {
    const cross = (a, b, x) => (a < x && b >= x ? (x - a) / (b - a) : -1);
    const tAt = (f) => p.t + f * (c.t - p.t);

    // Arrêt : arme le départ arrêté, abandonne les chronos en cours.
    if (c.v < STOP_V) {
      if (this.stoppedSince === null) this.stoppedSince = c.t;
      if (c.t - this.stoppedSince >= ARM_STOP_S - 0.05) this.armed = true;
      this.run = null;
      this.rep = null;
      return;
    }
    this.stoppedSince = null;

    // Départ arrêté : franchissement de V_START, ramené à l'instant où la
    // vitesse était nulle (V_START / a).
    if (this.armed && !this.run) {
      const f = cross(p.v, c.v, V_START);
      if (f >= 0 && c.t - p.t <= 0.3) {
        // Échantillonnage rapide (accéléromètre) : départ = franchissement de
        // V_START ramené à vitesse nulle (V_START / a).
        const a = (c.v - p.v) / (c.t - p.t);
        const back = a > 0 ? V_START / a : 0;
        this.run = {
          t0: tAt(f) - back,
          d0: p.d + f * (c.d - p.d) - (a > 0 ? (V_START * V_START) / (2 * a) : 0),
          vmax: 0,
          done: {},
        };
        this.armed = false;
      } else if (f >= 0) {
        // GPS seul (~1 s entre points) : le départ a eu lieu quelque part entre
        // le dernier point à l'arrêt et le premier en mouvement. On attend le
        // point suivant pour extrapoler la vitesse jusqu'à zéro.
        this.run = { pending: { t1: c.t, v1: c.v, d1: c.d, tStop: p.t }, vmax: 0, done: {} };
        this.armed = false;
        return;
      }
    }

    const r = this.run;
    if (r) {
      if (r.pending) {
        const q = r.pending;
        const a = (c.v - q.v1) / (c.t - q.t1);
        r.t0 = a > 0 ? Math.max(q.tStop, q.t1 - q.v1 / a) : q.tStop;
        r.d0 = q.d1 - 0.5 * q.v1 * (q.t1 - r.t0);
        r.pending = null;
      }
      r.vmax = Math.max(r.vmax, c.v);
      if (!r.done['0-100']) {
        const f = cross(p.v, c.v, 100 * KMH);
        if (f >= 0) { r.done['0-100'] = true; this._emit('0-100', tAt(f) - r.t0); }
      }
      if (!r.done['400m']) {
        const f = cross(p.d - r.d0, c.d - r.d0, 400);
        if (f >= 0) {
          r.done['400m'] = true;
          this._emit('400m', tAt(f) - r.t0, { speed: (p.v + f * (c.v - p.v)) * 3.6 });
        }
      }
      // Fin : tout est mesuré, trop long, ou le conducteur a levé le pied.
      if ((r.done['0-100'] && r.done['400m']) || c.t - r.t0 > 60 || c.v < r.vmax - 15 * KMH) this.run = null;
    }

    // Reprise 80–120 : du passage à 80 au passage à 120, sans redescendre sous 79.
    // Valide seulement si la voiture roulait à vitesse stabilisée (65–80 km/h,
    // ±3 km/h pendant au moins 1 s) dans les 3 s précédentes : on exclut ainsi
    // le passage 80→120 d'un départ arrêté. Rouler à « 80 au compteur » convient,
    // le compteur affichant en général quelques km/h de plus que le GPS.
    const f80 = cross(p.v, c.v, 80 * KMH);
    if (f80 >= 0) {
      const t80 = tAt(f80);
      const s = this.lastStable;
      if (s && s.v >= 65 * KMH && s.v < 80 * KMH && s.end >= t80 - 3) this.rep = { t80 };
    }
    if (this.rep) {
      if (c.v < 79 * KMH || c.t - this.rep.t80 > 40) {
        this.rep = null;
      } else {
        const f = cross(p.v, c.v, 120 * KMH);
        if (f >= 0) { this._emit('80-120', tAt(f) - this.rep.t80); this.rep = null; }
      }
    }
  }
}
