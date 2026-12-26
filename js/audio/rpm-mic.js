// Régime moteur en continu depuis le micro, avec les réglages du labo régime.
import { makeEstimator } from '../dsp/estimator.js';

export const LAB_SETTINGS_KEY = 'autopas.rpmlab.v1';

export function loadLabSettings() {
  try { return JSON.parse(localStorage.getItem(LAB_SETTINGS_KEY) || '{}'); } catch { return {}; }
}

export function estimatorOptionsFrom(s) {
  const o = {};
  for (const k of ['centerHz', 'q', 'cylinders', 'rpmMin', 'rpmMax', 'minConfidence']) {
    if (Number.isFinite(s[k])) o[k] = s[k];
  }
  return o;
}

export class RpmMic {
  constructor() {
    this.ctx = null;
    this.stream = null;
    this.estimator = null;
    this.last = null;
    this.time = 0;
    this.error = null;
    this.warning = null;
  }

  async start() {
    try {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      await this.ctx.audioWorklet.addModule('js/audio/tap-worklet.js');
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
      });
      const s = this.stream.getAudioTracks()[0].getSettings();
      if (s.noiseSuppression || s.autoGainControl || s.echoCancellation) {
        this.warning = 'traitements Android du micro encore actifs';
      }
      const lab = loadLabSettings();
      this.estimator = makeEstimator(lab.method, this.ctx.sampleRate, estimatorOptionsFrom(lab));
      const src = this.ctx.createMediaStreamSource(this.stream);
      const tap = new AudioWorkletNode(this.ctx, 'tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      const mute = this.ctx.createGain();
      mute.gain.value = 0;
      src.connect(tap).connect(mute).connect(this.ctx.destination);
      tap.port.onmessage = (e) => {
        const r = this.estimator.process(e.data);
        if (r) { this.last = r; this.time = performance.now(); }
      };
      if (this.ctx.state !== 'running') await this.ctx.resume();
    } catch (err) {
      this.error = `Micro : ${err.message}`;
      this.stop();
    }
  }

  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
    this.stream = null;
    this.ctx = null;
    this.last = null;
  }

  /** Régime lissé si mesure récente et fiable, sinon null. */
  get rpm() {
    return this.last && performance.now() - this.time < 500 ? this.last.rpm : null;
  }
}
