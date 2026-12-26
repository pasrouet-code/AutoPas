// Tests de l'estimateur de régime sur signaux synthétiques.
import { RpmEstimator } from '../js/dsp/rpm.js';
import { synthEngine, sweepProfile } from '../js/audio/synth.js';

const FS = 48000;

function run(signal, opts = {}) {
  const est = new RpmEstimator(FS, opts);
  const out = [];
  const block = 2048;
  for (let i = 0; i < signal.length; i += block) {
    const r = est.process(signal.subarray(i, i + block));
    if (r) out.push({ t: (i + block) / FS, ...r });
  }
  return out;
}

function medianOf(a) {
  const s = [...a].sort((x, y) => x - y);
  return s[s.length >> 1];
}

export function runTests() {
  const results = [];
  const check = (name, ok, detail) => results.push({ name, ok, detail });

  // 1. Régimes constants, bruit modéré.
  for (const rpm of [700, 900, 1500, 2500, 3500, 5000, 6500, 7200]) {
    const sig = synthEngine({ sampleRate: FS, duration: 2, rpm, seed: rpm });
    const r = run(sig).filter((x) => x.t > 0.5 && x.rpm !== null);
    const m = r.length ? medianOf(r.map((x) => x.rpm)) : NaN;
    const err = Math.abs(m - rpm) / rpm;
    const cover = r.length / Math.max(1, run(sig).filter((x) => x.t > 0.5).length);
    check(`constant ${rpm} tr/min`, err < 0.02 && cover > 0.9,
      `médiane ${m.toFixed(0)} (err ${(err * 100).toFixed(2)} %), couverture ${(cover * 100).toFixed(0)} %`);
  }

  // 2. Bruit fort (claquements plus faibles, bruit blanc x4).
  for (const rpm of [1000, 3000, 6000]) {
    const sig = synthEngine({ sampleRate: FS, duration: 2, rpm, burst: 0.5, white: 0.2, seed: 7 + rpm });
    const all = run(sig).filter((x) => x.t > 0.5);
    const ok = all.filter((x) => x.rpm !== null && Math.abs(x.rpm - rpm) / rpm < 0.03);
    const frac = ok.length / all.length;
    check(`bruit fort ${rpm} tr/min`, frac > 0.8, `${(frac * 100).toFixed(0)} % des mesures à ±3 %`);
  }

  // 2b. Bruit seul (moteur absent) : l'estimateur ne doit presque rien afficher.
  {
    const sig = synthEngine({ sampleRate: FS, duration: 3, rpm: 2000, burst: 0, boom: 0, seed: 99 });
    const all = run(sig).filter((x) => x.t > 0.5);
    const frac = all.filter((x) => x.rpm !== null).length / all.length;
    check('bruit seul (pas de moteur)', frac < 0.1, `${(frac * 100).toFixed(0)} % de mesures affichées`);
  }

  // 3. Balayage 800 -> 6000 -> 1500 : suivi dans le temps.
  const sig = synthEngine({ sampleRate: FS, duration: 13, rpm: sweepProfile, seed: 42 });
  const sw = run(sig).filter((x) => x.t > 0.5);
  // La médiane sur 5 estimations (250 ms) + fenêtre de 250 ms introduisent un retard ~0,25 s.
  const errs = sw.filter((x) => x.rpm !== null).map((x) => {
    const ref = sweepProfile(Math.max(0, x.t - 0.25));
    return Math.abs(x.rpm - ref) / ref;
  });
  const within = errs.filter((e) => e < 0.05).length / sw.length;
  check('balayage 800→6000→1500', within > 0.85,
    `${(within * 100).toFixed(0)} % des mesures à ±5 % (réf. retardée de 0,25 s)`);

  return results;
}
