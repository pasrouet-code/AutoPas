// Ouverture du micro et lecture des échantillons bruts, communes au tableau de bord et au labo.

export function openMic() {
  return navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
  });
}

/** Traitements du téléphone restés actifs malgré la demande (liste vide si tout va bien). */
export function activeProcessing(stream) {
  const s = stream.getAudioTracks()[0].getSettings();
  const names = { echoCancellation: 'annul. écho', noiseSuppression: 'réduc. bruit', autoGainControl: 'gain auto' };
  return Object.keys(names).filter((k) => s[k]).map((k) => names[k]);
}

/** Nœud qui livre les échantillons bruts (AudioWorklet, ou ancien procédé s'il est refusé). */
export async function makeTap(ctx, cb) {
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
