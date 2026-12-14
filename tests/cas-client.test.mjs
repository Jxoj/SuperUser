import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';

const clientSource = await readFile(new URL('../cas-plugin/client.js', import.meta.url), 'utf8');

function createClient(CAS) {
  const listeners = new Map();
  const frames = [];
  const calls = [];
  const document = {
    body: { append: frame => attachFrame(frame) },
    createElement: () => createFrame(),
    querySelector: () => null
  };
  const root = {
    CAS,
    crypto: { randomUUID: () => '12345678-1234-4234-8234-123456789abc' },
    document,
    URL,
    URLSearchParams,
    Uint8Array,
    Map,
    Promise,
    Error,
    TypeError,
    CustomEvent: class CustomEvent {
      constructor(type, options) {
        this.type = type;
        this.detail = options.detail;
      }
    },
    setTimeout,
    clearTimeout,
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    dispatchEvent(event) {
      for (const listener of listeners.get(event.type) || []) listener(event);
    }
  };

  function dispatchMessage(frame, data) {
    for (const listener of listeners.get('message') || []) {
      listener({ source: frame.contentWindow, origin: 'https://jsuperuser.netlify.app', data });
    }
  }

  function createFrame() {
    const frame = {
      style: {},
      listeners: new Map(),
      addEventListener(type, listener) {
        this.listeners.set(type, listener);
      },
      removeEventListener(type) {
        this.listeners.delete(type);
      },
      remove() {
        this.removed = true;
      }
    };
    frame.contentWindow = {
      postMessage(message) {
        calls.push(message);
        if (message.type === 'hello') {
          dispatchMessage(frame, {
            channel: 'superuser-browser',
            type: 'ready',
            sessionId: message.sessionId
          });
          return;
        }
        dispatchMessage(frame, {
          channel: 'superuser-browser',
          sessionId: message.sessionId,
          requestId: message.requestId,
          ok: true,
          result: message.action
        });
      }
    };
    frames.push(frame);
    return frame;
  }

  function attachFrame(frame) {
    frame.listeners.get('load')?.();
  }

  vm.runInNewContext(clientSource, root);
  return { api: root.SuperUserBrowser, frames, calls };
}

test('browser SDK creates an iframe instance and controls it by ID', async () => {
  const { api, frames } = createClient();
  const id = await api.createinstance('SuperJet', 'google.com');
  const frame = frames[0];

  assert.equal(id, '12345678123442348234123456789abc');
  assert.equal(frame.title, 'SuperJet');
  assert.equal(new URL(frame.src).searchParams.get('su_start'), 'https://google.com/');
  assert.equal(new URL(frame.src).searchParams.get('su_youtube_redirect'), 'su://flux');
  assert.equal(new URL(frame.src).searchParams.get('su_remove_shortcuts'), null);
  assert.equal(await api.getTabs(id), 'getTabs');
  assert.equal(await api.navigate(id, 'https://example.com'), 'navigate');
  assert.equal(await api.closeInstance(id), true);
  assert.equal(frame.removed, true);
  assert.throws(() => api.getState(id), /Unknown or closed/);
});

test('browser SDK rejects non-web destinations and unsupported engines', async () => {
  const { api } = createClient();
  await assert.rejects(api.createInstance('Unsafe', 'javascript:alert(1)'), /HTTP\(S\) URL/);
  await assert.rejects(
    api.createInstance('Unsupported', 'example.com', { engine: 'other' }),
    /engine must be/
  );
});

test('browser SDK can explicitly disable the default Flux redirect', async () => {
  const { api, frames } = createClient();
  await api.createInstance('Direct', 'youtube.com', { youtubeRedirectUrl: false });
  assert.equal(new URL(frames[0].src).searchParams.get('su_youtube_redirect'), 'off');
});

test('browser SDK opens bundled Flux and other internal pages safely', async () => {
  const { api, calls } = createClient();
  const id = await api.createInstance('Flux host', 'home');

  await api.openFlux(id, { query: 'popular English songs', videoId: 'abcdefghijk', shorts: true });
  assert.equal(calls.at(-1).args.url, 'su://flux?q=popular+English+songs&v=abcdefghijk&shorts=1');

  await api.openInternal(id, 'games', { query: 'puzzle games', tabId: 3 });
  assert.equal(calls.at(-1).args.url, 'su://games?q=puzzle+games');
  assert.equal(calls.at(-1).args.tabId, 3);
  await api.openInternal(id, 'movies');
  assert.equal(calls.at(-1).args.url, 'su://movies');
  assert.deepEqual(Array.from(api.getInternalPages()), ['2fa', 'bookmarks', 'extensions', 'flux', 'games', 'gust/engine', 'movies']);
  await api.openInternal(id, 'gust/engine');
  assert.equal(calls.at(-1).args.url, 'su://internal/gust/engine');
  assert.throws(() => api.openInternal(id, 'https://evil.example/'), /supported SuperUser internal page/);
  assert.throws(() => api.openFlux(id, { shorts: 'yes' }), /shorts must be a boolean/);
  assert.throws(() => api.openFlux(id, { shorts: true }), /shorts requires a videoId/);
  assert.throws(() => api.openFlux(id, { videoId: 'short' }), /11-character YouTube video ID/);
});

test('browser SDK uses the Cas plugin descriptor and closes its session', async () => {
  const calls = [];
  const pluginApi = {
    createInstance: async options => {
      calls.push(['createInstance', options]);
      return {
        id: 'cas-session-1234',
        url: `https://jsuperuser.netlify.app/?su_session=cas-session-1234&su_parent_api=1&su_start=${encodeURIComponent(options.startUrl)}`
      };
    },
    closeSession: async id => {
      calls.push(['closeSession', id]);
      return true;
    }
  };
  const { api } = createClient({ import: () => pluginApi });
  const id = await api.createInstance('SuperJet', 'google.com');

  assert.equal(id, 'cas-session-1234');
  assert.equal(calls[0][0], 'createInstance');
  assert.equal(calls[0][1].startUrl, 'https://google.com/');
  assert.deepEqual(Array.from(calls[0][1].removeShortcuts), []);
  assert.equal(calls[0][1].youtubeRedirectUrl, 'su://flux');
  await api.closeInstance(id);
  assert.deepEqual(calls[1], ['closeSession', id]);
});
