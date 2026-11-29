import { createFocusController } from './focus-helper/focus-controller.js';

const helperIdKey = 'focusEmulationHelperId';
const directTabsKey = 'focusEmulationDirectTabs';
const helperTabsKey = 'focusEmulationHelperTabs';
const retiringHelperKey = 'focusEmulationRetiringHelperId';
const direct = createFocusController(directTabsKey, () => enqueue(updateMirror));
let pending = Promise.resolve();

chrome.commands.onCommand.addListener((command) => {
  if (command === 'toggle-vscode-focus') enqueue(toggleFocus);
});

chrome.runtime.onMessageExternal.addListener((message, sender) => {
  if (message?.action === 'focus-state-changed') {
    enqueue(async () => {
      const helperId = await configuredHelperId();
      if (helperId && sender.id === helperId) await refreshHelper(helperId);
    });
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[helperIdKey]) {
    const { oldValue, newValue } = changes[helperIdKey];
    enqueue(async () => {
      await finishRetiringHelper();
      const oldId = validateHelperId(oldValue);
      if (oldId && oldId !== newValue) {
        await retireHelper(oldId);
      }
      const helperId = await configuredHelperId();
      if (helperId) await refreshHelper(helperId);
    });
  }
});

enqueue(async () => {
  await finishRetiringHelper();
  const helperId = await configuredHelperId();
  if (helperId) await refreshHelper(helperId);
  await updateMirror();
});

async function toggleFocus() {
  await finishRetiringHelper();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) throw new Error('No active tab');

  const helperId = await configuredHelperId();
  if (!helperId || (await direct.getTabs()).includes(tab.id)) {
    await direct.toggle(tab);
    await updateMirror();
    return;
  }

  const { tabs } = await requestHelper(helperId, {
    action: 'toggle',
    tabId: tab.id,
  });
  await saveHelperTabs(tabs);
}

async function finishRetiringHelper() {
  const stored = await chrome.storage.session.get(retiringHelperKey);
  const helperId = validateHelperId(stored[retiringHelperKey]);
  if (helperId) await retireHelper(helperId);
}

/** @param {string} helperId */
async function retireHelper(helperId) {
  await chrome.storage.session.set({ [retiringHelperKey]: helperId });
  const { tabs } = await requestHelper(helperId, { action: 'detach-all' });
  await saveHelperTabs(tabs);
  await chrome.storage.session.remove(retiringHelperKey);
}

/** @param {string} helperId */
async function refreshHelper(helperId) {
  const { tabs } = await requestHelper(helperId, { action: 'status' });
  await saveHelperTabs(tabs);
}

/** @param {number[]} tabs */
async function saveHelperTabs(tabs) {
  await chrome.storage.session.set({ [helperTabsKey]: tabs });
  await updateMirror();
}

async function updateMirror() {
  /** @type {{ focusEmulationDirectTabs?: number[], focusEmulationHelperTabs?: number[] }} */
  const stored = await chrome.storage.session.get([
    directTabsKey,
    helperTabsKey,
  ]);
  await chrome.storage.session.set({
    focusEmulationTabs: [
      ...new Set([
        ...(stored[directTabsKey] ?? []),
        ...(stored[helperTabsKey] ?? []),
      ]),
    ],
  });
}

async function configuredHelperId() {
  const stored = await chrome.storage.local.get(helperIdKey);
  return validateHelperId(stored[helperIdKey]);
}

/** @param {unknown} value */
function validateHelperId(value) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^[a-p]{32}$/.test(value)) {
    throw new Error('Invalid focusEmulationHelperId in extension storage');
  }
  return value;
}

/**
 * @param {string} helperId
 * @param {{ action: string, tabId?: number }} request
 * @returns {Promise<{ tabs: number[] }>}
 */
async function requestHelper(helperId, request) {
  /** @type {{ tabs?: number[], error?: string } | undefined} */
  const response = await chrome.runtime.sendMessage(helperId, request);
  if (response?.error) throw new Error(`Focus helper: ${response.error}`);
  if (
    !Array.isArray(response?.tabs) ||
    response.tabs.some((id) => !Number.isInteger(id))
  ) {
    throw new Error('Invalid focus helper response');
  }
  return { tabs: response.tabs };
}

/** @param {() => Promise<void>} operation */
function enqueue(operation) {
  pending = pending.then(operation).catch((error) => {
    console.error('Web Commander: focus emulation failed', error);
  });
}
