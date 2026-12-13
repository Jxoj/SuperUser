# SuperUser

**SuperJet — a next-generation SuperProxy.**

SuperUser is a browser-style web app with two selectable proxy engines:

- **SuperJet** is SuperUser's modified Scramjet integration. It combines the
  Scramjet controller and Epoxy/Wisp transport with SuperUser's dynamic URL
  registry, service-worker routing, and configurable URL encoding.
- **Wind** is the SuperUser team's GUST-derived engine adapter. Its
  libcurl/WebAssembly runtime uses the configured Wisp endpoint and rewrites
  page resources into the embedded browsing frame.

SuperJet is selected by default. Existing installations with the former Wind
default are migrated once; other saved engine preferences are retained.
Searches default to DuckDuckGo Lite, with a small local style adjustment for
its results page and redirect links unwrapped to their direct destinations.

## Requirements and deployment

SuperUser is a static web app, but proxied browsing is not standalone: it needs
a compatible Wisp WebSocket service configured in `assets/backend/wisps.json`.
The app discovers endpoints from the configured catalog and uses the last
working endpoint first. It does not include or operate a proxy server, and a
Wisp endpoint is transport infrastructure, not a proxy engine.

Serve the site over HTTPS (or localhost during development) for service-worker
support. SuperJet registers the root `/sw.js` worker when selected. The
single-file build still requires its adjacent runtime assets, including the
service worker and WebAssembly files.

## Engine details

### SuperJet

SuperJet uses the Scramjet controller and service-worker route for proxied page
requests. SuperUser's URL registry stores navigation targets in IndexedDB and
generates opaque, content-addressed paths; the service worker resolves
registered paths and hands navigation to the native Scramjet route. If registry
encoding is unavailable, the app falls back to the native encoded route.
Developer settings or the Wisp discovery screen can pin SuperJet to any Wisp
endpoint in the configured JSON catalogs, bypassing automatic server
discovery. SuperJet also removes known Netlify badge elements from proxied
pages.

The selectable engine label is SuperJet; Scramjet remains the upstream engine
technology underneath it. The URL registry and route behavior are SuperUser
integration layers, not a separate proxy server.

### Wind

Wind adapts GUST's libcurl/WISP transport for SuperUser's browser frame. It
shares the discovered Wisp URL with SuperJet and uses Wisp v1. HTML resources,
stylesheets, supported preloads, page icons, `srcset` candidates, and dynamic
media are fetched through that session. Wind embeds static resources as data
URLs in a reconstructed `srcdoc` document, then bridges dynamic page requests
through the same Wisp session. Resource work is bounded and CSS imports, CSS
URLs, and responsive image candidates are fetched concurrently.

Wind is a SuperUser-maintained adapter, not the original GUST browser UI. See
[`internals/gust/README.md`](./internals/gust/README.md) for upstream
attribution and the vendored runtime license.

### ScrambleFrame

Browser tabs use [`assets/js/scramble-frame.js`](./assets/js/scramble-frame.js)
by default. It places each tab iframe in a closed shadow root and forwards
media permissions. SuperJet binds the iframe inside that wrapper to the
Scramjet controller. Settings → Personalization can disable the wrapper and
use a regular iframe. This is DOM encapsulation only; it does not conceal
requests from browser developer tools or provide server-side security.

## Build and tests

Build the single-file distribution with:

```sh
python build_singlefile.py
```

The root `index.html` is the folder-based app and uses its adjacent runtime
directories. The generated self-contained entrypoint belongs only at
`singlefile/index.html`.

Run the test suite with:

```sh
node --test tests/*.test.mjs
```

The build inlines app scripts and local text/image assets into
`singlefile/index.html`, copies service-worker and engine runtime files beside
it, and verifies the pinned Epoxy WebAssembly asset by SHA-256. A build may
download that pinned asset when it is missing or does not match.

## Source and licensing

SuperUser's own code is distributed under the repository's AGPL-3.0 license.
Wind's vendored libcurl runtime has its own LGPL-3.0 license and attribution;
see [`internals/gust/README.md`](./internals/gust/README.md) and
[`internals/gust/LGPL-3.0.txt`](./internals/gust/LGPL-3.0.txt).

SuperJet incorporates the Scramjet runtime already vendored in this repository.
Before updating or redistributing third-party runtime code, verify its exact
upstream license and preserve the applicable license and copyright notices.
