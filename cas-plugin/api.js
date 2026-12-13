self.PLUGIN_API = {
  createSession(options) {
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
    if (startUrl !== 'home') appUrl.searchParams.set('su_start', new URL(startUrl).href);

    const session = {
      sessionId,
      url: appUrl.href,
      startUrl: startUrl === 'home' ? 'home' : new URL(startUrl).href,
      engine,
      searchProvider
    };
    const sessions = self.SuperUserBrowserPlugin.sessions;
    sessions.set(sessionId, session);
    return session;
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

function createSessionId() {
  if (self.crypto && typeof self.crypto.randomUUID === 'function') {
    return self.crypto.randomUUID().replace(/-/g, '');
  }
  const bytes = new Uint8Array(24);
  self.crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}
