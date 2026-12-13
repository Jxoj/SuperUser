(() => {
  const badgeSelector = 'netlify-badge, .netlify-badge, [data-netlify-badge], [id="netlify-badge"]';
  const installedFrames = new WeakMap();

  function findElements(root, selector) {
    const elements = root.querySelectorAll(selector);
    if (root.nodeType === 1 && root.matches(selector)) {
      return [root, ...elements];
    }
    return elements;
  }

  function removeBadges(root) {
    findElements(root, badgeSelector).forEach(element => element.remove());

    for (const link of findElements(root, 'a[href]')) {
      const image = link.querySelector('img');
      const label = [
        link.textContent,
        link.getAttribute('aria-label'),
        image?.alt
      ].filter(Boolean).join(' ');
      const isNetlifyLink = /netlify\.(?:com|app|site)$/i.test(
        new URL(link.href, root.baseURI).hostname
      );
      const isBadgeImage = /netlify\.com\/img\/global\/badges\//i.test(image?.src || '');
      const hasBadgeLabel = /\b(?:powered by|made with|deploys by)\s+netlify\b/i.test(label);
      if (hasBadgeLabel || (isNetlifyLink && isBadgeImage)) {
        link.remove();
      }
    }
  }

  function install(frame) {
    const doc = frame?.contentDocument;
    if (!doc?.documentElement) return false;

    const existing = installedFrames.get(frame);
    if (existing?.document === doc) {
      removeBadges(doc);
      return true;
    }
    existing?.observer.disconnect();

    removeBadges(doc);
    const observer = new MutationObserver(records => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType === 1) removeBadges(node);
        }
      }
    });
    observer.observe(doc.documentElement, { childList: true, subtree: true });
    installedFrames.set(frame, { document: doc, observer });
    return true;
  }

  window.NetlifyBadgeRemover = Object.freeze({ install });
})();
