// Régime moteur en continu depuis le micro, avec les réglages du labo régime.
import { makeEstimator, displayConfidence } from '../dsp/estimator.js';
import { RpmFilter } from '../dsp/rpm-filter.js';
import { openMic, activeProcessing, makeTap } from './tap.js';

export const LAB_SETTINGS_KEY = 'autopas.rpmlab.v1';

export function loadLabSettings() {
  try { return JSON.parse(localStorage.getItem(LAB_SETTINGS_KEY) || '{}'); } catch { return {}; }
}

export function estimatorOptionsFrom(s) {
  const o = {};
  for (const k of ['centerHz', 'q', 'cylinders', 'rpmMin', 'rpmMax']) {
    if (Number.isFinite(s[k])) o[k] = s[k];
  }
  return o;
}

const seconds = () => performance.now() / 1000;

export class RpmMic {
  constructor() {
    this.ctx = null;
    this.stream = null;
    this.nodes = null; // référence gardée : sinon le navigateur peut libérer le micro
    this.estimator = null;
    this.filter = new RpmFilter();
    this.last = null;
    this.chunkTime = 0;
    this.error = null;
    this.warning = null;
    this.stopped = false;
  }

  async start() {
    try {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      const ctx = this.ctx;
      const stream = await openMic();
      if (this.stopped) { stream.getTracks().forEach((t) => t.stop()); return; }
      this.stream = stream;
      const flags = activeProcessing(stream);
      if (flags.length) this.warning = `Micro : traitements du téléphone encore actifs (${flags.join(', ')})`;
      const lab = loadLabSettings();
      this.estimator = makeEstimator(lab.method, ctx.sampleRate, estimatorOptionsFrom(lab));
      this.filter.configure({ minConfidence: displayConfidence(lab) });
      const tap = await makeTap(ctx, (chunk) => this._onChunk(chunk));
      if (this.stopped) return;
      const src = ctx.createMediaStreamSource(stream);
      const mute = ctx.createGain();
      mute.gain.value = 0;
      src.connect(tap).connect(mute).connect(ctx.destination);
      this.nodes = [src, tap, mute];
      await this.resume();
    } catch (err) {
      if (this.stopped) return;
      this.error = `Micro : ${err.message}`;
      this.stop();
    }
  }

  _onChunk(chunk) {
    if (this.stopped) return;
    this.chunkTime = performance.now();
    const r = this.estimator.process(chunk);
    if (r) { this.last = r; this.filter.update(r.rpm, r.confidence, seconds()); }
  }

  /** Relance l'écoute si le téléphone l'a suspendue (appel, écran éteint…). */
  async resume() {
    if (this.ctx && this.ctx.state !== 'running') await this.ctx.resume();
  }

  stop() {
    this.stopped = true;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
    this.stream = null;
    this.ctx = null;
    this.nodes = null;
    this.last = null;
  }

  /** Régime filtré, maintenu quelques secondes sans mesure fiable, puis null. */
  get rpm() { return this.stopped ? null : this.filter.read(seconds()); }

  /** État en clair : où en est l'écoute, niveau du son reçu, régime reconnu ou non. */
  get info() {
    if (this.error) return this.error;
    if (!this.stream) return 'attente autorisation micro';
    if (performance.now() - this.chunkTime > 1000) return 'micro ouvert, aucun son reçu';
    const rms = this.estimator.inputRms;
    if (!(rms > 1e-6)) return 'micro muet';
    const level = `son ${Math.round(20 * Math.log10(rms))} dB`;
    if (this.rpm === null) return `${level} · pas de moteur`;
    return this.filter.held(seconds()) ? `${level} · maintenu` : `${level} · confiance ${this.last.confidence.toFixed(2)}`;
  }
}
