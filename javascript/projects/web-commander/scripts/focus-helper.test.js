import assert from 'node:assert/strict';
import { test } from 'node:test';

const controllerId = 'abcdefghijklmnopabcdefghijklmnop';

test('helper accepts only its controller and supports only VS Code focus operations', async (t) => {
  const harness = await setup(t);
  const unauthorized = await harness.request(
    { action: 'toggle', tabId: 1 },
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  );
  const arbitrary = await harness.request({ action: 'Runtime.evaluate', tabId: 1 });
  const unsupported = await harness.request({ action: 'toggle', tabId: 2 });
  assert.deepEqual(
    { unauthorized, arbitrary, unsupported, calls: harness.calls },
    {
      unauthorized: undefined,
      arbitrary: { error: 'Unsupported focus helper request' },
      unsupported: {
        error: 'Focus emulation is only available for VS Code tabs',
      },
      calls: [],
    }
  );
});

test('helper serializes toggles, survives worker restart, and cleans up detach and navigation', async (t) => {
  const harness = await setup(t);
  await Promise.all([
    harness.request({ action: 'toggle', tabId: 1 }),
    harness.request({ action: 'toggle', tabId: 1 }),
  ]);
  await harness.request({ action: 'toggle', tabId: 1 });
  await harness.restart();
  const afterRestart = await harness.request({ action: 'status' });
  harness.listeners.updated(1, { status: 'loading' }, { id: 1 });
  await harness.flush();
  const afterNavigation = await harness.request({ action: 'status' });
  await harness.request({ action: 'toggle', tabId: 1 });
  harness.listeners.detach({ tabId: 1 }, 'canceled_by_user');
  await harness.flush();
  const afterDetach = await harness.request({ action: 'status' });
  assert.deepEqual(
    {
      afterRestart,
      afterNavigation,
      afterDetach,
      calls: harness.calls.map(([method]) => method),
    },
    {
      afterRestart: { tabs: [1] },
      afterNavigation: { tabs: [] },
      afterDetach: { tabs: [] },
      calls: [
        'attach',
        'sendCommand',
        'detach',
        'attach',
        'sendCommand',
        'detach',
        'attach',
        'sendCommand',
      ],
    }
  );
});

test('helper reports debugger failures and releases a failed attachment', async (t) => {
  const harness = await setup(t);
  harness.failure = 'attach';
  const attachFailure = await harness.request({ action: 'toggle', tabId: 1 });
  harness.failure = 'sendCommand';
  const commandFailure = await harness.request({ action: 'toggle', tabId: 1 });
  harness.failure = undefined;
  await harness.request({ action: 'toggle', tabId: 1 });
  await harness.request({ action: 'toggle', tabId: 3 });
  const detached = await harness.request({ action: 'detach-all' });
  assert.deepEqual(
    {
      attachFailure,
      commandFailure,
      detached,
      calls: harness.calls.map(([method]) => method),
    },
    {
      attachFailure: { error: 'attach failed' },
      commandFailure: { error: 'sendCommand failed' },
      detached: { tabs: [] },
      calls: [
        'attach',
        'attach',
        'sendCommand',
        'detach',
        'attach',
        'sendCommand',
        'attach',
        'sendCommand',
        'detach',
        'detach',
      ],
    }
  );
});

test('a failed navigation detach stays tracked until it can be detached', async (t) => {
  const harness = await setup(t);
  await harness.request({ action: 'toggle', tabId: 1 });
  harness.failure = 'detach';
  harness.listeners.updated(1, { status: 'loading' }, { id: 1 });
  await harness.flush();
  const retained = await harness.request({ action: 'status' });
  harness.failure = undefined;
  const detached = await harness.request({ action: 'toggle', tabId: 1 });
  assert.deepEqual(
    { retained, detached, errors: harness.errors.length },
    {
      retained: { tabs: [1] },
      detached: { enabled: false, tabs: [] },
      errors: 1,
    }
  );
});

let instance = 0;

async function setup(t) {
  const listeners = {};
  const event = (name) => ({
    addListener: (listener) => {
      listeners[name] = listener;
    },
  });
  const calls = [];
  const errors = [];
  t.mock.method(console, 'info', () => {});
  t.mock.method(console, 'error', (...args) => errors.push(args));
  const previousChrome = globalThis.chrome;
  t.after(() => {
    globalThis.chrome = previousChrome;
  });
  const harness = {
    calls,
    errors,
    listeners,
    stored: {},
    failure: undefined,
    tabs: new Map([
      [1, { id: 1, url: 'http://vscode.localhost:48000/' }],
      [2, { id: 2, url: 'https://vscode.dev.example.com/' }],
      [3, { id: 3, url: 'https://vscode.dev/' }],
    ]),
    flush: () => new Promise((resolve) => setImmediate(resolve)),
    async restart() {
      await import(`../src/ui/focus-helper/background.js?test=${instance++}`);
      await harness.flush();
    },
    request(message, senderId = controllerId) {
      return new Promise((resolve) => {
        const keepOpen = listeners.external(message, { id: senderId }, resolve);
        if (keepOpen !== true) resolve(undefined);
      });
    },
  };
  const operation =
    (method) =>
    async (...args) => {
      calls.push([method, ...args]);
      if (harness.failure === method) throw new Error(`${method} failed`);
    };
  globalThis.chrome = {
    debugger: {
      onDetach: event('detach'),
      attach: operation('attach'),
      sendCommand: operation('sendCommand'),
      detach: operation('detach'),
    },
    runtime: {
      getManifest: () => ({ externally_connectable: { ids: [controllerId] } }),
      onMessageExternal: event('external'),
      sendMessage: async () => undefined,
    },
    tabs: {
      onUpdated: event('updated'),
      get: async (id) => harness.tabs.get(id),
    },
    storage: {
      session: {
        get: async () => structuredClone(harness.stored),
        set: async (value) => {
          Object.assign(harness.stored, structuredClone(value));
        },
      },
    },
  };
  await harness.restart();
  return harness;
}
