// Boussole : cap de la voiture par rapport au nord magnétique, à l'arrêt comme
// en roulant. Chrome Android fournit l'orientation absolue du téléphone
// (deviceorientationabsolute) ; on en tire le cap de l'axe avant de la voiture
// (voir js/dsp/heading.js), lissé sur environ 0,3 s.
import { rotationMatrix, forwardEN, bearing } from '../dsp/heading.js';

export class Compass {
  constructor({ tau = 0.3 } = {}) {
    this.tau = tau;
    this.heading = null;    // degrés, 0 = nord magnétique
    this.time = 0;
    this.error = null;
    this.forward = null;    // avant de la voiture en axes téléphone (repère Init G)
    this.vec = null;        // direction lissée [est, nord]
    this._event = null;
    this._handler = (e) => this._onOrientation(e);
  }

  async start() {
    this.error = null;
    this._event = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
    window.addEventListener(this._event, this._handler);
    // Android : pas de demande d'autorisation. Ailleurs (iOS), on la fait ; un refus
    // est seulement signalé, l'écoute reste en place si des mesures arrivent quand même.
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      try {
        if ((await DeviceOrientationEvent.requestPermission()) !== 'granted') this.error = 'Boussole : accès refusé';
      } catch (err) {
        this.error = `Boussole : ${err.message}`;
      }
    }
  }

  stop() {
    if (this._event) window.removeEventListener(this._event, this._handler);
    this._event = null;
    this.vec = null;
  }

  _onOrientation(e) {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    // Avec l'événement « deviceorientation » simple, alpha n'est absolu que si le navigateur le dit.
    if (e.type === 'deviceorientation' && !e.absolute) return;
    const angle = screen.orientation?.angle ?? window.orientation ?? 0;
    const en = forwardEN(rotationMatrix(e.alpha, e.beta, e.gamma), this.forward, angle);
    if (!en) return;
    const now = performance.now();
    const dt = this.time ? Math.min(1, (now - this.time) / 1000) : 1;
    const k = this.vec ? dt / (this.tau + dt) : 1;
    // Lissage sur le vecteur (pas sur l'angle) : pas de saut entre 359° et 0°.
    const v = this.vec ? [this.vec[0] + k * (en[0] - this.vec[0]), this.vec[1] + k * (en[1] - this.vec[1])] : en;
    const n = Math.hypot(v[0], v[1]) || 1;
    this.vec = [v[0] / n, v[1] / n];
    this.heading = bearing(this.vec);
    this.time = now;
  }

  /** Mesure récente (moins d'1 s) ? */
  get fresh() { return this.heading !== null && performance.now() - this.time < 1000; }
}
