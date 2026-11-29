# Web Commander

An uber extension for bookmarks, styling the web, tab management, and quick note
taking.

[A blog post about it](https://max.patii.uk/articles/google-chrome-is-my-window-manager/).

## Installation

1. Clone this repository
2. Create `src/ui/rules.js` to define fast navigation rules for your common
   destinations (see [Navigator](#navigator)).
3. [Load unpacked](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world)
   extension in Chrome from this directory.

## Navigator

Navigate to a precise URL with just a few keystrokes using rules you define:

For example, typing `gecia` navigates to "**G**ithub.com / **E**sri /
**C**alcite-design-system / **I**ssues / **A**uthored by me".

![](./docs/github-commander.avif)

And `mmnc` goes to "np**m**js.com / @arcgis/**m**ap-components / **n**ext
version / code".

![](./docs/npm-commander.avif)

### Usage

- **Command+D** (Mac) or **Alt+K** (Windows/Linux) - Toggle command palette
- Type keys to navigate the rule tree
- **?** - List defined rules
- **Enter** - Open in new tab
- **Shift+Enter** - Navigate in current tab
- **Cmd/Ctrl+Enter** - Open in new background tab
- **Escape** - Close palette

### Configuration

Create `src/ui/rules.js` (not checked into git):

```js
/**
 * @import { RuleNode } from './types';
 */

// Example: GitHub navigation with reusable repo structure
/** @type {RuleNode['children']} */
const repoChildren = {
  i: { path: '/issues' },
  p: { path: '/pulls' },
  a: { path: '/actions' },
  w: { path: '/wiki' },
};

/** @type {RuleNode} */
export const rules = {
  path: '',
  children: {
    g: {
      path: 'https://github.com/',
      children: {
        t: {
          path: 'microsoft/TypeScript',
          label: 'TypeScript',
          children: repoChildren,
        },
        v: { path: 'vitejs/vite', children: repoChildren },
        r: { path: 'facebook/react', children: repoChildren },
        n: { path: 'nodejs/node', children: repoChildren },
        d: { path: 'denoland/deno', children: repoChildren },
      },
    },
    // Add more domains...
  },
};
```

Type `gt` → opens github.com/microsoft/TypeScript  
Type `gti` → opens github.com/microsoft/TypeScript/issues  
Type `gvp` → opens github.com/vitejs/vite/pulls

Build deeper trees for complex navigation patterns.

## Web refinements

The extension injects custom styles and JavaScript to refine behavior of sites I
use frequently. Examples:

- Add [right-click "do anything" menu](./src/scripts/all/auto-scroll.js)

  ![](./docs/auto-scroll-menu.avif)

- Fix Readability.js or Chrome Auto Dark Mode compatibility issues.
- Disable conversation auto-scroll in
  [Claude](./src/scripts/claude.ai/no-auto-scroll.js) and
  [Gemini](./src/scripts/gemini.google.com/no-auto-scroll.js).
- Reduce noise. For example, simplify Outlook calendar menu

  ![](./docs/simplify-outlook.avif)

This serves as a minimalistic clone of tampermonkey. Notable features:

- All scripts are stored on the file system, in a Git-versioned folder - very
  easy to sync between machines
- No UI - scripts are edited in an IDE (benefit from TypeScript, Prettier,
  ESLint, Vim shortcuts)
- No sandboxing overhead - only run the scripts I trust
- Low overhead. Event-driven background worker

## Tab shortcuts

Web Commander provides additional keyboard shortcuts for fast navigation and
management of browser tabs:

- **Option+Z/X/C/V/B/N/M/,/.** selects VS Code tab 1 through 9 across windows.
  See
  [VS Code in the browser](https://github.com/maxpatiiuk/dotfiles/blob/main/vscode/README.md)
- **Option+I** cycles backward through recently viewed tabs.
- **Option+Shift+I** cycles forward through the same sequence.
- **Ctrl+Option+Command+I** consolidates ordinary tabs and whole tab groups on
  the first display. Ungrouped VS Code tabs are balanced across remaining
  screens.
- **Ctrl+Option+N/M** moves the current tab left; **Ctrl+Option+,/.** moves it
  right. Ungrouped tabs jump over adjacent tab groups. Grouped tabs stay within
  their group, and pinned tabs stay within the pinned section.
- In addition, hold **Command** to move the current tab between windows: **N**
  left, **M** down, **,** up, **.** right. If there is no window in that
  direction, an available display gets a new fullscreen window. Fallbacks are
  down/right and up/left in both directions.

Set `displayOrder` in [src/ui/tab-management.js](src/ui/tab-management.js) to an
ordered array of monitors. Monitor IDs are not stable so matching is based on
screen sizes. Run `await chrome.system.display.getInfo()` in the extension
service worker console to get the work area sizes.

## VS Code background focus emulation

An experimental, manual per-tab workaround for background chat stalls in `vscode.localhost` and `vscode.dev`. It uses Chrome's debugger API to emulate a focused page, rather than just preventing Memory Saver from discarding the tab. It does not repair an already-disconnected Copilot client or prevent computer sleep, and its effectiveness against chat stalls still needs live verification.

- Reload the unpacked extension after updating and accept the new debugger permission.
- In `chrome://extensions/shortcuts`, assign a shortcut to **Toggle VS Code background focus emulation**.
- Press it in a VS Code tab to enable emulation; press it again to detach. It is off by default for every tab.
- In direct mode, Chrome displays its debugging banner while attached. Dismissing it, closing the tab, navigating to an ordinary non-VS-Code page, or canceling debugging ends the attachment. Web Commander does not automatically reattach. Normal reloads retain emulation while the debugger remains attached.
- DevTools can overwrite focus emulation without detaching the helper, for example when it opens with its own **Emulate a focused page** setting disabled or closes with that setting enabled. The tracked tab list alone does not prove that the page still has emulated focus. If the tab is still listed, toggle emulation off and on again; if Chrome detached it, toggle it on once.
- Chrome may refuse to detach after navigation to a restricted page such as `chrome://` or another extension's page. If the service worker logs a detach error, close the tab or return it to VS Code and toggle emulation off. Its ID remains in the tracked list until the attachment ends.
- Debugger access is powerful. This feature only sends the focus-emulation command, but may conflict with browser automation extensions. An active debugger session keeps its extension service worker alive; emulated focus can change notifications and other focus-dependent behavior, and increase background resource usage.
- Errors (including debugger conflicts) are logged in Web Commander's service worker console, available from `chrome://extensions`.

To test, enable it on a connected tab, run a task, switch away for longer than the usual stall interval, and check actual task output rather than only chat animation. Compare with emulation disabled. Chrome's “Always keep these sites active” setting alone does not guarantee unthrottled timers or animation frames.

### Optional macOS policy-installed helper

Chrome suppresses the debugging banner for a force-installed extension. This optional helper owns the debugger attachment while Web Commander remains unpacked. It accepts only the packaged Web Commander extension ID and only focus operations on `vscode.localhost` and `vscode.dev`. It requires managed Chrome to allow a locally hosted, force-installed extension; installation and banner suppression have not been verified on every managed setup.

1. Find Web Commander's ID in `chrome://extensions` and run `node scripts/package-focus-helper.js <extension-id>` from this directory. The script creates a signing key, signed CRX, local update manifest, and separate macOS profile under `~/Library/Application Support/Web Commander/Focus Helper`. It does **not** install the profile. Keep the private key local and private.
2. Before installing, check `chrome://policy` for an existing `ExtensionSettings` policy. A separate profile defining the same policy may conflict with it. Review your organization's rules and the generated profile; it force-installs the helper, automatically grants its debugger permission, and prevents disabling it until the policy is removed.
3. If you choose to install the profile, reload policies in `chrome://policy` and verify the helper appears in `chrome://extensions` as installed by policy. Local `file://` updates may be rejected by some managed environments.
4. In Web Commander's service worker console, run the `chrome.storage.local.set(...)` command printed by the packaging script. Until then, the existing direct mode remains active. Turn off existing direct attachments first, or toggle them off and on afterward; otherwise their banner remains. A configured but unreachable helper reports an error instead of silently falling back to the banner.
5. Toggle focus emulation using the same shortcut. `await chrome.storage.session.get('focusEmulationTabs')` in Web Commander's console reports the last synchronized list of enabled tab IDs; check its console for errors if the helper cannot be reached.

To check actual focus, run this in Web Commander's service worker console while the VS Code tabs are in the background. Each tracked tab should report `focused: true` and `visibility: 'visible'`.

```js
await (async () => {
  const { focusEmulationTabs = [] } = await chrome.storage.session.get('focusEmulationTabs');
  return Promise.all(focusEmulationTabs.map(async tabId => {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => ({ focused: document.hasFocus(), visibility: document.visibilityState }),
    });
    return { tabId, ...result };
  }));
})();
```

To return to direct mode, run `await chrome.storage.local.remove('focusEmulationHelperId')` **before** removing the profile. This detaches the helper's tabs; failures are logged and retried before direct mode starts. Removing the profile disables the force-installed helper. If helper code changes or Web Commander's unpacked ID changes (for example, when its directory moves), increase the helper manifest version and rerun the packaging command with the current ID; Chrome can then fetch the new package using the existing local update URL.

## New Tab

Functional yet minimalistic New Tab page:

- Shows time remaining till I am 100 years old
- On double-click opens text editor for quick notes

### Special features

Double click anywhere on the page to bring up a simpler text editor for super
quick notes

Then open Chrome DevTools to use for quick snippets:

- change the value of the editor by typing `v = 'some value'` in the Chrome
  DevTools' console. read `v` to get the current value.
- `j = {"a": 1}` - pretty-print a JSON or parse JSON
- `jm` - minified JSON
- `vl` - content, split by new lines
- `vlu` - also unique
- `vls` - also sorted
- `vlsu` and `vlus` - also sorted and unique
