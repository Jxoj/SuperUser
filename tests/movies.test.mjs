import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';

const appSource = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const singlefileAppSource = await readFile(new URL('../singlefile/index.html', import.meta.url), 'utf8');
const moviesSource = await readFile(new URL('../internals/movies/index.html', import.meta.url), 'utf8');
const singlefileMoviesSource = await readFile(
  new URL('../singlefile/internals/movies/index.html', import.meta.url),
  'utf8'
);

test('Movies internal page sends metadata and artwork requests through its host bridge', () => {
  for (const source of [moviesSource, singlefileMoviesSource]) {
    const inlineScript = [...source.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)?.[1];
    assert.ok(inlineScript);
    assert.doesNotThrow(() => new vm.Script(inlineScript));
    assert.match(inlineScript, /fetchThroughSuperUser\(url\)/);
    assert.match(inlineScript, /fetchThroughSuperUser\(ANILIST/);
    assert.match(inlineScript, /queueImage\(im, poster/);
    assert.match(inlineScript, /superuser:movies-proxy-fetch/);
    assert.match(inlineScript, /superuser:movies-proxy-result/);
    assert.match(inlineScript, /superuser:movies-proxy-abort/);
    assert.match(inlineScript, /superuser:get-proxy-src/);
    assert.match(inlineScript, /frameId: 'moviesPlayerFrame'/);
    assert.doesNotMatch(inlineScript, /f\.src\s*=\s*url/);
  }
});

test('Movies retries allowlisted Wisp certificate failures with verified browser HTTPS', async () => {
  for (const source of [moviesSource, singlefileMoviesSource]) {
    const start = source.indexOf('  function isAllowedBrowserFallback(');
    const end = source.indexOf('\n\n  function fetchThroughSuperUser', start);
    const requests = [];
    const context = {
      URL,
      location: { href: 'https://superuser.example/internals/movies/index.html' },
      window: { parent: {} },
      console: { warn() {} },
      fetch: async (...args) => {
        requests.push(args);
        return new Response('browser response', { status: 200 });
      }
    };
    vm.runInNewContext(
      `${source.slice(start, end)}\nglobalThis.recover = recoverCertificateFailure;`,
      context
    );

    const url = 'https://images.metahub.space/poster/small/tt1234567/img';
    const recovered = await context.recover(
      new Response('InvalidCertificate(UnknownIssuer)', { status: 502 }),
      url,
      { responseType: 'image' }
    );
    assert.equal(await recovered.text(), 'browser response');
    assert.equal(requests[0][0], url);
    assert.equal(requests[0][1].credentials, 'omit');

    const catalogUrl = 'https://cinemeta-catalogs.strem.io/top/catalog/movie/top.json';
    await context.recover(
      new Response('invalid peer certificate: UnknownIssuer', { status: 502 }),
      catalogUrl
    );
    assert.equal(requests[1][0], catalogUrl);

    await assert.rejects(
      context.recover(
        new Response('InvalidCertificate(UnknownIssuer)', { status: 502 }),
        'https://evil.example/poster.jpg',
        { responseType: 'image' }
      ),
      /HTTP 502/
    );
    assert.equal(requests.length, 2);
  }
});

test('Cinemeta search keeps partial matches and reports total transport failure', async () => {
  for (const source of [moviesSource, singlefileMoviesSource]) {
    const start = source.indexOf('      search(q){', source.indexOf('  const SOURCES ='));
    const end = source.indexOf('\n      meta(', start);
    const requestedUrls = [];
    const context = {
      META: 'https://v3-cinemeta.strem.io',
      get: async url => {
        requestedUrls.push(url);
        if (url.includes('/movie/')) return { metas: [{ id: 'movie-1' }] };
        throw new Error('series endpoint unavailable');
      }
    };
    const search = vm.runInNewContext(`({${source.slice(start, end)}}).search`, context);
    const result = await search('alien');
    assert.equal(JSON.stringify(result), '[{"id":"movie-1"}]');
    assert.deepEqual(requestedUrls, [
      'https://v3-cinemeta.strem.io/catalog/movie/top/search=alien.json',
      'https://v3-cinemeta.strem.io/catalog/series/top/search=alien.json'
    ]);
    context.get = async () => { throw new Error('Wisp unavailable'); };
    await assert.rejects(search('alien'), /Wisp unavailable/);
  }
});

test('Movies GraphQL requests use AniList variables and direct loads have a native fallback', () => {
  assert.match(moviesSource, /variables:\s*vars/);
  assert.doesNotMatch(moviesSource, /JSON\.stringify\(\{\s*query,\s*vars\s*\}\)/);
  assert.match(moviesSource, /const CATALOG = 'https:\/\/cinemeta-catalogs\.strem\.io\/top'/);
  assert.match(moviesSource, /get\(CATALOG \+ '\/catalog\/'/);
  assert.match(moviesSource, /if \(window\.parent === window\)/);
  assert.match(moviesSource, /return fetch\(new URL\(url, location\.href\)\.href/);
});

test('Movies bridge only accepts known metadata, GraphQL, and poster endpoints', () => {
  for (const source of [appSource, singlefileAppSource]) {
    const start = source.indexOf('  function getMoviesProxyRequestTarget(');
    const end = source.indexOf('\n\n  function getMoviesPlayerTarget', start);
    assert.notEqual(start, -1);
    assert.notEqual(end, -1);
    const context = { URL };
    vm.runInNewContext(
      `${source.slice(start, end)}\nglobalThis.getTarget = getMoviesProxyRequestTarget;`,
      context
    );
    assert.equal(
      context.getTarget('https://v3-cinemeta.strem.io/catalog/movie/top.json', 'GET', 'json').hostname,
      'v3-cinemeta.strem.io'
    );
    assert.equal(
      context.getTarget(
        'https://cinemeta-catalogs.strem.io/top/catalog/movie/top.json',
        'GET',
        'json'
      ).hostname,
      'cinemeta-catalogs.strem.io'
    );
    assert.equal(
      context.getTarget(
        'https://v3-cinemeta.strem.io/catalog/movie/top/search=The%20Office.json',
        'GET',
        'json'
      ).hostname,
      'v3-cinemeta.strem.io'
    );
    assert.equal(
      context.getTarget(
        "https://v3-cinemeta.strem.io/catalog/movie/top/search=Schindler's%20List.json",
        'GET',
        'json'
      ).hostname,
      'v3-cinemeta.strem.io'
    );
    assert.equal(
      context.getTarget('https://graphql.anilist.co/', 'POST', 'json').hostname,
      'graphql.anilist.co'
    );
    assert.equal(
      context.getTarget(
        'https://images.metahub.space/poster/medium/tt1234567/img',
        'GET',
        'image'
      ).hostname,
      'images.metahub.space'
    );
    assert.equal(
      context.getTarget(
        'https://images.metahub.space/poster/small/tt1234567/img',
        'GET',
        'image'
      ).hostname,
      'images.metahub.space'
    );
    assert.equal(
      context.getTarget(
        'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1234-AbCd.jpg',
        'GET',
        'image'
      ).hostname,
      's4.anilist.co'
    );
    assert.throws(
      () => context.getTarget('https://evil.example/data', 'GET', 'json'),
      /not an allowed/
    );
    assert.throws(
      () => context.getTarget(
        'https://cinemeta-catalogs.strem.io/other/catalog/movie/top.json',
        'GET',
        'json'
      ),
      /not an allowed/
    );
    assert.throws(
      () => context.getTarget('http://v3-cinemeta.strem.io/catalog/movie/top.json', 'GET', 'json'),
      /HTTPS/
    );
  }
});

test('Movies player bridge only accepts configured HTTPS embed destinations', () => {
  const start = appSource.indexOf('  function getMoviesPlayerTarget(');
  const end = appSource.indexOf('\n\n  async function handleMoviesProxyRequest', start);
  const context = { URL };
  vm.runInNewContext(
    `${appSource.slice(start, end)}\nglobalThis.getTarget = getMoviesPlayerTarget;`,
    context
  );
  assert.equal(
    context.getTarget('https://player.vidfast.vc/movie/tt1234567?autoPlay=true').hostname,
    'player.vidfast.vc'
  );
  assert.equal(
    context.getTarget('https://www.2embed.cc/embedtv/tt1234567&s=1&e=2').hostname,
    'www.2embed.cc'
  );
  assert.throws(
    () => context.getTarget('https://evil.example/embed/movie/tt1234567'),
    /not an allowed/
  );
});

test('Movies metadata and image requests are served by the active Wisp transport', async () => {
  const start = appSource.indexOf('  async function handleMoviesProxyRequest(');
  const end = appSource.indexOf('\n\n  function isAllowedFluxImagePath', start);
  const source = {
    messages: [],
    postMessage(message, origin, transfer) {
      this.messages.push({ message, origin, transfer });
    }
  };
  let requestArgs;
  const context = {
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    moviesProxyRequests: new Map(),
    isProxyReady: true,
    activeTransport: {
      async request(...args) {
        requestArgs = args;
        return { status: 200, body: new TextEncoder().encode('{"metas":[]}') };
      }
    },
    getMoviesProxyRequestTarget: value => new URL(value),
    mimicChromeHeaders: () => ({ accept: 'application/json' }),
    readFluxTransportBody: async body => new TextDecoder().decode(body)
  };
  vm.runInNewContext(
    `${appSource.slice(start, end)}\nglobalThis.handle = handleMoviesProxyRequest;`,
    context
  );
  await context.handle(
    { source, origin: 'https://superuser.example' },
    { id: 8 },
    {
      requestId: 'movies-1',
      url: 'https://v3-cinemeta.strem.io/catalog/movie/top.json',
      responseType: 'json',
      method: 'GET'
    }
  );
  assert.equal(requestArgs[0].href, 'https://v3-cinemeta.strem.io/catalog/movie/top.json');
  assert.equal(requestArgs[1], 'GET');
  assert.equal(source.messages[0].message.type, 'superuser:movies-proxy-result');
  assert.equal(source.messages[0].message.body, '{"metas":[]}');
  assert.equal(source.messages[0].origin, 'https://superuser.example');
  assert.equal(context.moviesProxyRequests.size, 0);
});

test('Movies message handlers bind proxy requests and embed navigation to the Movies tab', () => {
  assert.match(appSource, /candidate\.url\.startsWith\('su:\/\/movies'\)/);
  assert.match(appSource, /type === 'superuser:movies-proxy-fetch'/);
  assert.match(appSource, /type === 'superuser:movies-proxy-abort'/);
  assert.match(appSource, /data\.frameId === 'moviesPlayerFrame'/);
  assert.match(appSource, /getMoviesPlayerTarget\(data\.url\)/);
  assert.match(appSource, /moviesPlayerProxyFrame\.go\(target\.href\)/);
});
