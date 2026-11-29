/** @param {chrome.tabs.Tab} tab */
export function isVsCodeTab(tab) {
  const url = tab.pendingUrl ?? tab.url;
  if (!url) return false;
  const hostname = new URL(url).hostname;
  return hostname === 'vscode.localhost' || hostname === 'vscode.dev';
}
