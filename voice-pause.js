(() => {
  'use strict';

  const SPANISH_LANGUAGES = ['es-MX', 'es-ES', 'es'];
  const MAX_ATTEMPTS = 2;
  const RETRY_DELAY_MS = 200;
  const START_TIMEOUT_MS = 3000;
  const LISTEN_TIMEOUT_MS = 8000;

  function create({ onPause, onStatus }) {
    const Recognition = [window.SpeechRecognition, window.webkitSpeechRecognition].find(
      candidate => candidate && typeof candidate.available === 'function'
        && 'processLocally' in candidate.prototype,
    );
    let language;
    let downloadable;
    let enabled = false;
    let listeningAllowed = false;
    let preparing = false;
    let attempts = 0;
    let recognition;
    let timeout;

    function report(state) {
      onStatus({ state, enabled, canPrepare: Boolean(downloadable && !preparing) });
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
          timeout = setTimeout(() => retry('idle'), LISTEN_TIMEOUT_MS);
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
        timeout = setTimeout(() => retry('timeout'), START_TIMEOUT_MS);
        session.start();
      } catch {
        retry('timeout');
      }
    }

    function setListening(allowed) {
      if (listeningAllowed === allowed) return;
      listeningAllowed = allowed;
      attempts = 0;
      if (allowed) listen();
      else {
        stop();
        if (enabled) report('waiting');
      }
    }

    const localOptions = lang => ({ langs: [lang], processLocally: true });

    async function toggle() {
      if (!Recognition || preparing) return;
      if (enabled) {
        disable('off');
        return;
      }

      preparing = true;
      language = null;
      downloadable = null;
      report('checking');
      try {
        for (const lang of SPANISH_LANGUAGES) {
          const status = await Recognition.available(localOptions(lang));
          if (status === 'available') {
            language = lang;
            break;
          }
          if (!downloadable && status === 'downloadable' && typeof Recognition.install === 'function') {
            downloadable = lang;
          }
        }
      } catch {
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

    report(Recognition ? 'off' : 'unsupported');
    return { setListening, toggle, prepare, get enabled() { return enabled; } };
  }

  window.LoteriaVoicePause = { create };
})();
