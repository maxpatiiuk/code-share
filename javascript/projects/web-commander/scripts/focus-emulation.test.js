import assert from 'node:assert/strict';
import { test } from 'node:test';

const helperId = 'abcdefghijklmnopabcdefghijklmnop';

test('direct focus emulation toggles per tab and survives a worker restart', async (t) => {
  const harness = await setup(t);
  await harness.command();
  harness.tab.id = 2;
  await harness.command();
  await harness.restart();
  await harness.command();
  assert.deepEqual(
    {
      calls: harness.calls.map(([method, target]) => [method, target.tabId]),
      tabs: harness.stored.focusEmulationTabs,
    },
    {
      calls: [
        ['attach', 1],
        ['sendCommand', 1],
        ['attach', 2],
        ['sendCommand', 2],
        ['detach', 2],
      ],
      tabs: [1],
    }
  );

  harness.calls.length = 0;
  await Promise.all([harness.command(), harness.command()]);
  assert.deepEqual(
    harness.calls.map(([method]) => method),
    ['attach', 'sendCommand', 'detach']
  );
});

test('leaving VS Code or an external detach clears direct state without reattaching', async (t) => {
  const harness = await setup(t);
  await harness.command();
  harness.tab.url = 'http://vscode.localhost:48000/?folder=other';
  await harness.update();
  harness.listeners.updated(1, { status: 'loading' }, { id: 1 });
  await harness.flush();
  assert.deepEqual(
    harness.calls.map(([method]) => method),
    ['attach', 'sendCommand', 'detach']
  );

  harness.tab.url = 'https://vscode.dev/';
  await harness.command();
  harness.calls.length = 0;
  harness.listeners.detach({ tabId: 1 }, 'canceled_by_user');
  await harness.flush();
  await harness.update();
  assert.deepEqual(
    { calls: harness.calls, tabs: harness.stored.focusEmulationTabs },
    { calls: [], tabs: [] }
  );
  await harness.command();
  assert.equal(harness.calls[0][0], 'attach');
});

test('unrelated sites and debugger conflicts report errors without detaching another debugger', async (t) => {
  const harness = await setup(t);
  for (const url of [
    'https://vscode.localhost.example.com/',
    'https://vscode.dev.example.com/',
  ]) {
    harness.tab.url = url;
    await harness.command();
  }
  assert.deepEqual(harness.calls, []);
  harness.tab.url = 'http://vscode.localhost:48000/';
  harness.failure = 'attach';
  await harness.command();
  assert.deepEqual(
    {
      calls: harness.calls.map(([method]) => method),
      errors: harness.errors.length,
      tabs: harness.stored.focusEmulationTabs,
    },
    { calls: ['attach'], errors: 3, tabs: [] }
  );
});

test('failed focus emulation releases its attachment and permits a later retry', async (t) => {
  const harness = await setup(t);
  harness.failure = 'sendCommand';
  await harness.command();
  assert.deepEqual(
    {
      calls: harness.calls.map(([method]) => method),
      tabs: harness.stored.focusEmulationTabs,
      errors: harness.errors.length,
    },
    { calls: ['attach', 'sendCommand', 'detach'], tabs: [], errors: 1 }
  );
  harness.failure = undefined;
  await harness.command();
  assert.deepEqual(harness.stored.focusEmulationTabs, [1]);
});

test('configured helper owns the attachment and synchronizes its current state', async (t) => {
  const harness = await setup(t);
  await harness.configure(helperId);
  await harness.command();
  assert.deepEqual(
    {
      directCalls: harness.calls,
      requests: harness.requests,
      tabs: harness.stored.focusEmulationTabs,
    },
    {
      directCalls: [],
      requests: [
        [helperId, { action: 'status' }],
        [helperId, { action: 'toggle', tabId: 1 }],
      ],
      tabs: [1],
    }
  );

  harness.helperTabs = [1, 2];
  await harness.notify('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  assert.deepEqual(harness.stored.focusEmulationTabs, [1]);
  await harness.notify(helperId);
  assert.deepEqual(harness.stored.focusEmulationTabs, [1, 2]);
  harness.helperTabs = [];
  await harness.restart();
  assert.deepEqual(harness.stored.focusEmulationTabs, []);
});

test('a direct attachment is detached before that tab switches to the helper', async (t) => {
  const harness = await setup(t);
  await harness.command();
  await harness.configure(helperId);
  await harness.command();
  await harness.command();
  assert.deepEqual(
    {
      direct: harness.calls.map(([method]) => method),
      helper: harness.requests.map(([, request]) => request.action),
      tabs: harness.stored.focusEmulationTabs,
    },
    {
      direct: ['attach', 'sendCommand', 'detach'],
      helper: ['status', 'toggle'],
      tabs: [1],
    }
  );
});

test('changing helper configuration detaches its tabs before direct mode', async (t) => {
  const harness = await setup(t);
  await harness.configure(helperId);
  await harness.command();
  await harness.configure(undefined);
  await harness.command();
  assert.deepEqual(
    {
      requests: harness.requests.map(([, request]) => request.action),
      calls: harness.calls.map(([method]) => method),
      tabs: harness.stored.focusEmulationTabs,
    },
    {
      requests: ['status', 'toggle', 'detach-all'],
      calls: ['attach', 'sendCommand'],
      tabs: [1],
    }
  );
});

test('a configured but unavailable helper reports an error without using direct mode', async (t) => {
  const harness = await setup(t);
  await harness.configure(helperId);
  harness.helperFailure = true;
  await harness.command();
  assert.deepEqual(
    { calls: harness.calls, errors: harness.errors.length },
    { calls: [], errors: 1 }
  );
});

test('an unreachable helper does not silently fall back or orphan its tabs on reconfiguration', async (t) => {
  const harness = await setup(t);
  await harness.configure(helperId);
  await harness.command();
  harness.helperFailure = true;
  await harness.configure(undefined);
  await harness.restart();
  await harness.command();
  assert.deepEqual(
    {
      calls: harness.calls,
      errors: harness.errors.length,
      retiring: harness.stored.focusEmulationRetiringHelperId,
    },
    { calls: [], errors: 3, retiring: helperId }
  );
  harness.helperFailure = false;
  await harness.command();
  assert.deepEqual(
    {
      requests: harness.requests.map(([, request]) => request.action),
      calls: harness.calls.map(([method]) => method),
      tabs: harness.stored.focusEmulationTabs,
      retiring: harness.stored.focusEmulationRetiringHelperId,
    },
    {
      requests: [
        'status',
        'toggle',
        'detach-all',
        'detach-all',
        'detach-all',
        'detach-all',
      ],
      calls: ['attach', 'sendCommand'],
      tabs: [1],
      retiring: undefined,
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
    requests: [],
    stored: {},
    local: {},
    helperTabs: [],
    failure: undefined,
    helperFailure: false,
    tab: { id: 1, url: 'http://vscode.localhost:48000/' },
    flush: () => new Promise((resolve) => setImmediate(resolve)),
    async restart() {
      await import(`../src/ui/focus-emulation.js?test=${instance++}`);
      await harness.flush();
    },
    async command() {
      listeners.command('toggle-vscode-focus');
      await harness.flush();
    },
    async update() {
      listeners.updated(harness.tab.id, { url: harness.tab.url }, { ...harness.tab });
      await harness.flush();
    },
    async notify(senderId) {
      listeners.external({ action: 'focus-state-changed' }, { id: senderId });
      await harness.flush();
    },
    async configure(id) {
      const oldValue = harness.local.focusEmulationHelperId;
      if (id === undefined) delete harness.local.focusEmulationHelperId;
      else harness.local.focusEmulationHelperId = id;
      listeners.storage(
        { focusEmulationHelperId: { oldValue, newValue: id } },
        'local'
      );
      await harness.flush();
    },
  };
  const operation =
    (method) =>
    async (...args) => {
      calls.push([method, ...args]);
      if (harness.failure === method) throw new Error(`${method} failed`);
    };
  globalThis.chrome = {
    commands: { onCommand: event('command') },
    debugger: {
      onDetach: event('detach'),
      attach: operation('attach'),
      sendCommand: operation('sendCommand'),
      detach: operation('detach'),
    },
    runtime: {
      onMessageExternal: event('external'),
      sendMessage: async (id, request) => {
        harness.requests.push([id, request]);
        if (harness.helperFailure) throw new Error('helper unavailable');
        if (request.action === 'toggle') {
          if (harness.helperTabs.includes(request.tabId)) {
            harness.helperTabs = harness.helperTabs.filter(
              (tabId) => tabId !== request.tabId
            );
          } else {
            harness.helperTabs.push(request.tabId);
          }
        } else if (request.action === 'detach-all') {
          harness.helperTabs = [];
        }
        return { tabs: [...harness.helperTabs] };
      },
    },
    tabs: {
      onUpdated: event('updated'),
      query: async () => [{ ...harness.tab }],
    },
    storage: {
      onChanged: event('storage'),
      local: { get: async () => structuredClone(harness.local) },
      session: {
        get: async () => structuredClone(harness.stored),
        set: async (value) => {
          Object.assign(harness.stored, structuredClone(value));
        },
        remove: async (key) => {
          delete harness.stored[key];
        },
      },
    },
  };
  await harness.restart();
  return harness;
}
