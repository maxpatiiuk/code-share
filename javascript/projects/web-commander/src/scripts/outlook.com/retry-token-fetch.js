/**
 * Outlook may issue token refresh requests during macOS dark wake, which fail
 * due to network unavailability, and outlook's retry logic is insufficient.
 *
 * This script delays token refresh requests till machine is back online.
 */
'use strict';
(() => {
  const tokenUrl =
    /^https:\/\/login\.microsoftonline\.com\/[^/?#]+\/oauth2\/v2\.0\/token(?:[?#]|$)/;
  const maxAttempts = 5;
  const nativeFetch = window.fetch.bind(window);

  /** @type {typeof window.fetch} */
  const fetchWithTokenRetry = (input, init) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
        ? input.href
        : input instanceof Request
        ? input.url
        : '';
    return tokenUrl.test(url) && !(init?.body instanceof ReadableStream)
      ? fetchWithRetry(input, init)
      : nativeFetch(input, init);
  };
  window.fetch = fetchWithTokenRetry;

  /**
   * @param {RequestInfo | URL} input
   * @param {RequestInit} [init]
   * @returns {Promise<Response>}
   */
  async function fetchWithRetry(input, init) {
    const signal =
      init?.signal === undefined && input instanceof Request
        ? input.signal
        : init?.signal;

    for (let attempt = 1; ; attempt += 1) {
      const request = input instanceof Request ? input.clone() : input;
      try {
        return await nativeFetch(request, init);
      } catch (error) {
        if (
          !(error instanceof TypeError) ||
          signal?.aborted ||
          attempt >= maxAttempts
        )
          throw error;
        await waitForRetry(2 ** attempt * 1_000, signal);
      }
    }
  }

  /**
   * @param {number} ms
   * @param {AbortSignal | null | undefined} signal
   * @returns {Promise<void>}
   */
  function waitForRetry(ms, signal) {
    return new Promise((resolve, reject) => {
      signal?.throwIfAborted();

      /** @type {number | undefined} */
      let timer;
      const startBackoff = () => {
        timer = window.setTimeout(() => {
          signal?.removeEventListener('abort', abort);
          resolve();
        }, ms);
      };
      const abort = () => {
        window.clearTimeout(timer);
        window.removeEventListener('online', startBackoff);
        reject(signal?.reason);
      };
      signal?.addEventListener('abort', abort, { once: true });

      if (navigator.onLine) startBackoff();
      else window.addEventListener('online', startBackoff, { once: true });
    });
  }
})();
