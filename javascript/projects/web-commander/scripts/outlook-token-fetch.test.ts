import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test, type TestContext } from 'node:test';
import { runInNewContext } from 'node:vm';

const tokenUrl =
  'https://login.microsoftonline.com/tenant/oauth2/v2.0/token';
const script = await readFile(
  new URL('../src/scripts/outlook.com/retry-token-fetch.js', import.meta.url),
  'utf8'
);

test('replays a token request body after Outlook comes back online', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requests: Parameters<typeof fetch>[0][] = [];
  const success = new Response();
  const page = startScript(false, async (request) => {
    requests.push(request);
    if (requests.length === 1) throw new TypeError('Network error');
    return success;
  });
  const result = page.fetch(
    new Request(`${tokenUrl}?client=outlook`, { method: 'POST', body: 'body' })
  );

  await tick(t, 60_000);
  assert.equal(requests.length, 1);
  page.goOnline();
  await tick(t, 1_999);
  assert.equal(requests.length, 1);
  await tick(t, 1);

  assert.equal(await result, success);
  assert.deepEqual(
    await Promise.all(
      requests.map((request) => {
        assert.ok(request instanceof Request);
        return request.text();
      })
    ),
    ['body', 'body']
  );
});

test('stops after five attempts with exponential backoff', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const failure = new TypeError('Network error');
  let attempts = 0;
  const page = startScript(true, async () => {
    attempts += 1;
    throw failure;
  });
  const rejected = assert.rejects(
    page.fetch(tokenUrl),
    (error) => error === failure
  );

  for (const [index, delay] of [2_000, 4_000, 8_000, 16_000].entries()) {
    await tick(t, delay - 1);
    assert.equal(attempts, index + 1);
    await tick(t, 1);
    assert.equal(attempts, index + 2);
  }
  await rejected;
});

test('an abort stops both an offline wait and a scheduled retry', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const onLine of [false, true]) {
    let attempts = 0;
    const page = startScript(onLine, async () => {
      attempts += 1;
      throw new TypeError('Network error');
    });
    const controller = new AbortController();
    const request = new Request(tokenUrl, { signal: controller.signal });
    const rejected = assert.rejects(page.fetch(request), { name: 'AbortError' });

    await tick(t, 0);
    controller.abort();
    await rejected;
    page.goOnline();
    await tick(t, 60_000);
    assert.equal(attempts, 1);
  }
});

test('passes through HTTP failures and does not retry non-token requests', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const unauthorized = new Response(null, { status: 401 });
  const failure = new TypeError('Network error');
  let attempts = 0;
  const page = startScript(true, async (input) => {
    attempts += 1;
    if (input instanceof URL) return unauthorized;
    throw failure;
  });

  assert.equal(await page.fetch(new URL(tokenUrl)), unauthorized);
  await assert.rejects(
    page.fetch(`${tokenUrl}-other`),
    (error) => error === failure
  );
  assert.equal(attempts, 2);
});

function startScript(onLine: boolean, fetch: typeof globalThis.fetch) {
  const navigator = { onLine };
  const window = Object.assign(new EventTarget(), {
    fetch,
    setTimeout,
    clearTimeout,
  });
  runInNewContext(script, {
    window,
    navigator,
    URL,
    Request,
    ReadableStream,
    TypeError,
  });
  return {
    fetch: window.fetch,
    goOnline() {
      navigator.onLine = true;
      window.dispatchEvent(new Event('online'));
    },
  };
}

async function tick(t: TestContext, delay: number) {
  await new Promise(setImmediate);
  t.mock.timers.tick(delay);
  await new Promise(setImmediate);
}
