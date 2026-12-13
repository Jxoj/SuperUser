# SuperUser Browser Cas plugin

The plugin exposes an API for Cas apps that want to embed or open a SuperUser
browser instance with their own initial destination and preferences. The
plugin worker runs in Cas's background; the browser itself renders in the host
browser window or iframe.

## Install

Install `superuser-browser.casplugin` in Cas. The installed plugin ID is
`superuser-browser`. An app can then obtain its API proxy with:

```js
const browser = CAS.import('superuser-browser');
```

Plugin methods are asynchronous. Call them with `await` and handle rejected
promises so configuration and validation errors are visible to the app.

## `createSession(options)`

Creates an isolated session descriptor and returns it to the calling app. It
does not open a window or create an iframe; the caller chooses how to display
the returned URL.

```js
const session = await browser.createSession({
  baseUrl: 'https://your-superuser-deployment.example/',
  startUrl: 'https://example.com/',
  engine: 'scramjet',
  searchProvider: 'duckduckgo'
});
```

Options:

| Option | Required | Default | Description |
| --- | --- | --- | --- |
| `baseUrl` | Yes | n/a | Absolute URL of the deployed SuperUser app. Use the folder-based deployment root, not the `singlefile/` output. |
| `startUrl` | No | `home` | `home` or an absolute HTTP(S) destination URL. |
| `engine` | No | `scramjet` | `scramjet` or `gust`. |
| `searchProvider` | No | `duckduckgo` | `duckduckgo`, `google`, `bing`, `startpage`, or `youtube`. |

`baseUrl` and a non-`home` `startUrl` must use HTTP or HTTPS and must not
contain username/password credentials. Unsupported values reject with a
`TypeError`.

The returned object has this shape:

```js
{
  sessionId: 'unique-session-id',
  url: 'https://your-superuser-deployment.example/?su_session=...',
  startUrl: 'https://example.com/',
  engine: 'scramjet',
  searchProvider: 'duckduckgo'
}
```

For `startUrl: 'home'`, the returned `startUrl` is the string `home`. Each
session gets a distinct ID used by SuperUser to isolate its tab list,
preferences, and selected Wisp endpoint from the normal app and other
sessions.

### Embed the session

```js
const host = document.querySelector('#browser');
const frame = document.createElement('iframe');
frame.src = session.url;
frame.title = 'Embedded browser';
frame.allow = 'autoplay; fullscreen; encrypted-media';
host.append(frame);
```

The deployment must allow itself to be framed by the Cas app. If the browser
blocks the frame because of its content security policy or `X-Frame-Options`,
open the returned URL in a new tab/window instead:

```js
const opened = window.open(session.url, '_blank', 'noopener');
if (!opened) {
  // Show session.url as a link so the user can open it directly.
}
```

## `closeSession(sessionId)`

Removes the session descriptor from the currently running plugin worker. Call
it when the app is done with a session, for example after removing its iframe:

```js
frame.remove();
await browser.closeSession(session.sessionId);
```

Returns `true` when an active descriptor was removed and `false` if the ID was
unknown or already closed. It does not close a browser tab/window. Cas may
restart its workers when it restarts; this in-memory descriptor registry is
not durable. A previously returned session URL can still be opened, and
SuperUser's session storage remains in the browser.

## `getStatus()`

Reports the worker's current in-memory session count:

```js
const status = await browser.getStatus();
// { version: '1.0.0', activeSessions: 1 }
```

## Usage and limitations

- Cas keeps the plugin worker alive while Cas is running. It cannot keep a
  rendered browser alive after the host browser is closed.
- The plugin uses SuperUser's configured Wisp transport. It does not run a
  proxy server or guarantee that every destination will accept proxied
  requests.
- The `startUrl` is included in the returned SuperUser URL. Avoid putting
  passwords, one-time tokens, or other secrets in it because URLs can appear
  in browser history and diagnostics.
