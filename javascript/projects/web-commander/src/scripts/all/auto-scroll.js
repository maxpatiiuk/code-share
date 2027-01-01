/**
 * Emulate Windows middle-click auto-scroll behavior on web pages.
 * This opens on right click on non-interactive element.
 * It also opens a menu with quick actions.
 */

'use strict';
(() => {
  const BYPASS = Symbol.for('maxpatiiuk.scroller.bypass');
  /** @type {Record<symbol, unknown>} */
  const flags = /** @type {Record<symbol, unknown>} */ (
    /** @type {unknown} */ (globalThis)
  );
  let isAutoScrolling = false;
  let startX = 0,
    startY = 0;
  let currentX = 0,
    currentY = 0;
  /** @type {number | null} */
  let scrollRaf = null;
  let allowNativeMenu = false;
  const scrollMultiplier = 0.1;
  const scrollExponent = 1.25;
  const scrollReferenceDistance = 100;
  const axisLockRatio = 3;
  const overlaySize = 100; // square overlay size in pixels
  /** @type {HTMLDialogElement | null} */
  let controlOverlay = null;
  /** @type {DOMRect | null} */
  let controlOverlayRect = null;
  /** @type {Element | null} */
  let scrollTarget = null;
  let needsRetarget = true;
  const retargetThresholdPx = 6;
  let lastRetargetX = 0;
  let lastRetargetY = 0;
  let lastFrameTime = 0;

  // Not using adoptedStylesheets due to https://bugzilla.mozilla.org/show_bug.cgi?id=1770592
  const style = document.createElement('style');
  style.innerText = `
  #scroll-control-overlay::backdrop,
  #scroll-control-overlay:popover-open::backdrop {
    all: revert !important;
    background: transparent !important;
  }`;

  /**
   * Create the square overlay with a 3x3 grid of buttons.
   * @param {MouseEvent} event
   */
  function createControlOverlay(event) {
    const { clientX: x, clientY: y } = event;
    controlOverlay = document.createElement('dialog');
    controlOverlay.id = 'scroll-control-overlay';
    controlOverlay.style.inset = 'auto';
    controlOverlay.style.position = 'fixed';
    controlOverlay.style.left = x - overlaySize / 2 + 'px';
    controlOverlay.style.top = y - overlaySize / 2 + 'px';
    controlOverlay.style.width = overlaySize + 'px';
    controlOverlay.style.height = overlaySize + 'px';
    controlOverlay.style.zIndex = '9999';
    controlOverlay.style.margin = '0';
    controlOverlay.style.padding = '0';
    controlOverlay.style.display = 'grid';
    controlOverlay.style.setProperty('opacity', '1', 'important');
    controlOverlay.style.setProperty('visibility', 'visible', 'important');
    controlOverlay.style.gridTemplateColumns = 'repeat(3, 1fr)';
    controlOverlay.style.gridTemplateRows = 'repeat(3, 1fr)';
    controlOverlay.style.boxSizing = 'border-box';
    controlOverlay.style.background = 'transparent';
    // Allow interactions on the overlay.
    controlOverlay.style.pointerEvents = 'auto';
    controlOverlay.style.outline = 'none';
    controlOverlay.style.border = 'none';

    if (!style.isConnected) {
      document.head.append(style);
    }

    const container = document.createElement('div');
    const shadowRoot = container.attachShadow({ mode: 'closed' });
    container.style.display = 'contents';
    controlOverlay.append(container);

    allowNativeMenu = false;

    // Define the button actions.
    /** @type {Record<string, (() => void) | undefined>} */
    const actions = {
      X: () =>
        // Can't use window.close() as Chrome sometimes doesn't
        // permit that method depending on how the tab was opened.
        document.dispatchEvent(
          new Event('@maxpatiiuk/web-commander:close-tab')
        ),
      ' ': undefined,
      O: () => {
        allowNativeMenu = true;
      }, //N: () => window.open(window.location.href, "_blank"),
      '<': () => window.history.back(),
      '  ': undefined /*C: () => {
        const selectedText = window.getSelection().toString();
        if (selectedText) {
          navigator.clipboard
            .writeText(selectedText)
            //.then(() => console.log('Copied to clipboard:', selectedText))
            .catch((err) => console.error("Error copying text: ", err));
        }
      },*/,
      '>': () => window.history.forward(),
      '^': () => location.reload(),
      //H: () => (window.location.href = "/"),
      /*V: () => {
        // If an input/textarea is focused, paste into it.
        if (
          document.activeElement &&
          (document.activeElement.tagName === "INPUT" ||
            document.activeElement.tagName === "TEXTAREA")
        ) {
          navigator.clipboard
            .readText()
            .then((text) => {
              let el = document.activeElement;
              if (typeof el.selectionStart === "number") {
                const start = el.selectionStart;
                const end = el.selectionEnd;
                const original = el.value;
                el.value =
                  original.substring(0, start) + text + original.substring(end);
                el.selectionStart = el.selectionEnd = start + text.length;
              } else {
                el.value += text;
              }
            })
            .catch((err) => alert("Paste failed: " + err));
        } else {
          //alert('No input element focused for paste.');
        }
      },*/
    };

    const navigationApi = /** @type {{ canGoBack?: boolean } | undefined} */ (
      /** @type {any} */ (globalThis).navigation
    );
    /** @type {Record<string, boolean>} */
    const disabledButtons = {
      '<': navigationApi?.canGoBack === false && window.history.length === 1,
    };

    Object.keys(actions).forEach((letter) => {
      const isEmpty = letter.trim().length === 0;
      const btn = document.createElement(isEmpty ? 'div' : 'button');
      const isDisabled = !isEmpty && disabledButtons[letter] === true;
      btn.style.width = '100%';
      btn.style.height = '100%';

      if (isEmpty) {
        btn.style.background = 'transparent';
      } else {
        const actionButton = /** @type {HTMLButtonElement} */ (btn);
        actionButton.style.background = '#0006';
        actionButton.textContent = letter;
        actionButton.style.fontSize = '14px';
        actionButton.style.boxSizing = 'border-box';
        actionButton.style.cursor = isDisabled ? 'not-allowed' : 'pointer';
        actionButton.style.border = '1px solid #fff';
        if (isDisabled) {
          actionButton.disabled = true;
          actionButton.style.background = '#0003';
          actionButton.style.color = '#bbb';
          actionButton.style.border = '1px solid #888';
        }
        // When a button is clicked (via left-click)...
        if (!isDisabled) {
          actionButton.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            actions[letter] && actions[letter]();
            endAutoScrollMode();
          });
          actionButton.addEventListener(
            'mouseup',
            /** @param {MouseEvent} e */
            function (e) {
              if (e.button !== 2) return;
              if (
                Math.abs(e.clientX - startX) >= 5 ||
                Math.abs(e.clientY - startY) >= 5
              ) {
                e.preventDefault();
                e.stopPropagation();
                actionButton.click();
              }
            },
            { once: true }
          );
        }
      }

      shadowRoot.append(btn);
    });
    controlOverlay.popover = 'manual';
    // A popover paints above a modal but remains inert outside its subtree.
    mountOverlay(controlOverlay, getOverlayHost(event));
    document.addEventListener('toggle', onDialogToggle, true);
  }

  /** @param {MouseEvent} [event] */
  function getOverlayHost(event) {
    for (const node of event?.composedPath() ?? []) {
      if (node instanceof HTMLDialogElement && node.matches(':modal')) return node;
    }
    const modals = document.querySelectorAll('dialog:modal');
    return modals[modals.length - 1] ?? document.body;
  }

  /** @param {HTMLDialogElement} overlay @param {Element} host */
  function mountOverlay(overlay, host) {
    host.append(overlay);
    overlay.showPopover();
    controlOverlayRect = overlay.getBoundingClientRect();
    needsRetarget = true;
  }

  /** @param {Event} event */
  function onDialogToggle({ target }) {
    if (
      controlOverlay &&
      target instanceof HTMLDialogElement &&
      target !== controlOverlay.parentElement &&
      target.matches(':modal')
    ) {
      mountOverlay(controlOverlay, target);
    }
  }

  function removeControlOverlay() {
    document.removeEventListener('toggle', onDialogToggle, true);
    if (controlOverlay) {
      controlOverlay.remove();
      controlOverlay = null;
    }
    controlOverlayRect = null;
  }

  // Ends auto-scroll mode: clears the interval, removes listeners, and removes the overlay.
  function endAutoScrollMode() {
    isAutoScrolling = false;
    if (scrollRaf) {
      cancelAnimationFrame(scrollRaf);
      scrollRaf = null;
    }
    lastFrameTime = 0;
    document.removeEventListener('mousemove', onMouseMove);
    removeControlOverlay();
    scrollTarget = null;
    needsRetarget = true;
  }

  // Returns true if the pointer is inside the overlay.
  function isPointerInsideOverlay() {
    if (!controlOverlayRect) return false;
    const rect = controlOverlayRect;
    return (
      currentX >= rect.left &&
      currentX <= rect.right &&
      currentY >= rect.top &&
      currentY <= rect.bottom
    );
  }

  /**
   * On middle-button down, either activate or toggle off auto-scroll.
   *
   * @param {MouseEvent} e
   */
  function onMouseDown(e) {
    // If already in auto-scroll mode and the click is not on the overlay, toggle off.
    if (isAutoScrolling) {
      if (
        controlOverlay &&
        e.target instanceof Element &&
        e.target.closest('#scroll-control-overlay')
      ) {
        // If clicking inside the overlay, let mouseup handle it.
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      endAutoScrollMode();
      return;
    }
    // Activate auto-scroll mode.
    e.preventDefault();
    e.stopPropagation();
    isAutoScrolling = true;
    startX = e.clientX;
    startY = e.clientY;
    currentX = e.clientX;
    currentY = e.clientY;
    scrollTarget = null;
    lastRetargetX = currentX;
    lastRetargetY = currentY;
    createControlOverlay(e);
    document.addEventListener('mousemove', onMouseMove, { passive: true });
    scrollRaf = requestAnimationFrame(stepScroll);
  }

  /**
   * @param {MouseEvent} event
   */
  function onMouseMove(event) {
    if (!isAutoScrolling) return;
    currentX = event.clientX;
    currentY = event.clientY;
    const dx = currentX - lastRetargetX;
    const dy = currentY - lastRetargetY;
    if (Math.hypot(dx, dy) >= retargetThresholdPx) {
      needsRetarget = true;
    }
  }

  /**
   * @param {Element} el
   * @param {number} dx
   * @param {number} dy
   */
  function isAtScrollEdge(el, dx, dy) {
    const atXEdge =
      dx === 0 ||
      (dx > 0 && el.scrollLeft + el.clientWidth >= el.scrollWidth) ||
      (dx < 0 && el.scrollLeft <= 0);
    const atYEdge =
      dy === 0 ||
      (dy > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight) ||
      (dy < 0 && el.scrollTop <= 0);
    return atXEdge && atYEdge;
  }

  function retargetScrollElement() {
    scrollTarget = findNearestScrollableElement(currentX, currentY);
    needsRetarget = false;
    lastRetargetX = currentX;
    lastRetargetY = currentY;
  }

  /**
   * @param {number} timestamp
   */
  function stepScroll(timestamp) {
    if (!isAutoScrolling) return;
    const host = controlOverlay?.parentElement;
    if (!controlOverlay || !host) {
      endAutoScrollMode();
      return;
    }
    if (!host.isConnected || (host instanceof HTMLDialogElement && !host.open)) {
      mountOverlay(controlOverlay, getOverlayHost());
    }
    if (!lastFrameTime) lastFrameTime = timestamp;
    const dt = Math.min(timestamp - lastFrameTime, 64);
    lastFrameTime = timestamp;

    if (!isPointerInsideOverlay()) {
      let dx = currentX - startX;
      let dy = currentY - startY;
      if (Math.abs(dy) >= Math.abs(dx) * axisLockRatio) {
        dx = 0;
      }

      if (needsRetarget || !scrollTarget) retargetScrollElement();

      let el = scrollTarget;
      let guard = 0;
      while (el && guard < 10 && isAtScrollEdge(el, dx, dy)) {
        el = el.parentElement;
        guard += 1;
      }

      if (el) {
        const factor =
          scrollMultiplier *
          Math.max(1, Math.hypot(dx, dy) / scrollReferenceDistance) **
            (scrollExponent - 1) *
          (dt / 16);
        const top = el.scrollTop + dy * factor;
        const left = dx === 0 ? undefined : el.scrollLeft + dx * factor;
        setScrollTop(el, top);
        if (left !== undefined) el.scrollLeft = left;
        scrollTarget = el;
      }
    }

    scrollRaf = requestAnimationFrame(stepScroll);
  }

  /**
   * @param {Element} el
   * @param {number} top
   */
  function setScrollTop(el, top) {
    const prev = flags[BYPASS];
    flags[BYPASS] = true;
    try {
      el.scrollTop = top;
    } finally {
      flags[BYPASS] = prev;
    }
  }

  /**
   * @param {MouseEvent} event
   */
  function customContextMenuHandler(event) {
    // Only act if the event wasn't already prevented and our flag is on.
    if (!event.defaultPrevented) {
      if (isAutoScrolling) {
        if (event.target instanceof Node && controlOverlay?.contains(event.target)) {
          event.preventDefault();
          event.stopPropagation();
          if (event.target instanceof HTMLElement) event.target.click();
        } else {
          event.preventDefault();
          event.stopPropagation();
          endAutoScrollMode();
        }
      } else if (allowNativeMenu) {
        allowNativeMenu = false;
        return;
      } else if (
        isInteractiveClick(event) ||
        window.getSelection()?.toString()
      ) {
        return;
      } else {
        event.preventDefault();
        onMouseDown(event);
      }
    }
  }
  /**
   * @param {MouseEvent} event
   */
  function isInteractiveClick(event) {
    const interactiveSelectors = [
      'a',
      'button',
      'input',
      'textarea',
      'select',
      '[role="button"]',
      // Removed tabindex=0 check as github's README md viewer (if side bar is
      // visible) uses tabindex0 on non interactive
      // div.data-selector="repos-split-pane-content" container
      '[contenteditable=plaintext-only]',
      '[contenteditable=true]',
    ].join(',');

    const targets = event.composedPath?.() ?? [event.target];
    return targets.some(
      (node) =>
        node instanceof Element &&
        (node.matches(interactiveSelectors) ||
          !!node.closest(interactiveSelectors))
    );
  }

  // Attach our handler in the bubbling phase so that defaultPrevented reflects other listeners.
  document.addEventListener('contextmenu', customContextMenuHandler);

  /**
   * @param {Element} el
   */
  function isScrollable(el) {
    const style = window.getComputedStyle(el);
    const overflowY = style.overflowY;
    const overflowX = style.overflowX;
    const canScrollY =
      (overflowY === 'auto' || overflowY === 'scroll') &&
      el.scrollHeight > el.clientHeight;
    const canScrollX =
      (overflowX === 'auto' || overflowX === 'scroll') &&
      el.scrollWidth > el.clientWidth;
    return canScrollY || canScrollX;
  }

  // Finds the nearest scrollable element under the given (x, y) mouse position.
  // If that element is at the edge, it attempts to locate a parent scrollable container.
  /** @param {number} x @param {number} y */
  function findNearestScrollableElement(
    x,
    y,
    el = document.elementFromPoint(x, y)
  ) {
    while (el) {
      if (isScrollable(el)) {
        return el;
      }
      el = el.parentElement;
    }
    // Fallback to the main scrolling element.
    return document.scrollingElement || document.body;
  }
})();
