import { createKeywordSpotter } from '@sherpaw/kws';
import { boostQuietAudio, buenas } from './keyword.mjs';

const startButton = document.getElementById('start');
const stopButton = document.getElementById('stop');
const status = document.getElementById('status');
const hits = document.getElementById('hits');
const audioLevel = document.getElementById('audio-level');
let active;

function stop(message = 'Micrófono desactivado.') {
  const session = active;
  if (!session) return;
  active = null;
  session.cancel.abort();
  session.capture?.disconnect();
  session.stream?.getTracks().forEach(track => track.stop());
  void session.context?.close().catch(() => {});
  startButton.disabled = false;
  stopButton.disabled = true;
  status.textContent = message;
}

async function load(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
  return response;
}

startButton.addEventListener('click', async () => {
  const session = { cancel: new AbortController() };
  const { signal } = session.cancel;
  active = session;
  startButton.disabled = true;
  stopButton.disabled = false;
  hits.value = '0';
  audioLevel.textContent = 'Sin audio recibido.';
  status.textContent = 'Preparando el detector…';

  try {
    const context = new AudioContext();
    session.context = context;
    await context.resume();
    const [data, metadata] = await Promise.all([
      load('./model.data', signal).then(response => response.arrayBuffer()),
      load('./model.json', signal).then(response => response.json()),
      context.audioWorklet.addModule('./capture.js'),
    ]);
    signal.throwIfAborted();
    const detector = await createKeywordSpotter({
      model: { data, metadata },
      keywords: [buenas],
      signal,
    }, { worker: new Worker('./detector-worker.js', { type: 'module' }) });
    signal.throwIfAborted();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, autoGainControl: true, noiseSuppression: true },
    });
    session.stream = stream;
    if (signal.aborted) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    const source = context.createMediaStreamSource(stream);
    const capture = new AudioWorkletNode(context, 'keyword-capture');
    // Keep the capture node connected to Safari's render graph without playing the mic.
    const mutedOutput = context.createGain();
    mutedOutput.gain.value = 0;
    capture.connect(mutedOutput).connect(context.destination);
    session.capture = capture;
    let pending = 0;
    let frames = 0;
    capture.port.onmessage = async ({ data }) => {
      if (signal.aborted) return;
      let peak = 0;
      for (const sample of data) peak = Math.max(peak, Math.abs(sample));
      audioLevel.textContent = `Bloques recibidos: ${++frames} · Nivel: ${Math.round(peak * 100)}%`;
      if (pending >= 4) return;
      boostQuietAudio(data, peak);
      pending++;
      try {
        const detected = await detector.processAudio(data, context.sampleRate);
        if (!signal.aborted && detected.length) {
          hits.value = String(Number(hits.value) + detected.length);
          status.textContent = '¡Buenas! detectado.';
        }
      } catch (error) {
        if (!signal.aborted) stop(error.message);
      } finally {
        pending--;
      }
    };
    source.connect(capture);
    status.textContent = 'Escuchando…';
  } catch (error) {
    if (!signal.aborted) stop(error.message);
  }
});

stopButton.addEventListener('click', () => stop());
window.addEventListener('pagehide', () => stop());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stop();
});
