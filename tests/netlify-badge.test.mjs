import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import test from 'node:test';

const source = await readFile(new URL('../assets/js/netlify-badge.js', import.meta.url), 'utf8');

test('removes Netlify badges and labelled badge links without removing regular links', () => {
  const removed = [];
  const markedBadge = { remove: () => removed.push('marked') };
  const badgeLink = {
    href: 'https://proxy.example/assets/frame/badge-link',
    textContent: '',
    getAttribute: () => '',
    querySelector: () => ({
      src: 'https://www.netlify.com/img/global/badges/netlify-color-accent.svg',
      alt: 'Deploys by Netlify'
    }),
    remove: () => removed.push('link')
  };
  const regularLink = {
    href: 'https://www.netlify.com/about/',
    textContent: 'Netlify documentation',
    getAttribute: () => '',
    querySelector: () => null,
    remove: () => removed.push('regular')
  };
  const document = {
    baseURI: 'https://proxy.example/',
    documentElement: {},
    querySelectorAll(selector) {
      if (selector.startsWith('netlify-badge')) return [markedBadge];
      return [badgeLink, regularLink];
    }
  };
  let observerCallback;
  class MutationObserverMock {
    constructor(callback) {
      observerCallback = callback;
    }

    observe() {}
    disconnect() {}
  }
  const window = {};
  vm.runInNewContext(source, {
    window,
    MutationObserver: MutationObserverMock,
    URL
  });

  const frame = { contentDocument: document };
  assert.equal(window.NetlifyBadgeRemover.install(frame), true);
  assert.deepEqual(removed, ['marked', 'link']);

  const lateBadge = {
    nodeType: 1,
    matches: selector => selector.startsWith('netlify-badge'),
    querySelectorAll: () => [],
    remove: () => removed.push('late')
  };
  observerCallback([{ addedNodes: [lateBadge] }]);
  assert.deepEqual(removed, ['marked', 'link', 'late']);
});
