// Accélérations longitudinale et latérale (en g) dans le repère voiture.
// Bouton « Init » : voiture immobile sur sol plat, moyenne sur 1 s de
// l'accéléromètre -> repère voiture (voir js/dsp/gframe.js), mémorisé.
import { computeFrame, project, meanStd } from '../dsp/gframe.js';

const FRAME_KEY = 'autopas.gframe.v1';

export class MotionSensor {
  constructor({ tau = 0.15 } = {}) {
    this.tau = tau;             // constante du passe-bas (s)
    this.raw = null;            // dernière mesure brute [x, y, z]
    this.lp = null;             // mesure filtrée
    this.time = 0;
    this.collect = null;
    this.frame = null;
    this.error = null;
    try { this.frame = JSON.parse(localStorage.getItem(FRAME_KEY) || 'null'); } catch { /* ignore */ }
    this.onSample = null;   // (t s, G longitudinal) à chaque mesure, si calibré
    this._handler = (e) => this._onMotion(e);
  }

  async start() {
    try {
      if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
        if ((await DeviceMotionEvent.requestPermission()) !== 'granted') throw new Error('accès refusé');
      }
      window.addEventListener('devicemotion', this._handler);
    } catch (err) {
      this.error = `Accéléromètre : ${err.message}`;
    }
  }

  stop() { window.removeEventListener('devicemotion', this._handler); }

  _onMotion(e) {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x === null) return;
    const v = [a.x, a.y, a.z];
    const dt = e.interval > 0 ? (e.interval > 1 ? e.interval / 1000 : e.interval) : 1 / 60;
    const k = dt / (this.tau + dt);
    this.lp = this.lp ? this.lp.map((p, i) => p + k * (v[i] - p)) : v;
    this.raw = v;
    this.time = performance.now();
    if (this.collect) this.collect.push(v);
    // Mesure brute (non filtrée) projetée, pour les chronos.
    if (this.frame && this.onSample) this.onSample(this.time / 1000, project(v, this.frame).long);
  }

  /** Données récentes ? */
  get fresh() { return performance.now() - this.time < 1000; }

  /**
   * Calibre le repère voiture. La voiture doit être immobile.
   * @returns {Promise<object>} le repère, avec std (agitation en m/s²) et un avertissement éventuel.
   */
  async init(durationMs = 1000) {
    this.collect = [];
    await new Promise((r) => setTimeout(r, durationMs));
    const samples = this.collect;
    this.collect = null;
    if (samples.length < 5) throw new Error("pas de mesures de l'accéléromètre");
    const { mean, std } = meanStd(samples);
    const angle = screen.orientation?.angle ?? window.orientation ?? 0;
    const frame = computeFrame(mean, angle);
    frame.std = std;
    frame.samples = samples.length;
    frame.warning =
      std > 0.4 ? 'Téléphone en mouvement pendant l’Init : recommencer à l’arrêt.' :
      Math.abs(frame.gNorm - 9.81) > 0.6 ? `Gravité mesurée ${frame.gNorm.toFixed(2)} m/s² : capteur suspect.` :
      null;
    this.frame = frame;
    try { localStorage.setItem(FRAME_KEY, JSON.stringify(frame)); } catch { /* ignore */ }
    return frame;
  }

  /** {long, lat, vert} en g, ou null si pas calibré / pas de données. */
  read() {
    if (!this.frame || !this.lp) return null;
    return project(this.lp, this.frame);
  }
}
