import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const launch = html.match(/<script id="game-launch">([\s\S]*?)<\/script>/)[1];
const initialViewport = html.match(/<meta name="viewport" content="([^"]+)"/)[1];

const scenarios = [
  { name: 'iPhone browser tab', userAgent: 'iPhone', gated: true },
  { name: 'iPad browser tab', userAgent: 'iPad', gated: true },
  { name: 'iPad requesting desktop sites', platform: 'MacIntel', maxTouchPoints: 5, gated: true },
  { name: 'fullscreen iPhone tab', userAgent: 'iPhone', displayMode: 'fullscreen', gated: true },
  { name: 'installed iPhone app', userAgent: 'iPhone', displayMode: 'standalone', contained: true, iphoneHomeScreen: true },
  { name: 'installed iPad with legacy signal', userAgent: 'iPad', standalone: true, contained: true },
  { name: 'installed iPad using a desktop user agent', platform: 'MacIntel', maxTouchPoints: 5, displayMode: 'standalone', contained: true },
  { name: 'desktop Safari', platform: 'MacIntel' },
  { name: 'Android WebView', userAgent: 'Android' },
];

test('the HTML shows the install guide and hides gameplay before scripts run', () => {
  assert.match(html, /<meta name="pwa-version" content="1\.5\.28" \/>/);
  assert.match(html, /<title>Lotería Mexicana Online Gratis \| Lotería<\/title>/);
  assert.match(html, /<meta name="description" content="Juega lotería mexicana gratis en línea\./);
  assert.match(html, /<link rel="canonical" href="https:\/\/itshaysus\.github\.io\/loteria\/" \/>/);
  assert.match(html, /<meta property="og:image" content="https:\/\/itshaysus\.github\.io\/loteria\/icons\/icon-512\.png" \/>/);
  assert.match(html, /<meta name="twitter:card" content="summary" \/>/);
  assert.match(html, /<section id="site-intro"[^>]*>/);
  assert.doesNotMatch(html, /<section id="site-intro"[^>]*\shidden/);
  assert.match(html, /<main id="install-guide"[^>]*>/);
  assert.doesNotMatch(html, /<main id="install-guide"[^>]*\shidden/);
  for (const id of ['game-screen', 'settings-screen', 'support-screen', 'pwa-version']) {
    assert.match(html, new RegExp(`id="${id}"[^>]*\\shidden`));
  }
  assert.doesNotMatch(html, /<script[^>]+src="(?:ai-clue|voice-pause|script)\.js/);
});

for (const { name, gated = false, contained = false, iphoneHomeScreen = false, displayMode = 'browser', ...navigator } of scenarios) {
  test(name, () => {
    const elements = {
      'site-intro': { hidden: false },
      'install-guide': { hidden: false },
      'game-screen': { hidden: true },
      'pwa-version': { hidden: true },
    };
    const scripts = [];
    const classes = new Set();
    const viewport = { content: initialViewport };
    const document = Object.assign(new EventTarget(), {
      documentElement: { classList: classes },
      getElementById: id => elements[id],
      querySelector: selector => {
        assert.equal(selector, 'meta[name="viewport"]');
        return viewport;
      },
      createElement: () => ({}),
      body: { append: script => scripts.push(script) },
    });
    runInNewContext(launch, {
      navigator,
      matchMedia: query => ({ matches: query === `(display-mode: ${displayMode})` }),
      document,
    });

    assert.equal(classes.has('iphone-home-screen'), iphoneHomeScreen);
    assert.equal(classes.has('game-enabled'), !gated);
    assert.match(viewport.content, contained ? /viewport-fit=contain$/ : /viewport-fit=cover$/);
    if (gated) {
      assert.equal(viewport.content, initialViewport);
    } else {
      for (const setting of ['minimum-scale=1', 'maximum-scale=1', 'user-scalable=no']) {
        assert.ok(viewport.content.split(', ').includes(setting));
      }
    }
    assert.equal(elements['site-intro'].hidden, displayMode === 'standalone' || navigator.standalone === true);
    assert.equal(elements['install-guide'].hidden, !gated);
    for (const id of ['game-screen', 'pwa-version']) {
      assert.equal(elements[id].hidden, gated);
    }
    assert.deepEqual(scripts.map(script => script.src.split('?')[0]), gated ? [] : ['ai-clue.js', 'voice-pause.js', 'game-ads.js', 'script.js']);
    assert.ok(scripts.every(script => script.async === false));

    const dispatch = (type, properties = {}) => document.dispatchEvent(
      Object.assign(new Event(type, { cancelable: true }), properties),
    );
    for (const type of ['contextmenu', 'dragstart', 'gesturestart', 'gesturechange']) {
      assert.equal(dispatch(type), gated, `${type} default action`);
    }
    assert.equal(dispatch('wheel', { ctrlKey: true }), gated);
    assert.equal(dispatch('wheel', { metaKey: true }), gated);
    assert.equal(dispatch('keydown', { ctrlKey: true, key: '+' }), gated);
    assert.equal(dispatch('keydown', { metaKey: true, key: '-' }), gated);
    assert.ok(dispatch('wheel'));
    assert.ok(dispatch('click'));
    assert.ok(dispatch('keydown', { key: '+' }));
  });
}

test('the install page can offer analytics consent independently of gameplay', () => {
  assert.match(html, /<script src="google-analytics\.js\?v=[\d.]+" defer><\/script>/);
  assert.match(html, /id="analytics-notice"[^>]*\shidden/);
  assert.match(html, /href="privacy\.html"/);
});

test('the service worker reloads only for updates and marks the reload first', () => {
  const workerScript = html.match(/<script>\s*(const pwaVersion[\s\S]*?)<\/script>/)[1];
  const events = [];
  const serviceWorker = {
    controller: null,
    addEventListener(name, listener) { this[name] = listener; },
  };
  runInNewContext(workerScript, {
    navigator: { serviceWorker },
    document: { querySelector: () => ({ content: '1.5.28' }), getElementById: () => ({}) },
    window: {
      addEventListener() {},
      LoteriaAnalytics: { prepareForUpdateReload: () => events.push('mark') },
      location: { reload: () => events.push('reload') },
    },
  });
  serviceWorker.controller = { scriptURL: 'service-worker.js?v=1' };
  serviceWorker.controllerchange();
  assert.deepEqual(events, []);
  serviceWorker.controller = { scriptURL: 'service-worker.js?v=2' };
  serviceWorker.controllerchange();
  serviceWorker.controllerchange();
  assert.deepEqual(events, ['mark', 'reload']);
});
