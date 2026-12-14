import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';

const engineSource = await readFile(new URL('../internals/gust/engine.js', import.meta.url), 'utf8');
const engineHtml = await readFile(new URL('../internals/gust/engine.html', import.meta.url), 'utf8');
const libcurlSource = await readFile(new URL('../internals/gust/libcurl.js', import.meta.url), 'utf8');
const appSource = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const pageBridgeStart = engineSource.indexOf('  function pageBridge(');
const pageBridgeEnd = engineSource.indexOf('\n  async function navigate', pageBridgeStart);
const pageBridgeSource = engineSource.slice(pageBridgeStart, pageBridgeEnd).trim();
const resourceTaskStart = engineSource.indexOf('  async function mapResourceTasks(');
const resourceTaskEnd = engineSource.indexOf('\n  async function runResourceJobs', resourceTaskStart);
const resourceTaskSource = engineSource.slice(resourceTaskStart, resourceTaskEnd);
const rewriteResourcesStart = engineSource.indexOf('  async function rewriteResources(');
const rewriteResourcesEnd = engineSource.indexOf('\n  async function getPageFavicon', rewriteResourcesStart);
const rewriteResourcesSource = engineSource.slice(rewriteResourcesStart, rewriteResourcesEnd);

test('Wind unwraps DuckDuckGo Lite result redirects before navigating', () => {
  const start = engineSource.indexOf('  function unwrapDuckDuckGoLiteRedirect(');
  const end = engineSource.indexOf('\n\n  function pageBridge', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const context = { URL };
  vm.runInNewContext(
    `${engineSource.slice(start, end)}\nglobalThis.unwrapRedirect = unwrapDuckDuckGoLiteRedirect;`,
    context
  );
  assert.equal(
    context.unwrapRedirect(
      'https://lite.duckduckgo.com/lite/?q=sample',
      'https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2F'
    ),
    'https://example.com/'
  );
  assert.match(engineSource, /unwrapDuckDuckGoLiteRedirect\(activeUrl, navigationUrl\.href\)/);
});

function createEngineHarness({ loadError, fetchFailures = 0 } = {}) {
  const messages = [];
  const listeners = new Map();
  const requests = [];
  const initializationCalls = [];
  const connectionSettings = [];
  const loggedErrors = [];
  const pageResponses = [];
  let remainingFetchFailures = fetchFailures;
  const parent = {
    postMessage(message) {
      messages.push(message);
    }
  };
  const page = {
    contentWindow: {
      focus() {},
      postMessage(message) {
        pageResponses.push(message);
      }
    },
    loadListeners: [],
    addEventListener(type, callback, options) {
      if (type !== 'load') return;
      this.loadListeners.push({ callback, once: options?.once });
    },
    dispatchLoad() {
      for (const listener of this.loadListeners) listener.callback();
      this.loadListeners = this.loadListeners.filter(listener => !listener.once);
    },
    set src(value) {
      this.loadedSource = value;
      queueMicrotask(() => this.dispatchLoad());
    }
  };
  const session = {
    set_connections(...settings) {
      connectionSettings.push(settings);
    },
    close() {},
    async fetch(url, options) {
      requests.push({ url, options });
      if (remainingFetchFailures > 0) {
        remainingFetchFailures--;
        throw new Error('Temporary Wisp connection failure');
      }
      return {
        url,
        status: 200,
        statusText: 'OK',
        headers: {
          get(name) {
            return name.toLowerCase() === 'content-type' ? 'image/png' : null;
          },
          entries() {
            return [['content-type', 'image/png']];
          }
        },
        async arrayBuffer() {
          return new Uint8Array([1, 2, 3]).buffer;
        }
      };
    }
  };
  const libcurl = {
    websocket_url: null,
    set_websocket(url) {
      initializationCalls.push('set_websocket');
      this.websocket_url = url;
    },
    async load_wasm() {
      initializationCalls.push('load_wasm');
      if (loadError) throw loadError;
    },
    HTTPSession: class {
      constructor() {
        return session;
      }
    }
  };
  const window = {
    SuperUserLibcurl: libcurl,
    addEventListener(type, callback) {
      listeners.set(type, callback);
    }
  };
  const document = {
    getElementById(id) {
      assert.equal(id, 'page');
      return page;
    }
  };
  const context = {
    window,
    parent,
    document,
    location: { origin: 'https://superuser.test', href: 'https://superuser.test/internals/gust/engine.html' },
    localStorage: { getItem: () => 'wss://relay.example/wisp/' },
    URL,
    Headers,
    Blob,
    TextDecoder,
    Uint8Array,
    console: {
      error(...args) {
        loggedErrors.push(args);
      }
    },
    setTimeout,
    clearTimeout,
    Map,
    Set,
    Promise,
    Error,
    DOMException
  };
  vm.runInNewContext(engineSource, context);

  return {
    messages,
    requests,
    initializationCalls,
    connectionSettings,
    loggedErrors,
    pageResponses,
    async send(data) {
      await listeners.get('message')({
        source: parent,
        origin: context.location.origin,
        data
      });
    },
    async sendFromPage(data) {
      await listeners.get('message')({
        source: page.contentWindow,
        origin: 'null',
        data
      });
    }
  };
}

test('initializes libcurl on the saved Wisp URL and loads through it', async () => {
  const engine = createEngineHarness();
  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(engine.initializationCalls, ['load_wasm', 'set_websocket']);
  assert.deepEqual(engine.connectionSettings, [[24, 16, 8]]);
  assert.ok(engine.messages.some(message => message.type === 'superuser:gust-ready'));
  await engine.send({
    type: 'superuser:gust-navigate',
    url: 'https://example.com/image.png',
    wisp: 'wss://relay.example/wisp/'
  });

  assert.equal(engine.requests.length, 1);
  assert.equal(engine.requests[0].url, 'https://example.com/image.png');
  assert.equal(engine.requests[0].options.redirect, 'manual');
  assert.equal(engine.requests[0].options.credentials, 'include');
  assert.ok(engine.messages.some(message =>
    message.type === 'superuser:gust-location' && message.url === 'https://example.com/image.png'),
  JSON.stringify(engine.messages));
  assert.ok(engine.messages.some(message =>
    message.type === 'superuser:gust-loaded' && message.url === 'https://example.com/image.png'),
  JSON.stringify(engine.messages));
});

test('sends browser-style referrers with bridged cross-origin media requests', async () => {
  const engine = createEngineHarness();
  await new Promise(resolve => setImmediate(resolve));
  await engine.send({
    type: 'superuser:gust-navigate',
    url: 'https://pigeonduck.example/watch',
    wisp: 'wss://relay.example/wisp/'
  });
  await engine.sendFromPage({
    type: 'request',
    id: 1,
    url: 'https://media.example/manifest.mpd',
    options: { method: 'GET', headers: {} }
  });

  assert.equal(engine.requests[1].url, 'https://media.example/manifest.mpd');
  assert.equal(engine.requests[1].options.referrer, 'https://pigeonduck.example/');
  assert.equal(engine.pageResponses[0].status, 200);
});

test('bounds concurrent resource work and preserves result order', async () => {
  const context = {};
  vm.runInNewContext(
    `${resourceTaskSource}\nglobalThis.testMapResourceTasks = mapResourceTasks;`,
    context
  );
  const active = { count: 0, maximum: 0 };
  const results = await context.testMapResourceTasks(
    Array.from({ length: 10 }, (_, index) => index),
    async value => {
      active.count++;
      active.maximum = Math.max(active.maximum, active.count);
      await new Promise(resolve => setTimeout(resolve, 2));
      active.count--;
      return value * 2;
    },
    3
  );

  assert.equal(active.maximum, 3);
  assert.deepEqual(Array.from(results), [0, 2, 4, 6, 8, 10, 12, 14, 16, 18]);
  assert.match(engineSource, /mapResourceTasks\(imports/);
  assert.match(engineSource, /mapResourceTasks\(resources/);
});

test('rewrites image preloads and page icons into data URLs', async () => {
  const rewritten = [];
  const links = [
    {
      tagName: 'LINK',
      as: 'image',
      relList: { contains: rel => rel === 'preload' },
      hasAttribute: name => name === 'href',
      getAttribute: () => '/assets/hero.webp',
      setAttribute: (name, value) => rewritten.push([name, value])
    },
    {
      tagName: 'LINK',
      as: '',
      relList: { contains: rel => rel === 'icon' },
      hasAttribute: name => name === 'href',
      getAttribute: () => '/favicon.ico',
      setAttribute: (name, value) => rewritten.push([name, value])
    }
  ];
  const document = {
    querySelectorAll(selector) {
      return selector.includes('link[rel~="preload"]') || selector.includes('link[rel~="icon"]')
        ? links
        : [];
    }
  };
  const requested = [];
  const context = {
    document,
    URL,
    mapResourceTasks: async (items, run) => Promise.all(items.map(run)),
    runResourceJobs: async jobs => Promise.all(jobs.map(job => job())),
    fetchResource: async url => {
      requested.push(url.href);
      return {
        status: 200,
        type: 'image/webp',
        body: new Uint8Array([1, 2, 3]).buffer
      };
    },
    rewriteCss: async css => css,
    responseDataUrl: () => 'data:image/webp;base64,AQID',
    console
  };
  await vm.runInNewContext(
    `(async () => { ${rewriteResourcesSource}; await rewriteResources(document, 'https://example.com/page'); })()`,
    context
  );

  assert.deepEqual(requested, [
    'https://example.com/assets/hero.webp',
    'https://example.com/favicon.ico'
  ]);
  assert.deepEqual(rewritten, [
    ['href', 'data:image/webp;base64,AQID'],
    ['href', 'data:image/webp;base64,AQID']
  ]);
});

test('retries transient GUST resource failures and reports loaded after the frame load', async () => {
  const engine = createEngineHarness({ fetchFailures: 1 });
  await new Promise(resolve => setImmediate(resolve));
  await engine.send({
    type: 'superuser:gust-navigate',
    url: 'https://example.com/image.png',
    wisp: 'wss://relay.example/wisp/'
  });
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(engine.requests.length, 2);
  assert.ok(engine.messages.some(message =>
    message.type === 'superuser:gust-loaded' &&
    message.url === 'https://example.com/image.png'));
});

test('opens target-blank links in a new SuperUser tab', async () => {
  const engine = createEngineHarness();
  await new Promise(resolve => setImmediate(resolve));
  await engine.sendFromPage({
    type: 'navigate',
    url: 'https://example.com/next',
    newTab: true
  });

  assert.ok(engine.messages.some(message =>
    message.type === 'superuser:gust-open' &&
    message.url === 'https://example.com/next'));
});

test('preserves string errors from libcurl WASM initialization', async () => {
  const engine = createEngineHarness({ loadError: 'failed to load wasm binary file' });
  await new Promise(resolve => setImmediate(resolve));

  assert.ok(engine.messages.some(message =>
    message.type === 'superuser:gust-error' &&
    message.message === 'failed to load wasm binary file'));
  assert.equal(engine.loggedErrors[0][1], 'failed to load wasm binary file');
});

test('resolves libcurl WASM relative to the runtime script directory', () => {
  assert.match(libcurlSource, /wasmBinaryFile\s*=\s*"libcurl\.wasm";if\(!isDataURI\(wasmBinaryFile\)\)\{wasmBinaryFile=locateFile\(wasmBinaryFile\)\}/);

  const scriptUrl = new URL('./libcurl.js', 'https://superuser.test/internals/gust/engine.html');
  const scriptDirectory = new URL('.', scriptUrl).href;
  assert.equal(new URL('libcurl.wasm', scriptDirectory).href,
    'https://superuser.test/internals/gust/libcurl.wasm');
  assert.ok(!engineHtml.includes('window.Module'));
});

test('exposes GUST favicon metadata and target-blank navigations to the app', () => {
  assert.match(engineSource, /querySelector\('link\[rel~="icon" i\]'\)/);
  assert.match(engineSource, /report\('loaded', \{ url: baseUrl, title, favicon \}\)/);
  assert.match(appSource, /typeof event\.data\.favicon === 'string' && event\.data\.favicon\.startsWith\('data:image\/'\)/);
  assert.match(appSource, /event\.data\?\.type === 'superuser:gust-open'/);
  const clickBridge = engineSource.match(/window\.addEventListener\('click', event => \{([\s\S]*?)\n    \}\);/)?.[1];
  const submitBridge = engineSource.match(/window\.addEventListener\('submit', event => \{([\s\S]*?)\n    \}\);/)?.[1];
  assert.ok(clickBridge);
  assert.ok(submitBridge);
  assert.match(clickBridge, /bridgeParent\.postMessage/);
  assert.match(submitBridge, /bridgeParent\.postMessage/);
  assert.match(clickBridge, /event\.defaultPrevented/);
  assert.match(submitBridge, /event\.defaultPrevented/);
  assert.doesNotMatch(engineSource, /event\.stopImmediatePropagation\(\)/);
});

test('keeps an initialized GUST engine available after a navigation error', () => {
  const errorHandler = appSource.match(/if \(event\.data\?\.type === 'superuser:gust-error'\) \{([\s\S]*?)\n    \}/)?.[1];
  assert.ok(errorHandler);
  assert.doesNotMatch(errorHandler, /tab\.gustReady\s*=\s*false/);
});

test('bridges unhandled links and search forms without overriding page handlers', () => {
  const messages = [];
  const windowListeners = new Map();
  const documentListeners = new Map();
  class FormDataMock {
    constructor(form) {
      this.entries = form.entries;
    }

    [Symbol.iterator]() {
      return this.entries[Symbol.iterator]();
    }
  }
  class HTMLFormElementMock {
    constructor() {
      this.method = 'get';
      this.action = 'https://www.google.com/search';
      this.target = '';
      this.entries = [['q', 'guest search']];
    }
  }
  class HTMLAnchorElementMock {
    constructor(href) {
      this.href = href;
      this.target = '';
    }

    getAttribute(name) {
      return name === 'href' ? this.href : null;
    }
  }
  class HTMLAreaElementMock extends HTMLAnchorElementMock {}
  class ElementMock {
    setAttribute() {}
  }
  const window = {
    parent: {
      postMessage(message) {
        messages.push(message);
      }
    },
    Element: ElementMock,
    addEventListener(type, callback, options) {
      windowListeners.set(type, { callback, options });
    }
  };
  const document = {
    baseURI: 'https://www.google.com/',
    addEventListener(type, callback, options) {
      documentListeners.set(type, { callback, options });
    }
  };
  const pageBridge = vm.runInNewContext(`(${pageBridgeSource})`, {
    window,
    document,
    URL,
    URLSearchParams,
    Headers,
    Request,
    Response,
    FormData: FormDataMock,
    HTMLFormElement: HTMLFormElementMock,
    HTMLAnchorElement: HTMLAnchorElementMock,
    HTMLAreaElement: HTMLAreaElementMock,
    EventTarget,
    Event,
    DOMException,
    TextDecoder,
    Blob,
    setTimeout,
    clearTimeout,
    console
  });
  pageBridge('https://www.google.com/', 'https://www.google.com', {}, {});

  const clickListener = windowListeners.get('click');
  assert.ok(clickListener?.callback);
  assert.notEqual(clickListener.options, true);
  assert.equal(documentListeners.has('click'), false);
  const anchor = {
    target: '',
    getAttribute: () => '/search?q=guest'
  };
  clickListener.callback({
    defaultPrevented: false,
    target: { closest: () => anchor },
    preventDefault() { this.defaultPrevented = true; }
  });
  assert.equal(messages[0].type, 'navigate');
  assert.equal(messages[0].url, 'https://www.google.com/search?q=guest');
  clickListener.callback({
    defaultPrevented: true,
    target: { closest: () => anchor },
    preventDefault() { this.defaultPrevented = true; }
  });
  assert.equal(messages.length, 1);
  const shadowAnchor = new HTMLAnchorElementMock('/next');
  clickListener.callback({
    defaultPrevented: false,
    target: { closest: () => null },
    composedPath: () => [shadowAnchor],
    button: 1,
    preventDefault() { this.defaultPrevented = true; }
  });
  assert.equal(messages[1].url, 'https://www.google.com/next');
  assert.equal(messages[1].newTab, true);

  const submitListener = windowListeners.get('submit');
  assert.ok(submitListener?.callback);
  assert.notEqual(submitListener.options, true);
  assert.equal(documentListeners.has('submit'), false);
  submitListener.callback({
    defaultPrevented: false,
    target: new HTMLFormElementMock(),
    preventDefault() { this.defaultPrevented = true; }
  });
  assert.equal(messages[2].type, 'navigate');
  assert.equal(messages[2].url, 'https://www.google.com/search?q=guest+search');
  submitListener.callback({
    defaultPrevented: true,
    target: new HTMLFormElementMock(),
    preventDefault() { this.defaultPrevented = true; }
  });
  assert.equal(messages.length, 3);
});

test('proxies dynamic audio and uses click-unlocked Web Audio when native playback is blocked', async () => {
  const messages = [];
  const windowListeners = new Map();
  let audioContextResumed = false;
  let decodedAudioPlayed = false;
  const parent = {
    postMessage(message) {
      messages.push(message);
    }
  };
  class ElementMock {
    constructor() {
      this.attributes = {};
    }

    setAttribute(name, value) {
      this.attributes[name] = String(value);
    }

    dispatchEvent() {
      return true;
    }
  }
  class HTMLMediaElementMock extends ElementMock {
    get src() {
      return this.attributes.src || '';
    }

    set src(value) {
      this.setAttribute('src', value);
    }

    play() {
      return Promise.reject(Object.assign(new Error('Playback requires user activation'), {
        name: 'NotAllowedError'
      }));
    }
  }
  class HTMLSourceElementMock extends ElementMock {
    get src() {
      return this.attributes.src || '';
    }

    set src(value) {
      this.setAttribute('src', value);
    }
  }
  function AudioMock(src) {
    this.attributes = {};
    if (src !== undefined) this.src = src;
  }
  AudioMock.prototype = HTMLMediaElementMock.prototype;
  class AudioContextMock {
    resume() {
      audioContextResumed = true;
      return Promise.resolve();
    }

    decodeAudioData(buffer) {
      assert.ok(buffer.byteLength > 0);
      return Promise.resolve({});
    }

    createBufferSource() {
      return {
        connect() {},
        addEventListener() {},
        start() {
          decodedAudioPlayed = true;
        }
      };
    }
  }
  const window = {
    parent,
    Element: ElementMock,
    HTMLMediaElement: HTMLMediaElementMock,
    HTMLSourceElement: HTMLSourceElementMock,
    Audio: AudioMock,
    AudioContext: AudioContextMock,
    addEventListener(type, callback) {
      windowListeners.set(type, callback);
    }
  };
  const document = {
    baseURI: 'https://www.myinstants.com/',
    addEventListener() {}
  };
  const pageBridge = vm.runInNewContext(`(${pageBridgeSource})`, {
    window,
    document,
    URL,
    URLSearchParams,
    Headers,
    Request,
    Response,
    HTMLFormElement: class {},
    EventTarget,
    Event,
    DOMException,
    TextDecoder,
    Blob,
    setTimeout,
    clearTimeout,
    console
  });
  pageBridge(document.baseURI, 'https://www.myinstants.com', {}, {});

  const audio = new window.Audio('/media/sounds/click.mp3');
  const playback = audio.play();
  assert.equal(audioContextResumed, true);
  const requestMessage = messages.find(message => message.type === 'request');
  assert.equal(requestMessage.url, 'https://www.myinstants.com/media/sounds/click.mp3');

  windowListeners.get('message')({
    source: parent,
    data: {
      type: 'response',
      id: requestMessage.id,
      status: 200,
      statusText: 'OK',
      headers: { 'content-type': 'audio/mpeg' },
      body: Uint8Array.from([73, 68, 51]).buffer
    }
  });
  await playback;

  assert.match(audio.attributes.src, /^blob:/);
  assert.equal(decodedAudioPlayed, true);
  audio.src = '';
  assert.equal(audio.attributes.src, '');
  assert.equal(messages.filter(message => message.type === 'request').length, 1);
});

test('rejects unsupported navigation schemes explicitly', async () => {
  const engine = createEngineHarness();
  await new Promise(resolve => setImmediate(resolve));
  await engine.send({
    type: 'superuser:gust-navigate',
    url: 'ftp://example.com/file',
    wisp: 'wss://relay.example/wisp/'
  });

  assert.ok(engine.messages.some(message =>
    message.type === 'superuser:gust-error' && message.message.includes('ftp:')));
});
