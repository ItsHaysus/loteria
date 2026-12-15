import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const source = await readFile(new URL('../google-analytics.js', import.meta.url), 'utf8');
const base = 'https://itshaysus.github.io/loteria/';
const consentKey = 'loteria-analytics-consent';
const disableKey = 'ga-disable-G-GL3CCWJNYQ';

function loadAnalytics(url = base, options = {}) {
  const local = options.local ?? new Map();
  const session = options.session ?? new Map();
  const asStorage = map => ({
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
    removeItem: key => map.delete(key),
  });
  const scripts = [];
  const notice = { hidden: true, contains: () => false };
  const panel = { hidden: true };
  const status = { textContent: '' };
  const choiceButtons = ['granted', 'denied'].map(analyticsChoice => ({
    dataset: { analyticsChoice },
    addEventListener(name, listener) { this[name] = listener; },
  }));
  const window = {
    addEventListener(name, listener) { this[name] = listener; },
  };
  const document = {
    referrer: options.referrer ?? '',
    getElementById: () => notice,
    querySelectorAll: selector => ({
      '[data-analytics-preferences]': [panel],
      '[data-analytics-choice]': choiceButtons,
      '[data-analytics-status]': [status],
    })[selector],
    createElement: () => ({ addEventListener(name, listener) { this[name] = listener; } }),
    head: { append: script => scripts.push(script) },
  };
  runInNewContext(source, {
    window, document, location: new URL(url), URL, URLSearchParams,
    localStorage: asStorage(local), sessionStorage: asStorage(session),
    performance: { getEntriesByType: () => [{ type: options.navigation ?? 'navigate' }] },
  });
  return {
    window, scripts, notice, panel, status, local, session,
    choose: choice => choiceButtons.find(button => button.dataset.analyticsChoice === choice).click(),
    events: () => Array.from(window.dataLayer ?? []).filter(command => command[0] === 'event').map(command => command[1]),
  };
}

test('Analytics waits for explicit consent and rejection persists without loading Google', () => {
  const first = loadAnalytics();
  assert.equal(first.notice.hidden, false);
  assert.equal(first.window[disableKey], true);
  first.window.LoteriaAnalytics.track('game_start');
  first.choose('denied');
  assert.equal(first.local.get(consentKey), 'denied');
  assert.equal(first.notice.hidden, true);
  assert.equal(first.scripts.length, 0);
  assert.equal(first.window.dataLayer, undefined);

  const returning = loadAnalytics(base, { local: first.local });
  assert.equal(returning.notice.hidden, true);
  assert.equal(returning.status.textContent, 'Analítica desactivada.');
  assert.equal(returning.scripts.length, 0);
});

test('consent loads GA once and sends an explicit pageview with sanitized campaign data', () => {
  const visit = loadAnalytics(
    `${base}?utm_source=Newsletter&utm_medium=email&utm_campaign=Diciembre+2026&utm_id=name%40example.test&ai=dev#settings`,
    { referrer: 'https://example.test/previous?player=private' },
  );
  visit.choose('granted');
  assert.equal(visit.notice.hidden, true);
  assert.equal(visit.window[disableKey], false);
  assert.equal(visit.scripts[0].src, 'https://www.googletagmanager.com/gtag/js?id=G-GL3CCWJNYQ');
  assert.equal(visit.scripts[0].async, true);
  const [defaults, update, , config] = visit.window.dataLayer;
  assert.equal(defaults[1], 'default');
  assert.equal(defaults[2].analytics_storage, 'denied');
  assert.equal(defaults[2].ad_storage, 'denied');
  assert.equal(update[2].analytics_storage, 'granted');
  assert.equal(config[1], 'G-GL3CCWJNYQ');
  assert.equal(config[2].send_page_view, false);
  assert.equal(config[2].page_location, base);
  assert.equal(config[2].page_referrer, 'https://example.test');
  assert.equal(config[2].campaign_source, 'Newsletter');
  assert.equal(config[2].campaign_medium, 'email');
  assert.equal(config[2].campaign_name, 'Diciembre 2026');
  assert.equal(config[2].campaign_id, undefined);

  visit.scripts[0].load();
  visit.window.LoteriaAnalytics.track('game_start');
  visit.choose('granted');
  assert.equal(visit.scripts.length, 1);
  assert.deepEqual(visit.events(), ['page_view', 'game_start']);
});

test('withdrawal stops app events and changes across tabs use the saved decision', () => {
  const local = new Map([[consentKey, 'granted']]);
  const visit = loadAnalytics(base, { local });
  visit.scripts[0].load();
  visit.choose('denied');
  assert.equal(visit.window[disableKey], true);
  assert.equal(visit.window.dataLayer.at(-1)[2].analytics_storage, 'denied');
  visit.window.LoteriaAnalytics.track('game_start');
  assert.deepEqual(visit.events(), ['page_view']);

  local.set(consentKey, 'granted');
  visit.window.storage({ key: consentKey });
  assert.equal(visit.window[disableKey], false);
  assert.equal(visit.scripts.length, 1);
  visit.window.LoteriaAnalytics.track('game_start');
  assert.deepEqual(visit.events(), ['page_view', 'game_start']);
});

test('a worker update reload skips a pageview once and a later manual reload counts', () => {
  const local = new Map([[consentKey, 'granted']]);
  const first = loadAnalytics(base, { local });
  first.scripts[0].load();
  first.window.LoteriaAnalytics.prepareForUpdateReload();

  const update = loadAnalytics(base, { local, session: first.session, navigation: 'reload' });
  update.scripts[0].load();
  assert.deepEqual(update.events(), []);
  assert.equal(first.session.size, 0);

  const manual = loadAnalytics(base, { local, session: first.session, navigation: 'reload' });
  manual.scripts[0].load();
  assert.deepEqual(manual.events(), ['page_view']);
});

test('the privacy page can change the preference without loading Analytics', () => {
  const visit = loadAnalytics(`${base}privacy.html`);
  assert.equal(visit.panel.hidden, false);
  visit.choose('granted');
  assert.equal(visit.local.get(consentKey), 'granted');
  assert.equal(visit.scripts.length, 0);
  assert.equal(visit.window.LoteriaAnalytics, undefined);
});

test('Analytics stays inactive on unsupported hosts and paths', () => {
  for (const url of [
    'http://itshaysus.github.io/loteria/',
    'https://itshaysus.github.io/another-project/',
    `${base}tests/voice-pause-device.html`,
    'https://localhost/loteria/',
    'capacitor://localhost/loteria/',
  ]) {
    const visit = loadAnalytics(url, { local: new Map([[consentKey, 'granted']]) });
    assert.equal(visit.scripts.length, 0, url);
    assert.equal(visit.window.LoteriaAnalytics, undefined, url);
  }
});
