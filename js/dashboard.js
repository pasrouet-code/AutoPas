// Tableau de bord : vitesse et cap (GPS), régime (micro), accélérations
// (accéléromètre), chronos de performances (fusion GPS + accéléromètre).
import { GpsSensor, cardinal } from './sensors/gps.js';
import { MotionSensor } from './sensors/motion.js';
import { Compass } from './sensors/compass.js';
import { RpmMic } from './audio/rpm-mic.js';
import { PerfMeter, PERF_TESTS } from './dsp/perf.js';
import { G0 } from './dsp/gframe.js';
import { makeDrive } from './sim/drive.js';
import { ArcGauge, HeadingGauge, GBarsGauge } from './ui/gauges.js';

const $ = (id) => document.getElementById(id);

const SPEED_MAX = 200;
const RPM_MAX = 7000;
const RPM_RED = 6000;

const speedDial = new ArcGauge($('speedDial'), { max: SPEED_MAX, major: 20, minor: 10, unit: 'km/h' });
const rpmDial = new ArcGauge($('rpmDial'), {
  max: RPM_MAX, major: 1000, minor: 500, unit: 'tr/min', redFrom: RPM_RED, label: (v) => String(v / 1000),
});
const capDial = new HeadingGauge($('capDial'), { cardinal });
const gDial = new GBarsGauge($('gDial'), { scale: 1 });

const gps = new GpsSensor();
const motion = new MotionSensor();
const compass = new Compass();
let mic = null;
let running = false;
let wakeLock = null;
let sim = null;
// Pics G : en mémoire seulement, perdus au rechargement de la page.
let peaks = { accel: 0, brake: 0, left: 0, right: 0 };

// ---------- Chronos et records ----------
// Records en mémoire seulement, comme les pics G : perdus au rechargement.
let realRecords = {};
let simRecords = {};
try { localStorage.removeItem('autopas.perf.v1'); } catch { /* ancienne version : records persistés */ }
let lastResults = {};
let newRecordUntil = {};

const records = () => (sim ? simRecords : realRecords);

function onPerfResult(r) {
  lastResults[r.type] = r;
  const rec = records();
  if (!rec[r.type] || r.time < rec[r.type].time) {
    rec[r.type] = { time: r.time, speed: r.speed, date: Date.now() };
    newRecordUntil[r.type] = performance.now() + 4000;
  }
  const label = PERF_TESTS.find((x) => x.id === r.type)?.label ?? r.type;
  setStatus(`${label} : ${fmtS(r.time)}${r.speed ? ` à ${Math.round(r.speed)} km/h` : ''}`);
}

let perf = new PerfMeter({ onResult: onPerfResult });
gps.onFix = (t, speed) => { if (!sim) perf.gps(t, speed); };
motion.onSample = (t, long) => { if (!sim) perf.accel(t, long); };

// ---------- Simulation (pour vérifier l'affichage sans rouler) ----------
class Simulation {
  constructor() {
    this.drive = makeDrive();
    this.t0 = performance.now() / 1000;
    this.prev = null;
    this.nextGps = 0;
  }
  sample() {
    const now = performance.now() / 1000;
    const t = now - this.t0;
    const { v, a } = this.drive.at(t);
    const kmh = v * 3.6;
    const heading = (((t * 3 + 20 * Math.sin((2 * Math.PI * t) / 20)) % 360) + 360) % 360;
    let lat = 0;
    if (this.prev && t > this.prev.t) {
      let dh = heading - this.prev.heading;
      if (dh > 180) dh -= 360; else if (dh < -180) dh += 360;
      lat = (v * ((dh * Math.PI) / 180 / (t - this.prev.t))) / G0;
    }
    this.prev = { t, heading };
    const long = a / G0;
    // Capteurs imparfaits : bruit sur l'accéléromètre, GPS à 1 Hz.
    perf.accel(now, long + 0.01 + 0.02 * (Math.random() * 2 - 1));
    if (t >= this.nextGps) { perf.gps(now, Math.max(0, v + (v > 0 ? 0.3 * (Math.random() * 2 - 1) : 0))); this.nextGps = t + 1; }
    // Boîte 6 rapports : km/h pour 1000 tr/min.
    const ratios = [8, 14, 21, 29, 37, 45];
    let gear = 0;
    for (let i = ratios.length - 1; i >= 0; i--) if ((kmh / ratios[i]) * 1000 >= 1800) { gear = i; break; }
    const rpm = Math.max(850, (kmh / ratios[gear]) * 1000);
    if (kmh > 1 || this.lastHeading === undefined) this.lastHeading = heading;
    return { kmh, heading: this.lastHeading, rpm, g: { long, lat: kmh > 1 ? lat : 0 }, accuracy: 4 };
  }
}

// ---------- Acquisition ----------
async function requestWakeLock() {
  try {
    wakeLock = await navigator.wakeLock?.request('screen');
    wakeLock?.addEventListener('release', () => { wakeLock = null; });
  } catch { /* facultatif */ }
}

async function start() {
  running = true;
  $('btnStart').textContent = 'Arrêter';
  $('btnStart').classList.add('on');
  // Tout démarre dans le même appui, sans s'attendre : un capteur bloqué ou une
  // autorisation en suspens ne doit pas empêcher les autres de fonctionner.
  const m = mic = new RpmMic();
  m.start().then(() => { if (mic === m && m.warning) setStatus(m.warning, true); });
  gps.start();
  motion.start();
  compass.start();
  requestWakeLock();
  document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })?.catch(() => { /* facultatif */ });
  if (!motion.frame) setStatus('Faire « Init G » à l’arrêt pour les accélérations et des chronos précis.', true);
}

function stop() {
  running = false;
  $('btnStart').textContent = 'Démarrer';
  $('btnStart').classList.remove('on');
  gps.stop();
  motion.stop();
  compass.stop();
  mic?.stop();
  mic = null;
  wakeLock?.release().catch(() => {});
  wakeLock = null;
}

async function initG() {
  const btn = $('btnInit');
  btn.disabled = true;
  btn.textContent = 'Init… ne pas bouger';
  try {
    if (!running) await motion.start();
    const f = await motion.init(1000);
    setStatus(
      f.warning ||
      `Init OK : inclinaison ${f.tiltDeg.toFixed(1)}°, dévers ${f.rollDeg.toFixed(1)}°, ${f.samples} mesures`,
      !!f.warning,
    );
    resetPeaks();
  } catch (err) {
    setStatus(`Init impossible : ${err.message}. Sur ordinateur il n’y a pas d’accéléromètre.`, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Init G';
  }
}

function resetPeaks() { peaks = { accel: 0, brake: 0, left: 0, right: 0 }; }

function resetRecords() {
  const what = sim ? 'les records de la simulation' : 'les records';
  if (!confirm(`Effacer ${what} (0–100, 400 m, 80–120) ?`)) return;
  if (sim) simRecords = {};
  else realRecords = {};
  lastResults = {};
}

let statusUntil = 0;
function setStatus(text, warn = false, ms = 6000) {
  const el = $('status');
  el.textContent = text;
  el.classList.toggle('warn', warn);
  statusUntil = performance.now() + ms;
}

// ---------- Affichage ----------
const fmtS = (s) => `${s.toFixed(2).replace('.', ',')} s`;

function renderPerf() {
  const live = perf.live();
  const rec = records();
  const now = performance.now();
  for (const { id } of PERF_TESTS) {
    const best = rec[id];
    const cell = document.querySelector(`.perfcell[data-id="${id}"]`);
    cell.querySelector('.best').textContent = best ? fmtS(best.time) : '–';
    cell.querySelector('.extra').textContent = id === '400m' && best?.speed ? `${Math.round(best.speed)} km/h` : '';
    cell.classList.toggle('new', (newRecordUntil[id] ?? 0) > now);

    let sub = '';
    const running = id === '0-100' ? live.launch : id === '400m' ? live.run400 : live.rep;
    if (running !== null) sub = `⏱ ${running.toFixed(1).replace('.', ',')} s`;
    else if (id !== '80-120' && live.armed) sub = 'prêt';
    else if (lastResults[id]) sub = `dernier ${fmtS(lastResults[id].time)}`;
    cell.querySelector('.sub').textContent = sub;
    cell.classList.toggle('live', running !== null);
  }
  $('perfMode').textContent = sim ? '(simulation)' : '';
}

function frame() {
  requestAnimationFrame(frame);
  const now = performance.now();

  let kmh = null, heading = null, rpm = null, g = null, accuracy = null, headingSrc = null;
  if (sim) {
    ({ kmh, heading, rpm, g, accuracy } = sim.sample());
  } else {
    if (gps.fresh && gps.speed !== null) kmh = gps.speed * 3.6;
    // Cap : boussole (nord magnétique) ; à défaut, sens de déplacement GPS.
    compass.forward = motion.frame?.F ?? null;
    if (compass.fresh) { heading = compass.heading; headingSrc = 'compass'; }
    else if (gps.heading !== null) { heading = gps.heading; headingSrc = 'gps'; }
    accuracy = gps.fresh ? gps.accuracy : null;
    rpm = mic?.rpm ?? null;
    g = motion.fresh ? motion.read() : null;
  }

  // Vitesse
  speedDial.set(kmh, kmh === null ? '––' : String(Math.round(kmh)));
  $('gpsInfo').textContent =
    sim ? 'simulation' :
    gps.error ? gps.error :
    accuracy !== null ? `GPS ±${Math.round(accuracy)} m` :
    running ? 'recherche GPS…' : 'GPS arrêté';

  // Cap
  // Le cap GPS n'a pas de sens à basse vitesse ; la boussole, si.
  const gpsStill = headingSrc === 'gps' && kmh !== null && kmh < 4;
  capDial.set(heading, gpsStill);
  $('capInfo').textContent =
    sim ? 'simulation' :
    headingSrc === 'compass' ? (motion.frame ? 'nord magnétique' : 'nord magn. · Init G conseillé') :
    headingSrc === 'gps' ? (gpsStill ? 'GPS · à l’arrêt' : 'GPS (pas de boussole)') :
    compass.error ? compass.error :
    running ? 'attente boussole…' : '';

  // Régime
  rpmDial.set(rpm, rpm === null ? '' : // sans régime reconnu : cadran vide
     String(Math.round(rpm / 50) * 50));
  $('rpmInfo').textContent =
    sim ? 'simulation' :
    mic ? mic.info : 'micro arrêté';

  // Accélérations
  if (g) {
    peaks.accel = Math.max(peaks.accel, g.long);
    peaks.brake = Math.min(peaks.brake, g.long);
    peaks.right = Math.max(peaks.right, g.lat);
    peaks.left = Math.min(peaks.left, g.lat);
  }
  gDial.set(g, peaks);
  $('gInfo').textContent =
    sim ? 'simulation' :
    motion.error ? motion.error :
    !motion.frame ? 'Init G à l’arrêt' :
    `inclinaison ${motion.frame.tiltDeg.toFixed(0)}°`;

  renderPerf();

  if (now > statusUntil) $('status').textContent = '';
}

// ---------- Contrôles ----------
$('btnStart').onclick = () => (running ? stop() : start());
$('btnInit').onclick = initG;
$('btnPeaks').onclick = resetPeaks;
$('btnRecords').onclick = resetRecords;
$('btnSim').onclick = () => {
  sim = sim ? null : new Simulation();
  $('btnSim').classList.toggle('on', !!sim);
  perf = new PerfMeter({ onResult: onPerfResult });
  lastResults = {};
  resetPeaks();
};

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !running) return;
  if (!wakeLock) requestWakeLock();
  mic?.resume().catch(() => {});
});

if (!window.isSecureContext) setStatus('Page non sécurisée : ouvrir en https:// pour le micro et les capteurs.', true, 1e9);

requestAnimationFrame(frame);
