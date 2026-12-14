(function (root) {
  'use strict';

  const channel = 'superuser-browser';
  const defaultBaseUrl = 'https://jsuperuser.netlify.app/';
  const instances = new Map();
  let requestCounter = 0;

  function makeId() {
    if (root.crypto && typeof root.crypto.randomUUID === 'function') {
      return root.crypto.randomUUID().replace(/-/g, '');
    }
    const bytes = new Uint8Array(24);
    root.crypto.getRandomValues(bytes);
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  }

  function normalizeStartUrl(value) {
    if (value === undefined || value === null || value === '' || value === 'home') return 'home';
    if (typeof value !== 'string') throw new TypeError('startUrl must be "home" or a web URL.');
    const candidate = /^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`;
    const target = new URL(candidate);
    if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
      throw new TypeError('startUrl must be an HTTP(S) URL without credentials.');
    }
    return target.href;
  }

  function normalizeShortcutTitles(value) {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > 12 ||
        value.some(title => typeof title !== 'string' || !title.trim() || title.length > 40 || title.includes(','))) {
      throw new TypeError('removeShortcuts must be an array of up to 12 shortcut titles.');
    }
    return [...new Set(value.map(title => title.trim()))];
  }

  function normalizeYoutubeRedirect(value) {
    if (value === false || value === '') return '';
    const targetValue = value || 'su://flux';
    if (targetValue === 'su://flux') return targetValue;
    const target = new URL(targetValue);
    if (target.protocol !== 'https:' || target.username || target.password) {
      throw new TypeError('youtubeRedirectUrl must be su://flux, a credential-free HTTPS URL, or false.');
    }
    return target.href;
  }

  function resolveInstance(id) {
    const instance = instances.get(id);
    if (!instance || instance.closed) throw new Error(`Unknown or closed SuperUser instance: ${id}`);
    return instance;
  }

  function send(instance, action, args = {}) {
    if (!instance.ready) return Promise.reject(new Error('SuperUser instance is not ready.'));
    const requestId = `${instance.id}-${++requestCounter}`;
    return new Promise((resolve, reject) => {
      const timeout = root.setTimeout(() => {
        instance.pending.delete(requestId);
        reject(new Error(`SuperUser instance request timed out: ${action}`));
      }, 15000);
      instance.pending.set(requestId, { resolve, reject, timeout });
      try {
        instance.frame.contentWindow.postMessage({
          channel,
          sessionId: instance.id,
          requestId,
          action,
          args
        }, instance.origin);
      } catch (error) {
        root.clearTimeout(timeout);
        instance.pending.delete(requestId);
        reject(error);
      }
    });
  }

  async function createinstance(name, startUrl = 'home', options = {}) {
    if (name && typeof name === 'object') {
      options = name;
      name = options.name || 'SuperUser';
      startUrl = options.startUrl === undefined ? 'home' : options.startUrl;
    }
    if (!options || typeof options !== 'object') throw new TypeError('options must be an object.');
    if (typeof name !== 'string' || !name.trim()) throw new TypeError('name must be a non-empty string.');

    const appUrl = new URL(options.baseUrl || defaultBaseUrl);
    if (!['http:', 'https:'].includes(appUrl.protocol) || appUrl.username || appUrl.password) {
      throw new TypeError('baseUrl must be an HTTP(S) URL without credentials.');
    }
    if (!appUrl.pathname.endsWith('/') && !appUrl.pathname.endsWith('.html')) appUrl.pathname += '/';

    const engine = options.engine || 'scramjet';
    const searchProvider = options.searchProvider || 'duckduckgo';
    if (!['scramjet', 'gust'].includes(engine)) throw new TypeError('engine must be "scramjet" or "gust".');
    if (!['duckduckgo', 'google', 'bing', 'startpage', 'youtube'].includes(searchProvider)) {
      throw new TypeError('searchProvider is not supported.');
    }

    const start = normalizeStartUrl(startUrl);
    const removeShortcuts = normalizeShortcutTitles(options.removeShortcuts);
    const youtubeRedirectUrl = normalizeYoutubeRedirect(options.youtubeRedirectUrl);
    const pluginApi = options.pluginApi ||
      (root.CAS && typeof root.CAS.import === 'function' ? root.CAS.import('superuser-browser') : null);
    let id = makeId();
    if (pluginApi) {
      const createSession = pluginApi.createInstance || pluginApi.createinstance;
      if (typeof createSession !== 'function') {
        throw new Error('The Cas plugin does not expose createInstance.');
      }
      const descriptor = await createSession.call(pluginApi, {
        name: name.trim(),
        startUrl: start,
        baseUrl: appUrl.href,
        engine,
        searchProvider,
        removeShortcuts,
        youtubeRedirectUrl
      });
      id = descriptor?.id || descriptor?.sessionId;
      if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(id) ||
          typeof descriptor.url !== 'string') {
        throw new Error('The Cas plugin returned an invalid instance descriptor.');
      }
      const descriptorUrl = new URL(descriptor.url);
      if (!['http:', 'https:'].includes(descriptorUrl.protocol) ||
          descriptorUrl.username || descriptorUrl.password) {
        throw new Error('The Cas plugin returned an invalid instance URL.');
      }
      appUrl.href = descriptorUrl.href;
    } else {
      appUrl.searchParams.set('su_session', id);
      appUrl.searchParams.set('su_parent_api', '1');
      appUrl.searchParams.set('su_engine', engine);
      appUrl.searchParams.set('su_search', searchProvider);
      if (start !== 'home') appUrl.searchParams.set('su_start', start);
      if (removeShortcuts.length) {
        appUrl.searchParams.set('su_remove_shortcuts', removeShortcuts.join(','));
      }
      if (options.youtubeRedirectUrl === false || options.youtubeRedirectUrl === '') {
        appUrl.searchParams.set('su_youtube_redirect', 'off');
      } else if (youtubeRedirectUrl) {
        appUrl.searchParams.set('su_youtube_redirect', youtubeRedirectUrl);
      }
    }

    const frame = root.document.createElement('iframe');
    frame.title = name.trim();
    frame.name = `superuser-${id}`;
    frame.src = appUrl.href;
    frame.allow = 'autoplay; fullscreen; encrypted-media';
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    frame.style.width = options.width || '100%';
    frame.style.height = options.height || '100%';
    frame.style.border = '0';

    let container = options.container;
    if (typeof container === 'string') {
      container = root.document.querySelector(container);
      if (!container) throw new TypeError('container selector did not match an element.');
    } else if (container === undefined || container === null) {
      container = root.document.body;
    }
    if (typeof container.append !== 'function') throw new TypeError('container must be a DOM element or selector.');

    const instance = {
      id,
      name: name.trim(),
      url: appUrl.href,
      frame,
      origin: appUrl.origin,
      pluginApi,
      ready: false,
      closed: false,
      pending: new Map(),
      onMessage(event) {
        if (event.source !== frame.contentWindow || event.origin !== instance.origin) return;
        const message = event.data;
        if (!message || message.channel !== channel || message.sessionId !== id) return;
        if (message.type === 'ready') {
          instance.ready = true;
          instance.resolveReady?.(id);
          return;
        }
        if (message.type === 'statechange') {
          root.dispatchEvent(new CustomEvent('superuser:statechange', {
            detail: { id, state: message.result }
          }));
          return;
        }
        const pending = instance.pending.get(message.requestId);
        if (!pending) return;
        instance.pending.delete(message.requestId);
        root.clearTimeout(pending.timeout);
        if (message.ok) pending.resolve(message.result);
        else pending.reject(new Error(message.error || 'SuperUser instance request failed.'));
      }
    };
    instances.set(id, instance);
    root.addEventListener('message', instance.onMessage);

    return new Promise((resolve, reject) => {
      const timeout = root.setTimeout(() => {
        root.removeEventListener('message', instance.onMessage);
        instances.delete(id);
        frame.remove();
        if (pluginApi && typeof pluginApi.closeSession === 'function') {
          Promise.resolve()
            .then(() => pluginApi.closeSession(id))
            .catch(error => root.console?.error('Could not close the timed-out Cas session:', error));
        }
        reject(new Error('SuperUser instance did not become ready in time.'));
      }, options.readyTimeout || 60000);
      instance.resolveReady = readyId => {
        root.clearTimeout(timeout);
        resolve(readyId);
      };
      const onLoad = () => {
        frame.contentWindow.postMessage({ channel, type: 'hello', sessionId: id }, instance.origin);
      };
      frame.addEventListener('load', onLoad, { once: true });
      try {
        container.append(frame);
      } catch (error) {
        root.clearTimeout(timeout);
        root.removeEventListener('message', instance.onMessage);
        instances.delete(id);
        if (pluginApi && typeof pluginApi.closeSession === 'function') {
          Promise.resolve()
            .then(() => pluginApi.closeSession(id))
            .catch(closeError => root.console?.error('Could not close the failed Cas session:', closeError));
        }
        reject(error);
      }
    });
  }

  function navigateInternal(id, page, options = {}) {
    const pages = new Set(['flux', 'games', 'movies', 'extensions', 'bookmarks', '2fa', 'gust/engine']);
    if (typeof page !== 'string' || !pages.has(page)) {
      throw new TypeError('page must be a supported SuperUser internal page.');
    }
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('options must be an object.');
    }
    if (options.tabId !== undefined && !Number.isInteger(options.tabId)) {
      throw new TypeError('tabId must be an integer.');
    }
    const routeOptions = page === 'flux'
      ? new Set(['query', 'videoId', 'playlistId', 'shorts', 'tabId'])
      : page === 'games' ? new Set(['query', 'tabId']) : new Set(['tabId']);
    const unsupportedOption = Object.keys(options).find(key => !routeOptions.has(key));
    if (unsupportedOption) throw new TypeError(`${page} does not accept ${unsupportedOption}.`);

    const params = new URLSearchParams();
    const addParam = (option, key) => {
      if (options[option] === undefined || options[option] === null || options[option] === '') return;
      if (typeof options[option] !== 'string') {
        throw new TypeError(`${option} must be a string.`);
      }
      params.set(key, options[option]);
    };
    if (page === 'flux') {
      if (options.videoId !== undefined && !/^[A-Za-z0-9_-]{11}$/.test(options.videoId)) {
        throw new TypeError('videoId must be an 11-character YouTube video ID.');
      }
      if (options.playlistId !== undefined &&
          !/^[A-Za-z0-9_-]{6,128}$/.test(options.playlistId)) {
        throw new TypeError('playlistId must be a valid YouTube playlist ID.');
      }
      addParam('query', 'q');
      addParam('videoId', 'v');
      addParam('playlistId', 'list');
      if (options.shorts !== undefined && typeof options.shorts !== 'boolean') {
        throw new TypeError('shorts must be a boolean.');
      }
      if (options.shorts && !options.videoId) {
        throw new TypeError('shorts requires a videoId.');
      }
      if (options.shorts) params.set('shorts', '1');
    } else if (page === 'games') {
      addParam('query', 'q');
    }

    const route = page === 'gust/engine' ? `su://internal/${page}` : `su://${page}`;
    const url = `${route}${params.size ? `?${params}` : ''}`;
    return send(resolveInstance(id), 'navigate', {
      url,
      ...(options.tabId === undefined ? {} : { tabId: options.tabId })
    });
  }

  const api = {
    createInstance: createinstance,
    createinstance,
    navigate(id, url, tabId) {
      return send(resolveInstance(id), 'navigate', { url, tabId });
    },
    openInternal(id, page, options) {
      return navigateInternal(id, page, options);
    },
    getInternalPages() {
      return ['2fa', 'bookmarks', 'extensions', 'flux', 'games', 'gust/engine', 'movies'];
    },
    openFlux(id, options) {
      return navigateInternal(id, 'flux', options);
    },
    createTab(id, url = 'home') {
      return send(resolveInstance(id), 'createTab', { url });
    },
    closeTab(id, tabId) {
      return send(resolveInstance(id), 'closeTab', { tabId });
    },
    switchTab(id, tabId) {
      return send(resolveInstance(id), 'switchTab', { tabId });
    },
    getTabs(id) {
      return send(resolveInstance(id), 'getTabs');
    },
    getState(id) {
      return send(resolveInstance(id), 'getState');
    },
    getWispServers(id) {
      return send(resolveInstance(id), 'getWispServers');
    },
    getShortcuts(id) {
      return send(resolveInstance(id), 'getShortcuts');
    },
    addShortcut(id, shortcut) {
      return send(resolveInstance(id), 'addShortcut', { shortcut });
    },
    removeShortcut(id, title) {
      return send(resolveInstance(id), 'removeShortcut', { title });
    },
    setWispServer(id, url = '') {
      return send(resolveInstance(id), 'setWispServer', { url });
    },
    async closeInstance(id) {
      const instance = resolveInstance(id);
      instance.closed = true;
      root.removeEventListener('message', instance.onMessage);
      for (const pending of instance.pending.values()) {
        root.clearTimeout(pending.timeout);
        pending.reject(new Error('SuperUser instance was closed.'));
      }
      instance.pending.clear();
      instance.frame.remove();
      instances.delete(id);
      if (instance.pluginApi) {
        if (typeof instance.pluginApi.closeSession !== 'function') {
          throw new Error('The Cas plugin does not expose closeSession.');
        }
        await instance.pluginApi.closeSession(id);
      }
      return true;
    },
    getFrame(id) {
      return resolveInstance(id).frame;
    }
  };

  root.SuperUserBrowser = api;
})(globalThis);
