# Wind engine components

Wind is the GUST-derived engine adapter modified by Jxo and the SuperUser team.
SuperUser uses only GUST's libcurl/WISP transport from
[nautilus-os/GUST](https://github.com/nautilus-os/GUST), pinned at commit
`3b2eedf895cd6d8fbe97fe9f8343d9b9b63f0dd8`. The original GUST browser
interface and its browser-specific features are not included; `engine.html`
and `engine.js` are SuperUser's adapter and integration.
GUST's optional Chrome extension at the pinned revision is only a Manifest V3
launcher for its browser UI; it does not provide Chrome Web Store/CRX
installation or an extension runtime for SuperUser.

- `libcurl.js` and `libcurl.wasm` provide the vendored libcurl/WISP transport.
- `engine.html` and `engine.js` are a small SuperUser adapter that loads pages
  inside SuperUser's existing browser frame.

The vendored `libcurl.js` v0.7.5 runtime is Copyright (C) 2024 ading2210
and licensed under LGPL-3.0; see
[LGPL-3.0.txt](./LGPL-3.0.txt) and
[ading2210/libcurl.js](https://github.com/ading2210/libcurl.js).
