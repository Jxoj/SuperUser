# SuperUser Browser Cas plugin

The plugin package contains a worker API and a browser-side client SDK. The
SDK embeds a full SuperUser instance and lets the host app control its tabs,
navigation, and Wisp selection.

## Complete browser bundle

Build `superuser-browser.casplugin` with:

```sh
python build_cas_plugin.py
```

The archive includes the generated full SuperUser distribution under
`browser/`, including both engines, their runtime files, the service worker,
bundled assets, Flux, and the UGP-backed Games catalog. Cas plugin workers cannot
serve these files as webpages; to self-host the included browser, extract
`browser/` to an HTTPS static host and pass that deployment path as `baseUrl`.
The default remains the public SuperUser deployment.

## Browser-side SDK

Load `client.js` from your SuperUser deployment (or bundle it with your app):

```html
<script src="https://jsuperuser.netlify.app/cas-plugin/client.js"></script>
```

Create an isolated browser in a container. The destination accepts a full URL
or a hostname:

```js
const su = SuperUserBrowser;
const id = await su.createinstance('SuperJet', 'google.com', {
  container: '#browser',
  engine: 'scramjet'
});
```

The method returns an instance ID once the embedded browser is initialized.
The deployment must allow itself to be framed by the host app. Without a
`container`, the iframe is appended to `document.body`. When Cas's
`CAS.import('superuser-browser')` is available, the SDK uses it to create and
track the session automatically; otherwise it creates the same isolated
session directly.
The normal SuperUser app and Cas-created instances omit the Google shortcut
and place YouTube beside Flux; selecting YouTube opens Flux. Existing saved
shortcut lists are migrated. Cas instances can hide additional titles with
`removeShortcuts`; that launch-time option is applied once, then each instance
keeps its own shortcut changes.

All operations are addressed by that ID:

```js
const firstTab = await SuperUserBrowser.getState(id);
const tabs = await SuperUserBrowser.getTabs(id);
const newTab = await SuperUserBrowser.createTab(id, 'https://example.com');
await SuperUserBrowser.navigate(id, 'https://example.org', newTab.activeTabId);
await SuperUserBrowser.switchTab(id, firstTab.activeTabId);
await SuperUserBrowser.closeTab(id, newTab.activeTabId);

await SuperUserBrowser.openFlux(id, { query: 'popular English songs' });
await SuperUserBrowser.openFlux(id, { videoId: 'abcdefghijk', shorts: true });
await SuperUserBrowser.openInternal(id, 'games', { query: 'puzzle games' });
await SuperUserBrowser.openInternal(id, 'movies');

const servers = await SuperUserBrowser.getWispServers(id);
await SuperUserBrowser.setWispServer(id, servers[0].url);
await SuperUserBrowser.removeShortcut(id, 'Discord');
await SuperUserBrowser.addShortcut(id, {
  title: 'Docs',
  url: 'https://developer.mozilla.org/'
});

await SuperUserBrowser.closeInstance(id);
```

`getInternalPages()` returns every bundled internal page:
`2fa`, `bookmarks`, `extensions`, `flux`, `games`, `gust/engine`, and `movies`.
`openInternal(id, page, options)` opens any of these in the active tab.
`openFlux` is a convenience method that accepts `query`, `videoId`,
`playlistId`, and `shorts`. `openInternal(id, 'games', { query })` passes the
search term into the UGP-powered games catalog.

`createInstance` is the camel-case alias. The SDK also accepts an options
object:

```js
const id = await SuperUserBrowser.createInstance({
  name: 'Research',
  startUrl: 'https://example.com',
  baseUrl: 'https://your-superuser-deployment.example/',
  container: document.querySelector('#browser'),
  engine: 'gust',
  searchProvider: 'google',
  youtubeRedirectUrl: 'su://flux',
  width: '100%',
  height: '720px'
});
```

YouTube navigation in SuperUser, including the address bar and intercepted
links, is redirected to the internal `su://flux` video explorer. Cas instances
can override the redirect with `youtubeRedirectUrl` using `su://flux` or a
credential-free HTTPS URL, or set it to `false` to disable the instance
policy. Flux searches through public Piped community API instances and plays
through the official YouTube embed; no per-user API key is required. Flux
discovers public instances dynamically and tries alternatives in sequence,
so failed instances may also receive search terms. Those independently
operated servers may be unavailable or rate-limited. Flux's internal page
loads directly as a first-party page; its Piped instance discovery and API
requests use the host's SuperJet Wisp transport, and its official YouTube
player iframe is also proxied through SuperJet. These network requests remain
proxied when Wind is selected. Flux does not use Piped stream URLs or bypass
playback restrictions. The default app
deployment is `https://jsuperuser.netlify.app/`. Wisp endpoints are loaded by
the embedded SuperUser instance from that deployment's
`assets/backend/wisps.json` catalog and referenced server-list JSON files.
`getWispServers` returns the live catalog entries; `setWispServer(id, '')`
restores automatic discovery. Explicit Wisp selections are checked against
the current catalog before being applied.

The instance sends `superuser:statechange` events on `window` when its tab
state changes:

```js
window.addEventListener('superuser:statechange', event => {
  if (event.detail.id === id) console.log(event.detail.state);
});
```

Each instance has separate tabs, preferences, and Wisp selection. The SDK
communicates with its own iframe using a session-scoped `postMessage` channel;
messages from other frames and origins are ignored. `closeInstance` removes
the iframe and rejects any pending SDK calls.

## Cas worker API

Cas apps may also import the plugin worker API:

```js
const browser = CAS.import('superuser-browser');
const session = await browser.createSession({
  baseUrl: 'https://your-superuser-deployment.example/',
  startUrl: 'https://example.com/',
  engine: 'scramjet',
  searchProvider: 'duckduckgo'
});
```

`createInstance(name, startUrl, options)` and its lowercase alias
`createinstance(...)` create the same kind of isolated launch descriptor using
the default deployment when `baseUrl` is omitted. The descriptor contains
`id`, `sessionId`, and `url`. To manage a rendered browser from app code, use
the browser-side SDK above; the worker API itself has no access to the app's
DOM or iframe window.

`closeSession(sessionId)` removes its in-memory descriptor. The browser SDK's
`closeInstance(id)` also calls `closeSession` when Cas is available.
`getStatus()` returns the worker's active descriptor count.

## Validation and limitations

Base URLs and destinations must be credential-free HTTP(S) URLs (or a
hostname for the SDK's initial destination). Engines are `scramjet` or
`gust`; search providers are `duckduckgo`, `google`, `bing`, `startpage`, or
`youtube`. Wisp overrides must exist in the live catalog. Errors reject the
corresponding SDK/API promise.

The plugin embeds the SuperUser app; it does not operate a Wisp server or
guarantee that a destination is reachable. Avoid placing passwords or
one-time tokens in start URLs because URLs can appear in history and
diagnostics.

CAP and other CAPTCHA/bot-check pages remain ordinary websites for the user
to interact with. The plugin does not solve challenges, spoof browser
fingerprints, or bypass a site's anti-bot controls; compatibility depends on
the challenge provider and the site's terms.

The Extensions internal supports URL-hosted userscripts, not Chrome extensions
or Chrome Web Store CRX installs. SuperUser embeds pages in its own browser
frame and does not provide Chrome's privileged extension runtime, APIs,
permissions, or background service workers. GUST's optional extension at the
pinned revision is a launcher, not a CRX-install implementation.
