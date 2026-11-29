// Amazon "Your Payments": make transaction rows real links (Cmd/Ctrl/middle-click work)
"use strict";
(() => {
  if (!location.pathname.startsWith('/cpe/yourpayments')) return;

  const SELECTOR = 'a[data-testid="transaction-link"]';
  const ORDER_RE = /Order #\s*([A-Z0-9]{3}-\d{7}-\d{7})/;

  const toOrderUrl = (id) =>
    id.startsWith('D')
      ? `https://www.amazon.com/gp/digital/your-account/order-summary.html?orderID=${id}`
      : `https://www.amazon.com/gp/css/summary/edit.html?orderID=${id}`;
  const getOrderId = (a) => a.textContent.match(ORDER_RE)?.[1];

  const linkify = (a) => {
    const id = getOrderId(a);
    if (!id) return; // refunds/other rows without an order #
    const url = toOrderUrl(id);
    if (a.getAttribute('href') !== url) a.setAttribute('href', url);
  };

  const linkifyAll = () => document.querySelectorAll(SELECTOR).forEach(linkify);

  const isLinkedTx = (target) =>
    target instanceof Element &&
    target.closest(SELECTOR)?.href.includes('orderID=') === true;

  // Block React's handler so the browser handles the link natively
  const preferNative = (e) => {
    if (isLinkedTx(e.target)) e.stopImmediatePropagation();
  };

  window.addEventListener('click', preferNative, true);
  window.addEventListener('auxclick', preferNative, true);

  new MutationObserver(linkifyAll).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['href'],
  });

  linkifyAll();
})();
