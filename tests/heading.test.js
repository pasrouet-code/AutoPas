// Tests du cap boussole. Vérité terrain construite indépendamment : on oriente
// la voiture (cap H) puis on place le téléphone dans son support par rotations
// successives, en axes terrestres (x est, y nord, z haut). La matrice
// téléphone -> terre a pour colonnes les axes du téléphone ; la gravité mesurée
// (pour l'Init G) en découle.
import { rotationMatrix, forwardEN, bearing, apply } from '../js/dsp/heading.js';
import { computeFrame } from '../js/dsp/gframe.js';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const rad = (d) => (d * Math.PI) / 180;
const angDiff = (a, b) => Math.abs((((a - b) % 360) + 540) % 360 - 180);

function rot(v, k, t) {
  const c = Math.cos(t), s = Math.sin(t), kv = dot(k, v);
  const kx = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
  return v.map((vi, i) => vi * c + kx[i] * s + k[i] * kv * (1 - c));
}

/** Matrice téléphone -> terre pour une voiture au cap H et un téléphone monté ainsi. */
function pose({ H, mount = 'portrait', tilt = 0, roll = 0 }) {
  const fwd = [Math.sin(rad(H)), Math.cos(rad(H)), 0];
  const up = [0, 0, 1];
  const right = [fwd[1], -fwd[0], 0];
  const rear = fwd.map((v) => -v);
  let X = mount === 'portrait' ? right : up;
  let Y = mount === 'portrait' ? up : right.map((v) => -v);
  let Z = rear;
  [X, Y, Z] = [X, Y, Z].map((v) => rot(v, rear, rad(roll)));
  [X, Y, Z] = [X, Y, Z].map((v) => rot(v, right, rad(-tilt)));
  return [[X[0], Y[0], Z[0]], [X[1], Y[1], Z[1]], [X[2], Y[2], Z[2]]];
}

// Gravité mesurée par le téléphone (réaction, vers le haut) : R^T · (0, 0, 9,81).
const gravityIn = (R) => [R[2][0] * 9.81, R[2][1] * 9.81, R[2][2] * 9.81];

/** Angles W3C d'une matrice (pour vérifier rotationMatrix dans l'autre sens). */
function anglesOf(R) {
  const beta = Math.asin(Math.max(-1, Math.min(1, R[2][1])));
  let alpha = Math.atan2(-R[0][1], R[1][1]);
  let gamma = Math.atan2(-R[2][0], R[2][2]);
  if (Math.cos(beta) < 1e-6) {   // téléphone exactement vertical : alpha et gamma confondus
    gamma = 0;
    alpha = Math.atan2(R[1][0], R[0][0]);
  }
  return [alpha, beta, gamma].map((r) => (r * 180) / Math.PI);
}

export function runTests() {
  const results = [];
  const check = (name, ok, detail) => results.push({ name, ok, detail });

  // Cas de référence de la convention W3C.
  {
    const top = (a, b, g) => apply(rotationMatrix(a, b, g), [0, 1, 0]).map((v) => +v.toFixed(3));
    const t0 = top(0, 0, 0), t90 = top(90, 0, 0);
    check('à plat, alpha 0 : haut de l’écran au nord', t0[1] === 1, `haut = [${t0}]`);
    check('à plat, alpha 90 : haut de l’écran à l’ouest', t90[0] === -1, `haut = [${t90}]`);
    const h = bearing(forwardEN(rotationMatrix(0, 90, 0), null));
    check('debout face au conducteur, alpha 0 : cap nord', angDiff(h, 0) < 0.01, `cap ${h.toFixed(2)}°`);
  }

  // Le cap de la voiture ne dépend pas du montage, avec ou sans Init G.
  const cases = [];
  for (const H of [0, 37, 90, 181, 270, 344])
    for (const m of [
      { mount: 'portrait', tilt: 0 }, { mount: 'portrait', tilt: 25 }, { mount: 'portrait', tilt: 60, roll: 8 },
      { mount: 'landscape', tilt: 20 }, { mount: 'landscape', tilt: 45, roll: -6 },
    ]) cases.push({ H, ...m });

  let worstInit = 0, worstNoInit = 0;
  for (const c of cases) {
    const R = pose(c);
    const [a, b, g] = anglesOf(R);
    const Rw = rotationMatrix(a, b, g);   // ce que le navigateur reconstruit à partir des angles
    const frame = computeFrame(gravityIn(R), c.mount === 'portrait' ? 0 : 90);
    worstInit = Math.max(worstInit, angDiff(bearing(forwardEN(Rw, frame.F)), c.H));
    worstNoInit = Math.max(worstNoInit, angDiff(bearing(forwardEN(Rw, null, c.mount === 'portrait' ? 0 : 90)), c.H));
  }
  check(`cap voiture avec Init G (${cases.length} montages)`, worstInit < 0.01, `écart max ${worstInit.toFixed(4)}°`);
  check(`cap voiture sans Init G (${cases.length} montages)`, worstNoInit < 0.01, `écart max ${worstNoInit.toFixed(4)}°`);

  // Téléphone à plat sur la console, haut de l'écran vers l'avant, sans Init.
  {
    let worst = 0;
    for (const H of [0, 45, 200, 300]) {
      const R = pose({ H, tilt: 90 });
      const [a, b, g] = anglesOf(R);
      worst = Math.max(worst, angDiff(bearing(forwardEN(rotationMatrix(a, b, g), null, 0)), H));
    }
    check('à plat sans Init : cap du haut de l’écran', worst < 0.01, `écart max ${worst.toFixed(4)}°`);
  }
  return results;
}
