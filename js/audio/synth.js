// Générateur de son moteur synthétique, pour tester l'algorithme sans voiture.
// Train de claquements (bruit à décroissance exponentielle passé dans une
// résonance), amplitude variable par cylindre, + grondement d'échappement à la
// fréquence d'allumage, + bruit de roulement (bruit brun) et bruit blanc.

import { Biquad, firingHz } from '../dsp/rpm.js';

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

/** Profil par défaut : ralenti, montée en régime, redescente. */
export function sweepProfile(t) {
  if (t < 2) return 800;
  if (t < 8) return 800 + ((t - 2) / 6) * 5200;
  if (t < 9) return 6000;
  if (t < 12) return 6000 - ((t - 9) / 3) * 4500;
  return 1500;
}

export function synthEngine({
  sampleRate = 48000,
  duration = 12,
  rpm = sweepProfile,       // nombre ou fonction du temps (s)
  cylinders = 4,
  strokes = 4,
  burstHz = 3800,
  burstQ = 3,
  burstDecayMs = 2.5,
  cylinderGains = [1, 0.8, 1.15, 0.9],
  burst = 1,
  boom = 0.15,
  road = 0.6,
  white = 0.05,
  seed = 1,
} = {}) {
  const n = Math.round(duration * sampleRate);
  const out = new Float32Array(n);
  const rnd = mulberry32(seed);
  const rpmAt = typeof rpm === 'function' ? rpm : () => rpm;
  const reso = new Biquad();
  reso.setBandpass(sampleRate, burstHz, burstQ);
  const decay = Math.exp(-1 / ((burstDecayMs / 1000) * sampleRate));

  let phase = 0;
  let cyl = 0;
  let env = 0;
  let brown = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const f = firingHz(rpmAt(t), cylinders, strokes);
    phase += f / sampleRate;
    if (phase >= 1) {
      phase -= 1;
      env = cylinderGains[cyl % cylinderGains.length] * (0.85 + 0.3 * rnd());
      cyl++;
    }
    const exc = env * (rnd() * 2 - 1);
    env *= decay;
    const w = rnd() * 2 - 1;
    brown = 0.998 * brown + 0.02 * w;
    out[i] =
      burst * reso.process(exc) * 4 +
      boom * Math.sin(2 * Math.PI * phase) +
      road * brown +
      white * (rnd() * 2 - 1);
  }

  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > 0) for (let i = 0; i < n; i++) out[i] *= 0.8 / peak;
  return out;
}
