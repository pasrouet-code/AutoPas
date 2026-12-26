// Vitesse et cap par GPS (Geolocation API).
// Chrome Android fournit coords.speed (m/s) et coords.heading (°) en mouvement ;
// à défaut, on les déduit de deux positions successives. Le cap n'a pas de
// sens à l'arrêt : on garde la dernière valeur fiable.

const R_EARTH = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;

function distBearing(a, b) {
  const p1 = rad(a.latitude), p2 = rad(b.latitude), dl = rad(b.longitude - a.longitude);
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const dist = 2 * R_EARTH * Math.asin(Math.sqrt(h));
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  const bearing = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  return { dist, bearing };
}

export class GpsSensor {
  constructor() {
    this.speed = null;     // m/s
    this.heading = null;   // degrés, 0 = nord
    this.accuracy = null;  // m
    this.time = 0;
    this.error = null;
    this.watchId = null;
    this.prev = null;
    this.onFix = null;      // (t s, vitesse m/s, précision m) à chaque position
  }

  start() {
    if (!('geolocation' in navigator)) { this.error = 'GPS non disponible'; return; }
    this.watchId = navigator.geolocation.watchPosition(
      (p) => this._onPosition(p),
      (e) => { this.error = e.message || 'GPS refusé'; },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 },
    );
  }

  stop() {
    if (this.watchId !== null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
    this.prev = null;
  }

  _onPosition(p) {
    const c = p.coords;
    this.error = null;
    let speed = Number.isFinite(c.speed) ? c.speed : null;
    let heading = Number.isFinite(c.heading) ? c.heading : null;
    if (this.prev) {
      const dt = (p.timestamp - this.prev.time) / 1000;
      const { dist, bearing } = distBearing(this.prev.coords, c);
      if (speed === null && dt > 0) speed = dist / dt;
      if (heading === null && dist > Math.max(3, c.accuracy * 0.5)) heading = bearing;
    }
    this.speed = speed;
    if (heading !== null && (speed === null || speed > 1)) this.heading = heading;
    this.accuracy = c.accuracy;
    this.time = performance.now();
    if (speed !== null) this.onFix?.(this.time / 1000, speed, c.accuracy);
    this.prev = { coords: { latitude: c.latitude, longitude: c.longitude }, time: p.timestamp };
  }

  /** Données récentes (moins de 3 s) ? */
  get fresh() { return performance.now() - this.time < 3000; }
}

export function cardinal(deg) {
  const names = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  return names[Math.round(deg / 45) % 8];
}
