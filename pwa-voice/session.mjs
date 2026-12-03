import { createKeywordSpotter } from './engine.js';

const base = new URL('./', import.meta.url);
const files = ['engine.js', 'detector-worker.js', 'prebuilt/kws.wasm', 'model.data', 'model.json', 'capture.js'];
const keywords = [{ label: 'buenas', threshold: 0.12, matches: [{ tokens: ['▁buen', 'a', 's'] }] }];
const cacheName = 'loteria-pwa-voice-v1';
let context;
let detector;
let detectorPromise;
let microphone;

export function releaseMicrophone() {
  microphone?.getTracks().forEach(track => track.stop());
  microphone = null;
}

async function loadDetector() {
  const cache = await caches.open(cacheName);
  const [data, metadata] = await Promise.all(['model.data', 'model.json'].map(async name => {
    const response = await cache.match(new URL(name, base));
    if (!response) throw new Error('Missing Spanish voice model');
    return name === 'model.data' ? response.arrayBuffer() : response.json();
  }));
  return createKeywordSpotter({ model: { data, metadata }, keywords, maxActivePaths: 8 }, {
    worker: new Worker(new URL('detector-worker.js', base), { type: 'module' }),
  });
}

export async function availability() {
  const cache = await caches.open(cacheName);
  const cached = await Promise.all(files.map(file => cache.match(new URL(file, base))));
  return cached.every(Boolean) ? 'available' : 'downloadable';
}

export async function prepare() {
  const cache = await caches.open(cacheName);
  await cache.addAll(files.map(file => new URL(file, base)));
  return true;
}

export async function activate(audioContext) {
  if (context !== audioContext) {
    await audioContext.audioWorklet.addModule(new URL('capture.js', base));
    context = audioContext;
  }
  detectorPromise ??= loadDetector().catch(error => {
    detectorPromise = null;
    throw error;
  });
  detector = await detectorPromise;
}

export async function listen({ signal, onStart, onCommand, onError }) {
  await context.resume();
  signal.throwIfAborted();
  if (!detector) throw new Error('Detector unavailable');
  await detector.reset();
  signal.throwIfAborted();

  if (!microphone?.getAudioTracks().some(track => track.readyState === 'live')) {
    const media = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, autoGainControl: true, noiseSuppression: true },
    });
    if (signal.aborted) {
      media.getTracks().forEach(track => track.stop());
      return;
    }
    microphone = media;
  }
  const media = microphone;
  const tracks = media.getAudioTracks();
  for (const track of tracks) track.enabled = true;
  signal.addEventListener('abort', () => {
    for (const track of tracks) track.enabled = false;
  }, { once: true });

  const source = context.createMediaStreamSource(media);
  const capture = new AudioWorkletNode(context, 'keyword-capture');
  const muted = context.createGain();
  muted.gain.value = 0;
  signal.addEventListener('abort', () => {
    capture.port.onmessage = null;
    source.disconnect();
    capture.disconnect();
    muted.disconnect();
  }, { once: true });

  let pending = 0;
  capture.port.onmessage = async ({ data }) => {
    if (signal.aborted || pending >= 4) return;
    let peak = 0;
    let squares = 0;
    for (const sample of data) {
      peak = Math.max(peak, Math.abs(sample));
      squares += sample * sample;
    }
    const gain = Math.max(1, Math.min(6, 0.08 / Math.sqrt(squares / data.length), 0.95 / peak));
    if (gain > 1) {
      for (let i = 0; i < data.length; i++) data[i] *= gain;
    }

    pending++;
    try {
      const hits = await detector.processAudio(data, context.sampleRate);
      if (!signal.aborted && hits.some(hit => hit.label === 'buenas')) onCommand();
    } catch {
      if (!signal.aborted) onError('audio-capture');
    } finally {
      pending--;
    }
  };
  source.connect(capture).connect(muted).connect(context.destination);
  onStart();
}
