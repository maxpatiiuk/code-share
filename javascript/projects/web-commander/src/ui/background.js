import './calendar-notifications.js';
import './tab-management.js';

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.action === 'close-tab' && sender.tab?.id !== undefined) {
    chrome.tabs.remove(sender.tab.id);
  }
});
