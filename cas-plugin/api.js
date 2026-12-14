self.PLUGIN_API = {
  createInstance(nameOrOptions, startUrl, options) {
    const rawInput = nameOrOptions && typeof nameOrOptions === 'object'
      ? nameOrOptions
      : { ...options, name: nameOrOptions, startUrl };
    const input = { ...rawInput, startUrl: normalizeInstanceStart(rawInput.startUrl) };
    const youtubeRedirectUrl = input.youtubeRedirectUrl === false || input.youtubeRedirectUrl === ''
      ? ''
      : input.youtubeRedirectUrl || 'su://flux';
    const instance = createSession({
      ...input,
      youtubeRedirectUrl,
      removeShortcuts: input.removeShortcuts === undefined
        ? []
        : input.removeShortcuts,
      baseUrl: input.baseUrl || 'https://jsuperuser.netlify.app/'
    });
    return { ...instance, id: instance.sessionId, name: input.name || 'SuperUser' };
  },

  createinstance(name, startUrl, options) {
    const rawInput = name && typeof name === 'object'
      ? name
      : { ...options, name, startUrl };
    const input = { ...rawInput, startUrl: normalizeInstanceStart(rawInput.startUrl) };
    const youtubeRedirectUrl = input.youtubeRedirectUrl === false || input.youtubeRedirectUrl === ''
      ? ''
      : input.youtubeRedirectUrl || 'su://flux';
    const instance = createSession({
      ...input,
      youtubeRedirectUrl,
      removeShortcuts: input.removeShortcuts === undefined
        ? []
        : input.removeShortcuts,
      baseUrl: input.baseUrl || 'https://jsuperuser.netlify.app/'
    });
    return { ...instance, id: instance.sessionId, name: input.name || 'SuperUser' };
  },

  createSession(options) {
    return createSession(options);
  },

  closeSession(sessionId) {
    if (typeof sessionId !== 'string') return false;
    return self.SuperUserBrowserPlugin.sessions.delete(sessionId);
  },

  getStatus() {
    return {
      version: self.SuperUserBrowserPlugin.version,
      activeSessions: self.SuperUserBrowserPlugin.sessions.size
    };
  }
};

function createSession(options) {
  const input = options && typeof options === 'object' ? options : {};
  const baseUrl = input.baseUrl;
  if (typeof baseUrl !== 'string' || !baseUrl.trim()) {
    throw new TypeError('createSession requires the deployed SuperUser baseUrl.');
  }

  const appUrl = new URL(baseUrl);
  if (!['http:', 'https:'].includes(appUrl.protocol) || appUrl.username || appUrl.password) {
    throw new TypeError('baseUrl must be an HTTP(S) URL without credentials.');
  }
  if (!appUrl.pathname.endsWith('/') && !appUrl.pathname.endsWith('.html')) {
    appUrl.pathname += '/';
  }

  const startUrl = input.startUrl === undefined ? 'home' : input.startUrl;
  if (startUrl !== 'home') {
    if (typeof startUrl !== 'string') throw new TypeError('startUrl must be "home" or an absolute HTTP(S) URL.');
    const targetUrl = new URL(startUrl);
    if (!['http:', 'https:'].includes(targetUrl.protocol) || targetUrl.username || targetUrl.password) {
      throw new TypeError('startUrl must be an HTTP(S) URL without credentials.');
    }
  }

  const engine = input.engine === undefined ? 'scramjet' : input.engine;
  if (!['scramjet', 'gust'].includes(engine)) throw new TypeError('engine must be "scramjet" or "gust".');
  const searchProvider = input.searchProvider === undefined ? 'duckduckgo' : input.searchProvider;
  if (!['duckduckgo', 'google', 'bing', 'startpage', 'youtube'].includes(searchProvider)) {
    throw new TypeError('searchProvider is not supported.');
  }

  const sessionId = createSessionId();
  appUrl.searchParams.set('su_session', sessionId);
  appUrl.searchParams.set('su_engine', engine);
  appUrl.searchParams.set('su_search', searchProvider);
  appUrl.searchParams.set('su_parent_api', '1');
  const removedShortcuts = normalizeShortcutTitles(input.removeShortcuts);
  if (removedShortcuts.length) {
    appUrl.searchParams.set('su_remove_shortcuts', removedShortcuts.join(','));
  }
  if (input.youtubeRedirectUrl === false || input.youtubeRedirectUrl === '') {
    appUrl.searchParams.set('su_youtube_redirect', 'off');
  } else if (input.youtubeRedirectUrl !== undefined) {
    appUrl.searchParams.set('su_youtube_redirect', normalizeYoutubeRedirect(input.youtubeRedirectUrl));
  }
  if (startUrl !== 'home') appUrl.searchParams.set('su_start', new URL(startUrl).href);

  const session = {
    sessionId,
    url: appUrl.href,
    startUrl: startUrl === 'home' ? 'home' : new URL(startUrl).href,
    engine,
    searchProvider
  };
  self.SuperUserBrowserPlugin.sessions.set(sessionId, session);
  return session;
}

function normalizeInstanceStart(value) {
  if (value === undefined || value === null || value === '' || value === 'home') return 'home';
  if (typeof value !== 'string') {
    throw new TypeError('startUrl must be "home" or a web URL.');
  }
  const candidate = /^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`;
  const target = new URL(candidate);
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
    throw new TypeError('startUrl must be an HTTP(S) URL without credentials.');
  }
  return target.href;
}

function normalizeShortcutTitles(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 12 ||
      value.some(title => typeof title !== 'string' || !title.trim() || title.length > 40 || title.includes(','))) {
    throw new TypeError('removeShortcuts must be an array of up to 12 shortcut titles.');
  }
  return [...new Set(value.map(title => title.trim()))];
}

function normalizeYoutubeRedirect(value) {
  if (typeof value !== 'string') {
    throw new TypeError('youtubeRedirectUrl must be su://flux, an HTTPS URL, or false.');
  }
  if (value === 'su://flux') return value;
  const target = new URL(value);
  if (target.protocol !== 'https:' || target.username || target.password) {
    throw new TypeError('youtubeRedirectUrl must be a credential-free HTTPS URL.');
  }
  return target.href;
}

function createSessionId() {
  if (self.crypto && typeof self.crypto.randomUUID === 'function') {
    return self.crypto.randomUUID().replace(/-/g, '');
  }
  const bytes = new Uint8Array(24);
  self.crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}
