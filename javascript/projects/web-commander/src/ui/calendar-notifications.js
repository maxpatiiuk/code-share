let pending = Promise.resolve();

chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== 'dismiss-calendar-notification') return;
  pending = pending
    .then(() => dismissCalendarNotification(tab?.incognito ?? false))
    .catch((error) => {
      console.error(
        'Web Commander: could not dismiss Calendar notification.',
        error
      );
    });
});

/** @param {boolean} incognito */
async function dismissCalendarNotification(incognito) {
  const tabs = await chrome.tabs.query({ url: 'https://calendar.google.com/*' });
  const tab = tabs.find(
    (tab) => tab.incognito === incognito && !tab.discarded && tab.id !== undefined
  );
  if (tab?.id === undefined) return;
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    world: 'MAIN',
    func: closeLatestNotification,
  });
}

async function closeLatestNotification() {
  const registrations = await navigator.serviceWorker.getRegistrations();
  const groups = await Promise.all(
    registrations.map((registration) => registration.getNotifications())
  );
  /** @type {Notification | undefined} */
  let latest;
  let latestTimestamp = -Infinity;
  for (const notification of groups.flat()) {
    if (
      !('timestamp' in notification) ||
      typeof notification.timestamp !== 'number'
    ) {
      throw new Error('Calendar notification has no timestamp.');
    }
    if (notification.timestamp > latestTimestamp) {
      latest = notification;
      latestTimestamp = notification.timestamp;
    }
  }
  latest?.close();
}
