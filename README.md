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

## Navigation defaults

The home shortcuts omit Google; a YouTube shortcut sits next to Flux and opens
the `su://flux` video explorer. YouTube destinations are redirected to Flux by
default, including address-bar navigation and intercepted links. Saved YouTube
tiles are restored beside Flux, while Google tiles are removed. Flux uses
public Piped community instances for search and metadata, then plays with the
official privacy-enhanced YouTube embed; users do not need API keys. Flux
discovers instances from Piped's published list and tries alternatives when a
server is unavailable. Requests are tried in sequence, so failed instances may
also receive search terms. These independently operated servers can still fail or
rate-limit. Flux loads as a first-party internal page, while its Piped
instance-discovery and API requests use the host's SuperJet Wisp transport.
Its official player iframe also routes through SuperJet rather than loading
directly from the browser, including when Wind is selected. Flux does not use
Piped stream URLs or bypass playback restrictions. Artwork is fetched through
the same Wisp transport; Piped-proxy image URLs are resolved to their
allowlisted YouTube image host so an invalid proxy TLS certificate does not
break thumbnails or channel avatars: artwork tries the Piped image proxy first,
then falls back to the allowlisted YouTube image host over Wisp. Proxied
YouTube embeds include SuperUser's origin as their HTTP referrer to satisfy the
player's embed identification check. If a Wisp connection drops during
navigation, failover excludes that endpoint for the retry. Flux also has a
personalized English-music feed,
channel subscriptions, local playlists, and a Shorts view when Piped returns
short-form metadata. The Games internal is a searchable, alphabetized UGP
catalog; it reads cover metadata from each UGP game page, falls back to the
title's initial, and opens game pages directly from jsDelivr (with GitHub as a
fallback), outside the browser proxy and without a sandboxed `srcdoc` frame.
The Movies shortcut opens the bundled `internals/movies/index.html` page via
`su://movies`. Its Cinemeta/AniList metadata and poster requests go through the
active SuperJet Wisp transport, as do the configured third-party playback
iframes; Movies remains an internal SuperUser page rather than navigating the
whole tab to an external site.
Cas-created instances can override the redirect with `youtubeRedirectUrl` or
disable the instance-level redirect.
CAPTCHA and bot-check pages remain for users to complete; SuperUser does not
automate or bypass those challenges.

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

Build the Cas plugin with its complete browser bundle using:

```sh
python build_cas_plugin.py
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
