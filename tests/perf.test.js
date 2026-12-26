// Tests des chronos : profil de conduite connu, capteurs imparfaits simulés.
import { PerfMeter } from '../js/dsp/perf.js';
import { makeDrive } from '../js/sim/drive.js';
import { G0 } from '../js/dsp/gframe.js';

function gauss(rnd) {
  const u = Math.max(1e-12, rnd()), v = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function simulate({ accel = true, bias = 0.01, noise = 0.02, gpsNoise = 0.3, gpsLatency = 0, rate = 60, seed = 1, cycles = 2 }) {
  const drive = makeDrive();
  const rnd = mulberry32(seed);
  const results = [];
  const pm = new PerfMeter({ onResult: (r) => results.push(r) });
  const dt = 1 / rate;
  const gpsPhase = 0.37;
  let nextGps = gpsPhase;
  for (let t = 0; t < drive.period * cycles; t += dt) {
    if (accel) pm.accel(t, drive.at(t).a / G0 + bias + noise * gauss(rnd));
    if (t >= nextGps) {
      const v = drive.at(t - gpsLatency).v;
      pm.gps(t, Math.max(0, v + (v > 0 ? gpsNoise * gauss(rnd) : 0)));
      nextGps += 1;
    }
  }
  return { results, truth: drive.truth };
}

export function runTests() {
  const out = [];
  const check = (name, ok, detail) => out.push({ name, ok, detail });

  const scenarios = [
    { name: 'GPS 1 Hz + accéléromètre', opts: {}, tol: 0.15 },
    { name: 'idem, biais accéléro 0,03 g', opts: { bias: 0.03, seed: 5 }, tol: 0.15 },
    { name: 'GPS seul 1 Hz', opts: { accel: false, seed: 9 }, tol: 0.5 },
  ];
  for (const s of scenarios) {
    const { results, truth } = simulate(s.opts);
    for (const type of ['0-100', '400m', '80-120']) {
      const rs = results.filter((r) => r.type === type);
      if (!rs.length) { check(`${s.name} · ${type}`, false, 'aucune mesure'); continue; }
      const worst = Math.max(...rs.map((r) => Math.abs(r.time - truth[type])));
      let detail = `${rs.length} mesure(s), réel ${truth[type].toFixed(2)} s, mesuré ${rs.map((r) => r.time.toFixed(2)).join(' / ')} s`;
      let ok = worst <= s.tol && rs.length === 2;
      if (type === '400m') {
        const sw = Math.max(...rs.map((r) => Math.abs(r.speed - truth['400mSpeed'])));
        detail += `, sortie ${rs[0].speed.toFixed(1)} km/h (réel ${truth['400mSpeed'].toFixed(1)})`;
        ok = ok && sw < 3;
      }
      check(`${s.name} · ${type}`, ok, detail + ` · tolérance ±${s.tol} s`);
    }
  }
  return out;
}
