'use strict';
(() => {
  /**
   * Locks Outlook’s favicon to the “mail‑seen” icon by neutering link.href
   * assignments to reduce distractions.
   */
  const icon = document.querySelector(`link[rel="shortcut icon"]`);
  if (!icon) return;
  const hrefDesc = Object.getOwnPropertyDescriptor(
    HTMLLinkElement.prototype,
    'href'
  );
  const setHref = hrefDesc?.set;
  if (!hrefDesc?.get || !setHref) {
    throw new Error('Could not find the favicon href accessor.');
  }
  Object.defineProperty(icon, 'href', {
    configurable: true,
    enumerable: true,
    get: hrefDesc.get,
    /** @param {string} val */
    set(val) {
      if (val.includes('unseen')) return;
      setHref.call(this, val);
    },
  });

  /** Don't let Outlook intercept Chrome's Cmd+T */
  /** @param {KeyboardEvent} e */
  const isBrowserTabShortcut = (e) =>
    e.metaKey && !e.shiftKey && !e.ctrlKey && !e.altKey && e.code === 'KeyT';

  /** @param {KeyboardEvent} e */
  const passThrough = (e) => {
    if (isBrowserTabShortcut(e)) e.stopImmediatePropagation();
  };

  window.addEventListener('keydown', passThrough, { capture: true });
})();
