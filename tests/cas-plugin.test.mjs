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

test('Cas plugin creates named instances with hostname shortcuts and a default deployment', () => {
  const self = createPlugin();
  const instance = self.PLUGIN_API.createinstance('SuperJet', 'google.com');
  const url = new URL(instance.url);

  assert.equal(instance.name, 'SuperJet');
  assert.equal(instance.id, instance.sessionId);
  assert.equal(instance.startUrl, 'https://google.com/');
  assert.equal(url.origin, 'https://jsuperuser.netlify.app');
  assert.equal(url.searchParams.get('su_parent_api'), '1');
  assert.equal(url.searchParams.get('su_youtube_redirect'), 'su://flux');
  assert.equal(url.searchParams.get('su_remove_shortcuts'), null);
  assert.equal(self.SuperUserBrowserPlugin.sessions.size, 1);
});

test('Cas instance can explicitly disable the Flux redirect', () => {
  const self = createPlugin();
  const instance = self.PLUGIN_API.createInstance('Direct YouTube', 'youtube.com', {
    youtubeRedirectUrl: false
  });
  assert.equal(new URL(instance.url).searchParams.get('su_youtube_redirect'), 'off');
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
  assert.throws(
    () => plugin.createInstance('Unsafe', 'javascript:alert(1)'),
    /startUrl must be an HTTP\(S\) URL/
  );
  assert.throws(
    () => plugin.createInstance('Unsafe options', 'example.com', { youtubeRedirectUrl: 'http://pigeonduck.example/' }),
    /credential-free HTTPS URL/
  );
  assert.throws(
    () => plugin.createInstance('Unsafe shortcuts', 'example.com', { removeShortcuts: 'Google' }),
    /removeShortcuts must be an array/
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

test('embedded browser bridge scopes requests to its parent and exposes tab and Wisp controls', () => {
  assert.match(appSource, /event\.source !== window\.parent/);
  assert.match(appSource, /event\.origin !== CAS_PARENT_ORIGIN/);
  for (const action of [
    'getTabs', 'createTab', 'closeTab', 'switchTab', 'navigate',
    'getWispServers', 'setWispServer', 'getShortcuts', 'addShortcut', 'removeShortcut'
  ]) {
    assert.match(appSource, new RegExp(`case '${action}'`));
  }
  assert.match(appSource, /notifyCasParent\('ready'\)/);
});

test('YouTube policy redirects canonical and short links without matching lookalike domains', () => {
  const start = appSource.indexOf('  function redirectYoutubeUrl(');
  const end = appSource.indexOf('\n\n  function navigate(', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const context = { URL, URLSearchParams, console };
  vm.runInNewContext(
    `${appSource.slice(start, end)}\nglobalThis.redirectYoutube = redirectYoutubeUrl;`,
    context
  );

  assert.equal(
    context.redirectYoutube('https://www.youtube.com/watch?v=abc', 'su://flux'),
    'su://flux?v=abc'
  );
  assert.equal(
    context.redirectYoutube('https://youtu.be/abc?t=30', 'su://flux'),
    'su://flux?v=abc&t=30'
  );
  assert.equal(
    context.redirectYoutube('https://youtube.com/shorts/abc?feature=share', 'su://flux'),
    'su://flux?v=abc&shorts=1'
  );
  assert.equal(
    context.redirectYoutube('https://www.youtube.com/results?search_query=lofi', 'su://flux'),
    'su://flux?q=lofi'
  );
  assert.equal(
    context.redirectYoutube('https://youtube.com.evil.example/watch?v=abc', 'su://flux'),
    'https://youtube.com.evil.example/watch?v=abc'
  );
});

test('YouTube redirect ignores non-web URLs without producing invalid-URL errors', () => {
  const start = appSource.indexOf('  function redirectYoutubeUrl(');
  const end = appSource.indexOf('\n\n  function navigate(', start);
  const errors = [];
  const context = {
    URL,
    URLSearchParams,
    console: { error: (...args) => errors.push(args) }
  };
  vm.runInNewContext(
    `${appSource.slice(start, end)}\nglobalThis.redirectYoutube = redirectYoutubeUrl;`,
    context
  );

  assert.equal(context.redirectYoutube('about:blank', 'su://flux'), 'about:blank');
  assert.equal(context.redirectYoutube('/relative/path', 'su://flux'), '/relative/path');
  assert.deepEqual(errors, []);
});

test('normal SuperUser defaults YouTube navigation to Flux and places its shortcut beside Flux', () => {
  const defaultsStart = appSource.indexOf('  const DEFAULT_SHORTCUTS = [');
  const defaultsEnd = appSource.indexOf('\n  ];', defaultsStart);
  const defaults = appSource.slice(defaultsStart, defaultsEnd);
  assert.doesNotMatch(defaults, /title: 'Google'/);
  assert.match(appSource, /let YOUTUBE_REDIRECT_URL = 'su:\/\/flux';/);
  assert.match(defaults, /title: 'Flux', url: 'su:\/\/flux'[\s\S]*title: 'YouTube', url: 'https:\/\/www\.youtube\.com\/'/);
  assert.match(appSource, /title: 'Movies', url: 'su:\/\/movies', svg: MOVIES_SVG/);
  assert.match(appSource, /fill="#fff"/);
  assert.match(appSource, /fill="#4388ff"/);
  assert.match(appSource, /superuser-movies-shortcut-v1/);
  assert.match(appSource, /superuser-youtube-shortcut-v1/);
  assert.match(appSource, /const requestedShortcutRemovals = new Set\(\['google'\]\);/);
});
