import { createFocusController } from './focus-controller.js';

const controllerIds = chrome.runtime.getManifest().externally_connectable?.ids;
if (controllerIds?.length !== 1) {
  throw new Error('The focus helper must allow exactly one Web Commander ID');
}
const controllerId = controllerIds[0];
const focus = createFocusController('focusEmulationTabs', notifyController);
let pending = Promise.resolve();

chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
  if (sender.id !== controllerId) return;

  const result = pending.then(() => handleRequest(message));
  pending = result.then(
    () => undefined,
    () => undefined
  );
  result.then(
    (response) => sendResponse(response),
    (error) =>
      sendResponse({
        error: error instanceof Error ? error.message : String(error),
      })
  );
  return true;
});

focus.getTabs().then(notifyController).catch(reportError);

/** @param {{ action?: string, tabId?: number }} message */
async function handleRequest(message) {
  if (message?.action === 'status') {
    return { tabs: await focus.getTabs() };
  }
  if (
    message?.action === 'toggle' &&
    typeof message.tabId === 'number' &&
    Number.isInteger(message.tabId)
  ) {
    const tab = await chrome.tabs.get(message.tabId);
    return focus.toggle(tab);
  }
  if (message?.action === 'detach-all') {
    return { tabs: await focus.detachAll() };
  }
  throw new Error('Unsupported focus helper request');
}

function notifyController() {
  chrome.runtime
    .sendMessage(controllerId, { action: 'focus-state-changed' })
    .catch(reportError);
}

/** @param {unknown} error */
function reportError(error) {
  console.error('Web Commander focus helper:', error);
}
