'use strict';
(() => {
  watchBody();

  // Find the table
  function watchBody() {
    const cleanup = handleChange(document.body, () => {
      const table = document.querySelector('#ListEditTable') ?? undefined;
      if (table === undefined) return;
      cleanup();
      watchTable(table);
    });
  }

  // Listen for children changes at most once per second
  /** @param {Element} element @param {() => void} callback */
  function handleChange(element, callback) {
    const observer = new MutationObserver(throttle(callback, 1000));
    observer.observe(element, { childList: true, subtree: true });
    return () => observer.disconnect();
  }

  /** @param {() => void} callback @param {number} wait */
  function throttle(callback, wait) {
    /** @type {number | undefined} */
    let timeout;
    let previousTimestamp = 0;

    function later() {
      previousTimestamp = Date.now();
      timeout = undefined;
      callback();
    }

    return () => {
      const now = Date.now();
      const remaining = wait - (now - previousTimestamp);
      if (remaining <= 0 || remaining > wait) {
        if (timeout !== undefined) {
          clearTimeout(timeout);
          timeout = undefined;
        }
        previousTimestamp = now;
        callback();
      } else if (timeout === undefined)
        timeout = window.setTimeout(later, remaining);
    };
  }

  // Update overtime hours on table change
  /** @param {Element} table */
  function watchTable(table) {
    handleChange(table, update.bind(undefined, table));
    addStyle(`
          tr.totals > th.border-left:after {
            content: var(--content);
          }
        `);
  }

  /** @param {string} css */
  function addStyle(css) {
    const id = 'compute-overtime-hours';
    let style = document.getElementById(id);
    if (!style) {
      style = document.createElement('style');
      style.id = id;
      document.head.appendChild(style);
    }
    if (!(style instanceof HTMLStyleElement) || !style.sheet) {
      throw new Error('Could not load the overtime stylesheet.');
    }
    const sheet = style.sheet;
    sheet.insertRule(css, sheet.cssRules.length);
  }

  const baseHours = 8;
  const weekDays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

  // Update overtime hours
  /** @param {Element} table */
  function update(table) {
    let daysPassed = 0;
    const cells = Array.from(table.querySelectorAll('tr.totals th')).filter(
      (cell) => cell instanceof HTMLTableCellElement
    );

    cells.forEach((totalCell, index, { length }) => {
      const hours = Number.parseFloat(totalCell.textContent);

      const header = table.querySelector(
        `thead th:nth-child(${index + 1})`
      );
      if (!header) throw new Error('Could not find the overtime column header.');
      const isWeekDay = weekDays.some((day) => header.textContent.includes(day));
      if (isWeekDay && hours !== 0) daysPassed += 1;

      const isTotalColumn = index + 1 === length;
      if (!isTotalColumn) return;

      const standardHours = daysPassed * baseHours;
      const overtimeHours = hours - standardHours;
      const round = 60 /*min */ / 15; /* min = 4 */
      const overtimePerDay =
        Math.round((overtimeHours / daysPassed) * round) / round;
      console.log({
        standardHours,
        overtimeHours,
        round,
        overtimePerDay,
        previouTextContent: totalCell.textContent,
      });

      totalCell.style.setProperty(
        '--content',
        overtimeHours === 0 ? '' : `" - ${overtimeHours} (${overtimePerDay})"`
      );
    });
  }
})();
