import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const launch = html.match(/<script id="game-launch">([\s\S]*?)<\/script>/)[1];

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
  assert.match(html, /<meta name="pwa-version" content="1\.5\.25" \/>/);
  assert.match(html, /<title>Lotería Mexicana Online Gratis \| Lotería<\/title>/);
  assert.match(html, /<meta name="description" content="Juega lotería mexicana gratis en línea\./);
  assert.match(html, /<link rel="canonical" href="https:\/\/itshaysus\.github\.io\/loteria\/" \/>/);
  assert.match(html, /<meta property="og:image" content="https:\/\/itshaysus\.github\.io\/loteria\/icons\/icon-512\.png" \/>/);
  assert.match(html, /<meta name="twitter:card" content="summary" \/>/);
  assert.match(html, /<section id="site-intro"[^>]*>/);
  assert.doesNotMatch(html, /<section id="site-intro"[^>]*\shidden/);
  assert.match(html, /<main id="install-guide"[^>]*>/);
  assert.doesNotMatch(html, /<main id="install-guide"[^>]*\shidden/);
  for (const id of ['game-screen', 'settings-screen', 'pwa-version']) {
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
    const viewport = { content: 'width=device-width, initial-scale=1, viewport-fit=cover' };
    runInNewContext(launch, {
      navigator,
      matchMedia: query => ({ matches: query === `(display-mode: ${displayMode})` }),
      document: {
        documentElement: { classList: classes },
        getElementById: id => elements[id],
        querySelector: selector => {
          assert.equal(selector, 'meta[name="viewport"]');
          return viewport;
        },
        createElement: () => ({}),
        body: { append: script => scripts.push(script) },
      },
    });

    assert.equal(classes.has('iphone-home-screen'), iphoneHomeScreen);
    assert.match(viewport.content, contained ? /viewport-fit=contain$/ : /viewport-fit=cover$/);
    assert.equal(elements['site-intro'].hidden, displayMode === 'standalone' || navigator.standalone === true);
    assert.equal(elements['install-guide'].hidden, !gated);
    for (const id of ['game-screen', 'pwa-version']) {
      assert.equal(elements[id].hidden, gated);
    }
    assert.deepEqual(scripts.map(script => script.src.split('?')[0]), gated ? [] : ['ai-clue.js', 'voice-pause.js', 'google-analytics.js', 'game-ads.js', 'script.js']);
    assert.ok(scripts.every(script => script.async === false));
  });
}
