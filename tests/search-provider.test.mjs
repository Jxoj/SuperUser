import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';

const appSource = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const singleFileSource = await readFile(new URL('../singlefile/index.html', import.meta.url), 'utf8');
const injectSource = await readFile(new URL('../controller/controller.inject.js', import.meta.url), 'utf8');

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
  const context = {
    SETTINGS_KEY: 'superuser-settings',
    localStorage
  };
  vm.runInNewContext(`${settingsSource}\nglobalThis.testSettings = settings;`, context);
  return { settings: context.testSettings, values };
}

test('defaults to SuperJet and migrates the former engine defaults', () => {
  const fresh = initializeSettings();
  assert.equal(fresh.settings.engine, 'scramjet');
  assert.equal(fresh.settings.searchProvider, 'duckduckgo');
  assert.equal(fresh.settings.scrambleFrame, true);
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
    'superuser-settings': JSON.stringify({ engine: 'gust', scrambleFrame: true })
  });
  assert.equal(previousEngine.settings.engine, 'scramjet');
  assert.equal(previousEngine.settings.scrambleFrame, true);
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
    'https://lite.duckduckgo.com/lite/?q=cats%20and%20dogs'
  );
});

test('uses serializable Scramjet codecs and disables source-map instrumentation', () => {
  for (const source of [appSource, singleFileSource]) {
    assert.match(source, /encode: encodeScramjetRuntimeUrl,\s*decode: decodeScramjetRuntimeUrl/);
    assert.match(source, /sourcemaps: false/);
    assert.match(source, /debugTrampolines: false/);
    assert.match(source, /debugSourceURL: false/);
    assert.doesNotMatch(source, /encode: value => urlRegistry\.encodeScramjetUrl\(value\)/);
  }
});

test('applies the cleaner only to DuckDuckGo Lite result pages', () => {
  const start = appSource.indexOf('  const DUCKDUCKGO_LITE_STYLE_ID');
  const end = appSource.indexOf('\n\n  function getDisplayUrl', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const context = { URL };
  vm.runInNewContext(
    `${appSource.slice(start, end)}\nglobalThis.applyStyles = applyDuckDuckGoLiteStyles;`,
    context
  );

  let insertedStyle;
  const doc = {
    documentElement: {},
    head: {
      appendChild(style) {
        insertedStyle = style;
      }
    },
    getElementById(id) {
      return insertedStyle?.id === id ? insertedStyle : null;
    },
    createElement() {
      return {};
    }
  };
  const tab = {
    url: 'https://lite.duckduckgo.com/lite/?q=sample',
    frame: { contentDocument: doc }
  };

  context.applyStyles(tab);
  assert.equal(insertedStyle.id, 'superuser-duckduckgo-lite-style');
  assert.match(insertedStyle.textContent, /max-width: 900px/);
  context.applyStyles(tab);
  assert.equal(insertedStyle.id, 'superuser-duckduckgo-lite-style');

  let unrelatedDocumentRead = false;
  context.applyStyles({
    url: 'https://example.com/',
    get frame() {
      unrelatedDocumentRead = true;
      return { contentDocument: doc };
    }
  });
  assert.equal(unrelatedDocumentRead, false);
});

test('unwraps DuckDuckGo Lite result redirects to safe direct destinations', () => {
  const start = injectSource.indexOf('function unwrapDuckDuckGoLiteRedirect(');
  const end = injectSource.indexOf('\n// SuperUser Window Interception', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const context = { URL };
  vm.runInNewContext(
    `${injectSource.slice(start, end)}\nglobalThis.unwrapRedirect = unwrapDuckDuckGoLiteRedirect;`,
    context
  );

  const redirect = 'https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Farticle%3Fx%3D1';
  assert.equal(
    context.unwrapRedirect('https://lite.duckduckgo.com/lite/?q=sample', redirect),
    'https://example.com/article?x=1'
  );
  assert.equal(
    context.unwrapRedirect('https://example.com/', redirect),
    ''
  );
  assert.equal(
    context.unwrapRedirect(
      'https://lite.duckduckgo.com/lite/?q=sample',
      'https://duckduckgo.com/l/?uddg=javascript%3Aalert%281%29'
    ),
    ''
  );
  assert.match(injectSource, /type: 'superuser:navigate', url: directSearchTarget/);
});

test('decodes proxied DuckDuckGo links before unwrapping redirect URLs', () => {
  const start = appSource.indexOf('  function getScramjetLinkTarget(');
  const end = appSource.indexOf('\n\n  function getDisplayUrl', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const redirect = 'https://duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.hey.com%2F&rut=ignored';
  const context = {
    URL,
    APP_BASE_URL: 'https://proxy.test/',
    SCRAMJET_PREFIX: 'assets/',
    location: { origin: 'https://proxy.test' },
    appPath: path => path,
    SuperUserRegistry: {
      decodeNative: segment => segment === '1encoded'
        ? redirect
        : null
    }
  };
  vm.runInNewContext(
    `${appSource.slice(start, end)}
      globalThis.decodeFrameLink = (tab, href) => getScramjetLinkTarget(tab, href);
      globalThis.unwrapRedirect = unwrapDuckDuckGoLiteRedirect;`,
    context
  );
  const link = context.decodeFrameLink(
    { url: 'https://lite.duckduckgo.com/lite/?q=sample' },
    'https://proxy.test/assets/abcdefgh/1encoded'
  );
  assert.equal(link, redirect);
  assert.equal(
    context.unwrapRedirect('https://lite.duckduckgo.com/lite/?q=sample', link),
    'https://www.hey.com/'
  );
});

test('explains upstream 403 and 429 responses with Wisp troubleshooting guidance', () => {
  const start = appSource.indexOf('  function showBrowserError(status, url) {');
  const end = appSource.indexOf('\n\n  let pendingProxyNavigations', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);

  const elements = new Map();
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, { textContent: '', classList: { add() {} } });
      return elements.get(id);
    }
  };
  const browserErrorScreen = { hidden: true };
  const frameLoader = { classList: { add() {} } };
  const context = {
    document,
    browserErrorScreen,
    frameLoader,
    addLog() {},
    getActiveTab() { return null; }
  };
  vm.runInNewContext(
    `${appSource.slice(start, end)}\nglobalThis.showError = showBrowserError;`,
    context
  );

  context.showError(403, 'https://chatgpt.com/');
  assert.equal(elements.get('browserErrorLabel').textContent, 'Access denied by website');
  assert.match(elements.get('browserErrorMessage').textContent, /HTTP 403.*another Wisp server/);

  context.showError(429, 'https://www.google.com/');
  assert.equal(elements.get('browserErrorLabel').textContent, 'Rate limited by website');
  assert.match(elements.get('browserErrorMessage').textContent, /HTTP 429.*Wait before retrying/);
});
