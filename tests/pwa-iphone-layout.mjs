// Visual smoke test for installed-PWA layouts. Requires a local static server
// on port 8000 and geckodriver on port 4444.
const webdriver = 'http://127.0.0.1:4444';
const appUrl = 'http://127.0.0.1:8000/';

const devices = [
  { name: 'iphone-se', width: 375, height: 667, dpr: 2, safeTop: 20, safeBottom: 0 },
  { name: 'iphone-13-mini', width: 375, height: 812, dpr: 3, safeTop: 47, safeBottom: 34 },
  { name: 'iphone-15', width: 390, height: 844, dpr: 3, safeTop: 59, safeBottom: 34 },
  { name: 'iphone-18-pro', width: 402, height: 874, dpr: 3, safeTop: 62, safeBottom: 34 },
  { name: 'iphone-air', width: 420, height: 912, dpr: 3, safeTop: 62, safeBottom: 34 },
  { name: 'iphone-18-pro-max', width: 440, height: 956, dpr: 3, safeTop: 62, safeBottom: 34 },
  { name: 'iphone-duo-outer', width: 466, height: 678, dpr: 3, safeTop: 20, safeBottom: 21 },
  { name: 'iphone-duo-inner-portrait', width: 626, height: 890, dpr: 3, safeTop: 24, safeBottom: 21 },
  { name: 'iphone-18-pro-landscape', width: 874, height: 402, dpr: 3, safeTop: 0, safeBottom: 21, safeLeft: 62, safeRight: 62 },
  { name: 'iphone-18-pro-max-landscape', width: 956, height: 440, dpr: 3, safeTop: 0, safeBottom: 21, safeLeft: 62, safeRight: 62 },
  { name: 'iphone-duo-inner-landscape', width: 890, height: 626, dpr: 3, safeTop: 24, safeBottom: 21 },
  { name: 'ipad-mini-portrait', width: 744, height: 1133, dpr: 2, safeTop: 24, safeBottom: 20 },
  { name: 'ipad-air-portrait', width: 820, height: 1180, dpr: 2, safeTop: 24, safeBottom: 20 },
  { name: 'ipad-air-landscape', width: 1180, height: 820, dpr: 2, safeTop: 24, safeBottom: 20 },
  { name: 'ipad-pro-landscape', width: 1366, height: 1024, dpr: 2, safeTop: 24, safeBottom: 20 },
  { name: 'ipad-split-view', width: 507, height: 900, dpr: 2, safeTop: 24, safeBottom: 20 },
];

async function request(path, init = {}) {
  const response = await fetch(`${webdriver}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...init.headers },
  });
  const payload = await response.json();
  if (!response.ok || payload.value?.error) throw new Error(JSON.stringify(payload));
  return payload.value;
}

const created = await request('/session', {
  method: 'POST',
  body: JSON.stringify({
    capabilities: { alwaysMatch: {
      browserName: 'firefox',
      webSocketUrl: true,
      'moz:firefoxOptions': { args: ['-headless'], prefs: { 'media.autoplay.default': 0 } },
    } },
  }),
});
const sessionId = created.sessionId;
const socket = new WebSocket(created.capabilities.webSocketUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});

let commandId = 0;
function bidi(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++commandId;
    const receive = event => {
      const message = JSON.parse(event.data);
      if (message.id !== id) return;
      socket.removeEventListener('message', receive);
      if (message.type === 'error') reject(new Error(JSON.stringify(message)));
      else resolve(message.result);
    };
    socket.addEventListener('message', receive);
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function execute(script) {
  return await request(`/session/${sessionId}/execute/sync`, {
    method: 'POST',
    body: JSON.stringify({
      script: `return window.eval(${JSON.stringify(`(() => {\n${script}\n})()`)})`,
      args: [],
    }),
  });
}

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function waitFor(condition, message) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await execute(`return ${condition}`)) return;
    await sleep(50);
  }
  throw new Error(message);
}

async function verifyCallerPlayback() {
  await request(`/session/${sessionId}/url`, {
    method: 'POST', body: JSON.stringify({ url: appUrl }),
  });
  await waitFor(`navigator.serviceWorker.controller &&
    performance.getEntriesByType('navigation')[0]?.type === 'reload' &&
    document.getElementById('btn-start')?.disabled === false`, 'PWA did not initialize after service worker activation');
  const rangeServed = await execute(`
    return fetch('./audio/start.mp3', { headers: { Range: 'bytes=0-1' } }).then(async response => {
      return response.status === 206 && response.headers.get('Content-Range')?.startsWith('bytes 0-1/') &&
        (await response.arrayBuffer()).byteLength === 2;
    });
  `);
  if (!rangeServed) throw new Error('The service worker did not support the audio range request');
  await execute(`
    localStorage.setItem('loteria-preferences', JSON.stringify({ delayMs: 5000, speechEnabled: false }));
    localStorage.setItem('loteria-language', 'en');
    loadPreferences();
    for (let i = 0; i < 3; i += 1) document.getElementById('btn-faster').click();
  `);
  await execute("document.getElementById('btn-start').click()");
  await waitFor('typeof audioPlayer !== "undefined" && audioPlayer?.currentTime > 0', 'The recorded opener did not play');
  const introRates = await execute(`
    const originalRate = audioPlayer.playbackRate;
    document.getElementById('btn-faster').click();
    const fasterRate = audioPlayer.playbackRate;
    // Stretch both clips past the one-second deal interval to exercise the playback gate.
    audioPlayer.playbackRate = 0.25;
    audioPlayer.addEventListener('ended', () => {
      window.cardsLeftAtIntroEnd = remaining.length;
      audioPlayer.addEventListener('playing', () => {
        window.firstCardRate = audioPlayer.playbackRate;
        audioPlayer.playbackRate = 0.25;
      }, { once: true });
    }, { once: true });
    return { originalRate, fasterRate, preservesPitch: audioPlayer.preservesPitch };
  `);
  if (introRates.originalRate !== 1.3 || introRates.fasterRate !== 1.4 || !introRates.preservesPitch) {
    throw new Error(`Unexpected opener playback rates ${JSON.stringify(introRates)}`);
  }
  // Simulate an OS audio interruption while the opener is still playing.
  await execute(`
    window.interruptedAt = audioPlayer.currentTime;
    audioPlayer.pause();
  `);
  await waitFor(
    'remaining.length === 54 && !audioPlayer.paused && audioPlayer.currentTime > interruptedAt',
    'The interrupted opener did not resume before the first deal',
  );
  await sleep(1100);
  if (await execute('return remaining.length') !== 54) throw new Error('A card was dealt during the opener');
  await execute('audioPlayer.playbackRate = 2');
  await waitFor('window.firstCardRate && remaining.length === 53', 'The first recorded card call did not play');
  if (!await execute('return cardsLeftAtIntroEnd === 54 && firstCardRate === 1.4')) {
    throw new Error('The first card started before the opener ended or used the wrong rate');
  }
  await sleep(1100);
  if (await execute('return remaining.length') !== 53) throw new Error('A card was dealt over the previous call');
  await execute('audioPlayer.playbackRate = 2');
  await waitFor('remaining.length === 52', 'Dealing did not resume after the card call ended');
  const controlStates = await execute(`
    const control = document.getElementById('btn-start');
    const status = document.getElementById('game-status');
    const card = document.querySelector('#current-card img');
    const playing = control.textContent;
    control.click();
    const paused = control.textContent;
    const pausedStatus = status.textContent;
    const keptCard = card === document.querySelector('#current-card img');
    control.click();
    return [document.documentElement.lang, playing, paused, control.textContent, pausedStatus, keptCard, status.textContent];
  `);
  if (controlStates.join(',') !== 'es,Pausar,Continuar,Pausar,Pausado,true,') {
    throw new Error(`Unexpected play control states ${controlStates.join(',')}`);
  }
  await execute("document.getElementById('btn-restart').click()");
  await waitFor(
    "remaining.length === 54 && audioPlayer.currentSrc.endsWith('/audio/start.mp3') && audioPlayer.currentTime > 0",
    'Restart did not start a new round with the opener',
  );
  await execute(`
    window.fallbackCall = null;
    speakCall = async text => { window.fallbackCall = text; };
    audioPlayer.play = function () {
      if (this.src.endsWith('/audio/start.mp3')) {
        return Promise.reject(new DOMException('Interrupted', 'NotAllowedError'));
      }
      return HTMLMediaElement.prototype.play.call(this);
    };
    audioPlayer.pause();
  `);
  await waitFor('remaining.length === 53', 'Restart did not resume dealing');
  if (!await execute("return fallbackCall === 'Corre y se va con'")) {
    throw new Error('The interrupted opener did not use speech when playback could not resume');
  }
  await execute(`
    delete audioPlayer.play;
    stopCaller();
    remaining.splice(1);
    dealOne();
    window.lastCard = document.querySelector('#current-card img');
  `);
  await waitFor("gameStatus.textContent === 'Mazo terminado' && btnStart.textContent === 'Nueva partida'",
    'The completed round did not show its status and next-round action');
  if (!await execute("return lastCard && lastCard === document.querySelector('#current-card img')")) {
    throw new Error('Finishing the deck replaced the last card');
  }
  await execute(`
    window.fallbackCall = null;
    document.getElementById('btn-start').click();
  `);
  await waitFor(
    "audioPlayer.currentSrc.endsWith('/audio/start.mp3') && audioPlayer.currentTime > 0",
    'The opener did not start before the silent stall test',
  );
  await execute(`
    audioPlayer.addEventListener('pause', event => event.stopImmediatePropagation(), { capture: true, once: true });
    audioPlayer.pause();
  `);
  await sleep(5000);
  await waitFor(
    "fallbackCall === 'Corre y se va con' && remaining.length < 54",
    'The dealer stayed blocked after playback silently stopped',
  );
  await execute("localStorage.removeItem('loteria-preferences'); localStorage.removeItem('loteria-language')");
  console.log('Caller playback passed');
}

async function verifySettings(context) {
  const url = `${appUrl}?ai=dev`;
  const { script: microphonePreload } = await bidi('script.addPreloadScript', {
    contexts: [context],
    functionDeclaration: `() => {
      window.microphoneRequests = 0;
      // Model a browser that exposes recognition without the on-device controls.
      class BrowserManagedRecognition {
        start() { window.microphoneRequests += 1; }
      }
      window.SpeechRecognition = BrowserManagedRecognition;
      window.webkitSpeechRecognition = BrowserManagedRecognition;
      navigator.mediaDevices.getUserMedia = () => {
        window.microphoneRequests += 1;
        return Promise.reject(new Error('Unexpected microphone request'));
      };
    }`,
  });
  await bidi('browsingContext.setViewport', { context, viewport: { width: 320, height: 667 } });
  await bidi('browsingContext.navigate', { context, url, wait: 'complete' });
  await waitFor('!btnStart.disabled && cardMetadataByFile.size === 54', 'The Settings test could not load the deck');

  const idleSettings = await execute(`
    btnSettings.click();
    const themeSelect = document.getElementById('theme-select');
    themeSelect.value = 'dark';
    themeSelect.dispatchEvent(new Event('change'));
    return !started && gameScreen.hidden && !settingsScreen.hidden
      && supportScreen.hidden && !settingsScreen.querySelector('#btn-supporter, a[href*="ko-fi.com"]')
      && document.activeElement === settingsHeading && themeSelect.labels[0].textContent === 'Tema de color'
      && document.documentElement.scrollWidth === innerWidth;
  `);
  if (!idleSettings) throw new Error('Settings did not open correctly on a narrow viewport');
  const unavailableVoice = await execute(`
    return microphoneControls.hidden && microphoneStatus.textContent.includes('no disponible')
      && microphoneRequests === 0;
  `);
  if (!unavailableVoice) throw new Error('Settings exposed unsupported voice recognition or requested the microphone');
  await execute('btnCloseSettings.click()');
  await waitFor('settingsScreen.hidden && document.activeElement === btnSettings && !started',
    'Returning from Settings started a round or lost focus');
  await bidi('browsingContext.navigate', { context, url, wait: 'complete' });
  await waitFor(`!btnStart.disabled && document.getElementById('theme-select').value === 'dark' && document.documentElement.dataset.theme === 'dark'
    && cardMetadataByFile.size === 54`, 'The theme did not persist');

  await execute('btnSupport.click()');
  if (!await execute(`
    return !supportScreen.hidden && settingsScreen.hidden && gameScreen.hidden
      && document.activeElement === supportHeading
      && supportScreen.querySelector('a[href="https://ko-fi.com/itshaysus"]')
      && !document.getElementById('btn-supporter').hidden
      && document.documentElement.scrollWidth === innerWidth;
  `)) {
    throw new Error('Apoyar did not open the Ko-fi link and ad dismissal');
  }
  await execute('btnCloseSupport.click()');
  await waitFor('supportScreen.hidden && document.activeElement === btnSupport',
    'Returning from Apoyar lost focus');
  await execute(`
    btnSupport.click();
    document.getElementById('btn-supporter').click();
  `);
  await waitFor(`btnSupport.hidden && document.getElementById('btn-supporter').hidden
    && document.getElementById('game-ad-banner').hidden
    && localStorage.getItem('loteria-kofi-supporter') === 'true'`, 'Dismissing ads did not hide Apoyar');
  await execute('btnCloseSupport.click()');
  await waitFor('supportScreen.hidden && document.activeElement === btnSettings',
    'Returning after dismissal did not focus Ajustes');
  await bidi('browsingContext.navigate', { context, url, wait: 'complete' });
  await waitFor('!btnStart.disabled && btnSupport.hidden && supportScreen.hidden', 'Ad dismissal did not persist');

  const manualControls = await execute(`
    announce = () => {};
    delayMs = 60000;
    btnStart.click();
    const canStart = started && !paused && !btnStart.disabled;
    btnStart.click();
    const canPause = paused && !btnStart.disabled;
    btnStart.click();
    return canStart && canPause && started && !paused && !btnStart.disabled && microphoneRequests === 0;
  `);
  if (!manualControls) throw new Error('Unsupported voice recognition interfered with manual start, pause, or resume');

  await execute(`
    dealOne();
    dealOne();
    window.beforeSettings = {
      count: remainingLabel.textContent,
      card: cardContent.firstElementChild,
      history: dealtStrip.firstElementChild,
      next: remaining[0],
    };
    window.sameRound = () => remainingLabel.textContent === beforeSettings.count
      && cardContent.firstElementChild === beforeSettings.card && dealtStrip.firstElementChild === beforeSettings.history
      && remaining[0] === beforeSettings.next;
    btnAi.click();
    window.LoteriaAi = { requestClue: () => new Promise(resolve => { window.resolveClue = resolve; }) };
    dealOne();
    btnSettings.click();
    for (const key of ['r', ' ', '<', '>']) {
      settingsHeading.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    }
    resolveClue({ clue: 'Pista de prueba', source: 'fallback' });
  `);
  await waitFor('pendingClue?.result && paused && timerId === null && clueContent.hidden && sameRound() && delayMs === 60000',
    'A pending clue or a game shortcut changed the round in Settings');
  await execute('history.back()');
  await waitFor('settingsScreen.hidden && paused && sameRound() && document.activeElement === btnSettings',
    'Browser Back did not restore the paused round');

  await execute('btnStart.click()');
  await waitFor('!clueContent.hidden && !paused && sameRound()', 'Resume did not display the pending clue');
  await execute(`
    btnSettings.click();
    settingsHeading.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  `);
  await waitFor('settingsScreen.hidden && paused && !cardContent.hidden && clueContent.hidden && sameRound()',
    'Escape did not restore the previous card after pausing a displayed clue');
  await sleep(1900);
  if (!await execute('return sameRound()')) throw new Error('A paused clue revealed its card');
  await execute('btnStart.click()');
  await waitFor('!pendingClue && dealt.length === 3 && dealt.at(-1) === beforeSettings.next && remaining.length === 51',
    'Resume did not reveal the reserved card exactly once');
  await execute(`
    localStorage.removeItem('loteria-theme');
    localStorage.removeItem('loteria-kofi-supporter');
  `);
  await bidi('script.removePreloadScript', { script: microphonePreload });
  console.log('Settings navigation, unsupported microphone fallback, theme, and pending-clue pause passed');
}

async function verifyDeckArtwork(context) {
  await bidi('browsingContext.navigate', { context, url: appUrl, wait: 'complete' });
  await waitFor('!btnStart.disabled', 'The artwork test could not load the deck');
  const classic = await execute(`
    window.calls = [];
    announce = name => calls.push(name);
    delayMs = 60000;
    btnStart.click();
    dealOne();
    dealOne();
    window.original = { dealt: [...dealt], remaining: [...remaining], count: remainingLabel.textContent };
    return deckSelect.value === 'classic' && !cardContent.querySelector('.accessible-card')
      && cardContent.querySelector('img').src === new URL(dealt.at(-1), location.href).href;
  `);
  if (!classic) throw new Error('A fresh profile did not use Classic artwork');

  await execute(`
    btnSettings.click();
    deckSelect.value = 'accessible';
    deckSelect.dispatchEvent(new Event('change'));
    btnCloseSettings.click();
  `);
  await waitFor('settingsScreen.hidden && cardContent.querySelector("img")?.naturalWidth > 0'
    + ' && dealtStrip.querySelector("img")?.naturalWidth > 0', 'Accessible artwork did not load');

  const switched = await execute(`
    const current = cardContent.querySelector('.accessible-card');
    const previous = dealtStrip.querySelector('.accessible-card');
    const matchingArt = (frame, card) => {
      const img = frame?.querySelector('img');
      const name = getCardNameFromSrc(card);
      return img?.src === new URL(getCardArtUrl(card, 'accessible'), location.href).href && img.alt === name
        && frame.querySelector('.accessible-card-name').textContent === name;
    };
    return matchingArt(current, original.dealt.at(-1)) && matchingArt(previous, original.dealt[0])
      && remainingLabel.textContent === original.count && String(dealt) === String(original.dealt)
      && String(remaining) === String(original.remaining) && paused && calls.length === 3
      && document.documentElement.scrollWidth === innerWidth;
  `);
  if (!switched) throw new Error('Switching artwork changed the round or used the wrong images');

  await execute("cardContent.querySelector('img').dispatchEvent(new Event('error'))");
  if (!await execute("return cardContent.querySelector('img').src === new URL(dealt.at(-1), location.href).href")) {
    throw new Error('Missing alternate artwork did not fall back to Classic');
  }

  await execute(`
    btnSettings.click();
    deckSelect.value = 'narda-ai';
    deckSelect.dispatchEvent(new Event('change'));
    btnCloseSettings.click();
  `);
  await waitFor('settingsScreen.hidden && cardContent.querySelector("img")?.naturalWidth > 0'
    + ' && dealtStrip.querySelector("img")?.naturalWidth > 0', 'Narda artwork did not load');

  const narda = await execute(`
    const matchingArt = (frame, card) => {
      const img = frame.querySelector('img');
      const src = './Cards/narda-ai/' + encodeURIComponent(getFileNameFromSrc(card));
      return img.src === new URL(src, location.href).href && img.alt === getCardNameFromSrc(card);
    };
    return matchingArt(cardContent, original.dealt.at(-1)) && matchingArt(dealtStrip, original.dealt[0])
      && remainingLabel.textContent === original.count && String(dealt) === String(original.dealt)
      && String(remaining) === String(original.remaining) && paused && calls.length === 3;
  `);
  if (!narda) throw new Error('Narda artwork changed the round or used the wrong images');

  await execute('btnStart.click(); dealOne()');
  if (!await execute("return dealt.at(-1) === original.remaining[0] && calls.at(-1) === getCardNameFromSrc(dealt.at(-1))")) {
    throw new Error('The artwork selection changed the next card or caller name');
  }

  await bidi('browsingContext.navigate', { context, url: appUrl, wait: 'complete' });
  await waitFor("!btnStart.disabled && deckSelect.value === 'narda-ai'", 'The Narda artwork preference did not persist');
  await execute(`
    deckSelect.value = 'classic-animation';
    deckSelect.dispatchEvent(new Event('change'));
    btnStart.click();
    dealOne();
  `);
  await waitFor(`cardContent.querySelector('img')?.naturalWidth > 0
    && new URL(cardContent.querySelector('img').src).pathname.includes('/Cards/classic-animation/')`,
    'The animated Classic artwork did not load');
  await bidi('browsingContext.navigate', { context, url: appUrl, wait: 'complete' });
  await waitFor("!btnStart.disabled && deckSelect.value === 'classic-animation'", 'The animated artwork preference did not persist');
  await execute(`
    deckSelect.value = 'dibujado-a-mano';
    deckSelect.dispatchEvent(new Event('change'));
    btnStart.click();
    dealOne();
  `);
  await waitFor(`cardContent.querySelector('img')?.naturalWidth > 0
    && new URL(cardContent.querySelector('img').src).pathname.includes('/Cards/dibujado-a-mano/')
    && cardContent.querySelector('img').src.endsWith('.jpg')`,
    'The original hand-drawn JPG artwork did not load');
  const cached = await execute(`
    return preloadDeck().then(async () => {
      const artwork = ['classic', 'accessible', 'dibujado-a-mano', 'narda-ai', 'classic-animation'];
      const responses = await Promise.all(fullDeck.flatMap(card => artwork.map(style => getCardArtUrl(card, style)))
        .map(url => caches.match(url)));
      return responses.every(response => response?.ok);
    });
  `);
  if (!cached) throw new Error('The service worker did not cache all artwork sets');
  await bidi('browsingContext.navigate', { context, url: appUrl, wait: 'complete' });
  await waitFor("!btnStart.disabled && deckSelect.value === 'dibujado-a-mano'", 'The hand-drawn artwork preference did not persist');
  await execute("localStorage.removeItem('loteria-deck-art')");
  console.log('Artwork selection, fallback, and offline asset cache passed');
}

async function verifyCallerVoices(context) {
  const { script: callerPreload } = await bidi('script.addPreloadScript', {
    contexts: [context],
    functionDeclaration: `() => {
      const fetchAsset = window.fetch;
      window.fetch = (url, options) => {
        const path = new URL(url, location.href).pathname;
        if (path.endsWith('/audio/callers.json')) return Promise.resolve(Response.json(['adult-woman', 'girl']));
        if (path.includes('/audio/callers/')) {
          const missing = path.endsWith('/girl/El%20Gallo.mp3');
          return Promise.resolve(new Response('test clip', { status: missing ? 404 : 200 }));
        }
        return fetchAsset(url, options);
      };
    }`,
  });
  await bidi('browsingContext.navigate', { context, url: appUrl, wait: 'complete' });
  await waitFor(`!btnStart.disabled && !callerSelect.querySelector('[value="adult-woman"]').disabled`,
    'A complete approved caller pack was not available');
  const defaultCaller = await execute(`
    return callerSelect.value === 'original' && callerSelect.selectedOptions[0].textContent.includes('Hombre')
      && callerSelect.querySelector('[value="girl"]').disabled && callerSelect.querySelector('[value="boy"]').disabled
      && callerSelect.options.length === 4;
  `);
  if (!defaultCaller) throw new Error('Hombre was not selected or an incomplete or unapproved voice was available');

  await execute(`
    window.callAttempts = [];
    window.holdTestCall = false;
    playRecordedCall = (url, signal) => {
      callAttempts.push(url);
      if (holdTestCall) {
        holdTestCall = false;
        return new Promise(resolve => {
          window.finishTestCall = resolve;
          signal.addEventListener('abort', () => resolve(false), { once: true });
        });
      }
      return Promise.resolve(!url.includes('/adult-woman/') || url.endsWith('/preview.mp3'));
    };
    delayMs = 60000;
    btnStart.click();
  `);
  await waitFor('!callerController', 'The Original intro did not finish');
  const liveCall = await execute(`
    holdTestCall = true;
    dealOne();
    window.remainingBeforePreview = remaining.length;
    window.cardBeforePreview = dealt.at(-1);
    btnSettings.click();
    callerSelect.value = 'adult-woman';
    callerSelect.dispatchEvent(new Event('change'));
    btnCallerPreview.click();
    return paused && btnCallerPreview.disabled && callAttempts.length === 2
      && callAttempts[0] === './audio/start.mp3' && !callerController.signal.aborted;
  `);
  if (!liveCall) throw new Error('Changing voices or previewing interrupted a live call');
  await execute('finishTestCall(true)');
  await waitFor('!btnCallerPreview.disabled', 'The preview stayed disabled after the call');
  await execute('btnCallerPreview.click()');
  await waitFor('!callerController && callAttempts.at(-1).endsWith("/adult-woman/preview.mp3")', 'The selected voice was not previewed');
  const sameRound = await execute(`
    return paused && remaining.length === remainingBeforePreview && dealt.at(-1) === cardBeforePreview;
  `);
  if (!sameRound) throw new Error('Preview changed the round');

  await execute('btnCloseSettings.click()');
  await waitFor('settingsScreen.hidden && paused', 'Closing Settings resumed the round automatically');
  await execute('btnStart.click(); dealOne()');
  await waitFor('!callerController && remaining.length === remainingBeforePreview - 1', 'A failed alternate call blocked the round');
  const fallback = await execute(`
    const card = getCardNameFromSrc(dealt.at(-1));
    return callAttempts.at(-2) === getAudioUrl(card, 'adult-woman') && callAttempts.at(-1) === getAudioUrl(card);
  `);
  if (!fallback) throw new Error('A failed caller clip did not fall back to the matching Original clip');
  await execute('btnRestart.click()');
  await waitFor('!callerController && callAttempts.at(-1) === "./audio/start.mp3"', 'Restart changed the Original intro');

  await bidi('browsingContext.navigate', { context, url: appUrl, wait: 'complete' });
  await waitFor(`!btnStart.disabled && callerSelect.value === 'adult-woman'`, 'The available caller selection was lost on reload');
  await execute("localStorage.removeItem('loteria-caller')");
  await bidi('script.removePreloadScript', { script: callerPreload });
  console.log('Caller availability, preview, fallback, restart, and persistence passed');
}

async function verifyGameScrollLock(context) {
  await bidi('browsingContext.setViewport', { context, viewport: { width: 320, height: 667 } });
  await bidi('browsingContext.navigate', { context, url: appUrl, wait: 'complete' });
  await waitFor('!btnStart.disabled && dealtPageSize > 1', 'The no-scroll game did not initialize');
  const canReview = await execute(`
    announce = () => {};
    delayMs = 60000;
    btnStart.click();
    for (let i = 0; i < fullDeck.length; i++) dealOne();
    const visibleCards = () => [...dealtStrip.querySelectorAll('img')].map(image => image.src);
    const expected = dealt.slice(0, -1).reverse().map(card => new URL(card, location.href).href);
    const seen = visibleCards();
    const firstPage = [...seen];
    for (let i = dealtPageSize; i < expected.length; i += dealtPageSize) {
      btnDealtOlder.click();
      seen.push(...visibleCards());
    }
    const reachedEnd = btnDealtOlder.getAttribute('aria-disabled') === 'true';
    for (let i = dealtPageSize; i < expected.length; i += dealtPageSize) btnDealtNewer.click();
    const root = document.documentElement;
    return reachedEnd && seen.join() === expected.join() && visibleCards().join() === firstPage.join()
      && getComputedStyle(root).overflowY === 'hidden' && getComputedStyle(gameScreen).touchAction === 'none'
      && getComputedStyle(dealtStrip).overflowX === 'clip'
      && root.scrollHeight === innerHeight && root.scrollWidth === innerWidth
      && btnStart.getBoundingClientRect().bottom <= innerHeight;
  `);
  if (!canReview) throw new Error('The game scrolled or some dealt cards could not be reviewed');
  await execute('btnSettings.click()');
  if (!await execute("return getComputedStyle(document.documentElement).overflowY === 'visible'")) {
    throw new Error('The game scroll lock carried over to Ajustes');
  }
  await execute('btnCloseSettings.click()');
  await waitFor('!gameScreen.hidden', 'The game did not reopen after checking Ajustes');
  console.log('Game scroll lock, full dealt-card history, and Settings scrolling passed');
}

const tree = await bidi('browsingContext.getTree', {});
const context = tree.contexts[0].context;
const outputDir = '/tmp/loteria-iphone-layouts';
await Deno.mkdir(outputDir, { recursive: true });
const results = [];
let savedTheme = 'system';

try {
  await verifyCallerPlayback();
  await verifySettings(context);
  await verifyDeckArtwork(context);
  await verifyCallerVoices(context);
  await verifyGameScrollLock(context);
  for (const device of devices.flatMap(device =>
    ['light', 'dark'].map(theme => ({ ...device, theme }))
  )) {
    await bidi('browsingContext.setViewport', {
      context,
      viewport: { width: device.width, height: device.height },
      devicePixelRatio: device.dpr,
    });
    await bidi('browsingContext.navigate', { context, url: appUrl, wait: 'complete' });
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const ready = await execute(`return document.getElementById('remaining-label')?.textContent.includes('54')`);
      if (ready) break;
      await sleep(100);
    }
    const restoredTheme = await execute(`
      const preference = document.getElementById('theme-select').value;
      const expected = preference === 'system'
        ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
        : preference;
      return document.documentElement.dataset.theme === expected ? preference : null;
    `);
    if (restoredTheme !== savedTheme) throw new Error('The color theme did not survive navigation');
    await execute(`
      const theme = document.getElementById('theme-select');
      theme.value = '${device.theme}';
      theme.dispatchEvent(new Event('change'));
      document.documentElement.style.setProperty('--safe-top', '${device.safeTop || 0}px');
      document.documentElement.style.setProperty('--safe-bottom', '${device.safeBottom || 0}px');
      document.documentElement.style.setProperty('--safe-left', '${device.safeLeft || 0}px');
      document.documentElement.style.setProperty('--safe-right', '${device.safeRight || 0}px');
      // Playback is tested above. Render the layout with cards immediately.
      announce = () => {};
      document.getElementById('btn-start').click();
      dealOne();
      dealOne();
      document.getElementById('btn-start').click();
    `);
    savedTheme = device.theme;
    await sleep(200);
    const metrics = await execute(`
      const visible = element => !element.hidden && getComputedStyle(element).display !== 'none';
      const rect = element => {
        const value = element.getBoundingClientRect();
        return { x: value.x, y: value.y, width: value.width, height: value.height, bottom: value.bottom, right: value.right };
      };
      const buttons = [...document.querySelectorAll('.controls .btn, #btn-settings, #btn-support')].filter(visible);
      const image = document.querySelector('#current-card img');
      return {
        viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
        document: { width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight },
        theme: document.documentElement.dataset.theme,
        currentCard: rect(document.getElementById('current-card')),
        cardImage: image ? rect(image) : null,
        dealt: rect(document.querySelector('.dealt-section')),
        controls: rect(document.querySelector('.controls')),
        dealtCards: [...document.querySelectorAll('.dealt-strip .card-frame')].map(rect),
        buttons: buttons.map(button => ({ id: button.id, ...rect(button) })),
        smallTargets: buttons.filter(button => {
          const box = button.getBoundingClientRect();
          return box.width < 44 || box.height < 44;
        }).map(button => button.id),
        aiVisible: visible(document.getElementById('btn-ai')),
        imageLoaded: Boolean(image && image.complete && image.naturalWidth),
        remaining: document.getElementById('remaining-label').textContent,
      };
    `);
    const screenshot = await request(`/session/${sessionId}/screenshot`);
    await Deno.writeFile(`${outputDir}/${device.name}-${device.theme}.png`, Uint8Array.from(atob(screenshot), character => character.charCodeAt(0)));
    const overflow = metrics.document.width > device.width || metrics.document.height > device.height;
    const bounds = metrics.currentCard.bottom > device.height + 0.5 || metrics.dealt.bottom > device.height + 0.5;
    const landscape = device.width > device.height;
    const compactLandscape = landscape && device.height <= 520;
    const sideBySide = (landscape && device.width >= 540) || (device.width >= 720 && device.height >= 610);
    const cardFits = metrics.cardImage &&
      metrics.cardImage.y >= metrics.currentCard.y &&
      metrics.cardImage.bottom <= metrics.currentCard.bottom + 0.5;
    const controlsFit = metrics.controls.bottom <= device.height + 0.5 &&
      (sideBySide ? metrics.controls.x >= metrics.currentCard.right : metrics.controls.y >= metrics.dealt.bottom);
    const pass = !overflow && !bounds && controlsFit && cardFits &&
      metrics.theme === device.theme && metrics.smallTargets.length === 0 &&
      !metrics.aiVisible && metrics.imageLoaded && metrics.remaining.includes('52') &&
      (!compactLandscape || (cardFits && metrics.dealt.height <= 72)) &&
      (device.width > 440 || metrics.dealtCards.every(card => card.width < 100));
    results.push({ device: device.name, pass, overflow, bounds, ...metrics });
  }
} finally {
  socket.close();
  await request(`/session/${sessionId}`, { method: 'DELETE' });
}

console.log(JSON.stringify(results, null, 2));
if (results.some(result => !result.pass)) Deno.exit(1);
