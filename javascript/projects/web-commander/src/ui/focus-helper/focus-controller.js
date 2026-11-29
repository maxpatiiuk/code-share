import { isVsCodeTab } from '../vscode-tabs.js';

/**
 * @param {string} storageKey
 * @param {() => void} onChange
 */
export function createFocusController(storageKey, onChange) {
  let pending = Promise.resolve();

  chrome.debugger.onDetach.addListener(({ tabId }) => {
    if (tabId !== undefined) {
      enqueue(() => forgetTab(tabId)).catch(reportError);
    }
  });

  chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
    if ((change.url || change.status) && !isVsCodeTab(tab)) {
      enqueue(async () => {
        if ((await attachedTabs()).includes(tabId)) await detach(tabId);
      }).catch((error) => {
        console.error(
          'Web Commander: could not detach after navigation. Close the tab or return to VS Code and toggle focus emulation off.',
          error
        );
      });
    }
  });

  return {
    /** @param {chrome.tabs.Tab} tab */
    toggle: (tab) => enqueue(() => toggle(tab)),
    getTabs: () => enqueue(attachedTabs),
    detachAll: () =>
      enqueue(async () => {
        for (const tabId of await attachedTabs()) await detach(tabId);
        return attachedTabs();
      }),
  };

  /** @param {chrome.tabs.Tab} tab */
  async function toggle(tab) {
    if (tab.id === undefined) throw new Error('No active tab');
    const tabId = tab.id;
    const attached = await attachedTabs();
    if (attached.includes(tabId)) {
      await detach(tabId);
      return { enabled: false, tabs: await attachedTabs() };
    }
    if (!isVsCodeTab(tab)) {
      throw new Error('Focus emulation is only available for VS Code tabs');
    }

    const target = { tabId };
    await chrome.debugger.attach(target, '1.3');
    try {
      await chrome.debugger.sendCommand(
        target,
        'Emulation.setFocusEmulationEnabled',
        { enabled: true }
      );
      await saveTabs([...attached, tabId]);
    } catch (error) {
      await chrome.debugger.detach(target).catch(reportError);
      throw error;
    }
    console.info('Web Commander: focus emulation enabled', tabId);
    return { enabled: true, tabs: await attachedTabs() };
  }

  /** @param {number} tabId */
  async function detach(tabId) {
    await chrome.debugger.detach({ tabId });
    await forgetTab(tabId);
    console.info('Web Commander: focus emulation disabled', tabId);
  }

  /** @param {number} tabId */
  async function forgetTab(tabId) {
    const attached = await attachedTabs();
    if (attached.includes(tabId)) {
      await saveTabs(attached.filter((id) => id !== tabId));
    }
  }

  /** @param {number[]} tabs */
  async function saveTabs(tabs) {
    await chrome.storage.session.set({ [storageKey]: tabs });
    onChange();
  }

  /** @returns {Promise<number[]>} */
  async function attachedTabs() {
    /** @type {Record<string, number[] | undefined>} */
    const stored = await chrome.storage.session.get(storageKey);
    return stored[storageKey] ?? [];
  }

  /**
   * @template T
   * @param {() => Promise<T>} operation
   * @returns {Promise<T>}
   */
  function enqueue(operation) {
    const result = pending.then(operation);
    pending = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }
}

/** @param {unknown} error */
function reportError(error) {
  console.error('Web Commander: focus emulation failed', error);
}
