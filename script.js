/* Card Dealer PWA - Lotería Edition
 * Loads WebP card filenames from /Cards/cards.json
 * Controls: Restart (R), Faster(-1s, <), Slower(+1s, >), Pause (Space)
 * Default speed: 5s per card
 * Random deals without repeats while cards remain
 * Dealt cards shown at bottom in order (left→right)
 */

const DEFAULT_DELAY_MS = 5000; // 5s per card
const MIN_DELAY_MS = 1000;     // 1s per card minimum
const STORAGE_KEY = 'loteria-preferences';
const AI_API_URL = window.LOTERIA_AI_API_URL || '';
const AI_CLUES_AVAILABLE = window.LOTERIA_ENABLE_AI === true
  || new URLSearchParams(window.location.search).get('ai') === 'dev';
const AI_REQUEST_TIMEOUT_MS = 3500;
const CLUE_DISPLAY_MS = 1800;
const CALLER_STALL_TIMEOUT_MS = 5000;
const SPOKEN_CALL_TIMEOUT_MS = 8000;
const VOICE_PAUSE_GAP_MS = 2200;
const KEYWORD_VOICE_PAUSE_GAP_MS = 4500;
const ASSET_PRELOAD_CONCURRENCY = 4;
const UPCOMING_CARD_COUNT = 3;
const INTRO_CALL = 'Corre y se va con';

const DECK_STORAGE_KEY = 'loteria-deck-art';
const CALLER_STORAGE_KEY = 'loteria-caller';

// UI elements
const btnStart   = document.getElementById('btn-start');
const btnRestart = document.getElementById('btn-restart');
const btnFaster  = document.getElementById('btn-faster');
const btnSlower  = document.getElementById('btn-slower');
const btnAi      = document.getElementById('btn-ai');
const btnSettings = document.getElementById('btn-settings');
const btnSupport = document.getElementById('btn-support');
const btnCloseSettings = document.getElementById('btn-close-settings');
const btnCloseSupport = document.getElementById('btn-close-support');
const settingsScreen = document.getElementById('settings-screen');
const settingsHeading = document.getElementById('settings-heading');
const supportScreen = document.getElementById('support-screen');
const supportHeading = document.getElementById('support-heading');
const deckSelect = document.getElementById('deck-select');
const callerSelect = document.getElementById('caller-select');
const btnCallerPreview = document.getElementById('btn-caller-preview');
const callerStatus = document.getElementById('caller-status');
let loadingCallerPacks = false;
const gameScreen = document.getElementById('game-screen');
const gameMain = document.getElementById('game-main');
const gameAds = window.LoteriaAds;
const TEXT = {
  start: 'Iniciar', pause: 'Pausar', resume: 'Continuar', playAgain: 'Nueva partida',
  paused: 'Pausado', finished: 'Mazo terminado',
  boardCheck: 'Partida pausada para revisar el cartón.',
  aiOn: 'Pistas de IA: activadas', aiOff: 'Pistas de IA: desactivadas',
  aiSource: 'Pista de IA', fallbackSource: 'Pista incluida',
  speed: '{seconds} s / carta', remaining: 'Restantes: {count}',
  cardsPlaceholder: 'Preparando la partida…', startPlaceholder: 'La baraja está lista',
  loading: 'Cargando el mazo...',
  deckError: 'Error al cargar la lista de cartas.', noCards: 'No se encontraron cartas.',
};

function t(key, values = {}) {
  let text = TEXT[key] || key;
  for (const [name, value] of Object.entries(values)) text = text.replaceAll(`{${name}}`, value);
  return text;
}

const speedLabel     = document.getElementById('speed-label');
const remainingLabel = document.getElementById('remaining-label');
const cardContent    = document.getElementById('card-content');
const clueContent    = document.getElementById('clue-content');
const gameStatus     = document.getElementById('game-status');
const dealtStrip     = document.getElementById('dealt-strip');
const dealtPagination = document.getElementById('dealt-pagination');
const btnDealtNewer = document.getElementById('btn-dealt-newer');
const btnDealtOlder = document.getElementById('btn-dealt-older');
const deckPreview    = document.getElementById('deck-preview');

// State
let fullDeck = [];     // array of image URLs
let remaining = [];    // undealt
let dealt = [];        // dealt history
let dealtPage = 0;
let dealtPageSize = 1;
let delayMs = DEFAULT_DELAY_MS;
let paused = false;
let pauseReason = 'paused';
let timerId = null;
let nextDealAt = 0;
let speechVoice = null;
let audioPlayer = null;
let callerController = null;
let previewingCaller = false;
const assetPreloads = new Map();
let started = false;
let cardMetadataByFile = new Map();
let aiCluesEnabled = false;
let pendingClue = null;
let activePanel = null;
let closingPanel = false;

const microphoneControls = document.getElementById('microphone-controls');
const microphoneStatus = document.getElementById('microphone-status');
const gameMicrophoneStatus = document.getElementById('game-microphone-status');
const btnMicrophone = document.getElementById('btn-microphone');
const btnPrepareSpeech = document.getElementById('btn-prepare-speech');
const MICROPHONE_STATUS = {
  unsupported: 'Reconocimiento de voz en el dispositivo no disponible.',
  off: 'Micrófono desactivado.',
  restore: 'Preferencia guardada. El micrófono se activará al iniciar la partida.',
  checking: 'Comprobando el reconocimiento en español…',
  needsPack: 'El dispositivo necesita preparar el español. Este paso puede descargar un paquete de idioma.',
  preparing: 'Preparando el español…',
  ready: 'Español listo. Ya puedes activar el micrófono.',
  prepareFailed: 'No se pudo preparar el español. Puedes volver a intentarlo.',
  unavailable: 'El reconocimiento en español no está disponible en este dispositivo.',
  waiting: 'Micrófono activado. En espera.',
  starting: 'Iniciando el micrófono…',
  listening: 'Micrófono escuchando.',
  blocked: 'El micrófono no tiene permiso. Revisa los permisos en Ajustes.',
  error: 'No se pudo usar el micrófono. Puedes reactivarlo en Ajustes.',
};
const voicePause = window.LoteriaVoicePause?.create({
  onPause: () => setPaused(true, 'boardCheck'),
  onStatus: ({ state, enabled, selected = enabled, canPrepare }) => {
    microphoneControls.hidden = state === 'unsupported';
    microphoneStatus.textContent = MICROPHONE_STATUS[state];
    btnMicrophone.textContent = selected ? 'No usar micrófono' : 'Usar micrófono';
    btnPrepareSpeech.hidden = !canPrepare;
    gameMicrophoneStatus.hidden = !enabled && state !== 'blocked' && state !== 'error';
    gameMicrophoneStatus.textContent = MICROPHONE_STATUS[state];
    if (state === 'listening' && voicePause.keyword) {
      nextDealAt = Math.max(nextDealAt, performance.now() + KEYWORD_VOICE_PAUSE_GAP_MS);
      startTicker();
    }
  },
});

function syncVoicePause(){
  const active = started && !paused && remaining.length > 0
    && !gameScreen.hidden && document.visibilityState === 'visible';
  voicePause?.setListening(active && !callerController, active && !previewingCaller);
}

btnMicrophone.addEventListener('click', () => voicePause?.toggle());
btnPrepareSpeech.addEventListener('click', () => {
  btnMicrophone.focus();
  voicePause?.prepare();
});
document.addEventListener('visibilitychange', syncVoicePause);
window.addEventListener('pagehide', () => voicePause?.setListening(false));
window.addEventListener('pageshow', syncVoicePause);

function normalizeCardName(name){
  const raw = String(name || '').trim();
  if (!raw) return '';

  const withoutExtension = raw.replace(/\.[^/.]+$/, '');
  return withoutExtension;
}

// Labels
function updateLabels(){
  const speedSec = (delayMs / 1000).toLocaleString('es', { maximumFractionDigits: 1 });
  speedLabel.textContent = t('speed', { seconds: speedSec });
  remainingLabel.textContent = t('remaining', { count: remaining.length });
}

// Save preferences to localStorage
function savePreferences(){
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      delayMs,
    }));
  } catch (e) {
    console.warn('Could not save preferences:', e);
  }
}

// Load preferences from localStorage
function loadPreferences(){
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const { delayMs: savedDelay } = JSON.parse(saved);
      if (Number.isFinite(savedDelay) && savedDelay >= MIN_DELAY_MS) {
        delayMs = savedDelay;
      }
    }
  } catch (e) {
    console.warn('Could not load preferences:', e);
  }
}

function getCardArtUrl(card, artwork){
  if (artwork === 'classic') return card;
  const fileName = getFileNameFromSrc(card);
  const artworkFile = artwork === 'dibujado-a-mano' ? fileName.replace(/\.webp$/, '.jpg') : fileName;
  return `./Cards/${artwork}/${encodeURIComponent(artworkFile)}`;
}

function createCardFrame(card){
  const frame = document.createElement('div');
  frame.className = 'card-frame';

  const img = new Image();
  const name = getCardNameFromSrc(card);
  const artwork = deckSelect.value;
  const src = getCardArtUrl(card, artwork);
  img.alt = name;
  if (src !== card) img.addEventListener('error', () => { img.src = card; }, { once: true });
  img.src = src;
  if (artwork === 'accessible') {
    const face = document.createElement('div');
    face.className = 'accessible-card';
    const label = document.createElement('span');
    label.className = 'accessible-card-name';
    label.textContent = name;
    label.setAttribute('aria-hidden', 'true');
    face.append(img, label);
    frame.appendChild(face);
  } else {
    frame.appendChild(img);
  }

  return frame;
}

function renderDeckArtwork(){
  const current = dealt.at(-1);
  if (!current) return;
  cardContent.replaceChildren(createCardFrame(current));
  renderDealtPage();
}

function showPlaceholder(key, values = {}){
  if (key === 'startPlaceholder' || key === 'cardsPlaceholder') {
    const preview = deckPreview.content.cloneNode(true);
    preview.querySelector('.placeholder').textContent = t(key, values);
    cardContent.replaceChildren(preview);
    return;
  }
  const placeholder = document.createElement('div');
  placeholder.className = 'placeholder';
  placeholder.textContent = t(key, values);
  cardContent.replaceChildren(placeholder);
}

function showClue(clue, source){
  const wrapper = document.createElement('div');
  wrapper.className = 'clue-card';
  const text = document.createElement('p');
  text.className = 'clue-text';
  text.textContent = clue;
  const label = document.createElement('span');
  label.className = 'clue-source';
  label.textContent = source === 'model' ? t('aiSource') : t('fallbackSource');
  wrapper.append(text, label);
  clueContent.replaceChildren(wrapper);
  cardContent.hidden = true;
  clueContent.hidden = false;
}

function hideClue(){
  clueContent.hidden = true;
  cardContent.hidden = false;
}

// Show card
function showCurrentCard(src){
  cardContent.replaceChildren(createCardFrame(src));
  const cardName = getCardNameFromSrc(src);
  if (cardName) announce(cardName);
  startDealDelay();
}

function getFileNameFromSrc(src){
  try {
    const url = new URL(src, window.location.href);
    return decodeURIComponent(url.pathname.split('/').pop() || '');
  } catch (error) {
    return '';
  }
}

function getCardNameFromSrc(src){
  return normalizeCardName(getFileNameFromSrc(src));
}

function supportsSpeech(){
  return 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
}

function pickSpeechVoice(){
  const spanishVoices = window.speechSynthesis.getVoices().filter(voice => /^es([-_]|$)/i.test(voice.lang));
  const mexicanVoices = spanishVoices.filter(voice => /^es[-_]MX$/i.test(voice.lang));
  const isPremium = voice => /\b(premium|enhanced|natural|neural)\b/i.test(voice.name);
  return mexicanVoices.find(isPremium) || mexicanVoices[0]
    || spanishVoices.find(isPremium) || spanishVoices[0] || null;
}

function updateAiButton(){
  if (!btnAi) return;
  btnAi.hidden = !AI_CLUES_AVAILABLE;
  if (!AI_CLUES_AVAILABLE) {
    aiCluesEnabled = false;
    btnAi.disabled = true;
    btnAi.setAttribute('aria-pressed', 'false');
    return;
  }
  btnAi.textContent = aiCluesEnabled ? t('aiOn') : t('aiOff');
  btnAi.classList.toggle('is-active', aiCluesEnabled);
  btnAi.setAttribute('aria-pressed', String(aiCluesEnabled));
  btnAi.disabled = pendingClue !== null;
}

function getAudioUrl(name, caller = 'original'){
  const directory = caller === 'original' ? './audio' : `./audio/callers/${encodeURIComponent(caller)}`;
  return `${directory}/${encodeURIComponent(name)}.mp3`;
}

function preloadAsset(url, priority = 'low'){
  if (!assetPreloads.has(url)) {
    const request = fetch(url, { cache: 'force-cache', priority })
      .then(async response => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        if (!(await response.arrayBuffer()).byteLength) throw new Error('Empty asset');
        return true;
      })
      .catch(error => {
        assetPreloads.delete(url);
        console.warn(`[assets] Could not preload ${url}:`, error);
        return false;
      });
    assetPreloads.set(url, request);
  }
  return assetPreloads.get(url);
}

function getCardAssets(card){
  const artwork = deckSelect.value;
  const fallback = artwork === 'classic' ? 'accessible' : 'classic';
  return [getCardArtUrl(card, artwork), getAudioUrl(getCardNameFromSrc(card)), getCardArtUrl(card, fallback)];
}

function preloadUpcomingCards(){
  for (const card of remaining.slice(0, UPCOMING_CARD_COUNT)) {
    for (const url of getCardAssets(card)) void preloadAsset(url, 'high');
  }
}

async function preloadAssets(urls){
  let nextIndex = 0;
  let complete = true;

  async function worker(){
    while (nextIndex < urls.length) {
      if (!await preloadAsset(urls[nextIndex++])) complete = false;
    }
  }

  await Promise.all(Array.from({ length: ASSET_PRELOAD_CONCURRENCY }, worker));
  return complete;
}

function preloadDeck(){
  return preloadAssets(fullDeck.flatMap(getCardAssets));
}

function updateCallerStatus(){
  if (loadingCallerPacks) {
    callerStatus.textContent = 'Las otras voces pueden no estar disponibles mientras se cargan.';
    return;
  }
  const unavailable = [...callerSelect.options].some(option => option.disabled);
  callerStatus.textContent = unavailable ? 'Las voces nuevas requieren un paquete aprobado y completo.' : '';
}

async function loadCallerPacks(){
  loadingCallerPacks = true;
  updateCallerStatus();
  try {
    const response = await fetch('./audio/callers.json');
    if (!response.ok) return;
    const approved = await response.json();
    if (!Array.isArray(approved)) return;

    const names = fullDeck.map(getCardNameFromSrc);
    const available = [];
    for (const option of callerSelect.options) {
      if (!option.disabled || !approved.includes(option.value)) continue;
      const urls = ['preview', ...names].map(name => getAudioUrl(name, option.value));
      if (await preloadAssets(urls)) available.push(option);
    }
    for (const option of available) option.disabled = false;
    const saved = localStorage.getItem(CALLER_STORAGE_KEY);
    if (available.some(option => option.value === saved)) callerSelect.value = saved;
  } catch (error) {
    console.warn('[audio] Could not load caller packs:', error);
  } finally {
    loadingCallerPacks = false;
    updateCallerStatus();
  }
}

function shuffleDeck(){
  const cards = [...fullDeck];
  for (let i = cards.length - 1; i > 0; i -= 1) {
    const index = Math.floor(Math.random() * (i + 1));
    [cards[i], cards[index]] = [cards[index], cards[i]];
  }
  return cards;
}

function getCallerRate(){
  return Math.max(0.85, 1 + (DEFAULT_DELAY_MS - delayMs) / 10000);
}

function updateCallerRate(){
  if (!audioPlayer) return;
  const rate = getCallerRate();
  audioPlayer.defaultPlaybackRate = rate;
  audioPlayer.playbackRate = rate;
}

function playRecordedCall(url, signal){
  if (!audioPlayer) {
    audioPlayer = new Audio();
    audioPlayer.preservesPitch = true;
  }
  const player = audioPlayer;
  player.src = url;
  updateCallerRate();

  return new Promise(resolve => {
    let settled = false;
    let retried = false;
    let lastPosition = 0;
    const finished = () => finish(true);
    const failed = () => finish(false);
    let timeoutId = window.setTimeout(failed, CALLER_STALL_TIMEOUT_MS);

    function resetTimeout(){
      window.clearTimeout(timeoutId);
      timeoutId = window.setTimeout(failed, CALLER_STALL_TIMEOUT_MS);
    }

    function trackProgress(){
      if (player.currentTime === lastPosition) return;
      lastPosition = player.currentTime;
      resetTimeout();
    }

    function recoverPause(){
      // A natural ending can also fire pause. Let ended finish that call.
      if (!player.paused || player.ended) return;
      if (retried) {
        failed();
        return;
      }
      retried = true;
      resetTimeout();
      player.play().catch(failed);
    }

    function finish(played){
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      player.removeEventListener('ended', finished);
      player.removeEventListener('error', failed);
      player.removeEventListener('pause', recoverPause);
      player.removeEventListener('timeupdate', trackProgress);
      signal.removeEventListener('abort', failed);
      if (!played) player.pause();
      resolve(played);
    }

    player.addEventListener('ended', finished);
    player.addEventListener('error', failed);
    player.addEventListener('pause', recoverPause);
    player.addEventListener('timeupdate', trackProgress);
    signal.addEventListener('abort', failed);
    // Call play directly from the Start gesture so Safari enables this player for later cards.
    player.play().catch(failed);
  });
}

function unlockVoiceForSafari(){
  if (!supportsSpeech()) return;

  const unlockUtterance = new SpeechSynthesisUtterance('');
  unlockUtterance.lang = 'es-MX';
  unlockUtterance.volume = 0;
  window.speechSynthesis.resume();
  window.speechSynthesis.speak(unlockUtterance);
}

function speakCall(text, signal){
  if (!supportsSpeech()) return Promise.resolve();

  const synthesis = window.speechSynthesis;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = speechVoice?.lang || 'es-MX';
  utterance.rate = getCallerRate();
  if (speechVoice) utterance.voice = speechVoice;

  return new Promise(resolve => {
    let timeoutId = window.setTimeout(cancel, CALLER_STALL_TIMEOUT_MS);

    function finish(){
      window.clearTimeout(timeoutId);
      signal.removeEventListener('abort', cancel);
      utterance.onstart = utterance.onend = utterance.onerror = null;
      resolve();
    }

    function cancel(){
      finish();
      synthesis.cancel();
    }

    utterance.onstart = () => {
      window.clearTimeout(timeoutId);
      timeoutId = window.setTimeout(cancel, SPOKEN_CALL_TIMEOUT_MS);
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    signal.addEventListener('abort', cancel);
    synthesis.speak(utterance);
  });
}

function runCaller(play, preview = false){
  if (callerController) return;

  const controller = new AbortController();
  const { signal } = controller;
  callerController = controller;
  previewingCaller = preview;
  btnCallerPreview.disabled = true;
  syncVoicePause();
  stopTicker();
  play(signal)
    .catch(error => console.warn('[audio] Could not announce call:', error))
    .finally(() => {
      if (callerController !== controller) return;
      callerController = null;
      previewingCaller = false;
      btnCallerPreview.disabled = false;
      if (!preview && voicePause?.enabled && document.visibilityState === 'visible') {
        const gap = (voicePause.native || voicePause.keyword) ? KEYWORD_VOICE_PAUSE_GAP_MS : VOICE_PAUSE_GAP_MS;
        nextDealAt = Math.max(nextDealAt, performance.now() + gap);
      }
      startTicker();
    });
}

function announce(name, spokenText = name){
  const original = getAudioUrl(name);
  const clip = name === 'start' ? original : getAudioUrl(name, callerSelect.value);
  runCaller(async signal => {
    if (await playRecordedCall(clip, signal) || signal.aborted) return;
    if (clip !== original && await playRecordedCall(original, signal)) return;
    if (!signal.aborted) await speakCall(spokenText, signal);
  });
}

function stopCaller(){
  const controller = callerController;
  callerController = null;
  previewingCaller = false;
  btnCallerPreview.disabled = false;
  controller?.abort();
}

function renderDealtPage(){
  const total = Math.max(0, dealt.length - 1);
  const end = total - dealtPage * dealtPageSize;
  const start = Math.max(0, end - dealtPageSize);
  dealtStrip.replaceChildren(...dealt.slice(start, end).reverse().map(createCardFrame));
  dealtPagination.hidden = total <= dealtPageSize;
  btnDealtNewer.setAttribute('aria-disabled', String(dealtPage === 0));
  btnDealtOlder.setAttribute('aria-disabled', String(start === 0));
}

function updateDealtPageSize(){
  if (dealtStrip.clientWidth === 0) return;
  const style = getComputedStyle(dealtStrip);
  const columns = style.gridTemplateColumns.split(' ').length;
  const pageSize = columns * Number(style.getPropertyValue('--dealt-rows'));
  if (pageSize === dealtPageSize) return;
  dealtPage = Math.floor(dealtPage * dealtPageSize / pageSize);
  dealtPageSize = pageSize;
  renderDealtPage();
}

new ResizeObserver(updateDealtPageSize).observe(dealtStrip);
btnDealtNewer.addEventListener('click', () => {
  if (dealtPage === 0) return;
  dealtPage--;
  renderDealtPage();
});
btnDealtOlder.addEventListener('click', () => {
  if ((dealtPage + 1) * dealtPageSize >= dealt.length - 1) return;
  dealtPage++;
  renderDealtPage();
});

// Stop ticker
function stopTicker(){
  window.clearTimeout(timerId);
  timerId = null;
}

// The configured interval is the minimum time between deals, including the call.
function startTicker(){
  stopTicker();
  syncVoicePause();
  if (!started || pendingClue || callerController) return;
  if (remaining.length === 0) {
    started = false;
    paused = false;
    trackAnalytics('game_complete');
    updatePlayButton();
    return;
  }
  if (paused) return;
  timerId = window.setTimeout(() => {
    timerId = null;
    dealOne();
  }, Math.max(0, nextDealAt - performance.now()));
}

function startDealDelay(){
  nextDealAt = performance.now() + delayMs;
  startTicker();
}

function cancelPendingClue(){
  if (!pendingClue) return;
  window.clearTimeout(pendingClue.timer);
  pendingClue.controller.abort();
  pendingClue = null;
  hideClue();
  updateAiButton();
}

function presentPendingClue(){
  const clue = pendingClue;
  if (!clue?.result || paused) return;
  showClue(clue.result.clue, clue.result.source);
  clue.timer = window.setTimeout(() => {
    if (pendingClue !== clue || paused) return;
    pendingClue = null;
    hideClue();
    updateAiButton();
    revealNextCard();
  }, CLUE_DISPLAY_MS);
}

function setPaused(value, reason = 'paused'){
  if (!started || paused === value) return;
  paused = value;
  pauseReason = reason;
  updatePlayButton();
  if (paused) {
    syncVoicePause();
    stopTicker();
    if (pendingClue) {
      window.clearTimeout(pendingClue.timer);
      hideClue();
    }
  } else {
    startDealDelay();
    presentPendingClue();
  }
}

function beginGame(){
  if (started || fullDeck.length === 0) return;

  started = true;
  if (remaining.length !== fullDeck.length) remaining = shuffleDeck();
  dealt = [];
  dealtPage = 0;
  trackAnalytics('game_start');
  showPlaceholder('cardsPlaceholder');
  renderDealtPage();
  updateLabels();
  updatePlayButton();
  unlockVoiceForSafari();
  announce('start', INTRO_CALL);
  preloadUpcomingCards();
  startDealDelay();
}

function revealNextCard(){
  const card = remaining.shift();
  preloadUpcomingCards();
  dealt.push(card);
  dealtPage = 0;
  renderDealtPage();
  updateLabels();
  showCurrentCard(card);
}

// Reserve the next card until its clue has finished and the card can be revealed.
async function dealOne(){
  if (!started || paused || remaining.length === 0 || pendingClue || callerController) return;
  if (!aiCluesEnabled) {
    revealNextCard();
    return;
  }

  const metadata = cardMetadataByFile.get(getFileNameFromSrc(remaining[0]));
  if (!metadata || !window.LoteriaAi) {
    aiCluesEnabled = false;
    updateAiButton();
    revealNextCard();
    return;
  }

  const clue = { controller: new AbortController(), result: null, timer: null };
  pendingClue = clue;
  updateAiButton();
  try {
    clue.result = await window.LoteriaAi.requestClue({
      cardId: metadata.id,
      cardName: metadata.name,
      fallbackClue: metadata.builtInClue,
      apiUrl: AI_API_URL,
      timeoutMs: AI_REQUEST_TIMEOUT_MS,
      signal: clue.controller.signal,
    });
  } catch (error) {
    if (pendingClue !== clue) return;
    console.warn('[ai-clue] Unexpected request failure:', error);
    clue.result = { clue: metadata.builtInClue, source: 'fallback' };
  }
  if (pendingClue === clue) presentPendingClue();
}

function syncGameAds(){
  gameAds?.setPlaying(started && !paused && !gameScreen.hidden);
}

function trackAnalytics(name, parameters){
  window.LoteriaAnalytics?.track(name, parameters);
}

function updatePlayButton(){
  const finished = !started && dealt.length > 0;
  const label = started ? (paused ? 'resume' : 'pause') : (finished ? 'playAgain' : 'start');
  btnStart.textContent = t(label);
  btnRestart.hidden = !started;
  const status = paused ? t(pauseReason) : finished ? t('finished') : '';
  if (gameStatus.textContent !== status) gameStatus.textContent = status;
  gameMain.classList.toggle('round-finished', finished);
  syncGameAds();
}

function restartGame(){
  if (fullDeck.length === 0) return;
  voicePause?.setListening(false);
  stopTicker();
  stopCaller();
  cancelPendingClue();
  remaining = shuffleDeck();
  started = false;
  paused = false;
  beginGame();
}

// Controls
btnStart.addEventListener('click', () => {
  if (!started || paused) voicePause?.restore();
  if (!started) {
    beginGame();
    return;
  }
  setPaused(!paused);
});

btnRestart.addEventListener('click', () => {
  voicePause?.restore();
  restartGame();
});

btnFaster.addEventListener('click', () => {
  delayMs = Math.max(MIN_DELAY_MS, delayMs - 1000);
  updateLabels();
  savePreferences();
  updateCallerRate();
  startDealDelay();
});

btnSlower.addEventListener('click', () => {
  delayMs += 1000;
  updateLabels();
  savePreferences();
  updateCallerRate();
  startDealDelay();
});

btnAi?.addEventListener('click', () => {
  if (!AI_CLUES_AVAILABLE) return;
  aiCluesEnabled = !aiCluesEnabled;
  updateAiButton();
  if (started) startTicker();
});

if (supportsSpeech()) {
  window.speechSynthesis.onvoiceschanged = () => {
    speechVoice = pickSpeechVoice();
  };
  speechVoice = pickSpeechVoice();
}

updateAiButton();

try {
  const savedArtwork = localStorage.getItem(DECK_STORAGE_KEY);
  if (Array.from(deckSelect.options).some(option => option.value === savedArtwork)) deckSelect.value = savedArtwork;
} catch (error) {
  console.warn('Could not load deck artwork preference:', error);
}

deckSelect.addEventListener('change', () => {
  try {
    localStorage.setItem(DECK_STORAGE_KEY, deckSelect.value);
  } catch (error) {
    console.warn('Could not save deck artwork preference:', error);
  }
  trackAnalytics('preference_change', { preference: 'deck_art', value: deckSelect.value });
  renderDeckArtwork();
  preloadUpcomingCards();
  void preloadDeck();
});

callerSelect.addEventListener('change', () => {
  try {
    localStorage.setItem(CALLER_STORAGE_KEY, callerSelect.value);
  } catch (error) {
    console.warn('[audio] Could not save caller preference:', error);
  }
  trackAnalytics('preference_change', { preference: 'caller', value: callerSelect.value });
  updateCallerStatus();
});

btnCallerPreview.addEventListener('click', () => {
  if (settingsScreen.hidden) return;
  const caller = callerSelect.value;
  const clip = caller === 'original' ? getAudioUrl('start') : getAudioUrl('preview', caller);
  runCaller(async signal => {
    updateCallerStatus();
    const played = await playRecordedCall(clip, signal);
    if (!played && !loadingCallerPacks && !signal.aborted && callerSelect.value === caller) {
      callerStatus.textContent = 'No se pudo reproducir la muestra.';
    }
  }, true);
});

function syncPanel(){
  let nextPanel = null;
  if (history.state?.loteriaSupport === true) {
    if (btnSupport?.hidden === false) nextPanel = supportScreen;
  } else if (history.state?.loteriaSettings === true) {
    nextPanel = settingsScreen;
  }
  closingPanel = false;
  if (nextPanel === activePanel) return;

  const previousPanel = activePanel;
  if (nextPanel) setPaused(true);
  if (nextPanel !== settingsScreen && previewingCaller) stopCaller();
  activePanel = nextPanel;
  gameScreen.hidden = activePanel !== null;
  settingsScreen.hidden = activePanel !== settingsScreen;
  if (supportScreen) supportScreen.hidden = activePanel !== supportScreen;
  syncGameAds();

  if (activePanel) {
    (activePanel === supportScreen ? supportHeading : settingsHeading).focus();
  } else {
    (previousPanel === supportScreen && btnSupport?.hidden === false ? btnSupport : btnSettings).focus();
  }
}

function closePanel(){
  if (closingPanel || !activePanel) return;
  closingPanel = true;
  history.back();
}

function openPanel(panel){
  history.pushState({
    ...history.state,
    loteriaSettings: panel === settingsScreen,
    loteriaSupport: panel === supportScreen,
  }, '');
  syncPanel();
}

btnSettings.addEventListener('click', () => openPanel(settingsScreen));
btnSupport?.addEventListener('click', () => openPanel(supportScreen));
btnCloseSettings.addEventListener('click', closePanel);
btnCloseSupport?.addEventListener('click', closePanel);
window.addEventListener('popstate', syncPanel);
syncPanel();

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
  if (activePanel) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closePanel();
    }
    return;
  }
  if (e.target.matches?.('input, select, textarea, [contenteditable]')) return;
  switch (e.key.toLowerCase()) {
    case 'r':
      e.preventDefault();
      restartGame();
      break;
    case '<':
    case ',':
      e.preventDefault();
      btnFaster.click();
      break;
    case '>':
    case '.':
      e.preventDefault();
      btnSlower.click();
      break;
    case ' ':
      if (e.target.tagName === 'BUTTON') return;
      e.preventDefault();
      btnStart.click();
      break;
  }
});

// Show loading indicator
function showLoading(key = 'loading', values = {}) {
  showPlaceholder(key, values);
}

// Load cards.json
async function loadDeckList(){
  try {
    const res = await fetch('./Cards/cards.json', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}: cards.json not found`);
    const files = await res.json();
    if (!Array.isArray(files)) throw new Error('cards.json must be an array');
    return files.map(name => `./Cards/${encodeURIComponent(name)}`);
  } catch (err) {
    console.error('[cards] Error loading deck list:', err);
    return null;
  }
}

async function loadCardMetadata(){
  if (!AI_CLUES_AVAILABLE) {
    cardMetadataByFile = new Map();
    return;
  }

  try {
    const response = await fetch('./Cards/card-metadata.json', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}: card-metadata.json not found`);
    const cards = await response.json();
    if (!Array.isArray(cards)) throw new Error('card-metadata.json must be an array');
    cardMetadataByFile = new Map(cards.map(card => [card.file, card]));
  } catch (error) {
    console.error('[ai-clue] Could not load fallback clues:', error);
    cardMetadataByFile = new Map();
    aiCluesEnabled = false;
    btnAi.disabled = true;
  }
}

// Init
(async function init(){
  btnStart.disabled = true;
  btnRestart.disabled = true;
  loadPreferences();
  showLoading();
  const cards = await loadDeckList();
  if (!cards?.length) updateCallerStatus();
  if (!cards) {
    showPlaceholder('deckError');
    return;
  }
  fullDeck = cards;

  if (fullDeck.length === 0) {
    showPlaceholder('noCards');
    updateLabels();
    return;
  }
  remaining = shuffleDeck();
  void loadCallerPacks();
  // The service worker reloads the page on first activation. Warm its cache on that load.
  if (!navigator.serviceWorker || navigator.serviceWorker.controller) {
    void preloadAsset(getAudioUrl('start'), 'high');
    preloadUpcomingCards();
    void preloadDeck();
  }
  dealt = [];
  updateLabels();
  showPlaceholder('startPlaceholder');
  btnStart.disabled = false;
  btnRestart.disabled = false;
  await loadCardMetadata();
  updateAiButton();
})();
