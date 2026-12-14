import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';

const appSource = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const fluxSource = await readFile(new URL('../internals/flux/index.html', import.meta.url), 'utf8');
const moviesSource = await readFile(new URL('../internals/movies/index.html', import.meta.url), 'utf8');

test('YouTube watch, short, search, and playlist URLs route into Flux', () => {
  const start = appSource.indexOf('  function redirectYoutubeUrl(');
  const end = appSource.indexOf('\n\n  function navigate(', start);
  const context = { URL, URLSearchParams, console };
  vm.runInNewContext(
    `${appSource.slice(start, end)}\nglobalThis.redirectYoutube = redirectYoutubeUrl;`,
    context
  );

  assert.equal(
    context.redirectYoutube('https://www.youtube.com/watch?v=abcdefghijk', 'su://flux'),
    'su://flux?v=abcdefghijk'
  );
  assert.equal(
    context.redirectYoutube('https://youtu.be/abcdefghijk?t=30', 'su://flux'),
    'su://flux?v=abcdefghijk&t=30'
  );
  assert.equal(
    context.redirectYoutube('https://www.youtube.com/shorts/abcdefghijk', 'su://flux'),
    'su://flux?v=abcdefghijk&shorts=1'
  );
  assert.equal(
    context.redirectYoutube('https://www.youtube.com/playlist?list=PLabcdefghijk', 'su://flux'),
    'su://flux?list=PLabcdefghijk'
  );
  assert.equal(
    context.redirectYoutube('https://www.youtube.com/results?search_query=ambient+music', 'su://flux'),
    'su://flux?q=ambient+music'
  );
});

test('su://flux resolves to its internal page and preserves the video route', () => {
  const start = appSource.indexOf('  function getInternalGameUrl(');
  const end = appSource.indexOf('\n\n  function isInternalGameDocument', start);
  const context = {
    URL,
    APP_BASE_URL: new URL('https://superuser.example/app/'),
    appPath: path => `/app/${path}`,
    CAS_SESSION_ID: 'cas-session-1234'
  };
  vm.runInNewContext(
    `${appSource.slice(start, end)}\nglobalThis.resolveInternal = getInternalGameUrl;`,
    context
  );

  const resolved = new URL(context.resolveInternal('su://flux?v=abcdefghijk'));
  assert.equal(resolved.pathname, '/app/internals/flux/index.html');
  assert.equal(resolved.searchParams.get('v'), 'abcdefghijk');
  assert.equal(resolved.searchParams.get('su_session'), 'cas-session-1234');
});

test('Cas internal routes resolve every bundled internal HTML page', () => {
  const start = appSource.indexOf('  function getInternalGameUrl(');
  const end = appSource.indexOf('\n\n  function isInternalGameDocument', start);
  const context = {
    URL,
    APP_BASE_URL: new URL('https://superuser.example/app/'),
    appPath: path => `/app/${path}`
  };
  vm.runInNewContext(
    `${appSource.slice(start, end)}\nglobalThis.resolveInternal = getInternalGameUrl;`,
    context
  );
  const routes = new Map([
    ['su://internal/2fa', '/app/internals/2fa/index.html'],
    ['su://internal/bookmarks', '/app/internals/bookmarks/index.html'],
    ['su://internal/extensions', '/app/internals/extensions/index.html'],
    ['su://internal/flux', '/app/internals/flux/index.html'],
    ['su://internal/games', '/app/internals/games/index.html'],
    ['su://internal/movies', '/app/internals/movies/index.html'],
    ['su://internal/gust/engine', '/app/internals/gust/engine.html']
  ]);
  for (const [route, pathname] of routes) {
    assert.equal(new URL(context.resolveInternal(route)).pathname, pathname);
  }
  assert.equal(context.resolveInternal('su://internal/../../index.html'), '');

  const movies = new URL(context.resolveInternal('su://movies'));
  assert.equal(movies.pathname, '/app/internals/movies/index.html');
  assert.equal(movies.searchParams.get('su_internal_version'), '2');
  assert.match(moviesSource, /<title>cine\.<\/title>/);
  assert.doesNotMatch(moviesSource, /Welcome to the Movies internal/);
  const internalMovies = new URL(context.resolveInternal('su://internal/movies'));
  assert.equal(internalMovies.searchParams.get('su_internal_version'), '2');
});

test('Movies shortcut keeps its internal route instead of becoming a search query', () => {
  const start = appSource.indexOf('  function normalizeUrl(');
  const end = appSource.indexOf('\n\n  function getEffectiveLoadUrl', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const context = {};
  vm.runInNewContext(
    `${appSource.slice(start, end)}\nglobalThis.normalizeUrl = normalizeUrl;`,
    context
  );
  assert.equal(context.normalizeUrl('su://movies'), 'su://movies');
  assert.equal(context.normalizeUrl('su://movies/'), 'su://movies');
  assert.equal(context.normalizeUrl('su://movies?category=action'), 'su://movies?category=action');
});

test('Flux internal pages load directly and proxy Piped API requests through the host Wisp transport', () => {
  assert.match(appSource, /const isDirectInternalUrl = Boolean\(internalUrl\);/);
  assert.match(appSource, /const usesSuperJet = !usesGust;/);
  assert.match(appSource, /const loadTargetUrl = url;/);
  assert.match(appSource, /type === 'superuser:flux-proxy-fetch'/);
  assert.match(appSource, /activeTransport\.request\(\s*target,\s*'GET'/);
  assert.match(appSource, /installYoutubeEmbedReferer\(wispResult\.transport\)/);
  assert.match(fluxSource, /fetchThroughSuperUser\(PIPED_INSTANCE_LIST/);
  assert.match(fluxSource, /fetchThroughSuperUser\(new URL\(path, `\$\{base\}\/`\)/);
});

test('internal Flux remains available after Wisp startup failure', () => {
  const startup = appSource.slice(appSource.lastIndexOf('  initScramjetProxy().then(ready => {'));
  assert.match(startup, /if \(!restoredTabs\)/);
  assert.match(startup, /if \(!ready\)/);
  assert.match(startup, /Browser is ready for internal pages/);
});

test('Flux normalizes Piped video, channel, and playlist metadata to official embed IDs', () => {
  const start = fluxSource.indexOf('      function normalizedItem(');
  const end = fluxSource.indexOf('\n\n      function appendResult', start);
  const context = { URL };
  vm.runInNewContext(
    `${fluxSource.slice(start, end)}\nglobalThis.normalizeItem = normalizedItem;`,
    context
  );
  const base = 'https://pipedapi.example';

  assert.deepEqual(
    JSON.parse(JSON.stringify(context.normalizeItem({
      type: 'stream',
      url: '/watch?v=abcdefghijk',
      title: 'A video',
      uploaderName: 'Creator'
    }, base))),
    {
      kind: 'Video',
      id: 'abcdefghijk',
      title: 'A video',
      thumbnail: '',
      avatar: '',
      channelId: '',
      channelName: 'Creator',
      channelAvatar: '',
      channelStats: '',
      meta: 'Creator',
      isShort: false,
      original: {
        type: 'stream',
        url: '/watch?v=abcdefghijk',
        title: 'A video',
        uploaderName: 'Creator'
      }
    }
  );
  assert.equal(context.normalizeItem({
    type: 'channel',
    url: '/channel/UC1234567890',
    name: 'Creator'
  }, base).id, 'UC1234567890');
  assert.equal(context.normalizeItem({
    type: 'playlist',
    url: '/playlist?list=PL1234567890',
    name: 'Mix'
  }, base).id, 'PL1234567890');
  const short = context.normalizeItem({
    type: 'stream',
    url: '/shorts/12345678901',
    title: 'Quick clip'
  }, base);
  assert.equal(short.id, '12345678901');
  assert.equal(short.isShort, true);
});

test('Flux uses Piped for metadata and the official privacy-enhanced embed player', () => {
  const inlineScript = [...fluxSource.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)?.[1];
  assert.ok(inlineScript);
  assert.doesNotThrow(() => new vm.Script(inlineScript));
  const referencedIds = [...inlineScript.matchAll(/document\.getElementById\('([^']+)'\)/g)]
    .map(match => match[1]);
  const markupIds = new Set([...fluxSource.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]));
  assert.deepEqual([...new Set(referencedIds)].filter(id => !markupIds.has(id)), []);
  assert.match(fluxSource, /https:\/\/pipedapi\.kavin\.rocks/);
  assert.match(fluxSource, /filter: 'all'/);
  assert.match(fluxSource, /public-instances\/index\.md/);
  assert.match(fluxSource, /\.slice\(0, 15\)/);
  assert.match(fluxSource, /failed instances may also receive your query/);
  assert.match(fluxSource, /popular English songs/);
  assert.match(fluxSource, /M23 3Q24 1 25 3C[\s\S]*?23 3Z/);
  assert.match(fluxSource, /comet-flight/);
  assert.match(fluxSource, /SUBSCRIPTIONS_KEY/);
  assert.match(fluxSource, /PLAYLISTS_KEY/);
  assert.match(fluxSource, /loadShorts/);
  assert.match(fluxSource, /class="category-strip"/);
  assert.match(fluxSource, /\/channel\/\$\{encodeURIComponent\(item\.id\)\}/);
  assert.match(fluxSource, /youtube-nocookie\.com\/embed/);
  assert.match(fluxSource, /enablejsapi: '1'/);
  assert.match(fluxSource, /origin: location\.origin/);
  assert.match(fluxSource, /function stopCurrentVideo\(\)/);
  assert.match(fluxSource, /async function search\(\) \{\s+const query = queryInput\.value\.trim\(\);\s+stopCurrentVideo\(\);/);
  assert.match(fluxSource, /window\.scrollTo\(0, 0\);/);
  assert.match(fluxSource, /superuser:get-proxy-src/);
  assert.match(fluxSource, /superuser:flux-proxy-fetch/);
  assert.match(fluxSource, /does not use Piped stream URLs/);
  assert.doesNotMatch(fluxSource, /\/streams\/|googleapis\.com\/youtube\/v3|YouTube Data API key/);
  assert.match(appSource, /data\.frameId === 'fluxPlayerFrame'/);
  assert.match(appSource, /event\.source !== tab\?\.frame\?\.contentWindow \|\| !tab\?\.url\?\.startsWith\('su:\/\/flux'\)/);
  assert.match(appSource, /validPlayerUrl/);
  assert.match(appSource, /target\.searchParams\.get\('origin'\) === location\.origin/);
  assert.match(appSource, /target\.searchParams\.get\('enablejsapi'\) === '1'/);
  assert.match(appSource, /playerFrame\.referrerPolicy = 'origin'/);
  assert.match(appSource, /tab\.fluxPlayerProxyElement !== playerFrame/);
  assert.match(appSource, /const proxyFrame = scramjet\.createFrame\(playerFrame\)/);
  assert.match(appSource, /tab\.fluxPlayerProxyElement = playerFrame/);
  assert.match(appSource, /tab\.fluxPlayerProxyFrame\.go\(target\.href\)/);
  assert.match(appSource, /proxied: true/);
  assert.match(appSource, /SuperJet is unavailable; the YouTube player cannot be proxied/);
  assert.doesNotMatch(appSource, /playerFrame\.src = target\.href/);
});

test('Flux player URLs identify the SuperUser origin for YouTube embed configuration', () => {
  const start = fluxSource.indexOf('      function embedUrl(');
  const end = fluxSource.indexOf('\n\n      function stopCurrentVideo', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const context = {
    URLSearchParams,
    location: { origin: 'https://superuser.example' }
  };
  vm.runInNewContext(
    `${fluxSource.slice(start, end)}\nglobalThis.embedUrl = embedUrl;`,
    context
  );
  const video = new URL(context.embedUrl('abcdefghijk'));
  assert.equal(video.hostname, 'www.youtube-nocookie.com');
  assert.equal(video.searchParams.get('origin'), 'https://superuser.example');
  assert.equal(video.searchParams.get('enablejsapi'), '1');
  const playlist = new URL(context.embedUrl('', 'PL1234567890'));
  assert.equal(playlist.searchParams.get('list'), 'PL1234567890');
  assert.equal(playlist.searchParams.get('origin'), 'https://superuser.example');
});

test('Flux Home and Search exit the player immediately', () => {
  const start = fluxSource.indexOf('      function stopCurrentVideo()');
  const end = fluxSource.indexOf('\n\n      function setBrowseNavigation', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const removedClasses = [];
  const context = {
    currentItem: { id: 'abcdefghijk' },
    currentChannel: { id: 'UC123' },
    watchView: {
      hidden: false,
      classList: { remove: value => removedClasses.push(value) }
    },
    watchChannel: { hidden: false },
    channelHeader: { hidden: false },
    playerFrame: { src: 'https://www.youtube-nocookie.com/embed/abcdefghijk' },
    document: {
      getElementById() {
        return { hidden: false };
      }
    }
  };
  vm.runInNewContext(
    `${fluxSource.slice(start, end)}\nglobalThis.stopCurrentVideo = stopCurrentVideo;`,
    context
  );
  context.stopCurrentVideo();
  assert.equal(context.currentItem, null);
  assert.equal(context.currentChannel, null);
  assert.equal(context.watchView.hidden, true);
  assert.equal(context.watchChannel.hidden, true);
  assert.equal(context.channelHeader.hidden, true);
  assert.equal(context.playerFrame.src, 'about:blank');
  assert.deepEqual(removedClasses, ['shorts-mode']);
});

test('Flux proxy bridge only allows HTTPS Piped APIs and its public instance list', () => {
  const start = appSource.indexOf('  function isAllowedFluxImagePath(');
  const end = appSource.indexOf('\n\n  async function handleFluxProxyRequest', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const context = { URL };
  vm.runInNewContext(
    `${appSource.slice(start, end)}\nglobalThis.getTarget = getFluxProxyRequestTarget;`,
    context
  );
  assert.equal(context.getTarget('https://pipedapi.example/search?q=music').hostname, 'pipedapi.example');
  assert.equal(
    context.getTarget('https://raw.githubusercontent.com/TeamPiped/documentation/main/content/docs/public-instances/index.md').hostname,
    'raw.githubusercontent.com'
  );
  assert.equal(
    context.getTarget('https://i.ytimg.com/vi/abcdefghijk/hq720.jpg', 'image').hostname,
    'i.ytimg.com'
  );
  assert.equal(
    context.getTarget(
      'https://piped-proxy.ducks.party/vi/abcdefghijk/hq720.jpg?host=i.ytimg.com',
      'image'
    ).hostname,
    'piped-proxy.ducks.party'
  );
  assert.equal(
    context.getTarget(
      'https://pipedproxy-bom.kavin.rocks/vi/abcdefghijk/hq720.jpg',
      'image'
    ).hostname,
    'pipedproxy-bom.kavin.rocks'
  );
  assert.throws(() => context.getTarget('http://pipedapi.example/search'), /HTTPS/);
  assert.throws(() => context.getTarget('https://example.com/'), /not an allowed Piped endpoint/);
  assert.throws(
    () => context.getTarget('https://example.com/image.jpg', 'image'),
    /not an allowed Piped endpoint/
  );
  assert.throws(
    () => context.getTarget('https://pipedproxy-bom.kavin.rocks/videoplayback?x=1', 'image'),
    /not an allowed Piped endpoint/
  );
  assert.throws(() => context.getTarget('https://user:pass@pipedapi.example/search'), /HTTPS/);
});

test('Flux tries Piped image proxies before the allowlisted YouTube image host', () => {
  const start = fluxSource.indexOf('      function isAllowedYoutubeImageUrl(');
  const end = fluxSource.indexOf('\n\n      async function loadPipedImage', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const context = { URL };
  vm.runInNewContext(
    `${fluxSource.slice(start, end)}\nglobalThis.normalizeImageUrl = normalizePipedImageUrl;`,
    context
  );

  assert.deepEqual(
    JSON.parse(JSON.stringify(context.normalizeImageUrl(
      'https://piped-proxy.ducks.party/vi/abcdefghijk/hq720.jpg?host=i.ytimg.com&rs=signed'
    ))),
    [
      'https://piped-proxy.ducks.party/vi/abcdefghijk/hq720.jpg?host=i.ytimg.com&rs=signed',
      'https://i.ytimg.com/vi/abcdefghijk/hq720.jpg?rs=signed'
    ]
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(context.normalizeImageUrl(
      'https://pipedproxy-bom.kavin.rocks/vi/abcdefghijk/hq720.jpg'
    ))),
    [
      'https://pipedproxy-bom.kavin.rocks/vi/abcdefghijk/hq720.jpg',
      'https://i.ytimg.com/vi/abcdefghijk/hq720.jpg'
    ]
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(context.normalizeImageUrl(
      'https://pipedproxy-bom.kavin.rocks/AbCdEf1234567890=s88', 'avatar'
    ))),
    [
      'https://pipedproxy-bom.kavin.rocks/AbCdEf1234567890=s88',
      'https://yt3.ggpht.com/AbCdEf1234567890=s88'
    ]
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(context.normalizeImageUrl(
      'https://piped-proxy.ducks.party/anything?host=attacker.example'
    ))),
    []
  );
});

test('Flux falls back to the YouTube image host when the Piped image proxy fails', async () => {
  const start = fluxSource.indexOf('      function isAllowedYoutubeImageUrl(');
  const end = fluxSource.indexOf('\n\n      const pipedImageObserver', start);
  const attempts = [];
  const listeners = [];
  const image = {
    dataset: {
      pipedImageUrls: JSON.stringify([
        'https://pipedproxy-bom.kavin.rocks/vi/abcdefghijk/hq720.jpg',
        'https://i.ytimg.com/vi/abcdefghijk/hq720.jpg'
      ])
    },
    addEventListener: (...args) => listeners.push(args),
    dispatchEvent() {}
  };
  const context = {
    URL: {
      createObjectURL: () => 'blob:flux-image',
      revokeObjectURL() {}
    },
    Event,
    fetchThroughSuperUser: async url => {
      attempts.push(url);
      return attempts.length === 1
        ? { ok: false, status: 502 }
        : { ok: true, blob: async () => ({ type: 'image/jpeg' }) };
    }
  };
  vm.runInNewContext(
    `${fluxSource.slice(start, end)}\nglobalThis.loadImage = loadPipedImage;`,
    context
  );
  await context.loadImage(image);

  assert.deepEqual(attempts, [
    'https://pipedproxy-bom.kavin.rocks/vi/abcdefghijk/hq720.jpg',
    'https://i.ytimg.com/vi/abcdefghijk/hq720.jpg'
  ]);
  assert.equal(image.src, 'blob:flux-image');
  assert.equal(listeners.length, 2);
});

test('proxied YouTube embed requests carry SuperUser as their HTTP referrer', async () => {
  const start = appSource.indexOf('  function installYoutubeEmbedReferer(');
  const end = appSource.indexOf('\n\n  function getWispUrl', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  let received;
  const transport = {
    async request(...args) {
      received = args;
      return { status: 200 };
    }
  };
  const context = {
    URL,
    location: { origin: 'https://superuser.example' }
  };
  vm.runInNewContext(
    `${appSource.slice(start, end)}\nglobalThis.install = installYoutubeEmbedReferer;`,
    context
  );

  const installed = context.install(transport);
  await installed.request(
    new URL('https://www.youtube-nocookie.com/embed/abcdefghijk?enablejsapi=1'),
    'GET',
    null,
    [['accept', 'text/html'], ['referer', 'https://proxy.invalid/']],
    null
  );
  assert.deepEqual(JSON.parse(JSON.stringify(received[3])), [
    ['accept', 'text/html'],
    ['referer', 'https://superuser.example/']
  ]);
});

test('Flux proxy bridge forwards requests through Wisp and replies to the originating frame', async () => {
  const start = appSource.indexOf('  async function handleFluxProxyRequest(');
  const end = appSource.indexOf('\n\n  async function readFluxTransportBody(', start);
  const bodyStart = end + 2;
  const bodyEnd = appSource.indexOf('\n\n  window.addEventListener(\'message\'', bodyStart);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  assert.notEqual(bodyEnd, -1);
  const messages = [];
  let requestArgs;
  const source = {
    postMessage(message, origin) {
      messages.push({ message, origin });
    }
  };
  const context = {
    URL,
    AbortController,
    ArrayBuffer,
    Uint8Array,
    TextEncoder,
    TextDecoder,
    setTimeout,
    clearTimeout,
    fluxProxyRequests: new Map(),
    isProxyReady: true,
    activeTransport: {
      async request(...args) {
        requestArgs = args;
        return { status: 200, body: new TextEncoder().encode('{"items":[]}') };
      }
    },
    getFluxProxyRequestTarget: value => new URL(value),
    mimicChromeHeaders: () => ({ accept: 'application/json' })
  };
  vm.runInNewContext(
    `${appSource.slice(start, end)}\n${appSource.slice(bodyStart, bodyEnd)}\nglobalThis.handle = handleFluxProxyRequest;`,
    context
  );
  await context.handle(
    { source, origin: 'https://superuser.example' },
    { id: 7 },
    { requestId: 'req-1', url: 'https://pipedapi.example/search?q=music' }
  );
  assert.equal(requestArgs[0].href, 'https://pipedapi.example/search?q=music');
  assert.equal(requestArgs[1], 'GET');
  assert.deepEqual(JSON.parse(JSON.stringify(messages)), [{
    message: {
      type: 'superuser:flux-proxy-result',
      requestId: 'req-1',
      status: 200,
      body: '{"items":[]}'
    },
    origin: 'https://superuser.example'
  }]);
  assert.equal(context.fluxProxyRequests.size, 0);
});

test('Flux proxy bridge transfers allowlisted image bytes and MIME type through Wisp', async () => {
  const start = appSource.indexOf('  async function handleFluxProxyRequest(');
  const end = appSource.indexOf('\n\n  async function readFluxTransportBody(', start);
  const bodyStart = end + 2;
  const bodyEnd = appSource.indexOf('\n\n  window.addEventListener(\'message\'', bodyStart);
  const messages = [];
  let requestArgs;
  const source = {
    postMessage(message, origin, transfer) {
      messages.push({ message, origin, transfer });
    }
  };
  const context = {
    URL,
    AbortController,
    ArrayBuffer,
    Uint8Array,
    TextEncoder,
    TextDecoder,
    setTimeout,
    clearTimeout,
    fluxProxyRequests: new Map(),
    isProxyReady: true,
    activeTransport: {
      async request(...args) {
        requestArgs = args;
        return {
          status: 200,
          headers: [['content-type', 'image/jpeg']],
          body: new Uint8Array([0xff, 0xd8, 0xff])
        };
      }
    },
    getFluxProxyRequestTarget: (value, type) => new URL(value),
    mimicChromeHeaders: () => ({ accept: 'image/*' })
  };
  vm.runInNewContext(
    `${appSource.slice(start, end)}\n${appSource.slice(bodyStart, bodyEnd)}\nglobalThis.handle = handleFluxProxyRequest;`,
    context
  );
  await context.handle(
    { source, origin: 'https://superuser.example' },
    { id: 7 },
    {
      requestId: 'image-1',
      responseType: 'image',
      url: 'https://i.ytimg.com/vi/abcdefghijk/hq720.jpg'
    }
  );

  const result = messages[0];
  assert.equal(requestArgs[0].hostname, 'i.ytimg.com');
  assert.equal(result.origin, 'https://superuser.example');
  assert.equal(result.message.contentType, 'image/jpeg');
  assert.deepEqual([...new Uint8Array(result.message.imageBytes)], [0xff, 0xd8, 0xff]);
  assert.equal(result.transfer[0], result.message.imageBytes);
});
