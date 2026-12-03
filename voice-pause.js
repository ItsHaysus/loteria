(() => {
  'use strict';

  const PWA_MICROPHONE_KEY = 'loteria-pwa-microphone';
  const SPANISH_LANGUAGES = ['es-MX', 'es-ES', 'es'];
  const MAX_ATTEMPTS = 2;
  const RETRY_DELAY_MS = 200;
  const START_TIMEOUT_MS = 3000;
  const LISTEN_TIMEOUT_MS = 8000;

  // Match the browser recognition events so both platforms use the same game lifecycle.
  function nativeRecognition(plugin) {
    let nextID = 0;
    return class {
      static async available({ langs }) {
        return (await plugin.availability({ language: langs[0] })).status;
      }

      static async install({ langs }) {
        return (await plugin.prepare({ language: langs[0] })).ready;
      }

      static async authorize() {
        return (await plugin.authorize()).granted;
      }

      async start() {
        this.id = ++nextID;
        try {
          const listener = await plugin.addListener('speech', event => {
            if (this.aborted || event.id !== this.id) return;
            if (event.command) {
              const result = [{ transcript: 'buenas' }];
              result.isFinal = true;
              this.onresult({ results: [result], resultIndex: 0 });
            } else if (event.error) {
              this.onerror({ error: event.error });
            } else {
              this.onend();
            }
          });
          if (this.aborted) {
            await listener.remove();
            return;
          }
          this.listener = listener;
          await plugin.start({ id: this.id, language: this.lang });
          if (!this.aborted) this.onstart();
        } catch (error) {
          if (!this.aborted) this.onerror({ error: error.code || 'audio-capture' });
        }
      }

      abort() {
        this.aborted = true;
        if (!this.listener) return;
        void this.listener.remove().catch(() => {});
        void plugin.stop({ id: this.id }).catch(() => {});
      }
    };
  }

  function pwaRecognition() {
    let context;
    let runtime;
    let release;
    const load = () => runtime ??= import('./pwa-voice/session.mjs?v=3').catch(error => {
      runtime = null;
      throw error;
    });

    return class {
      static async available() {
        return (await load()).availability();
      }

      static async install() {
        return (await load()).prepare();
      }

      static primeAudio() {
        context ??= new window.AudioContext();
        void context.resume().catch(() => {});
      }

      static async authorize() {
        const module = await load();
        await module.activate(context);
        release = module.releaseMicrophone;
        return true;
      }

      static releaseMicrophone() {
        release?.();
      }

      async start() {
        const { signal } = this.cancel = new AbortController();
        try {
          await (await load()).listen({
            signal,
            onStart: () => this.onstart(),
            onCommand: () => {
              const result = [{ transcript: 'buenas' }];
              result.isFinal = true;
              this.onresult({ results: [result], resultIndex: 0 });
            },
            onError: error => this.onerror({ error }),
          });
        } catch (error) {
          if (!signal.aborted) {
            this.onerror({ error: error.name === 'NotAllowedError' ? 'not-allowed' : 'audio-capture' });
          }
        }
      }

      abort() {
        this.cancel?.abort();
      }
    };
  }

  function create({ onPause, onStatus }) {
    const capacitor = window.Capacitor;
    const plugin = capacitor?.getPlatform?.() === 'ios' && capacitor.Plugins?.VoicePause;
    const pwa = !capacitor?.isNativePlatform?.() && !plugin
      && (window.navigator?.standalone || window.matchMedia?.('(display-mode: standalone)').matches)
      && window.isSecureContext && window.caches && window.AudioWorkletNode
      && window.AudioContext && window.Worker && window.WebAssembly
      && window.navigator?.mediaDevices?.getUserMedia;
    const Recognition = plugin ? nativeRecognition(plugin) : pwa ? pwaRecognition() : [window.SpeechRecognition, window.webkitSpeechRecognition].find(
      candidate => candidate && typeof candidate.available === 'function'
        && 'processLocally' in candidate.prototype,
    );
    let language;
    let downloadable;
    let enabled = false;
    let preferred = false;
    if (pwa) {
      try {
        preferred = window.localStorage.getItem(PWA_MICROPHONE_KEY) === 'on';
      } catch {
        // Settings still work for the current session without storage.
      }
    }
    let restorePending = preferred;
    let listeningAllowed = false;
    let preparing = false;
    let attempts = 0;
    let recognition;
    let timeout;

    function report(state) {
      onStatus({ state, enabled, selected: enabled || preferred, canPrepare: Boolean(downloadable && !preparing) });
    }

    function stop() {
      clearTimeout(timeout);
      const previous = recognition;
      recognition = null;
      try {
        previous?.abort();
      } catch {
        // Recognition is optional. A browser failure must not block the dealer.
      }
    }

    function disable(state) {
      enabled = false;
      stop();
      Recognition.releaseMicrophone?.();
      report(state);
    }

    function retry(reason) {
      stop();
      if (attempts >= MAX_ATTEMPTS) {
        if (reason === 'timeout') disable('error');
        else report('waiting');
        return;
      }
      report('waiting');
      timeout = setTimeout(listen, RETRY_DELAY_MS);
    }

    function listen() {
      if (!enabled || !listeningAllowed || recognition) return;
      attempts += 1;
      report('starting');

      try {
        const session = new Recognition();
        recognition = session;
        session.lang = language;
        session.processLocally = true;
        session.continuous = false;
        session.interimResults = false;
        session.onstart = () => {
          if (recognition !== session) return;
          clearTimeout(timeout);
          if (!pwa) timeout = setTimeout(() => retry('idle'), LISTEN_TIMEOUT_MS);
          report('listening');
        };
        session.onresult = event => {
          if (recognition !== session) return;
          const result = event.results[event.resultIndex];
          if (!result?.isFinal) return;
          const command = result[0].transcript.toLowerCase()
            .replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '');
          if (command === 'buenas') onPause();
        };
        session.onend = () => {
          if (recognition === session) retry('idle');
        };
        session.onerror = ({ error }) => {
          if (recognition !== session) return;
          if (error === 'no-speech' || error === 'aborted') retry('idle');
          else if (error === 'not-allowed' || error === 'service-not-allowed') disable('blocked');
          else if (error === 'language-not-supported') disable('unavailable');
          else disable('error');
        };
        timeout = setTimeout(() => retry('timeout'), (plugin || pwa) ? 10000 : START_TIMEOUT_MS);
        session.start();
      } catch {
        retry('timeout');
      }
    }

    function setListening(allowed, holdMicrophone = false) {
      if (listeningAllowed !== allowed) {
        listeningAllowed = allowed;
        attempts = 0;
        if (allowed) listen();
        else {
          stop();
          if (enabled) report('waiting');
        }
      }
      if (!allowed && !holdMicrophone) Recognition?.releaseMicrophone?.();
    }

    const localOptions = lang => ({ langs: [lang], processLocally: true });

    function savePreference(value) {
      if (!pwa) return;
      preferred = value;
      restorePending = false;
      try {
        if (value) window.localStorage.setItem(PWA_MICROPHONE_KEY, 'on');
        else window.localStorage.removeItem(PWA_MICROPHONE_KEY);
      } catch {
        // Settings still work for the current session without storage.
      }
    }

    async function toggle() {
      if (!Recognition || preparing) return;
      if (enabled || preferred) {
        savePreference(false);
        disable('off');
      } else {
        await enable();
      }
    }

    function restore() {
      if (!restorePending || enabled || preparing) return;
      restorePending = false;
      void enable();
    }

    async function enable() {
      preparing = true;
      language = null;
      downloadable = null;
      report('checking');
      try {
        Recognition.primeAudio?.();
        for (const lang of pwa ? ['es'] : SPANISH_LANGUAGES) {
          const status = await Recognition.available(localOptions(lang));
          if (status === 'available') {
            language = lang;
            break;
          }
          if (!downloadable && status === 'downloadable' && typeof Recognition.install === 'function') {
            downloadable = lang;
          }
        }
        if (language && (plugin || pwa) && !(await Recognition.authorize())) {
          report('blocked');
          return;
        }
      } catch {
        language = null;
        downloadable = null;
      } finally {
        preparing = false;
      }

      if (!language) {
        report(downloadable ? 'needsPack' : 'unavailable');
        return;
      }
      downloadable = null;
      enabled = true;
      savePreference(true);
      attempts = 0;
      report('waiting');
      listen();
    }

    async function prepare() {
      if (!downloadable || preparing) return;
      preparing = true;
      report('preparing');
      let ready = false;
      try {
        ready = await Recognition.install(localOptions(downloadable));
      } catch {
        // Keep manual play available and let the player retry the preparation.
      } finally {
        preparing = false;
      }
      if (ready) downloadable = null;
      report(ready ? 'ready' : 'prepareFailed');
    }

    report(Recognition ? (preferred ? 'restore' : 'off') : 'unsupported');
    return { setListening, toggle, prepare, restore, native: Boolean(plugin), keyword: Boolean(pwa), get enabled() { return enabled; } };
  }

  window.LoteriaVoicePause = { create };
})();
