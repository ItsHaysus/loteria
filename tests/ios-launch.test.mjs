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
  { name: 'installed iPhone app', userAgent: 'iPhone', displayMode: 'standalone' },
  { name: 'installed iPad with legacy signal', userAgent: 'iPad', standalone: true },
  { name: 'desktop Safari', platform: 'MacIntel' },
  { name: 'Android WebView', userAgent: 'Android' },
];

test('the HTML shows the install guide and hides gameplay before scripts run', () => {
  assert.match(html, /<main id="install-guide"[^>]*>/);
  assert.doesNotMatch(html, /<main id="install-guide"[^>]*\shidden/);
  for (const id of ['game-header', 'game-main', 'settings-screen', 'pwa-version']) {
    assert.match(html, new RegExp(`id="${id}"[^>]*\\shidden`));
  }
  assert.doesNotMatch(html, /<script[^>]+src="(?:ai-clue|voice-pause|script)\.js/);
});

for (const { name, gated = false, displayMode = 'browser', ...navigator } of scenarios) {
  test(name, () => {
    const elements = {
      'install-guide': { hidden: false },
      'game-header': { hidden: true },
      'game-main': { hidden: true },
      'pwa-version': { hidden: true },
    };
    const scripts = [];
    runInNewContext(launch, {
      navigator,
      matchMedia: query => ({ matches: query === `(display-mode: ${displayMode})` }),
      document: {
        getElementById: id => elements[id],
        createElement: () => ({}),
        body: { append: script => scripts.push(script) },
      },
    });

    assert.equal(elements['install-guide'].hidden, !gated);
    for (const id of ['game-header', 'game-main', 'pwa-version']) {
      assert.equal(elements[id].hidden, gated);
    }
    assert.deepEqual(scripts.map(script => script.src.split('?')[0]), gated ? [] : ['ai-clue.js', 'voice-pause.js', 'script.js']);
    assert.ok(scripts.every(script => script.async === false));
  });
}
