// Labo régime : source audio (micro, synthèse, fichier) -> estimateur -> affichage.
import { DEFAULTS, firingHz, rpmToPeriod } from './dsp/rpm.js';
import { makeEstimator, DEFAULT_METHOD } from './dsp/estimator.js';
import { synthEngine, sweepProfile } from './audio/synth.js';
import { encodeWav } from './audio/wav.js';
import { Spectrogram, drawEnvelope, drawAcf, drawLines } from './ui/plots.js';

const $ = (id) => document.getElementById(id);

// ---------- Réglages (persistés localement) ----------
const SETTINGS_KEY = 'autopas.rpmlab.v1';
const DEFAULT_SETTINGS = {
  method: DEFAULT_METHOD,
  centerHz: DEFAULTS.centerHz,
  q: DEFAULTS.q,
  cylinders: DEFAULTS.cylinders,
  rpmMin: DEFAULTS.rpmMin,
  rpmMax: DEFAULTS.rpmMax,
  minConfidence: DEFAULTS.minConfidence,
  monitor: false,
  loop: true,
};
let settings = { ...DEFAULT_SETTINGS };
try { Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')); } catch { /* ignore */ }
const saveSettings = () => { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* ignore */ } };

const FC_MIN = 200, FC_MAX = 12000;
const fcToSlider = (f) => Math.log(f / FC_MIN) / Math.log(FC_MAX / FC_MIN);
const sliderToFc = (s) => FC_MIN * Math.pow(FC_MAX / FC_MIN, s);

function bandEdges(fc, q) {
  // Deux biquads en cascade : la bande à -3 dB est un peu plus étroite que fc/Q.
  const bw = (fc / q) * 0.64;
  const lo = (-bw + Math.sqrt(bw * bw + 4 * fc * fc)) / 2;
  return [lo, fc, lo + bw];
}

/** Bande écoutée par la méthode en cours [bas, centre ou null, haut]. */
function band() {
  if (settings.method === 'claps') return bandEdges(settings.centerHz, settings.q);
  return [firingHz(settings.rpmMin, settings.cylinders), null, firingHz(settings.rpmMax, settings.cylinders)];
}

function estimatorOptions() {
  return {
    centerHz: settings.centerHz,
    q: settings.q,
    cylinders: settings.cylinders,
    rpmMin: settings.rpmMin,
    rpmMax: settings.rpmMax,
    minConfidence: settings.minConfidence,
  };
}

function syncControls() {
  const claps = settings.method === 'claps';
  $('method').value = claps ? 'claps' : 'rumble';
  document.querySelectorAll('.claps-only').forEach((e) => { e.hidden = !claps; });
  $('waveTitle').textContent = claps ? 'Enveloppe du signal filtré' : 'Son grave (moins de 550 Hz)';
  $('lineTitle').textContent = claps ? "Autocorrélation de l'enveloppe" : 'Spectre grave';
  $('lineSub').textContent = claps ? 'période retenue en orange' : "fréquence d'allumage retenue en orange";
  $('fc').value = fcToSlider(settings.centerHz);
  $('fcVal').textContent = `${Math.round(settings.centerHz)} Hz`;
  $('q').value = settings.q;
  $('qVal').textContent = settings.q.toFixed(1);
  $('cyl').value = String(settings.cylinders);
  $('rpmMin').value = settings.rpmMin;
  $('rpmMax').value = settings.rpmMax;
  $('minConf').value = settings.minConfidence;
  $('minConfVal').textContent = settings.minConfidence.toFixed(2);
  $('monitor').checked = settings.monitor;
  $('loop').checked = settings.loop;
}

function applySettings() {
  saveSettings();
  syncControls();
  estimator?.configure(estimatorOptions());
}

// ---------- Audio ----------
let ctx = null, analyser = null, tap = null, estimator = null;
let source = null, micStream = null, wakeLock = null;
let freqData = null;
const REC_SECONDS = 15, CAPTURE_SECONDS = 10;
let rec = null, recPos = 0, recFilled = 0;
let lastResult = null, lastResultTime = 0;
let captureUrl = null;

/** Nœud qui livre les échantillons bruts (AudioWorklet, ou ancien procédé s'il est refusé). */
async function makeTap(cb) {
  try {
    await ctx.audioWorklet.addModule('js/audio/tap-worklet.js');
    const node = new AudioWorkletNode(ctx, 'tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    node.port.onmessage = (e) => cb(e.data);
    return node;
  } catch {
    const node = ctx.createScriptProcessor(2048, 1, 1);
    node.onaudioprocess = (e) => cb(e.inputBuffer.getChannelData(0).slice());
    return node;
  }
}

async function ensureAudio() {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    analyser = ctx.createAnalyser();
    analyser.fftSize = 8192;
    analyser.smoothingTimeConstant = 0;
    freqData = new Float32Array(analyser.frequencyBinCount);
    tap = await makeTap(onChunk);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    tap.connect(mute).connect(ctx.destination); // garde le worklet actif sans bruit
    estimator = makeEstimator(settings.method, ctx.sampleRate, estimatorOptions());
    rec = new Float32Array(REC_SECONDS * ctx.sampleRate);
  }
  if (ctx.state !== 'running') await ctx.resume();
}

function onChunk(chunk) {
  if (!source) return;
  // Mémoire tampon circulaire pour la capture rétroactive.
  for (let i = 0; i < chunk.length; i++) {
    rec[recPos] = chunk[i];
    recPos = (recPos + 1) % rec.length;
  }
  recFilled = Math.min(rec.length, recFilled + chunk.length);
  const r = estimator.process(chunk);
  if (r) { lastResult = r; lastResultTime = performance.now(); }
}

function stopSource() {
  if (source) {
    try { source.stop?.(); } catch { /* déjà arrêté */ }
    source.onended = null;
    source.disconnect();
    source = null;
  }
  if (micStream) {
    micStream.getTracks().forEach((t) => t.stop());
    micStream = null;
  }
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  estimator?.reset();
  lastResult = null;
  recFilled = 0;
  document.querySelectorAll('.sources button').forEach((b) => b.classList.remove('active'));
  $('btnCapture').disabled = true;
}

function attach(node, button, monitor) {
  node.connect(analyser);
  node.connect(tap);
  if (monitor) node.connect(ctx.destination);
  source = node;
  button?.classList.add('active');
  $('btnCapture').disabled = false;
}

async function startMic() {
  try {
    await ensureAudio();
    stopSource();
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    });
    attach(ctx.createMediaStreamSource(micStream), $('btnMic'), false);
    const s = micStream.getAudioTracks()[0].getSettings();
    const flags = ['echoCancellation', 'noiseSuppression', 'autoGainControl']
      .filter((k) => s[k]).map((k) => ({ echoCancellation: 'annul. écho', noiseSuppression: 'réduc. bruit', autoGainControl: 'gain auto' }[k]));
    setStatus(`Micro actif · ${ctx.sampleRate} Hz` + (flags.length ? ` · ⚠ encore actifs : ${flags.join(', ')}` : ' · traitements Android désactivés'));
    await requestWakeLock();
  } catch (err) {
    setStatus(`Micro indisponible : ${err.message}`, true);
  }
}

async function playBuffer(buffer, label, button) {
  await ensureAudio();
  stopSource();
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = settings.loop;
  src.onended = () => { if (source === src) { stopSource(); setStatus(`${label} : terminé.`); } };
  attach(src, button, settings.monitor);
  src.start();
  setStatus(`${label} · ${buffer.duration.toFixed(1)} s${settings.loop ? ' en boucle' : ''}`);
}

async function startSynth() {
  await ensureAudio();
  const data = synthEngine({ sampleRate: ctx.sampleRate, duration: 13, rpm: sweepProfile, cylinders: settings.cylinders });
  const buf = ctx.createBuffer(1, data.length, ctx.sampleRate);
  buf.copyToChannel(data, 0);
  playBuffer(buf, 'Synthèse 800 → 6000 → 1500 tr/min', $('btnSynth'));
}

async function loadFile(file) {
  await ensureAudio();
  try {
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    playBuffer(buf, `Fichier ${file.name}`, null);
  } catch (err) {
    setStatus(`Lecture impossible : ${err.message}`, true);
  }
}

function capture() {
  if (!recFilled) return;
  const n = Math.min(recFilled, CAPTURE_SECONDS * ctx.sampleRate);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = rec[(recPos - n + i + rec.length) % rec.length];
  if (captureUrl) URL.revokeObjectURL(captureUrl);
  captureUrl = URL.createObjectURL(encodeWav(out, ctx.sampleRate));
  const name = `autopas-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.wav`;
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  buf.copyToChannel(out, 0);
  const info = $('captureInfo');
  info.innerHTML = '';
  const a = document.createElement('a');
  a.href = captureUrl; a.download = name; a.textContent = `Télécharger (${(n / ctx.sampleRate).toFixed(1)} s)`;
  const replay = document.createElement('button');
  replay.textContent = 'Rejouer';
  replay.onclick = () => playBuffer(buf, 'Capture', null);
  info.append(a, ' ', replay);
}

async function requestWakeLock() {
  try {
    wakeLock = await navigator.wakeLock?.request('screen');
    wakeLock?.addEventListener('release', () => { wakeLock = null; });
  } catch { /* facultatif */ }
}

function setStatus(text, error = false) {
  const el = $('status');
  el.textContent = text;
  el.style.color = error ? 'var(--danger)' : '';
}

// ---------- Affichage ----------
const spectro = new Spectrogram($('spec'));
const db = (x) => (x > 0 ? 20 * Math.log10(x) : -Infinity);

function frame() {
  requestAnimationFrame(frame);
  const r = lastResult;
  const fresh = r && performance.now() - lastResultTime < 500;
  const rpmEl = $('rpm');

  if (fresh && r.rpm) {
    rpmEl.textContent = String(Math.round(r.rpm / 10) * 10);
    rpmEl.parentElement.classList.remove('stale');
  } else {
    rpmEl.parentElement.classList.add('stale');
    if (!source) rpmEl.textContent = '––––';
  }
  $('rpmRaw').textContent = fresh && r.rawRpm ? Math.round(r.rawRpm) : '–';
  $('confVal').textContent = fresh ? r.confidence.toFixed(2) : '–';
  $('confBar').style.width = `${fresh ? Math.max(0, r.confidence) * 100 : 0}%`;
  $('confBar').style.background = fresh && r.confidence >= settings.minConfidence ? 'var(--accent)' : 'var(--muted)';

  if (source && estimator?.inputRms !== undefined) {
    $('lvl').textContent = db(estimator.inputRms).toFixed(0);
    $('bandLvl').textContent = db(estimator.bandRms).toFixed(0);
  }

  if (source && analyser) {
    analyser.getFloatFrequencyData(freqData);
    spectro.push(freqData, ctx.sampleRate / analyser.fftSize, {
      band: band(),
      firing: fresh && r.rpm ? firingHz(r.rpm, settings.cylinders) : null,
    });
    drawEnvelope($('env'), fresh ? r.env ?? r.wave : null);
    if (r?.pow) drawLines($('acf'), fresh ? r : null, (rpm) => firingHz(rpm, settings.cylinders));
    else drawAcf($('acf'), fresh ? r : null, (rpm) => rpmToPeriod(rpm, settings.cylinders) * (r?.envRate || 4000));
  } else {
    spectro.draw({ band: band() });
  }
}

// ---------- Contrôles ----------
$('btnMic').onclick = startMic;
$('btnSynth').onclick = startSynth;
$('btnStop').onclick = () => { stopSource(); setStatus('Arrêté.'); };
$('fileIn').onchange = (e) => { const f = e.target.files[0]; if (f) loadFile(f); e.target.value = ''; };
$('btnCapture').onclick = capture;
$('btnReset').onclick = () => { settings = { ...DEFAULT_SETTINGS }; applySettings(); };

$('method').onchange = (e) => {
  settings.method = e.target.value;
  if (ctx) estimator = makeEstimator(settings.method, ctx.sampleRate, estimatorOptions());
  lastResult = null;
  applySettings();
};
$('fc').oninput = (e) => { settings.centerHz = sliderToFc(+e.target.value); applySettings(); };
$('q').oninput = (e) => { settings.q = +e.target.value; applySettings(); };
$('cyl').onchange = (e) => { settings.cylinders = +e.target.value; applySettings(); };
$('rpmMin').onchange = (e) => { settings.rpmMin = Math.max(200, +e.target.value || DEFAULTS.rpmMin); applySettings(); };
$('rpmMax').onchange = (e) => { settings.rpmMax = Math.max(settings.rpmMin + 500, +e.target.value || DEFAULTS.rpmMax); applySettings(); };
$('minConf').oninput = (e) => { settings.minConfidence = +e.target.value; applySettings(); };
$('monitor').onchange = (e) => { settings.monitor = e.target.checked; saveSettings(); };
$('loop').onchange = (e) => { settings.loop = e.target.checked; saveSettings(); if (source && 'loop' in source) source.loop = settings.loop; };

document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && micStream && !wakeLock) {
    await requestWakeLock();
  }
});

syncControls();
requestAnimationFrame(frame);
