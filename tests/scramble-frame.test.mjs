import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';

const moduleSource = await readFile(new URL('../assets/js/scramble-frame.js', import.meta.url), 'utf8');
const appSource = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const singleFileSource = await readFile(new URL('../singlefile/index.html', import.meta.url), 'utf8');

test('creates the browser iframe inside a closed shadow root', () => {
  const elements = [];
  const document = {
    createElement(tagName) {
      const element = {
        tagName: tagName.toUpperCase(),
        style: {},
        attachShadow(options) {
          this.shadowOptions = options;
          const { mode } = options;
          this.shadowMode = mode;
          this.shadowRootContent = {
            appendChild(child) {
              child.parentNode = this;
            }
          };
          return this.shadowRootContent;
        }
      };
      elements.push(element);
      return element;
    }
  };
  const window = {};
  vm.runInNewContext(moduleSource, { document, window });

  const { host, frame } = window.ScrambleFrame.create({
    className: 'browser-tab-frame',
    title: 'SuperUser Browser',
    allow: 'fullscreen'
  });

  assert.equal(host.tagName, 'DIV');
  assert.equal(host.className, 'browser-tab-frame');
  assert.equal(host.shadowMode, 'closed');
  assert.equal(host.shadowOptions.mode, 'closed');
  assert.equal(host.style.pointerEvents, 'auto');
  assert.equal(frame.tagName, 'IFRAME');
  assert.equal(frame.title, 'SuperUser Browser');
  assert.equal(frame.allow, 'fullscreen');
  assert.equal(frame.tabIndex, 0);
  assert.equal(frame.parentNode, host.shadowRootContent);
  assert.match(frame.style.cssText, /width:100%;height:100%;.*pointer-events:auto;touch-action:auto/);
  assert.equal(elements.length, 2);
});

test('delegates autoplay and encrypted media to browser frames by default', () => {
  let createdFrame;
  const document = {
    createElement(tagName) {
      if (tagName === 'div') {
        return {
          style: {},
          attachShadow() {
            return { appendChild(frame) { createdFrame = frame; } };
          }
        };
      }
      return { style: {} };
    }
  };
  const window = {};
  vm.runInNewContext(moduleSource, { document, window });

  window.ScrambleFrame.create();

  assert.match(createdFrame.allow, /\bautoplay\b/);
  assert.match(createdFrame.allow, /\bencrypted-media\b/);
});

test('can disable ScrambleFrame and return a regular iframe directly', () => {
  const document = {
    createElement(tagName) {
      return { tagName: tagName.toUpperCase(), style: {}, className: '' };
    }
  };
  const window = {};
  vm.runInNewContext(moduleSource, { document, window });

  const result = window.ScrambleFrame.create({
    className: 'browser-tab-frame',
    scrambled: false
  });

  assert.equal(result.frame.tagName, 'IFRAME');
  assert.equal(result.host, result.frame);
  assert.equal(result.frame.className, 'browser-tab-frame');
  assert.equal(result.frame.tabIndex, 0);
  assert.equal(result.frame.shadowRoot, undefined);
});

test('binds the iframe inside ScrambleFrame to the SuperJet controller', () => {
  const document = {
    createElement(tagName) {
      return {
        tagName: tagName.toUpperCase(),
        style: {},
        attachShadow() {
          return {
            appendChild(child) {
              child.parentNode = this;
            }
          };
        }
      };
    }
  };
  const window = {};
  vm.runInNewContext(moduleSource, { document, window });

  const { host, frame } = window.ScrambleFrame.create({
    className: 'browser-tab-frame',
    scrambled: true
  });
  let boundElement;
  const controller = {
    createFrame(element) {
      boundElement = element;
      return { element };
    }
  };
  const scramjetFrame = window.ScrambleFrame.bindToSuperJet(controller, frame);

  assert.equal(boundElement, frame);
  assert.notEqual(boundElement, host);
  assert.equal(scramjetFrame.element, frame);
  assert.ok(frame.parentNode);
});

test('rejects binding the ScrambleFrame host instead of its embedded iframe', () => {
  const window = {};
  vm.runInNewContext(moduleSource, { document: { createElement: () => ({}) }, window });

  assert.throws(
    () => window.ScrambleFrame.bindToSuperJet({ createFrame() {} }, { tagName: 'DIV' }),
    /embedded iframe element/
  );
});

test('unlocks Scramjet audio on user play and proxies blocked playback through Web Audio', async () => {
  const window = {};
  const document = { createElement: () => ({}) };
  vm.runInNewContext(moduleSource, { document, window, console });

  let audioResumed = false;
  let sourceStarted = false;
  let requestedUrl = '';
  class HTMLMediaElementMock {
    play() {
      return Promise.reject(Object.assign(new Error('Autoplay blocked'), {
        name: 'NotAllowedError'
      }));
    }
  }
  class HTMLAudioElementMock extends HTMLMediaElementMock {
    constructor() {
      super();
      this.src = 'https://proxy.test/assets/frame/audio.mp3';
      this.events = [];
    }

    dispatchEvent(event) {
      this.events.push(event.type);
      return true;
    }
  }
  class AudioContextMock {
    resume() {
      audioResumed = true;
      return Promise.resolve();
    }

    decodeAudioData(bytes) {
      assert.ok(bytes.byteLength);
      return Promise.resolve({});
    }

    createBufferSource() {
      return {
        connect() {},
        addEventListener() {},
        start() {
          sourceStarted = true;
        }
      };
    }
  }
  const frameWindow = {
    HTMLMediaElement: HTMLMediaElementMock,
    HTMLAudioElement: HTMLAudioElementMock,
    AudioContext: AudioContextMock,
    Event,
    fetch(url) {
      requestedUrl = url;
      return Promise.resolve({
        ok: true,
        arrayBuffer: () => Promise.resolve(new Uint8Array([1, 2, 3]).buffer)
      });
    }
  };
  window.ScrambleFrame.installMediaPlaybackFallback(frameWindow);

  const audio = new HTMLAudioElementMock();
  const playback = audio.play();
  assert.equal(audioResumed, true);
  await playback;

  assert.equal(requestedUrl, audio.src);
  assert.equal(sourceStarted, true);
  assert.ok(audio.events.includes('play'));
});

test('uses ScrambleFrame for app tabs and inlines it in the single-file build', () => {
  const adBlockHandler = appSource.match(/getElementById\('adBlockToggle'\)\.addEventListener\('change', event => \{([\s\S]*?)\n  \}\);/)?.[1];
  const globalKeyHandler = appSource.match(/\/\/ Global keybinds\n  window\.addEventListener\('keydown', \(e\) => \{([\s\S]*?)\n  \}\);/)?.[1];
  assert.match(appSource, /window\.ScrambleFrame\.create\(/);
  assert.match(appSource, /scrambleFrame: true/);
  assert.match(appSource, /if \(typeof settings\.scrambleFrame !== 'boolean'\) settings\.scrambleFrame = true/);
  assert.match(appSource, /scrambled: settings\.scrambleFrame/);
  assert.match(appSource, /ScrambleFrame\.bindToSuperJet\(scramjet, tab\.frame\)/);
  assert.match(appSource, /id="scrambleFrameToggle"/);
  assert.match(appSource, /settings\.scrambleFrame = scrambleFrameToggle\.checked/);
  assert.ok(adBlockHandler);
  assert.doesNotMatch(adBlockHandler, /scrambleFrameToggle/);
  assert.match(globalKeyHandler, /frameHasFocus[\s\S]*?return/);
  assert.match(appSource, /ScrambleFrame\.installMediaPlaybackFallback\(tab\.frame\.contentWindow\)/);
  assert.match(appSource, /allow: 'autoplay; encrypted-media; fullscreen;/);
  assert.match(appSource, /tab\.frameHost\.classList\.add\('active'\)/);
  assert.match(singleFileSource, /window\.ScrambleFrame = Object\.freeze\(\{\s*bindToSuperJet,\s*create,\s*installMediaPlaybackFallback/);
});
