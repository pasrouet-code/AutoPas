// Choix de la méthode d'estimation du régime.
//   rumble : raie grave à la fréquence d'allumage (par défaut, validée en voiture)
//   claps  : claquements répétés autour d'une fréquence aiguë (4 kHz par défaut) ;
//            utile si le grave manque, par exemple un son joué par un petit haut-parleur
import { RpmEstimator } from './rpm.js';
import { RumbleEstimator } from './rumble.js';

export const DEFAULT_METHOD = 'rumble';

/** Seuil de confiance de l'affichage. Chaque méthode a son échelle et son réglage dans le labo. */
export const confidenceKey = (method) => (method === 'claps' ? 'displayConfClaps' : 'displayConf');
export const DISPLAY_CONFIDENCE = Object.freeze({ displayConf: 0.75, displayConfClaps: 0.4 });
export function displayConfidence(settings) {
  const k = confidenceKey(settings.method);
  return Number.isFinite(settings[k]) ? settings[k] : DISPLAY_CONFIDENCE[k];
}

export function makeEstimator(method, sampleRate, options = {}) {
  return method === 'claps' ? new RpmEstimator(sampleRate, options) : new RumbleEstimator(sampleRate, options);
}
