import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';

const launcherSource = await readFile(new URL('../internals/games/ugp.js', import.meta.url), 'utf8');
const gamesPage = await readFile(new URL('../internals/games/index.html', import.meta.url), 'utf8');
const gameWords = JSON.parse(await readFile(new URL('../internals/games/words.json', import.meta.url), 'utf8'));
const gameFiles = await readdir(new URL('../internals/games/', import.meta.url));

test('Games keeps only its page, UGP launcher, and title dictionary', () => {
  assert.deepEqual(gameFiles.sort(), ['index.html', 'ugp.js', 'words.json']);
  assert.ok(Object.hasOwn(gameWords, 'achievement'));
  assert.match(gamesPage, /<script src="ugp\.js"><\/script>/);
  assert.match(gamesPage, /new URL\('words\.json', location\.href\)/);
  assert.match(gamesPage, /window\.UGP\.loadCatalog\(\)/);
  assert.match(launcherSource, /ugs-singlefile@latest\/games\.js/);
  assert.match(launcherSource, /window\.UGP = Object\.freeze\(\{ loadCatalog, fetchGameFile, openGame \}\)/);
  assert.match(launcherSource, /raw\.githubusercontent\.com\/bubbls\/ugs-singlefile\/main\/games\.js/);
  assert.match(launcherSource, /raw\.githubusercontent\.com\/bubbls\/ugs-singlefile\/main\/UGS-Files\//);
  assert.match(gamesPage, /function cleanGameName/);
  assert.match(gamesPage, /function segmentWord/);
  assert.doesNotMatch(gamesPage, /gamePlayerFrame|gamePlayerOverlay/);
});

test('Games provides a polished searchable catalog and fullscreen controls', () => {
  const script = [...gamesPage.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)?.[1];
  assert.ok(script);
  assert.doesNotThrow(() => new vm.Script(script));
  assert.match(gamesPage, /<title>Games \| SuperUser<\/title>/);
  assert.match(gamesPage, /Find a game/);
  assert.match(gamesPage, /id="sections-container"/);
  assert.match(gamesPage, /id="gameSearchForm"/);
  assert.match(gamesPage, /id="fsBtn"/);
  assert.match(gamesPage, /className = 'game-cover'/);
  assert.match(gamesPage, /function resolveGameCover/);
  assert.match(gamesPage, /function gameInitial/);
  assert.match(gamesPage, /window\.UGP\.openGame\(button\.dataset\.rawName\)/);
  assert.match(gamesPage, /gameList\.addEventListener\('click'[\s\S]*?true\);/);
  assert.match(gamesPage, /window\.UGP\.fetchGameFile\(rawName\)/);
  assert.match(gamesPage, /\.letter-section, \.buttons-container \{ display: contents; \}/);
  assert.match(gamesPage, /\.letter-header \{ display: none; \}/);
  assert.doesNotMatch(gamesPage, /providerFrame|providers\.json|UGS\/index\.html/);
});

test('game-title cleanup segments concatenated names using words.json', () => {
  const script = [...gamesPage.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)?.[1];
  const start = script.indexOf('    function cleanGameName(');
  const end = script.indexOf('\n\n    function processGames', start);
  const context = { gameWords: new Set(Object.keys(gameWords)) };
  vm.runInNewContext(
    `${script.slice(start, end)}\nglobalThis.cleanGameName = cleanGameName;`,
    context
  );
  assert.equal(context.cleanGameName('retrobowl'), 'Retro Bowl');
  assert.equal(context.cleanGameName('clsubwaysurfers'), 'Subway Surfers');
});

test('game image fallback uses the cleaned title initial and rejects unsafe image URLs', () => {
  const script = [...gamesPage.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)?.[1];
  const initialStart = script.indexOf('    function cleanGameName(');
  const initialEnd = script.indexOf('\n\n    function safeImageUrl', initialStart);
  const initialContext = { gameWords: new Set(Object.keys(gameWords)) };
  vm.runInNewContext(
    `${script.slice(initialStart, initialEnd)}\nglobalThis.gameInitial = gameInitial;`,
    initialContext
  );
  assert.equal(initialContext.gameInitial('clsubwaysurfers'), 'S');

  const urlStart = script.indexOf('    function safeImageUrl(');
  const urlEnd = script.indexOf('\n\n    async function resolveGameCover', urlStart);
  const urlContext = { URL };
  vm.runInNewContext(
    `${script.slice(urlStart, urlEnd)}\nglobalThis.safeImageUrl = safeImageUrl;`,
    urlContext
  );
  assert.equal(
    urlContext.safeImageUrl('http://images.example/cover.jpg', 'https://games.example/game.html'),
    'https://images.example/cover.jpg'
  );
  assert.equal(urlContext.safeImageUrl('javascript:alert(1)', 'https://games.example/game.html'), '');
  assert.equal(urlContext.safeImageUrl('https://user:pass@images.example/cover.jpg', 'https://games.example/game.html'), '');

});

test('UGP loads its catalog script into the Games client', async () => {
  let script;
  const document = {
    body: {
      appendChild(element) {
        script = element;
        element.listeners.get('load')();
      }
    },
    getElementById(id) {
      if (id === 'sections-container') return {};
      return null;
    },
    createElement() {
      return {
        listeners: new Map(),
        addEventListener(type, listener) {
          this.listeners.set(type, listener);
        },
        remove() {
          this.removed = true;
        }
      };
    }
  };
  const window = { open() { return null; } };
  vm.runInNewContext(launcherSource, { window, document, URL, Promise, Date, Error });

  await window.UGP.loadCatalog();
  assert.equal(script.id, 'dynamic-games-js');
  assert.match(script.src, /^https:\/\/cdn\.jsdelivr\.net\/gh\/bubbls\/ugs-singlefile@latest\/games\.js\?/);
});

test('UGP game opens its remote page directly in a browser tab without a sandbox or Wisp', async () => {
  const calls = [];
  const writes = [];
  const locations = [];
  const gameDocument = {
    body: {
      textContent: '',
    },
    open() {},
    write(content) { writes.push(content); },
    close() {},
  };
  const gameWindow = {
    document: gameDocument,
    location: { replace(url) { locations.push(url); } }
  };
  const openCalls = [];
  const document = {
    getElementById(id) {
      return null;
    }
  };
  const window = {
    open(...args) {
      openCalls.push(args);
      return gameWindow;
    }
  };
  const fetch = async url => {
    calls.push(url);
    if (url.startsWith('https://cdn.jsdelivr.net/')) {
      return { ok: false, status: 403 };
    }
    return {
      ok: true,
      async text() { return '<!doctype html><html><head></head><body>Game</body></html>'; }
    };
  };
  vm.runInNewContext(launcherSource, { window, document, URL, fetch, console });

  const game = await window.UGP.fetchGameFile('cl2048');
  assert.equal(calls.length, 2);
  assert.match(calls[0], /cdn\.jsdelivr\.net\/gh\/bubbls\/ugs-singlefile\/UGS-Files\/cl2048\.html$/);
  assert.equal(
    game.url,
    'https://raw.githubusercontent.com/bubbls/ugs-singlefile/main/UGS-Files/cl2048.html'
  );
  assert.match(game.html, /<body>Game<\/body>/);
  const launch = window.UGP.openGame('cl2048');
  assert.deepEqual(openCalls, [['about:blank', '_blank']]);
  await launch;
  assert.equal(calls.length, 4);
  assert.deepEqual(locations, [
    'https://raw.githubusercontent.com/bubbls/ugs-singlefile/main/UGS-Files/cl2048.html'
  ]);
  assert.equal(writes.length, 1);
  assert.doesNotMatch(launcherSource, /sandbox|srcdoc|superuser:.*proxy|wisp/i);
  await assert.rejects(window.UGP.fetchGameFile('../index.html'), /invalid game filename/i);
});

test('UGP reports when the browser blocks opening a game tab', () => {
  const document = { getElementById() { return null; } };
  const window = { open() { return null; } };
  vm.runInNewContext(launcherSource, { window, document });
  assert.throws(window.UGP.openGame, /blocked the new game tab/i);
});
