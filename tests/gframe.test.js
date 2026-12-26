// Tests du repère voiture. La vérité terrain est construite indépendamment :
// on place le téléphone dans la voiture par rotations successives (en
// coordonnées voiture), puis on exprime les vecteurs voiture dans les axes du
// téléphone pour fabriquer les mesures de l'accéléromètre.
import { computeFrame, project, G0 } from '../js/dsp/gframe.js';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const rad = (d) => (d * Math.PI) / 180;

// Rotation de v autour de l'axe unitaire k d'un angle t (Rodrigues).
function rot(v, k, t) {
  const c = Math.cos(t), s = Math.sin(t), kv = dot(k, v);
  const kx = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
  return v.map((vi, i) => vi * c + kx[i] * s + k[i] * kv * (1 - c));
}

// Coordonnées voiture : droite (1,0,0), haut (0,1,0), arrière (0,0,1).
const RIGHT = [1, 0, 0], UP = [0, 1, 0], REAR = [0, 0, 1], FWD = [0, 0, -1];

/**
 * Axes du téléphone en coordonnées voiture.
 * mount : 'portrait' (haut du téléphone vers le haut) ou 'landscape90' (haut du téléphone à gauche).
 * roll : dévers autour de l'axe arrière ; tilt : inclinaison écran vers le ciel.
 */
function phoneAxes({ mount = 'portrait', roll = 0, tilt = 0 }) {
  let X = mount === 'portrait' ? RIGHT : [0, 1, 0];
  let Y = mount === 'portrait' ? UP : [-1, 0, 0];
  let Z = REAR;
  [X, Y, Z] = [X, Y, Z].map((v) => rot(v, REAR, rad(roll)));
  [X, Y, Z] = [X, Y, Z].map((v) => rot(v, RIGHT, rad(-tilt))); // écran qui se couche vers le ciel
  return { X, Y, Z };
}

const toDevice = (v, ax) => [dot(v, ax.X), dot(v, ax.Y), dot(v, ax.Z)];

/** Mesure accelerationIncludingGravity pour une accélération voiture (en g). */
function measure(ax, long, lat) {
  const f = UP.map((u, i) => G0 * (u + long * FWD[i] + lat * RIGHT[i]));
  return toDevice(f, ax);
}

export function runTests() {
  const results = [];
  const check = (name, ok, detail) => results.push({ name, ok, detail });
  const cases = [
    { name: 'portrait vertical', mount: 'portrait', roll: 0, tilt: 0, angle: 0 },
    { name: 'portrait incliné 30°', mount: 'portrait', roll: 0, tilt: 30, angle: 0 },
    { name: 'portrait incliné 60°', mount: 'portrait', roll: 0, tilt: 60, angle: 0 },
    { name: 'portrait 25° + dévers 8°', mount: 'portrait', roll: 8, tilt: 25, angle: 0 },
    { name: 'paysage incliné 20°', mount: 'landscape90', roll: 0, tilt: 20, angle: 90 },
    { name: 'paysage 35° + dévers −6°', mount: 'landscape90', roll: -6, tilt: 35, angle: 90 },
  ];
  for (const c of cases) {
    const ax = phoneAxes(c);
    const g = measure(ax, 0, 0);
    const fr = computeFrame(g, c.angle);
    let maxErr = 0;
    for (const [long, lat] of [[0.5, 0], [-0.8, 0], [0, 0.6], [0, -0.4], [0.3, -0.7]]) {
      const p = project(measure(ax, long, lat), fr);
      maxErr = Math.max(maxErr, Math.abs(p.long - long), Math.abs(p.lat - lat), Math.abs(p.vert));
    }
    let detail = `erreur max ${maxErr.toExponential(1)} g, inclinaison ${fr.tiltDeg.toFixed(1)}°, dévers ${fr.rollDeg.toFixed(1)}°`;
    let ok = maxErr < 1e-9;
    if (c.roll === 0) {
      ok = ok && Math.abs(fr.tiltDeg - c.tilt) < 1e-6;
      if (c.mount === 'portrait') {
        const atn = (Math.atan2(g[2], g[1]) * 180) / Math.PI;
        ok = ok && Math.abs(atn - c.tilt) < 1e-6;
        detail += ` (atan2(gz, gy) = ${atn.toFixed(1)}°)`;
      }
    }
    check(c.name, ok, detail);
  }
  return results;
}
