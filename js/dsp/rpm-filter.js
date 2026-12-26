// Régime affiché : filtre les mesures brutes de l'estimateur.
//   - une mesure peu fiable est ignorée : l'affichage garde sa valeur, puis
//     s'éteint au bout de holdSec sans mesure fiable ;
//   - l'inertie du moteur borne la variation : une mesure hors de portée est un
//     parasite, sauf si elle se confirme pendant confirmSec ;
//   - la valeur affichée rejoint la mesure avec un léger lissage, sans jamais
//     varier plus vite que maxRate.
//
// Module pur (temps en secondes, fourni par l'appelant) : testable hors ligne.

export const FILTER_DEFAULTS = Object.freeze({
  minConfidence: 0.75,
  holdSec: 3,        // maintien de l'affichage sans mesure fiable
  maxRate: 5000,     // variation maximale (tr/min par seconde)
  margin: 300,       // écart toujours admis (tr/min)
  confirmSec: 0.5,   // durée de confirmation d'un départ ou d'un saut
  gapSec: 0.25,      // trou maximal pendant une confirmation
  tau: 0.1,          // lissage (s)
});

export class RpmFilter {
  constructor(options = {}) {
    this.opts = { ...FILTER_DEFAULTS, ...options };
    this.reset();
  }

  configure(options = {}) { this.opts = { ...this.opts, ...options }; }

  reset() {
    this.value = null;    // régime affiché
    this.target = null;   // dernière mesure retenue
    this.good = -Infinity; // instant de cette mesure
    this.time = null;
    this.cand = null;     // mesure en attente de confirmation { rpm, since, time }
  }

  /** Nouvelle mesure (rpm peut être null) à l'instant t. Renvoie le régime à afficher ou null. */
  update(rpm, confidence, t) {
    const o = this.opts;
    if (this.value !== null && t - this.good > o.holdSec) this.reset();
    if (rpm > 0 && confidence >= o.minConfidence) this._accept(rpm, t);
    if (this.target !== null) {
      const dt = this.time === null ? 0 : Math.max(0, t - this.time);
      if (this.value === null) this.value = this.target;
      else {
        const step = (this.target - this.value) * (1 - Math.exp(-dt / o.tau));
        this.value += Math.max(-o.maxRate * dt, Math.min(o.maxRate * dt, step));
      }
    }
    this.time = t;
    return this.value;
  }

  _accept(rpm, t) {
    const o = this.opts;
    const reachable = (from, since) => Math.abs(rpm - from) <= o.margin + o.maxRate * (t - since);
    if (this.target !== null && reachable(this.target, this.good)) {
      this.target = rpm; this.good = t; this.cand = null;
      return;
    }
    // Départ, ou mesure hors de portée : attendre qu'elle se confirme.
    const c = this.cand;
    const follows = c && t - c.time <= o.gapSec && reachable(c.rpm, c.time);
    this.cand = { rpm, since: follows ? c.since : t, time: t };
    if (t - this.cand.since >= o.confirmSec - 1e-6) { this.target = rpm; this.good = t; this.cand = null; }
  }

  /** Régime à afficher à l'instant t, même si plus aucune mesure n'arrive. */
  read(t) { return this.value !== null && t - this.good <= this.opts.holdSec ? this.value : null; }

  /** Vrai si l'affichage est maintenu sans mesure fiable récente. */
  held(t) { return this.read(t) !== null && t - this.good > 0.3; }
}
