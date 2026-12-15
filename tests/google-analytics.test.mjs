import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../google-analytics.js', import.meta.url), 'utf8');

function loadAnalytics(url, referrer = '') {
  const scripts = [];
  const warnings = [];
  const window = { dataLayer: [] };
  const document = {
    referrer,
    createElement: () => ({
      addEventListener() {},
    }),
    head: { append: script => scripts.push(script) },
  };

  runInNewContext(source, {
    window,
    location: new URL(url),
    document,
    console: { warn: (...args) => warnings.push(args) },
    Date,
    URL,
  });

  return { document, scripts, warnings, window };
}

test('GA loads only for the hosted Lotería web app and strips query strings from page data', () => {
  const { scripts, window } = loadAnalytics(
    'https://itshaysus.github.io/loteria/?ai=dev#settings',
    'https://example.test/previous?player=private',
  );

  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].src, 'https://www.googletagmanager.com/gtag/js?id=G-GL3CCWJNYQ');
  assert.equal(scripts[0].async, true);

  const config = window.dataLayer.find(call => call[0] === 'config');
  assert.equal(config[1], 'G-GL3CCWJNYQ');
  assert.equal(config[2].page_location, 'https://itshaysus.github.io/loteria/');
  assert.equal(config[2].page_referrer, 'https://example.test');

  window.LoteriaAnalytics.track('game_start');
  const event = window.dataLayer.find(call => call[0] === 'event');
  assert.equal(event[1], 'game_start');
});

test('GA does not load on local, unrelated, or native app origins', () => {
  for (const url of [
    'http://itshaysus.github.io/loteria/',
    'https://itshaysus.github.io/another-project/',
    'https://localhost/loteria/',
    'capacitor://localhost/loteria/',
  ]) {
    const { scripts, window } = loadAnalytics(url);
    assert.equal(scripts.length, 0, url);
    assert.equal(window.LoteriaAnalytics, undefined, url);
  }
});
