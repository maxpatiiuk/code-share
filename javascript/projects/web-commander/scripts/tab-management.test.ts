import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

test('tab cycling commits only on interaction and VS Code tabs follow display/strip order', async () => {
  type Listeners = {
    activated: () => void;
    focused: () => void;
    startup: () => void;
    command: (name: string) => void;
    removed: (id: number) => void;
    message: (
      message: { action: string },
      sender: { tab: { id: number } }
    ) => void;
  };
  const listeners: Partial<Listeners> = {};
  const event = <K extends keyof Listeners>(name: K) => ({
    addListener: (listener: Listeners[K]) => {
      listeners[name] = listener;
    },
  });
  const listener = <K extends keyof Listeners>(name: K) => {
    const callback = listeners[name];
    assert.ok(callback);
    return callback;
  };
  type Tab = {
    id: number;
    windowId: number;
    active: boolean;
    url?: string;
    incognito?: boolean;
  };
  const windows: (Partial<Bounds> & {
    id: number;
    focused: boolean;
    tabs: Tab[];
  })[] = [
    {
      id: 1,
      focused: true,
      left: 1920,
      top: -143,
      width: 1728,
      height: 1117,
      tabs: [
        { id: 1, windowId: 1, active: true, url: 'chrome://extensions/' },
        {
          id: 2,
          windowId: 1,
          active: false,
          url: 'http://vscode.localhost:3000/a',
        },
        { id: 3, windowId: 1, active: false, url: 'https://vscode.dev/b' },
        {
          id: 4,
          windowId: 1,
          active: false,
          url: 'https://vscode.dev.example.com/',
        },
      ],
    },
    {
      id: 2,
      focused: false,
      left: 0,
      top: 0,
      width: 1920,
      height: 1080,
      tabs: [{ id: 5, windowId: 2, active: true, url: 'https://vscode.dev/c' }],
    },
  ];
  const [firstWindow, secondWindow] = windows;
  assert.ok(firstWindow && secondWindow);
  const displays = [
    {
      id: 'macbook',
      isPrimary: true,
      bounds: { left: 1920, top: -143, width: 1728, height: 1117 },
      workArea: { left: 1920, top: -111, width: 1728, height: 1085 },
    },
    {
      id: 'dell',
      isPrimary: false,
      bounds: { left: 0, top: 0, width: 1920, height: 1080 },
      workArea: { left: 0, top: 0, width: 1920, height: 1080 },
    },
  ];
  const [macbook, dell] = displays;
  assert.ok(macbook && dell);
  const tabs = () => windows.flatMap((window) => window.tabs);
  let stored: { tabHistory?: { recent: number[] } } = {};
  let local: { recentTabIds?: number[] } = {};
  let localWrites = 0;
  const browserApi = {
    commands: { onCommand: event('command') },
    tabs: {
      onActivated: event('activated'),
      onRemoved: event('removed'),
      query: async () => tabs(),
      update: async (id: number) => {
        const tab = tabs().find((candidate) => candidate.id === id);
        assert.ok(tab);
        const window = windows.find(
          (window) => window.id === tab.windowId
        );
        assert.ok(window);
        for (const candidate of window.tabs)
          candidate.active = candidate.id === id;
        listener('activated')();
        return tab;
      },
    },
    windows: {
      onFocusChanged: event('focused'),
      getAll: async () => windows,
      getLastFocused: async () => firstWindow,
      update: async (id: number) => {
        for (const window of windows) window.focused = window.id === id;
        listener('focused')();
      },
    },
    runtime: { onMessage: event('message'), onStartup: event('startup') },
    storage: {
      session: {
        get: async () => structuredClone(stored),
        set: async (value: typeof stored) => {
          stored = structuredClone(value);
        },
      },
      local: {
        get: async () => structuredClone(local),
        set: async (value: typeof local) => {
          local = structuredClone(value);
          localWrites++;
        },
        setAccessLevel: async () => {},
      },
    },
    system: { display: { getInfo: async () => structuredClone(displays) } },
  };
  Reflect.set(globalThis, 'chrome', browserApi);
  const loadWorker = (query = '') =>
    import(new URL(`../src/ui/tab-management.js${query}`, import.meta.url).href);
  await loadWorker();
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  const activeId = () => {
    const tab = windows
      .find((window) => window.focused)
      ?.tabs.find((tab) => tab.active);
    assert.ok(tab);
    return tab.id;
  };
  const message = async (action: string) => {
    listener('message')({ action }, { tab: { id: activeId() } });
    await flush();
  };
  const command = async (name: string) => {
    listener('command')(name);
    await flush();
  };
  const selectVsCode = (slot: number) => command(`select-vscode-tab-${slot}`);
  const visit = async (id: number) => {
    const tab = await browserApi.tabs.update(id);
    await browserApi.windows.update(tab.windowId);
    await flush();
  };
  await flush();
  await visit(2);
  await visit(3);
  const writesBeforeCycling = localWrites;
  await command('cycle-tabs-forward');
  assert.equal(activeId(), 3);
  await command('cycle-tabs-backward');
  assert.equal(activeId(), 2);
  await command('cycle-tabs-backward');
  assert.equal(activeId(), 1);
  await command('cycle-tabs-backward');
  assert.equal(activeId(), 1);
  firstWindow.focused = false;
  await command('cycle-tabs-forward');
  assert.equal(activeId(), 2);
  assert.equal(localWrites, writesBeforeCycling);
  await message('tab-interaction');
  assert.deepEqual(stored.tabHistory?.recent, [2, 3, 1]);
  await command('cycle-tabs-backward');
  assert.equal(activeId(), 3);
  await loadWorker('?restart');
  await flush();
  await command('cycle-tabs-backward');
  assert.equal(activeId(), 1);
  await command('cycle-tabs-forward');
  assert.equal(activeId(), 3);

  await selectVsCode(1);
  assert.equal(activeId(), 5);
  assert.deepEqual(stored.tabHistory?.recent, [5, 2, 3, 1]);
  macbook.id = 'changed-macbook-id';
  dell.id = 'changed-dell-id';
  dell.workArea.height -= 32;
  await selectVsCode(1);
  assert.equal(activeId(), 5);
  await selectVsCode(2);
  assert.equal(activeId(), 2);
  await selectVsCode(3);
  assert.equal(activeId(), 3);
  await selectVsCode(9);
  assert.equal(activeId(), 3);
  firstWindow.tabs = firstWindow.tabs.filter((tab) => tab.id !== 2);
  listener('removed')(2);
  await flush();
  assert.ok(local.recentTabIds);
  assert.ok(!local.recentTabIds.includes(2));
  await command('cycle-tabs-backward');
  assert.equal(activeId(), 5);
  displays.pop();
  secondWindow.left = 1920;
  secondWindow.top = -143;
  await selectVsCode(1);
  assert.equal(activeId(), 3);

  firstWindow.left = 2560;
  firstWindow.top = 0;
  secondWindow.left = 0;
  secondWindow.top = 0;
  secondWindow.width = 2560;
  secondWindow.height = 1440;
  const thirdWindow = {
    id: 3,
    focused: false,
    left: -2560,
    top: 0,
    width: 2560,
    height: 1440,
    tabs: [
      {
        id: 6,
        windowId: 3,
        active: true,
        url: 'https://vscode.dev/left-first',
      },
      {
        id: 7,
        windowId: 3,
        active: false,
        url: 'https://vscode.dev/left-second',
      },
    ],
  };
  windows.push(thirdWindow);
  displays.splice(
    0,
    displays.length,
    {
      id: 'work-right',
      isPrimary: true,
      bounds: { left: 0, top: 0, width: 2560, height: 1440 },
      workArea: { left: 0, top: 32, width: 2560, height: 1408 },
    },
    {
      id: 'work-macbook',
      isPrimary: false,
      bounds: { left: 2560, top: 0, width: 1728, height: 1117 },
      workArea: { left: 2560, top: 32, width: 1728, height: 1085 },
    },
    {
      id: 'work-left',
      isPrimary: false,
      bounds: { left: -2560, top: 0, width: 2560, height: 1440 },
      workArea: { left: -2560, top: 32, width: 2560, height: 1408 },
    }
  );
  for (const [index, tabId] of [6, 7, 5, 3].entries()) {
    await selectVsCode(index + 1);
    assert.equal(activeId(), tabId);
  }
  const [workRight, , workLeft] = displays;
  assert.ok(workRight && workLeft);
  workRight.bounds.left = -2560;
  workLeft.bounds.left = 0;
  secondWindow.left = -2560;
  thirdWindow.left = 0;
  await visit(1);
  await selectVsCode(1);
  assert.equal(activeId(), 5);

  windows.push({
    id: 4,
    focused: false,
    tabs: [{ id: 8, windowId: 4, active: true, incognito: true }],
  });
  const beforePrivateVisit = structuredClone(local);
  await visit(8);
  assert.equal(stored.tabHistory?.recent[0], 8);
  assert.deepEqual(local, beforePrivateVisit);
  await visit(5);

  stored = {};
  firstWindow.tabs = firstWindow.tabs.filter((tab) => tab.id !== 1);
  await loadWorker('?extension-reload');
  await flush();
  await command('cycle-tabs-backward');
  assert.equal(activeId(), 3);
  assert.ok(!local.recentTabIds.includes(1));

  stored = {};
  await loadWorker('?browser-restart');
  listener('startup')();
  await flush();
  await command('cycle-tabs-backward');
  assert.equal(activeId(), 3);
  assert.deepEqual(local, { recentTabIds: [3] });
  Reflect.deleteProperty(globalThis, 'chrome');
});

test('page actions report input once per visit without intercepting shortcuts', async () => {
  type PageEvent = { isTrusted: boolean; type?: string };
  type Listener = (event?: PageEvent) => void;
  const listeners: Record<string, Listener> = {};
  const messages: unknown[] = [];
  const target = (prefix: string) => ({
    addEventListener: (type: string, listener: Listener) => {
      listeners[`${prefix}:${type}`] = listener;
    },
  });
  const dispatch = (name: string, event?: PageEvent) => {
    const listener = listeners[name];
    assert.ok(listener);
    listener(event);
  };
  const document = { ...target('document'), visibilityState: 'visible' };
  const chrome: {
    runtime?: { id?: string; sendMessage(message: unknown): void };
  } = {
    runtime: {
      id: 'web-commander',
      sendMessage: (message) =>
        messages.push(JSON.parse(JSON.stringify(message))),
    },
  };
  class MouseEvent {}
  runInNewContext(
    await readFile(
      new URL('../src/ui/page-actions.js', import.meta.url),
      'utf8'
    ),
    {
      window: target('window'),
      document,
      MouseEvent,
      chrome,
    }
  );
  const key = (
    key: string,
    values: Partial<
      Pick<
        KeyboardEvent,
        'isTrusted' | 'code' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey'
      >
    > = {}
  ) => {
    const event = {
      key,
      isTrusted: true,
      prevented: false,
      stopped: false,
      preventDefault() {
        this.prevented = true;
      },
      stopImmediatePropagation() {
        this.stopped = true;
      },
      ...values,
    };
    dispatch('window:keydown', event);
    return event;
  };
  key('Alt');
  key('Shift');
  key('i', { isTrusted: false });
  assert.equal(messages.length, 0);
  const shortcut = key('i', {
    code: 'KeyI',
    ctrlKey: true,
    altKey: true,
    metaKey: true,
    shiftKey: false,
  });
  assert.equal(shortcut.prevented, false);
  assert.equal(shortcut.stopped, false);
  key('b');
  assert.deepEqual(messages, [{ action: 'tab-interaction' }]);
  dispatch('document:visibilitychange');
  const movement = Object.assign(new MouseEvent(), {
    type: 'pointermove',
    isTrusted: true,
    movementX: 0,
    movementY: 0,
  });
  dispatch('window:pointermove', movement);
  assert.equal(messages.length, 1);
  movement.movementX = 1;
  dispatch('window:pointermove', movement);
  assert.equal(messages.length, 2);
  dispatch('window:wheel', { type: 'wheel', isTrusted: true });
  assert.equal(messages.length, 2);

  const closeTab = () => dispatch('document:@maxpatiiuk/web-commander:close-tab');
  closeTab();
  assert.deepEqual(messages.at(-1), { action: 'close-tab' });

  const lastMessageCount = messages.length;
  for (const runtime of [
    undefined,
    {
      sendMessage() {
        throw new Error('Extension context invalidated.');
      },
    },
  ]) {
    chrome.runtime = runtime;
    dispatch('document:visibilitychange');
    key('i');
    dispatch('window:wheel', { type: 'wheel', isTrusted: true });
    closeTab();
    assert.equal(messages.length, lastMessageCount);
  }
});

type Bounds = { left: number; top: number; width: number; height: number };

test('rearranging and directional moves preserve groups, fullscreen placement, and private boundaries', async () => {
  type MockTab = {
    id: number;
    url: string;
    groupId: number;
    pinned: boolean;
    active: boolean;
    incognito: boolean;
    windowId: number;
  };
  type MockWindow = Bounds & {
    id: number;
    state: string;
    tabs: MockTab[];
    focused: boolean;
    incognito: boolean;
  };
  type MockDisplay = { id: string; bounds: Bounds; workArea: Bounds };
  type MoveOptions = { windowId: number; index: number };
  const displays = [0, 1000, 2000].map((left, index) => ({
    id: String(index),
    bounds: { left, top: 0, width: 1000, height: 800 },
    workArea: { left, top: 20, width: 1000, height: 780 },
  }));
  const [firstDisplay, secondDisplay, thirdDisplay] = displays;
  assert.ok(firstDisplay && secondDisplay && thirdDisplay);
  const windows: MockWindow[] = [];
  const updates: ({ id: number } & Partial<MockWindow>)[] = [];
  const groupsMoved: number[] = [];
  let receiveCommand: (command: string) => void = () => {};
  const makeTab = (id: number, code = false, groupId = -1): MockTab => ({
    id,
    url: code ? `https://vscode.dev/${id}` : `https://example.com/${id}`,
    groupId,
    pinned: false,
    active: false,
    incognito: false,
    windowId: 0,
  });
  const addWindow = (
    id: number,
    display: MockDisplay,
    tabs: MockTab[],
    incognito = false
  ) => {
    const window = {
      id,
      ...display.bounds,
      state: 'fullscreen',
      tabs,
      incognito,
      focused: windows.length === 0,
    };
    for (const [index, tab] of tabs.entries()) {
      tab.windowId = id;
      tab.active = index === 0;
      tab.incognito = incognito;
    }
    windows.push(window);
    return window;
  };
  const move = (ids: number | number[], options: MoveOptions) => {
    const destination = windows.find(
      (window) => window.id === options.windowId
    );
    assert.ok(destination, 'destination must still exist');
    const moved = (Array.isArray(ids) ? ids : [ids]).map((id) => {
      const source = windows.find((window) =>
        window.tabs.some((tab) => tab.id === id)
      );
      assert.ok(source, `tab ${id} must still exist`);
      const [tab] = source.tabs.splice(
        source.tabs.findIndex((tab) => tab.id === id),
        1
      );
      assert.ok(tab);
      tab.windowId = destination.id;
      return tab;
    });
    destination.tabs.splice(
      options.index < 0 ? destination.tabs.length : options.index,
      0,
      ...moved
    );
    for (let index = windows.length - 1; index >= 0; index -= 1) {
      if (windows[index]?.tabs.length === 0) windows.splice(index, 1);
    }
    return moved;
  };
  const noopEvent = { addListener() {} };
  const browserApi = {
    commands: {
      onCommand: {
        addListener(listener: typeof receiveCommand) {
          receiveCommand = listener;
        },
      },
    },
    tabs: {
      onActivated: noopEvent,
      onRemoved: noopEvent,
      query: async () => windows.flatMap((window) => window.tabs),
      update: async (id: number) => {
        const window = windows.find((candidate) =>
          candidate.tabs.some((tab) => tab.id === id)
        );
        assert.ok(window);
        for (const tab of window.tabs) tab.active = tab.id === id;
        return window.tabs.find((tab) => tab.id === id);
      },
      move: async (ids: number | number[], options: MoveOptions) => {
        for (const id of Array.isArray(ids) ? ids : [ids]) {
          const tab = windows
            .flatMap((window) => window.tabs)
            .find((candidate) => candidate.id === id);
          assert.ok(tab);
          if (tab.groupId !== -1) assert.equal(tab.windowId, options.windowId);
        }
        return move(ids, options);
      },
      ungroup: async (id: number) => {
        const tab = windows
          .flatMap((window) => window.tabs)
          .find((candidate) => candidate.id === id);
        assert.ok(tab);
        tab.groupId = -1;
      },
      remove: async (id: number) => {
        const window = windows.find((candidate) =>
          candidate.tabs.some((tab) => tab.id === id)
        );
        assert.ok(window);
        window.tabs.splice(
          window.tabs.findIndex((tab) => tab.id === id),
          1
        );
      },
    },
    tabGroups: {
      TAB_GROUP_ID_NONE: -1,
      move: async (groupId: number, options: MoveOptions) => {
        groupsMoved.push(groupId);
        return move(
          windows
            .flatMap((window) => window.tabs)
            .filter((tab) => tab.groupId === groupId)
            .map((tab) => tab.id),
          options
        );
      },
    },
    windows: {
      onFocusChanged: noopEvent,
      getAll: async () => windows,
      getLastFocused: async () => windows[0],
      update: async (id: number, options: Partial<MockWindow>) => {
        updates.push({ id, ...options });
        const window = windows.find((candidate) => candidate.id === id);
        assert.ok(window);
        assert.notEqual(
          options.state,
          'normal',
          'never exit fullscreen during automatic placement'
        );
        if (options.state === 'fullscreen') {
          assert.equal(
            window.focused,
            true,
            'focus a window before requesting native fullscreen'
          );
        }
        if (options.focused) {
          for (const candidate of windows) candidate.focused = false;
        }
        Object.assign(window, options);
      },
      create: async (
        options: Bounds & {
          tabId?: number;
          incognito?: boolean;
          focused?: boolean;
        }
      ) => {
        const window: MockWindow = {
          id: Math.max(...windows.map((candidate) => candidate.id)) + 1,
          left: options.left,
          top: options.top,
          width: options.width,
          height: options.height,
          state: 'normal',
          tabs: [],
          focused: options.focused ?? true,
          incognito: options.incognito ?? false,
        };
        windows.push(window);
        if (options.tabId !== undefined) {
          move(options.tabId, { windowId: window.id, index: -1 });
        } else {
          const placeholder = makeTab(
            Math.max(
              ...windows.flatMap((candidate) =>
                candidate.tabs.map((tab) => tab.id)
              )
            ) + 1
          );
          placeholder.windowId = window.id;
          placeholder.url = 'chrome://newtab/';
          window.tabs.push(placeholder);
        }
        return window;
      },
    },
    runtime: { onMessage: noopEvent, onStartup: noopEvent },
    storage: {
      session: { get: async () => ({}), set: async () => {} },
      local: {
        get: async () => ({}),
        set: async () => {},
        setAccessLevel: async () => {},
      },
    },
    system: { display: { getInfo: async () => displays } },
  };
  Reflect.set(globalThis, 'chrome', browserApi);
  const pinnedCode = { ...makeTab(13, true), pinned: true };
  const otherPinnedCode = { ...makeTab(14, true), pinned: true };
  addWindow(1, firstDisplay, [pinnedCode, makeTab(1, true), makeTab(2, true)]);
  addWindow(2, secondDisplay, [makeTab(3), makeTab(4, true), makeTab(5, true)]);
  addWindow(3, thirdDisplay, [
    otherPinnedCode,
    makeTab(6),
    makeTab(7),
    makeTab(8, true),
    makeTab(9, true),
  ]);
  addWindow(4, thirdDisplay, [
    makeTab(10, true, 8),
    makeTab(11, false, 8),
    makeTab(12, true),
  ]);
  const moduleUrl = new URL(
    '../src/ui/tab-management.js?rearrange',
    import.meta.url
  );
  const { rearrangeTabs } = await import(moduleUrl.href);
  await rearrangeTabs(structuredClone(windows), displays);
  const browser = windows.find((window) =>
    window.tabs.some((tab) => tab.id === 3)
  );
  assert.ok(browser);
  assert.deepEqual(
    browser.tabs.map((tab) => tab.id),
    [13, 3, 6, 7, 10, 11]
  );
  assert.equal(browser.left, 0);
  assert.deepEqual(groupsMoved, [8]);
  assert.deepEqual(
    browser.tabs.filter((tab) => tab.groupId === 8).map((tab) => tab.id),
    [10, 11]
  );
  const codeWindows = windows.filter((window) => window !== browser);
  assert.deepEqual(
    codeWindows
      .map((window) => window.tabs.filter((tab) => !tab.pinned).length)
      .sort(),
    [3, 4]
  );
  assert.deepEqual(
    codeWindows.map((window) => window.left).sort(),
    [1000, 2000]
  );
  assert.ok(windows.every((window) => window.state === 'fullscreen'));
  assert.equal(windows.length, 3);
  assert.equal(windows.flatMap((window) => window.tabs).length, 14);
  assert.equal(pinnedCode.windowId, 1);
  assert.equal(pinnedCode.pinned, true);
  assert.equal(otherPinnedCode.windowId, 3);
  assert.equal(otherPinnedCode.pinned, true);
  assert.equal(
    updates.length,
    0,
    'existing fullscreen windows must not be transitioned or repositioned'
  );

  windows.splice(0);
  addWindow(1, firstDisplay, [makeTab(1), makeTab(2, true), makeTab(3, true)]);
  addWindow(2, firstDisplay, [makeTab(4), makeTab(5, true)]);
  addWindow(3, firstDisplay, [makeTab(6, true), makeTab(7, true)]);
  await rearrangeTabs(structuredClone(windows), displays.slice(0, 1));
  assert.deepEqual(
    windows.find((window) => window.id === 1)?.tabs.map((tab) => tab.id),
    [1, 4]
  );
  assert.deepEqual(
    windows
      .filter((window) => window.id !== 1)
      .map((window) => window.tabs.length)
      .sort(),
    [2, 3]
  );

  windows.splice(0);
  addWindow(1, firstDisplay, [makeTab(1), makeTab(2, true), makeTab(3, true)]);
  await rearrangeTabs(structuredClone(windows), displays);
  assert.equal(windows.length, 3);
  assert.deepEqual(
    windows.map((window) => window.left).sort(),
    [0, 1000, 2000]
  );
  assert.ok(windows.every((window) => window.tabs.length === 1));

  windows.splice(0);
  const normalWindow = addWindow(1, firstDisplay, [makeTab(1, true), makeTab(2)]);
  const privateWindow = addWindow(
    2,
    secondDisplay,
    [makeTab(3), makeTab(4, true)],
    true
  );
  const privateSnapshot = structuredClone(privateWindow);
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  await flush();
  normalWindow.focused = false;
  receiveCommand('rearrange-tabs');
  await flush();
  assert.deepEqual(privateWindow, privateSnapshot);
  const foreground = windows.find((window) => window.focused);
  assert.ok(foreground);
  assert.equal(foreground.tabs.find((tab) => tab.active)?.id, 1);
  assert.equal(foreground.left, secondDisplay.bounds.left);
  assert.equal(
    windows.find((window) => window.tabs.some((tab) => tab.id === 2))?.left,
    0
  );

  await browserApi.tabs.update(4);
  await browserApi.windows.update(privateWindow.id, { focused: true });
  const normalWindows = structuredClone(
    windows.filter((window) => !window.incognito)
  );
  receiveCommand('rearrange-tabs');
  await flush();
  assert.deepEqual(
    windows.filter((window) => !window.incognito),
    normalWindows
  );
  const privateCode = windows.find((window) =>
    window.tabs.some((tab) => tab.id === 4)
  );
  assert.ok(privateCode);
  assert.equal(privateCode.incognito, true);
  assert.equal(privateCode.focused, true);
  assert.equal(privateCode.left, secondDisplay.bounds.left);

  windows.splice(0);
  const current = makeTab(1);
  const source = addWindow(1, firstDisplay, [
    current,
    makeTab(2, false, 8),
    makeTab(3, false, 8),
    makeTab(4),
  ]);
  const moveTab = async (command: string) => {
    receiveCommand(command);
    await flush();
  };
  await moveTab('move-tab-right');
  assert.deepEqual(
    source.tabs.map((tab) => tab.id),
    [2, 3, 1, 4]
  );
  await moveTab('move-tab-left');
  assert.deepEqual(
    source.tabs.map((tab) => tab.id),
    [1, 2, 3, 4]
  );
  assert.equal(current.groupId, -1);
  const destination = addWindow(2, secondDisplay, [makeTab(5)]);
  await moveTab('move-tab-window-right');
  assert.deepEqual(
    destination.tabs.map((tab) => tab.id),
    [5, 1]
  );
  assert.equal(destination.focused, true);
  await moveTab('move-tab-window-left');
  assert.equal(current.windowId, source.id);
  assert.equal(source.focused, true);

  windows.splice(windows.indexOf(destination), 1);
  await moveTab('move-tab-window-down');
  const created = windows.find((window) => window.id === current.windowId);
  assert.ok(created);
  assert.equal(created.left, secondDisplay.bounds.left);
  assert.equal(created.state, 'fullscreen');
  assert.equal(created.focused, true);
  await moveTab('move-tab-window-right');
  assert.equal(
    windows.find((window) => window.id === current.windowId)?.left,
    thirdDisplay.bounds.left
  );
  assert.ok(
    !windows.includes(created),
    'moving the last tab closes its old window'
  );
  await moveTab('move-tab-window-up');
  assert.equal(current.windowId, source.id);

  displays.splice(2, 1);
  secondDisplay.bounds = { left: 0, top: 800, width: 1000, height: 800 };
  secondDisplay.workArea = { left: 0, top: 820, width: 1000, height: 780 };
  windows.splice(0);
  current.groupId = 8;
  const groupedNeighbor = makeTab(2, false, 8);
  const verticalSource = addWindow(1, firstDisplay, [current, groupedNeighbor]);
  await moveTab('move-tab-right-alternate');
  assert.deepEqual(
    verticalSource.tabs.map((tab) => tab.id),
    [2, 1]
  );
  await moveTab('move-tab-right');
  assert.deepEqual(
    verticalSource.tabs.map((tab) => tab.id),
    [2, 1]
  );
  await moveTab('move-tab-left-alternate');
  assert.deepEqual(
    verticalSource.tabs.map((tab) => tab.id),
    [1, 2]
  );
  await moveTab('move-tab-window-right');
  const below = windows.find((window) => window.id === current.windowId);
  assert.ok(below);
  assert.equal(below.top, secondDisplay.workArea.top);
  assert.equal(below.state, 'fullscreen');
  assert.equal(current.groupId, -1);
  assert.equal(groupedNeighbor.groupId, 8);
  await moveTab('move-tab-window-left');
  assert.equal(current.windowId, verticalSource.id);

  windows.splice(0);
  current.pinned = true;
  const pinnedSource = addWindow(1, firstDisplay, [current, makeTab(2)]);
  await moveTab('move-tab-right');
  assert.deepEqual(
    pinnedSource.tabs.map((tab) => tab.id),
    [1, 2]
  );
  const privateTarget = addWindow(2, secondDisplay, [makeTab(3)], true);
  const untouchedPrivate = structuredClone(privateTarget);
  await moveTab('move-tab-window-down');
  assert.deepEqual(privateTarget, untouchedPrivate);
  assert.notEqual(current.windowId, privateTarget.id);
  assert.equal(
    windows.find((window) => window.id === current.windowId)?.incognito,
    false
  );
  assert.equal(current.pinned, true);

  windows.splice(0);
  displays.splice(1);
  addWindow(1, firstDisplay, [current]);
  for (const direction of ['left', 'down', 'up', 'right'])
    await moveTab(`move-tab-window-${direction}`);
  assert.equal(windows.length, 1);
  assert.equal(current.windowId, 1);
  Reflect.deleteProperty(globalThis, 'chrome');
});
