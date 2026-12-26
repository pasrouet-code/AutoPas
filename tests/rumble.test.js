// Tests de la méthode « grondement ». Signaux construits d'après ce qu'on
// observe dans l'habitacle d'une Twingo 1.2 16V : raie à la fréquence d'allumage,
// double plus fort que la fondamentale au ralenti (micro peu sensible à 25 Hz),
// résonance fixe et bruit de roulement grave.
import { RumbleEstimator } from '../js/dsp/rumble.js';

const FS = 48000;

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (Math.imul(a, 1664525) + 1013904223) >>> 0; return a / 2147483648 - 1; };
}

/** f1, f2 : amplitudes de la fondamentale et du double (fonctions du régime). */
function cabin({ dur, rpm, seed = 1, engine = 1, cylinders = 4 }) {
  const n = Math.round(dur * FS), x = new Float32Array(n), r = rng(seed);
  let ph = 0, brown = 0;
  for (let i = 0; i < n; i++) {
    const v = typeof rpm === 'function' ? rpm(i / FS) : rpm;
    const f = (v / 120) * cylinders;
    ph += (2 * Math.PI * f) / FS;
    const hp = (f * f) / (f * f + 45 * 45);          // micro : grave atténué
    brown = 0.995 * brown + 0.005 * r();
    x[i] = 0.1 * engine * (hp * Math.sin(ph) + 0.35 * Math.sin(2 * ph + 1)) + 0.35 * brown + 0.02 * r();
  }
  return x;
}

function run(x, opts) {
  const e = new RumbleEstimator(FS, opts), out = [];
  for (let i = 0; i < x.length; i += 2048) {
    const r = e.process(x.subarray(i, i + 2048));
    if (r) out.push({ t: (i + 2048) / FS, rpm: r.rpm });
  }
  return out.filter((o) => o.t > 1.2);
}
const pct = (a, f) => (100 * a.filter(f).length) / a.length;

export function runTests() {
  const results = [];
  const check = (name, ok, detail) => results.push({ name, ok, detail });
  for (const rpm of [750, 900, 1500, 2500, 3500, 5000, 6500]) {
    const p = pct(run(cabin({ dur: 4, rpm, seed: rpm })), (o) => o.rpm && Math.abs(o.rpm / rpm - 1) < 0.03);
    check(`constant ${rpm} tr/min`, p > 90, `${p.toFixed(0)} % des mesures à ±3 %`);
  }
  {
    const p = pct(run(cabin({ dur: 4, rpm: 2400, cylinders: 3 }), { cylinders: 3 }), (o) => o.rpm && Math.abs(o.rpm / 2400 - 1) < 0.03);
    check('3 cylindres, 2400 tr/min', p > 90, `${p.toFixed(0)} % des mesures à ±3 %`);
  }
  {
    // Montées en régime avec changements de rapport (chute de 3200 à 2100 en 0,5 s).
    const prof = (t) => { const u = t % 3.5; return u < 3 ? 2100 + (1100 * u) / 3 : 3200 - 2200 * (u - 3); };
    const p = pct(run(cabin({ dur: 14, rpm: prof, seed: 5 })), (o) => o.rpm && [0.1, 0.2, 0.3].some((l) => Math.abs(o.rpm / prof(o.t - l) - 1) < 0.05));
    check('montées et changements de rapport', p > 90, `${p.toFixed(0)} % des mesures à ±5 % (retard toléré 0,1 à 0,3 s)`);
  }
  {
    const p = pct(run(cabin({ dur: 20, rpm: 2000, engine: 0, seed: 9 })), (o) => o.rpm);
    check('bruit seul (pas de moteur)', p < 10, `${p.toFixed(0)} % de mesures affichées`);
  }
  return results;
}
