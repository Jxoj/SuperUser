import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';

const appSource = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const singleFileSource = await readFile(new URL('../singlefile/index.html', import.meta.url), 'utf8');

function initializeSettings(initialValues = {}) {
  const values = new Map(Object.entries(initialValues));
  const localStorage = {
    getItem(key) {
      return values.get(key) ?? null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    }
  };
  const start = appSource.indexOf('  const defaultSettings');
  const end = appSource.indexOf('  let extensionCatalog = [];', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const settingsSource = appSource.slice(start, end);
  const context = { SETTINGS_KEY: 'superuser-settings', localStorage };
  vm.runInNewContext(`${settingsSource}\nglobalThis.testSettings = settings;`, context);
  return { settings: context.testSettings, values };
}

test('defaults to SuperJet and migrates the former engine defaults', () => {
  const fresh = initializeSettings();
  assert.equal(fresh.settings.engine, 'scramjet');
  assert.equal(fresh.settings.searchProvider, 'duckduckgo');
  assert.equal(
    JSON.parse(fresh.values.get('superuser-settings')).engine,
    'scramjet'
  );
  assert.equal(
    JSON.parse(fresh.values.get('superuser-settings')).searchProvider,
    'duckduckgo'
  );
  assert.equal(fresh.values.get('superuser-default-search-duckduckgo-v1'), 'true');
  assert.equal(fresh.values.get('superuser-default-engine-superjet-v1'), 'true');

  const previous = initializeSettings({
    'superuser-settings': JSON.stringify({ searchProvider: 'startpage' })
  });
  assert.equal(previous.settings.engine, 'scramjet');
  assert.equal(previous.settings.searchProvider, 'duckduckgo');

  const previousEngine = initializeSettings({
    'superuser-settings': JSON.stringify({ engine: 'gust' })
  });
  assert.equal(previousEngine.settings.engine, 'scramjet');
  assert.equal(previousEngine.values.get('superuser-default-engine-superjet-v1'), 'true');
});

test('preserves an explicitly saved alternate search provider and SuperJet choice', () => {
  const saved = initializeSettings({
    'superuser-settings': JSON.stringify({ engine: 'scramjet', searchProvider: 'google' })
  });
  assert.equal(saved.settings.engine, 'scramjet');
  assert.equal(saved.settings.searchProvider, 'google');
});

test('shows SuperJet and Wind branding while retaining their internal engine IDs', () => {
  assert.match(appSource, /option value="scramjet">SuperJet \(modified Scramjet\)/);
  assert.match(appSource, /option value="gust">Wind \(GUST-derived libcurl \/ WASM\)/);
  assert.match(singleFileSource, /option value="scramjet">SuperJet \(modified Scramjet\)/);
  assert.match(singleFileSource, /option value="gust">Wind \(GUST-derived libcurl \/ WASM\)/);
});

test('keeps DuckDuckGo search mapped to its source search URL', () => {
  const start = appSource.indexOf('  const searchUrls = {');
  const end = appSource.indexOf('\n\n  function renderSearchProviderMenu()', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const context = {};
  vm.runInNewContext(
    `${appSource.slice(start, end)}\nglobalThis.testSearchUrls = searchUrls;`,
    context
  );

  assert.equal(
    context.testSearchUrls.duckduckgo('cats and dogs'),
    'https://duckduckgo.com/?q=cats%20and%20dogs'
  );
});
