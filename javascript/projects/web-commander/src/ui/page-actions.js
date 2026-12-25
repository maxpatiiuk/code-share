'use strict';

let interactionReported = false;

window.addEventListener(
  'keydown',
  (event) => {
    if (
      event.isTrusted &&
      !['Alt', 'Shift', 'Control', 'Meta'].includes(event.key)
    ) {
      reportInteraction();
    }
  },
  { capture: true, passive: true }
);

for (const type of [
  'pointerdown',
  'pointerup',
  'pointermove',
  'wheel',
  'contextmenu',
]) {
  window.addEventListener(
    type,
    (event) => {
      if (!event.isTrusted) return;
      if (
        event instanceof MouseEvent &&
        event.type === 'pointermove' &&
        event.movementX === 0 &&
        event.movementY === 0
      )
        return;
      reportInteraction();
    },
    { capture: true, passive: true }
  );
}

document.addEventListener('visibilitychange', resetInteraction);
window.addEventListener('focus', resetInteraction);

function resetInteraction() {
  interactionReported = false;
}

function reportInteraction() {
  if (interactionReported || document.visibilityState !== 'visible') return;
  const runtime = getRuntime();
  if (!runtime) return;
  interactionReported = true;
  runtime.sendMessage({ action: 'tab-interaction' });
}

document.addEventListener('@maxpatiiuk/web-commander:close-tab', () => {
  getRuntime()?.sendMessage({ action: 'close-tab' });
});

/** Gracefully handle invalidated extension host */
function getRuntime() {
  const runtime = globalThis.chrome?.runtime;
  return runtime?.id ? runtime : undefined;
}
