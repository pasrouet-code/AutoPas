// Profil de conduite simulé (vitesse et accélération exactes), en boucle :
// arrêt, départ arrêté jusqu’à 170 km/h, décélération à 78, palier, reprise
// jusqu'à 125, palier, freinage, arrêt. Sert au mode Simulation et aux tests.

import { G0 } from '../dsp/gframe.js';

const KMH = 1 / 3.6;

export function makeDrive({
  vMax = 60,          // m/s, vitesse asymptotique du départ arrêté
  tau = 14,           // s, constante de temps du départ arrêté
  repriseG = 0.2,     // accélération pendant la reprise (g)
} = {}) {
  const VTOP = 170 * KMH, V80 = 80 * KMH, V120 = 120 * KMH, VREP = 125 * KMH;
  const VCRUISE = 78 * KMH; // « 80 au compteur »
  const segs = [];
  const add = (dur, fn) => segs.push({ dur, fn });

  add(3, () => ({ v: 0, a: 0 }));
  add(tau * Math.log(vMax / (vMax - VTOP)), (s) => ({ v: vMax * (1 - Math.exp(-s / tau)), a: (vMax / tau) * Math.exp(-s / tau) }));
  const dec = 0.4 * G0;
  add((VTOP - VCRUISE) / dec, (s) => ({ v: VTOP - dec * s, a: -dec }));
  add(4, () => ({ v: VCRUISE, a: 0 }));
  const rep = repriseG * G0;
  add((VREP - VCRUISE) / rep, (s) => ({ v: VCRUISE + rep * s, a: rep }));
  add(3, () => ({ v: VREP, a: 0 }));
  const brk = 0.8 * G0;
  add(VREP / brk, (s) => ({ v: VREP - brk * s, a: -brk }));
  add(1, () => ({ v: 0, a: 0 }));

  const period = segs.reduce((s, x) => s + x.dur, 0);

  function at(t) {
    let s = ((t % period) + period) % period;
    for (const seg of segs) {
      if (s < seg.dur) return seg.fn(s);
      s -= seg.dur;
    }
    return { v: 0, a: 0 };
  }

  // Valeurs exactes attendues.
  const launch = 3;
  const dist = (s) => vMax * (s - tau * (1 - Math.exp(-s / tau)));
  let lo = 0, hi = 60;
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (dist(m) < 400) lo = m; else hi = m; }
  const t400 = (lo + hi) / 2;
  const truth = {
    '0-100': tau * Math.log(vMax / (vMax - 100 * KMH)),
    '400m': t400,
    '400mSpeed': vMax * (1 - Math.exp(-t400 / tau)) * 3.6,
    '80-120': (V120 - V80) / rep,
    launch,
  };
  return { at, period, truth };
}
