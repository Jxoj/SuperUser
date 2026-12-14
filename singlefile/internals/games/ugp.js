'use strict';

(() => {
  const catalogUrls = [
    'https://cdn.jsdelivr.net/gh/bubbls/ugs-singlefile@latest/games.js',
    'https://raw.githubusercontent.com/bubbls/ugs-singlefile/main/games.js'
  ];
  const gameFileUrls = [
    'https://cdn.jsdelivr.net/gh/bubbls/ugs-singlefile/UGS-Files/',
    'https://raw.githubusercontent.com/bubbls/ugs-singlefile/main/UGS-Files/'
  ];

  const nativeOpen = window.open.bind(window);

  function normalizeGameFilename(value) {
    const name = String(value || '').trim();
    if (!name || name === '.' || name === '..' || /[\/\\]/.test(name)) {
      throw new Error('The UGP catalog supplied an invalid game filename.');
    }
    return name.includes('.') && name.lastIndexOf('.') > 0 ? name : `${name}.html`;
  }

  async function fetchGameFile(value) {
    const filename = normalizeGameFilename(value);
    const errors = [];
    for (const base of gameFileUrls) {
      const url = new URL(encodeURIComponent(filename), base);
      try {
        const response = await fetch(url.href, { cache: 'no-store' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const html = await response.text();
        if (!/<(?:!doctype\s+html|html|head|body)\b/i.test(html)) {
          throw new Error('The response was not a game HTML page.');
        }
        return { html, url: url.href };
      } catch (error) {
        errors.push(`${new URL(base).hostname}: ${error.message}`);
      }
    }
    throw new Error(`Could not load "${filename}" from UGP: ${errors.join('; ')}`);
  }

  function openGame(value) {
    const gameWindow = nativeOpen('about:blank', '_blank');
    if (!gameWindow) throw new Error('The browser blocked the new game tab. Allow pop-ups and try again.');
    const gameDocument = gameWindow.document;
    gameDocument.open();
    gameDocument.write('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Loading game…</title><style>html,body{width:100%;height:100%;margin:0;background:#111;color:#fff;font:16px system-ui}body{display:grid;place-items:center}</style></head><body>Loading game…</body></html>');
    gameDocument.close();
    return fetchGameFile(value).then(game => {
      gameWindow.location.replace(game.url);
      return gameWindow;
    }).catch(error => {
      gameDocument.open();
      gameDocument.write('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Game unavailable</title><style>html,body{height:100%;margin:0;background:#111;color:#fff;font:16px system-ui}body{display:grid;place-items:center}</style></head><body></body></html>');
      gameDocument.close();
      gameDocument.body.textContent = `Unable to load this game. ${error.message}`;
      console.error('[UGP] Game launch failed:', error);
      throw error;
    });
  }

  function loadCatalog() {
    if (!document.getElementById('sections-container')) {
      return Promise.reject(new Error('UGP games catalog container is missing'));
    }
    document.getElementById('dynamic-games-js')?.remove();
    const tryCatalog = index => {
      if (index >= catalogUrls.length) {
        return Promise.reject(new Error('Could not load the UGP games catalog from CDN or GitHub.'));
      }
      const script = document.createElement('script');
      script.id = 'dynamic-games-js';
      script.src = index === 0
        ? `${catalogUrls[index]}?${Date.now()}`
        : catalogUrls[index];
      return new Promise((resolve, reject) => {
        script.addEventListener('load', resolve, { once: true });
        script.addEventListener('error', () => {
          script.remove();
          reject(new Error(`Could not load UGP catalog from ${new URL(catalogUrls[index]).hostname}`));
        }, { once: true });
        document.body.appendChild(script);
      }).catch(error => {
        if (index + 1 >= catalogUrls.length) throw error;
        return tryCatalog(index + 1);
      });
    };
    return tryCatalog(0);
  }

  window.UGP = Object.freeze({ loadCatalog, fetchGameFile, openGame });
})();
