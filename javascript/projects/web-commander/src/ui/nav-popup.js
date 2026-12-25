'use strict';

/**
 * @import { RuleNode, Result } from './types.js';
 */

(() => {
  const urlPartColors = [
    'white',
    'red',
    'green',
    'blue',
    'yellow',
    'purple',
    'orange',
    'pink',
    'brown',
  ];

  const input = document.createElement('input');
  const preview = document.createElement('div');
  /** @type {Result[] | undefined} */
  let results = undefined;
  /** @type {RuleNode | undefined} */
  let rules = undefined;

  async function loadRules() {
    const rulesUrl = chrome.runtime.getURL('src/ui/rules.js');
    const module = await import(rulesUrl);
    if (!module?.rules) {
      throw new Error('Rules module did not export `rules`.');
    }
    return module.rules;
  }

  const styles = `
  :host {
    all: initial;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    font-size: 2rem;
    display: block;
  }
  .container {
    background: #1e1e1e;
    max-height: 600px;
    overflow: hidden;
    color: #e0e0e0;
    display: flex;
    flex-direction: column;
  }
  input {
    background: transparent;
    border: none;
    font-size: 2rem;
    outline: none;
    color: #fff;
    padding: 20px;
    width: 100%;
    box-sizing: border-box;
    flex-shrink: 0;
  }
  .preview {
    padding: 12px 20px;
    min-height: 0;
    overflow-y: auto;
    overflow-wrap: anywhere;
    background: #252526;
    border-top: 1px solid #333;
    color: #858585;
    display: flex;
    flex-direction: column;

    span.branch-key {
      display: inline-block;
      font-family: monospace;
      width: 1ch;
      text-align: center;
      border: 1px solid #555;
      border-radius: 0.25rem;
      padding: 0.125rem;
      margin-right: 1rem;
      background: #333;
      color: #fff;
    }
  }
  .preview:empty {
    display: none;
  }
`;

  function instantiate() {
    const shadowHost = document.createElement('web-commander-nav');
    const shadowRoot = shadowHost.attachShadow({ mode: 'open' });

    const styleEl = document.createElement('style');
    styleEl.textContent = styles;

    const container = document.createElement('div');
    container.className = 'container';

    input.type = 'text';
    input.autocomplete = 'off';
    preview.className = 'preview';

    container.appendChild(input);
    container.appendChild(preview);
    shadowRoot.appendChild(styleEl);
    shadowRoot.appendChild(container);
    document.body.appendChild(shadowHost);

    input.addEventListener('input', () => {
      results = reComputeResults(input.value);
      renderResults();
    });
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        window.close();
        return;
      }
      const url = results?.[0]?.url;
      if (event.key !== 'Enter' || !url) return;
      event.preventDefault();
      if (event.repeat) return;
      navigate(url, event).catch((error) => {
        console.error('Web Commander: navigation failed.', error);
        preview.textContent = 'Could not open this destination.';
      });
    });
    requestAnimationFrame(() => input.focus());
  }

  /** @param {string} url @param {KeyboardEvent} event */
  async function navigate(url, event) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id === undefined) {
      throw new Error('Navigator needs an active tab.');
    }
    const background = event.metaKey || event.ctrlKey;
    if (event.shiftKey || (!background && isEmptyNewTab(tab.id))) {
      await chrome.tabs.update(tab.id, { url });
    } else {
      await chrome.tabs.create({
        windowId: tab.windowId,
        url,
        active: !background,
      });
    }
    window.close();
  }

  /** @param {number} tabId */
  function isEmptyNewTab(tabId) {
    const newTabUrl = chrome.runtime.getURL('src/new-tab/index.html');
    return chrome.extension.getViews({ tabId, type: 'tab' }).some(
      (view) =>
        view.location.href === newTabUrl &&
        !view.document.querySelector('textarea')?.value
    );
  }

  /**
   * @param {string} inputValue
   * @returns {Result[] | undefined}
   */
  function reComputeResults(inputValue) {
    if (!rules || inputValue === '?') return undefined;
    if (inputValue.startsWith('?')) inputValue = inputValue.slice(1);

    let tree = rules;
    /** @type {Result[]} */
    const results = [];
    /** @type {RuleNode[]} */
    const path = [];

    for (let index = 0; index < inputValue.length; ++index) {
      const char = inputValue.charAt(index);
      /** @type {RuleNode | undefined} */
      const next =
        tree.children && Object.hasOwn(tree.children, char)
          ? tree.children[char]
          : undefined;
      if (!next) break;
      if (tree !== rules) path.push(tree);
      tree = next;
      if (index === inputValue.length - 1) {
        path.push(tree);
        /** @type {string[]} */
        let labelParts = [];
        let url = '';
        for (const part of path) {
          if (part.path.startsWith('https://')) {
            url = '';
            labelParts = [];
          }
          url += part.path;
          if (part.label === undefined) {
            labelParts.push(trimNoise(part.path));
          } else {
            const separator =
              labelParts.some((label) => label !== '') &&
              !labelParts.at(-1)?.endsWith('/')
                ? '/'
                : '';
            labelParts.push(separator + part.label);
          }
        }
        url += tree.leaf ?? '';
        if (tree.leaf && tree.label === undefined)
          labelParts.push(trimNoise(tree.leaf));
        results.push({
          labelParts,
          url,
          branches: tree.children,
        });
      }
    }

    return results.length === 0 ? undefined : results;
  }

  /**
   * @param {string} path
   * @param {boolean} [trimTrailingSlash]
   * @param {boolean} [trimLeadingSlash]
   */
  function trimNoise(
    path,
    trimTrailingSlash = false,
    trimLeadingSlash = false
  ) {
    if (path.startsWith('https://')) {
      path = path.substring('https://'.length);
      if (path.startsWith('www.')) path = path.substring('www.'.length);
    }
    if (trimLeadingSlash && path.startsWith('/')) path = path.substring(1);
    return trimTrailingSlash && path.endsWith('/') ? path.slice(0, -1) : path;
  }

  function renderResults() {
    preview.textContent = '';
    if (input.value === '?') {
      renderBranches(rules?.children, true);
      return;
    }
    if (results !== undefined)
      for (const result of results) {
        const resultContainer = document.createElement('div');
        const firstPartIndex = result.labelParts.findIndex(
          (part) => part !== ''
        );
        const lastPartIndex = result.labelParts.findLastIndex(
          (part) => part !== ''
        );
        for (const [index, part] of result.labelParts.entries()) {
          const span = document.createElement('span');
          span.textContent = trimNoise(
            part,
            index === lastPartIndex,
            index === firstPartIndex
          );
          const color = urlPartColors[index % urlPartColors.length];
          if (color !== undefined) span.style.color = color;
          resultContainer.append(span);
        }
        preview.append(resultContainer);
        renderBranches(result.branches);
      }
  }

  /**
   * @param {RuleNode['children']} branches
   * @param {boolean} [showPaths]
   */
  function renderBranches(branches, showPaths = false) {
    if (branches === undefined) return;
    Object.entries(branches).forEach(([key, node], index) => {
      const suggestionContainer = document.createElement('div');
      const keySpan = document.createElement('span');
      keySpan.textContent = key;
      keySpan.className = 'branch-key' + (index === 0 ? ' first' : '');
      const url = showPaths ? reComputeResults(key)?.[0]?.url : undefined;
      const labelText = node.label ?? url ?? (node.path || node.leaf || '');
      suggestionContainer.append(keySpan);
      suggestionContainer.append(
        document.createTextNode(trimNoise(labelText, true, true))
      );
      /** @type {HTMLElement} */ (preview).append(suggestionContainer);
    });
  }

  instantiate();
  loadRules()
    .then((loadedRules) => {
      rules = loadedRules;
      results = reComputeResults(input.value);
      renderResults();
    })
    .catch((error) => {
      console.error('Web Commander: failed to load rules.', error);
    });
})();
