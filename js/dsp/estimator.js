// Choix de la méthode d'estimation du régime.
//   rumble : raie grave à la fréquence d'allumage (par défaut, validée en voiture)
//   claps  : claquements répétés autour d'une fréquence aiguë (4 kHz par défaut) ;
//            utile si le grave manque, par exemple un son joué par un petit haut-parleur
import { RpmEstimator } from './rpm.js';
import { RumbleEstimator } from './rumble.js';

export const DEFAULT_METHOD = 'rumble';

export function makeEstimator(method, sampleRate, options = {}) {
  return method === 'claps' ? new RpmEstimator(sampleRate, options) : new RumbleEstimator(sampleRate, options);
}
