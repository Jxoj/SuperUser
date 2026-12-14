import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';

const appSource = await readFile(new URL('../index.html', import.meta.url), 'utf8');

const catalogStart = appSource.indexOf('  async function loadWispServerCatalog()');
const catalogEnd = appSource.indexOf('\n\n  async function populateWispServerOverride(', catalogStart);
const catalogSource = appSource.slice(catalogStart, catalogEnd);

function createCatalogLoader(files) {
  const requests = [];
  const context = {
    fetchAppAsset: async path => {
      requests.push(path);
      if (!Object.hasOwn(files, path)) return { ok: false, status: 404 };
      return {
        ok: true,
        async json() {
          return files[path];
        }
      };
    }
  };
  vm.runInNewContext(
    `let wispServerCatalogPromise = null;\n${catalogSource}\nglobalThis.loadCatalog = loadWispServerCatalog;`,
    context
  );
  return { load: context.loadCatalog, requests };
}

test('loads and deduplicates endpoints from every configured JSON server list', async () => {
  const catalog = createCatalogLoader({
    'assets/backend/wisps.json': [
      { name: 'Offical', path: '/official.json' },
      { name: 'Other', path: 'other.json' }
    ],
    'assets/backend/official.json': ['wss://primary.example/wisp/'],
    'assets/backend/other.json': ['wss://primary.example/wisp/', 'wss://backup.example/']
  });

  const servers = Array.from(await catalog.load(), server => ({
    group: server.group,
    url: server.url
  }));
  assert.deepEqual(servers, [
    { group: 'Official', url: 'wss://primary.example/wisp/' },
    { group: 'Other', url: 'wss://backup.example/' }
  ]);
  assert.deepEqual(catalog.requests, [
    'assets/backend/wisps.json',
    'assets/backend/official.json',
    'assets/backend/other.json'
  ]);
  await catalog.load();
  assert.equal(catalog.requests.length, 3);
});

test('rejects non-WebSocket endpoints from a server-list JSON file', async () => {
  const catalog = createCatalogLoader({
    'assets/backend/wisps.json': [{ name: 'Invalid', path: 'invalid.json' }],
    'assets/backend/invalid.json': ['https://not-a-wisp.example/']
  });

  await assert.rejects(catalog.load(), /contains an invalid endpoint/);
});

test('Wisp discovery stops after one pass when all configured servers fail', async () => {
  const start = appSource.indexOf('  async function discoverAndConnectWisp(');
  const end = appSource.indexOf('\n\n  async function initScramjetProxy', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  let probes = 0;
  const context = {
    document: { getElementById: () => null },
    localStorage: { getItem: () => null, removeItem() {} },
    WISP_OVERRIDE_KEY: 'override',
    WISP_STORAGE_KEY: 'wisp',
    SETTINGS_KEY: 'settings',
    loadWispServerCatalog: async () => [{ group: 'Test', url: 'wss://offline.example/' }],
    attemptConnectWisp: async () => {
      probes++;
      return null;
    },
    addLog() {},
    settings: { wispVersion: 'auto' }
  };
  vm.runInNewContext(
    `${appSource.slice(start, end)}\nglobalThis.discover = discoverAndConnectWisp;`,
    context
  );

  await assert.rejects(context.discover(), /All 1 configured Wisp servers failed/);
  assert.equal(probes, 1);
});

test('Wisp failover discovery skips the endpoint that just failed', async () => {
  const start = appSource.indexOf('  async function discoverAndConnectWisp(');
  const end = appSource.indexOf('\n\n  async function initScramjetProxy', start);
  const probed = [];
  const context = {
    document: { getElementById: () => null },
    localStorage: { getItem: () => null, removeItem() {} },
    WISP_OVERRIDE_KEY: 'override',
    WISP_STORAGE_KEY: 'wisp',
    SETTINGS_KEY: 'settings',
    loadWispServerCatalog: async () => [
      { group: 'Test', url: 'wss://failed.example/' },
      { group: 'Test', url: 'wss://backup.example/' }
    ],
    attemptConnectWisp: async url => {
      probed.push(url);
      return null;
    },
    addLog() {},
    settings: { wispVersion: 'auto' }
  };
  vm.runInNewContext(
    `${appSource.slice(start, end)}\nglobalThis.discover = discoverAndConnectWisp;`,
    context
  );

  await assert.rejects(
    context.discover('auto', undefined, new Set(['wss://failed.example/'])),
    /All 1 configured Wisp servers failed/
  );
  assert.deepEqual(probed, ['wss://backup.example/']);
});

test('keeps Google homepage navigation on the root URL', () => {
  const start = appSource.indexOf('  function getEffectiveLoadUrl(url)');
  const end = appSource.indexOf('\n\n  function getDisplayUrl', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const context = {};
  vm.runInNewContext(
    `${appSource.slice(start, end)}\nglobalThis.getEffectiveLoadUrl = getEffectiveLoadUrl;`,
    context
  );

  assert.equal(
    context.getEffectiveLoadUrl('https://www.google.com/'),
    'https://www.google.com/'
  );
  assert.equal(
    context.getEffectiveLoadUrl('https://www.google.com/search?q=hello'),
    'https://www.google.com/search?q=hello'
  );
});
