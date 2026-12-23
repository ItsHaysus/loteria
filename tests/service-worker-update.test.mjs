import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const source = await readFile(new URL('../service-worker.js', import.meta.url), 'utf8');

test('a new service-worker version gets a fresh cache and removes prior app caches', async () => {
  const listeners = new Map();
  const openedCaches = [];
  const deletedCaches = [];
  let precachedAssets = [];
  let claimed = false;
  const cache = { addAll: async assets => { precachedAssets = assets; } };
  const self = {
    location: { href: 'https://example.test/service-worker.js?v=1.5.3' },
    addEventListener: (name, listener) => listeners.set(name, listener),
    skipWaiting: async () => {},
    clients: { claim: async () => { claimed = true; } },
  };
  const caches = {
    open: async name => {
      openedCaches.push(name);
      return cache;
    },
    keys: async () => ['card-dealer-v32', 'card-dealer-1.5.2', 'card-dealer-1.5.3', 'unrelated-cache', 'loteria-pwa-voice-v1'],
    delete: async name => {
      deletedCaches.push(name);
      return true;
    },
  };

  runInNewContext(source, { self, caches, URL });

  let installPromise;
  listeners.get('install')({ waitUntil: promise => { installPromise = promise; } });
  await installPromise;

  let activatePromise;
  listeners.get('activate')({ waitUntil: promise => { activatePromise = promise; } });
  await activatePromise;

  assert.deepEqual(openedCaches, ['card-dealer-1.5.3']);
  assert.ok(precachedAssets.includes('./google-analytics.js?v=1.5.26'));
  assert.ok(precachedAssets.includes('./privacy.html'));
  assert.ok(precachedAssets.includes('./guia.html'));
  assert.deepEqual(deletedCaches, ['card-dealer-v32', 'card-dealer-1.5.2']);
  assert.equal(claimed, true);
});

test('prepared voice assets are served from their offline cache', async () => {
  const listeners = new Map();
  const request = new Request('https://example.test/pwa-voice/prebuilt/kws.wasm');
  const asset = new Response('cached wasm');
  const self = {
    location: new URL('https://example.test/service-worker.js?v=1.5.13'),
    addEventListener: (name, listener) => listeners.set(name, listener),
  };
  const caches = {
    open: async name => {
      assert.equal(name, 'loteria-pwa-voice-v1');
      return { match: async candidate => {
        assert.equal(candidate, request);
        return asset;
      } };
    },
  };
  runInNewContext(source, { self, caches, URL, fetch: () => assert.fail('used the network') });

  let response;
  listeners.get('fetch')({ request, respondWith: promise => { response = promise; } });
  assert.equal(await response, asset);
});

test('caller preloads revalidate HTTP audio when the app cache is empty', async () => {
  const listeners = new Map();
  const url = 'https://example.test/audio/callers/girl/preview.mp3';
  let stored;
  const self = {
    location: new URL('https://example.test/service-worker.js?v=1.5.16'),
    addEventListener: (name, listener) => listeners.set(name, listener),
  };
  const caches = {
    open: async () => ({
      match: async () => stored?.clone(),
      put: async (request, response) => {
        assert.equal(request.url, url);
        stored = response;
      },
    }),
  };
  let downloads = 0;
  const fetch = async request => {
    assert.equal(request.url, url);
    assert.equal(request.cache, 'no-cache');
    downloads++;
    return new Response('new audio');
  };
  runInNewContext(source, { self, caches, URL, Request, Response, fetch });

  async function load(request) {
    let response;
    listeners.get('fetch')({ request, respondWith: promise => { response = promise; } });
    return response;
  }

  assert.equal(await (await load(new Request(url, { cache: 'force-cache' }))).text(), 'new audio');
  const range = await load(new Request(url, { headers: { Range: 'bytes=4-' } }));
  assert.equal(range.status, 206);
  assert.equal(await range.text(), 'audio');
  assert.equal(downloads, 1);
});
