// Repère voiture à partir de l'accéléromètre du téléphone.
//
// Hypothèse : le lacet du téléphone est aligné sur l'axe de la voiture (le
// téléphone « regarde » vers l'arrière, écran face au conducteur). Seules
// l'inclinaison du support (rotation autour de l'axe latéral) et un éventuel
// dévers sont à compenser.
//
// À l'« Init », voiture immobile sur sol plat, l'accéléromètre ne mesure que la
// réaction à la gravité : un vecteur U dirigé vers le haut, exprimé dans les
// axes du téléphone (convention W3C/Android : X vers la droite de l'écran, Y
// vers le haut de l'écran, Z sortant de l'écran ; à plat écran vers le haut,
// la mesure vaut (0, 0, +9,81)).
//
// En portrait sans dévers (gx = 0) : inclinaison = atan2(gz, gy).
// Cas général : on construit la base orthonormée de la voiture
//   U = haut, F = avant (−Z rendu horizontal), R = F × U = droite.

export const G0 = 9.80665;

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = (a) => { const n = Math.hypot(a[0], a[1], a[2]); return a.map((v) => v / n); };
const deg = (r) => (r * 180) / Math.PI;

/** Axe « droite de l'écran » en coordonnées téléphone, selon l'angle de rotation de l'écran. */
export function screenRightAxis(angle = 0) {
  switch (((Math.round(angle / 90) * 90) % 360 + 360) % 360) {
    case 90: return [0, -1, 0];  // paysage, haut du téléphone à gauche
    case 180: return [-1, 0, 0]; // portrait inversé
    case 270: return [0, 1, 0];  // paysage, haut du téléphone à droite
    default: return [1, 0, 0];   // portrait
  }
}

/** Axe « haut de l'écran » en coordonnées téléphone. */
export function screenUpAxis(angle = 0) {
  return cross([0, 0, 1], screenRightAxis(angle));
}

/**
 * Calcule le repère voiture à partir de la gravité mesurée à l'arrêt.
 * @param {number[]} gMeas  moyenne de accelerationIncludingGravity [x, y, z] (m/s²)
 * @param {number} screenAngle  screen.orientation.angle au moment de l'Init
 */
export function computeFrame(gMeas, screenAngle = 0) {
  const U = normalize(gMeas);
  const X = screenRightAxis(screenAngle);
  const Y = screenUpAxis(screenAngle);
  // Avant = opposé de la normale à l'écran (Z), rendu horizontal. Exact quel que
  // soit l'ordre inclinaison/dévers et indépendant du montage portrait/paysage.
  const Z = [0, 0, 1];
  const zh = Z.map((v, i) => v - dot(Z, U) * U[i]);
  let F, R;
  if (Math.hypot(zh[0], zh[1], zh[2]) > 0.2) {
    F = normalize(zh.map((v) => -v));
    R = cross(F, U);
  } else {
    // Téléphone presque à plat : on se rabat sur l'axe droit de l'écran.
    R = normalize(X.map((v, i) => v - dot(X, U) * U[i]));
    F = cross(U, R);
  }
  return {
    U, R, F,
    screenAngle,
    // Inclinaison du support : 0° = écran vertical, 90° = téléphone à plat.
    // Portrait sans dévers : identique à atan2(gz, gy).
    tiltDeg: deg(Math.atan2(dot(U, [0, 0, 1]), dot(U, Y))),
    // Dévers : rotation autour de l'axe perpendiculaire à l'écran.
    rollDeg: deg(Math.asin(Math.max(-1, Math.min(1, dot(U, X))))),
    gNorm: Math.hypot(gMeas[0], gMeas[1], gMeas[2]),
  };
}

/**
 * Projette une mesure accelerationIncludingGravity dans le repère voiture.
 * @returns {{long:number, lat:number, vert:number}} en g.
 *   long > 0 : accélération, long < 0 : freinage
 *   lat  > 0 : accélération vers la droite (virage à droite)
 */
export function project(a, frame) {
  return {
    long: dot(a, frame.F) / G0,
    lat: dot(a, frame.R) / G0,
    vert: dot(a, frame.U) / G0 - 1,
  };
}

/** Moyenne et écart-type (norme) d'une série de vecteurs. */
export function meanStd(samples) {
  const m = [0, 0, 0];
  for (const s of samples) for (let i = 0; i < 3; i++) m[i] += s[i] / samples.length;
  let v = 0;
  for (const s of samples) v += ((s[0] - m[0]) ** 2 + (s[1] - m[1]) ** 2 + (s[2] - m[2]) ** 2) / samples.length;
  return { mean: m, std: Math.sqrt(v) };
}
