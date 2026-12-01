import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../voice-pause.js', import.meta.url), 'utf8');

function setup({ status = () => 'available', localOnly = true, nativePlugin } = {}) {
  const sessions = [];
  const timers = new Map();
  const installs = [];
  const statuses = [];
  let pauseCount = 0;
  let timerId = 0;

  class Recognition {
    static async available({ langs: [lang], processLocally }) {
      assert.equal(processLocally, true);
      return status(lang, installs);
    }

    static async install({ langs: [lang], processLocally }) {
      assert.equal(processLocally, true);
      installs.push(lang);
      return true;
    }

    start() {
      assert.equal(this.processLocally, true);
      sessions.push(this);
    }

    abort() {
      this.aborted = true;
      this.onend();
    }

    result(transcript, isFinal = true) {
      this.onresult({ resultIndex: 0, results: [{ 0: { transcript }, isFinal }] });
    }
  }

  if (localOnly) Recognition.prototype.processLocally = false;
  const window = { webkitSpeechRecognition: Recognition };
  if (nativePlugin) {
    window.Capacitor = { getPlatform: () => 'ios', Plugins: { VoicePause: nativePlugin } };
  }
  runInNewContext(source, {
    window,
    setTimeout: callback => {
      timers.set(++timerId, callback);
      return timerId;
    },
    clearTimeout: id => timers.delete(id),
  });

  const voice = window.LoteriaVoicePause.create({
    onPause: () => {
      pauseCount += 1;
      voice.setListening(false);
    },
    onStatus: state => statuses.push(state),
  });

  return {
    voice, sessions, timers, installs,
    get status() { return statuses.at(-1); },
    get pauseCount() { return pauseCount; },
    advance() {
      const [id, callback] = timers.entries().next().value;
      timers.delete(id);
      callback();
    },
  };
}

test('an API without local processing never starts or prepares recognition', async () => {
  const app = setup({ localOnly: false });
  app.voice.setListening(true);
  await app.voice.toggle();
  await app.voice.prepare();
  assert.equal(app.status.state, 'unsupported');
  assert.equal(app.sessions.length, 0);
  assert.equal(app.installs.length, 0);
});

test('a language download requires its own action and leaves the mic off', async () => {
  const app = setup({
    status: (lang, installs) => installs.includes(lang) ? 'available' : 'downloadable',
  });
  await app.voice.toggle();
  assert.equal(app.status.state, 'needsPack');
  assert.equal(app.status.canPrepare, true);
  assert.deepEqual(app.installs, []);

  await app.voice.prepare();
  assert.deepEqual(app.installs, ['es-MX']);
  assert.equal(app.status.state, 'ready');
  assert.equal(app.voice.enabled, false);
  await app.voice.toggle();
  assert.equal(app.voice.enabled, true);
  assert.equal(app.sessions.length, 0);
});

test('only a final standalone Buenas pauses once in the current listening window', async () => {
  const app = setup({ status: lang => lang === 'es-ES' ? 'available' : 'unavailable' });
  app.voice.setListening(true);
  assert.equal(app.sessions.length, 0);
  await app.voice.toggle();
  const session = app.sessions[0];
  assert.equal(session.lang, 'es-ES');
  session.onstart();
  assert.equal(app.status.state, 'listening');

  session.result('Buenas', false);
  session.result('¡Buenas, buenas, mi gente!');
  session.result('Buenas, ¿cómo estás?');
  session.result('Bue-nas');
  assert.equal(app.pauseCount, 0);
  session.result('  «¡BUENAS!»  ');
  session.result('Buenas');
  assert.equal(app.pauseCount, 1);
  assert.equal(session.aborted, true);
  assert.equal(app.timers.size, 0);
});

test('playback, backgrounding and opt-out cancel starting sessions and pending retries', async () => {
  const app = setup();
  await app.voice.toggle();
  app.voice.setListening(true);
  const oldSession = app.sessions[0];
  app.voice.setListening(false);
  oldSession.onstart();
  oldSession.result('Buenas');
  assert.equal(oldSession.aborted, true);
  assert.equal(app.pauseCount, 0);

  app.voice.setListening(true);
  app.sessions[1].onerror({ error: 'no-speech' });
  assert.equal(app.timers.size, 1);
  await app.voice.toggle();
  assert.equal(app.timers.size, 0);
  app.voice.setListening(false);
  app.voice.setListening(true);
  assert.equal(app.sessions.length, 2);
});

test('permission denial and stalled starts disable the mic without another prompt', async () => {
  const denied = setup();
  await denied.voice.toggle();
  denied.voice.setListening(true);
  denied.sessions[0].onerror({ error: 'not-allowed' });
  assert.equal(denied.status.state, 'blocked');
  assert.equal(denied.voice.enabled, false);
  assert.equal(denied.timers.size, 0);

  const stalled = setup();
  await stalled.voice.toggle();
  stalled.voice.setListening(true);
  stalled.advance();
  stalled.advance();
  stalled.advance();
  assert.equal(stalled.sessions.length, 2);
  assert.equal(stalled.status.state, 'error');
  assert.equal(stalled.voice.enabled, false);
  assert.equal(stalled.timers.size, 0);
});

test('the iOS bridge enables native voice and ignores events from an expired listening window', async () => {
  const listeners = [];
  const started = [];
  const stopped = [];
  let granted = false;
  const app = setup({
    localOnly: false,
    nativePlugin: {
      availability: async () => ({ status: 'available' }),
      authorize: async () => ({ granted }),
      addListener: async (_, callback) => {
        listeners.push(callback);
        return { remove: async () => {} };
      },
      start: async ({ id, language }) => {
        assert.equal(language, 'es-MX');
        started.push(id);
      },
      stop: async ({ id }) => stopped.push(id),
    },
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));

  app.voice.setListening(true);
  await app.voice.toggle();
  assert.equal(app.status.state, 'blocked');
  assert.deepEqual(started, []);

  granted = true;
  await app.voice.toggle();
  await settle();
  assert.equal(app.status.state, 'listening');
  app.voice.setListening(false);
  app.voice.setListening(true);
  await settle();
  assert.deepEqual(started, [1, 2]);
  assert.deepEqual(stopped, [1]);

  listeners[0]({ id: 1, command: true });
  listeners[1]({ id: 1, command: true });
  assert.equal(app.pauseCount, 0);
  listeners[1]({ id: 2, command: true });
  assert.equal(app.pauseCount, 1);
  assert.deepEqual(stopped, [1, 2]);
});

test('the PWA shows the saved mic preference on launch without capturing and can clear it', async () => {
  const key = 'loteria-pwa-microphone';
  const preferences = new Map([[key, 'on']]);
  const window = {
    navigator: { standalone: true, mediaDevices: {
      getUserMedia: () => assert.fail('requested microphone on launch'),
    } },
    localStorage: {
      getItem: name => preferences.get(name),
      removeItem: name => preferences.delete(name),
    },
    isSecureContext: true,
    caches: {},
    AudioWorkletNode: class {},
    AudioContext: class {},
    Worker: class {},
    WebAssembly: {},
  };
  runInNewContext(source, { window, clearTimeout });
  let status;
  const voice = window.LoteriaVoicePause.create({
    onPause: () => assert.fail('unexpected pause'),
    onStatus: update => { status = update; },
  });

  assert.equal(status.state, 'restore');
  assert.equal(status.selected, true);
  assert.equal(voice.enabled, false);
  await voice.toggle();
  voice.restore();
  assert.equal(status.state, 'off');
  assert.equal(status.selected, false);
  assert.equal(preferences.has(key), false);
});
