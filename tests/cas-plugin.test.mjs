import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';

const appSource = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const apiSource = await readFile(new URL('../cas-plugin/api.js', import.meta.url), 'utf8');
const mainSource = await readFile(new URL('../cas-plugin/main.js', import.meta.url), 'utf8');

function createPlugin() {
  const self = {
    crypto: {
      randomUUID: () => '12345678-1234-4234-8234-123456789abc'
    }
  };
  vm.runInNewContext(`${apiSource}\n${mainSource}`, { self, URL, Uint8Array, console });
  return self;
}

test('Cas plugin creates an isolated SuperUser session with app-selected settings', () => {
  const self = createPlugin();
  const session = self.PLUGIN_API.createSession({
    baseUrl: 'https://browser.example/superuser',
    startUrl: 'https://example.com/path',
    engine: 'gust',
    searchProvider: 'google'
  });
  const url = new URL(session.url);

  assert.equal(session.sessionId, '12345678123442348234123456789abc');
  assert.equal(session.startUrl, 'https://example.com/path');
  assert.equal(url.pathname, '/superuser/');
  assert.equal(url.searchParams.get('su_session'), session.sessionId);
  assert.equal(url.searchParams.get('su_start'), 'https://example.com/path');
  assert.equal(url.searchParams.get('su_engine'), 'gust');
  assert.equal(url.searchParams.get('su_search'), 'google');
  assert.equal(self.SuperUserBrowserPlugin.sessions.size, 1);
  assert.deepEqual(
    JSON.parse(JSON.stringify(self.PLUGIN_API.getStatus())),
    { version: '1.0.0', activeSessions: 1 }
  );
  assert.equal(self.PLUGIN_API.closeSession(session.sessionId), true);
  assert.equal(self.PLUGIN_API.closeSession(session.sessionId), false);
});

test('Cas plugin rejects non-web URLs and unsupported settings', () => {
  const plugin = createPlugin().PLUGIN_API;
  assert.throws(
    () => plugin.createSession({ baseUrl: 'https://browser.example', startUrl: 'javascript:alert(1)' }),
    /startUrl must be an HTTP\(S\) URL/
  );
  assert.throws(
    () => plugin.createSession({ baseUrl: 'https://browser.example', engine: 'other' }),
    /engine must be/
  );
  assert.throws(
    () => plugin.createSession({ baseUrl: 'https://user:pass@browser.example/' }),
    /baseUrl must be/
  );
});

test('SuperUser sessions isolate tab, settings, and Wisp data and honor initial configuration', () => {
  assert.match(appSource, /const sessionStorageKey = key => CAS_SESSION_ID \? `\$\{key\}:session:\$\{CAS_SESSION_ID\}` : key;/);
  assert.match(appSource, /const SETTINGS_KEY\s+= sessionStorageKey\('superuser-settings'\);/);
  assert.match(appSource, /const TABS_KEY\s+= sessionStorageKey\('superuser-tabs'\);/);
  assert.match(appSource, /const WISP_STORAGE_KEY = sessionStorageKey\('superuser_wisp_working'\);/);
  assert.match(appSource, /if \(!restoreTabs\(\)\) createTab\(CAS_SESSION_START \|\| 'home'\);/);
  assert.match(appSource, /const requestedEngine = sessionParams\.get\('su_engine'\);/);
  assert.match(appSource, /const requestedSearch = sessionParams\.get\('su_search'\);/);

  const start = appSource.indexOf('  const sessionConfigKey = sessionStorageKey(');
  const end = appSource.indexOf('\n  let enabledExtensions = {};', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const values = new Map();
  const context = {
    CAS_SESSION_ID: 'session123',
    sessionStorageKey: key => `${key}:session:session123`,
    SETTINGS_KEY: 'superuser-settings:session:session123',
    sessionParams: new URLSearchParams(
      'su_start=https%3A%2F%2Fexample.com%2Fstart&su_engine=gust&su_search=google'
    ),
    settings: { engine: 'scramjet', searchProvider: 'duckduckgo' },
    URL,
    localStorage: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value))
    }
  };
  vm.runInNewContext(
    `${appSource.slice(start, end)}\nglobalThis.testStart = CAS_SESSION_START;`,
    context
  );
  assert.equal(context.testStart, 'https://example.com/start');
  assert.equal(context.settings.engine, 'gust');
  assert.equal(context.settings.searchProvider, 'google');
  assert.equal(
    JSON.parse(values.get('superuser-settings:session:session123')).engine,
    'gust'
  );
});
