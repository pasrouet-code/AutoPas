// Cap de la voiture par rapport au nord magnétique, à partir de l'orientation
// absolue du téléphone (événement deviceorientationabsolute : boussole +
// accéléromètre + gyroscope fusionnés par Android).
//
// L'orientation est donnée par trois angles W3C (alpha, beta, gamma) : la
// matrice R = Rz(alpha)·Rx(beta)·Ry(gamma) fait passer des axes du téléphone
// (X droite de l'écran, Y haut de l'écran, Z sortant de l'écran) aux axes
// terrestres (x est, y nord magnétique, z haut).
//
// Le cap de la voiture est celui de son axe avant F, connu dans les axes du
// téléphone grâce à l'Init G (js/dsp/gframe.js). Sans Init, on suppose le
// téléphone dans un support, écran face au conducteur : avant = −Z ; ou, s'il
// est presque à plat, avant = haut de l'écran.
import { screenUpAxis } from './gframe.js';

const rad = (d) => (d * Math.PI) / 180;

/** Matrice 3×3 (lignes) téléphone -> terre, d'après alpha, beta, gamma en degrés. */
export function rotationMatrix(alpha, beta, gamma) {
  const ca = Math.cos(rad(alpha)), sa = Math.sin(rad(alpha));
  const cb = Math.cos(rad(beta)), sb = Math.sin(rad(beta));
  const cg = Math.cos(rad(gamma)), sg = Math.sin(rad(gamma));
  return [
    [ca * cg - sa * sb * sg, -sa * cb, ca * sg + sa * sb * cg],
    [sa * cg + ca * sb * sg, ca * cb, sa * sg - ca * sb * cg],
    [-cb * sg, sb, cb * cg],
  ];
}

export const apply = (R, v) => R.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);

/**
 * Direction horizontale de l'avant de la voiture, en axes terrestres [est, nord],
 * normée ; null si indéterminée.
 * @param {number[][]} R  matrice téléphone -> terre
 * @param {number[]|null} F  avant de la voiture en axes téléphone (Init G), ou null
 * @param {number} screenAngle  rotation de l'écran (repli sans Init)
 */
export function forwardEN(R, F = null, screenAngle = 0) {
  let v = apply(R, F || [0, 0, -1]);
  let h = Math.hypot(v[0], v[1]);
  if (!F && h < 0.5) {
    // Téléphone presque à plat : l'avant est le haut de l'écran.
    v = apply(R, screenUpAxis(screenAngle));
    h = Math.hypot(v[0], v[1]);
  }
  if (h < 0.2) return null;
  return [v[0] / h, v[1] / h];
}

/** Cap en degrés (0 = nord, 90 = est) d'une direction [est, nord]. */
export function bearing(en) {
  return ((Math.atan2(en[0], en[1]) * 180) / Math.PI + 360) % 360;
}
