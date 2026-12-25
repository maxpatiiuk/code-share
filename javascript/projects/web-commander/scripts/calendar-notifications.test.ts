import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

type CommandListener = Parameters<
  typeof chrome.commands.onCommand.addListener
>[0];

test('dismisses one Calendar notification per press in timestamp order', async (t) => {
  const tabs = [
    { id: 1, url: 'https://example.com/', incognito: false },
    { id: 2, url: 'https://calendar.google.com/', incognito: true },
    { id: 3, url: 'https://calendar.google.com/', incognito: false },
  ];
  const groups = [[30, 10], [20]];
  const closed: number[] = [];
  const injectedInto: number[] = [];
  let onCommand: CommandListener | undefined;
  const previousChrome = globalThis.chrome;
  t.after(() => {
    Reflect.set(globalThis, 'chrome', previousChrome);
  });
  Reflect.set(globalThis, 'chrome', {
    commands: {
      onCommand: {
        addListener: (listener: CommandListener) => {
          onCommand = listener;
        },
      },
    },
    tabs: {
      query: async ({ url }: { url: string }) =>
        tabs.filter((tab) => tab.url.startsWith(url.replace(/\*$/, ''))),
    },
    scripting: {
      executeScript: async ({
        target,
        func,
      }: chrome.scripting.ScriptInjection<[], void>) => {
        assert.ok(func);
        injectedInto.push(target.tabId);
        await runInNewContext(`(${func})()`, {
          navigator: {
            serviceWorker: {
              getRegistrations: async () =>
                groups.map((group) => ({
                  getNotifications: async () =>
                    group.map((timestamp) => ({
                      timestamp,
                      close: () => {
                        closed.push(timestamp);
                        group.splice(group.indexOf(timestamp), 1);
                      },
                    })),
                })),
            },
          },
        });
      },
    },
  });
  await import('../src/ui/calendar-notifications.js');
  const pressShortcut = async () => {
    assert.ok(onCommand);
    onCommand('dismiss-calendar-notification');
    await new Promise((resolve) => setImmediate(resolve));
  };

  await pressShortcut();
  assert.deepEqual(closed, [30]);
  await pressShortcut();
  assert.deepEqual(closed, [30, 20]);
  tabs.pop();
  await pressShortcut();
  assert.deepEqual(closed, [30, 20]);
  assert.deepEqual(injectedInto, [3, 3]);
});
