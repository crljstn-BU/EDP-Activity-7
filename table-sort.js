/**
 * Universal Multi-Column Table Sort Manager for RootStock
 *
 * Rules & Features:
 * - Click any sortable column header to sort ASC (▲)
 * - Click again to toggle to DESC (▼)
 * - Reclick again to REMOVE that column from the sort combination (neutral)
 * - Multi-column combination sorting:
 *     Clicking multiple headers combines their sort priority.
 *     Header 1 has priority 1, Header 2 has priority 2, etc.
 *     Visual badge shows the priority number when multiple columns are active.
 */

window.RootStockTableSort = (() => {
  /**
   * Cycles a column's sort state in the active rules array:
   * None -> 'asc' -> 'desc' -> removed
   * @param {Array<{key: string, dir: 'asc'|'desc'}>} sortRules
   * @param {string} key
   * @returns {Array<{key: string, dir: 'asc'|'desc'}>}
   */
  function cycleRule(sortRules, key) {
    const existingIndex = sortRules.findIndex(r => r.key === key);
    if (existingIndex === -1) {
      sortRules.push({ key, dir: 'asc' });
    } else if (sortRules[existingIndex].dir === 'asc') {
      sortRules[existingIndex].dir = 'desc';
    } else {
      sortRules.splice(existingIndex, 1);
    }
    return sortRules;
  }

  /**
   * Compares two items based on an array of sort rules
   * @param {any} a
   * @param {any} b
   * @param {Array<{key: string, dir: 'asc'|'desc'}>} sortRules
   * @param {Record<string, (item: any) => any>} extractors
   * @returns {number}
   */
  function compareItems(a, b, sortRules, extractors = {}) {
    for (const rule of sortRules) {
      const fn = extractors[rule.key];
      const valA = fn ? fn(a) : a?.[rule.key];
      const valB = fn ? fn(b) : b?.[rule.key];

      let cmp = 0;

      if (valA == null && valB == null) {
        cmp = 0;
      } else if (valA == null) {
        cmp = 1;
      } else if (valB == null) {
        cmp = -1;
      } else if (typeof valA === 'number' && typeof valB === 'number') {
        cmp = valA - valB;
      } else {
        const strA = String(valA).trim();
        const strB = String(valB).trim();

        // Check if both are numeric values or currencies (e.g. 1500, "1500", "₱1,500.00")
        const cleanA = strA.replace(/[₱$,]/g, '');
        const cleanB = strB.replace(/[₱$,]/g, '');
        const numA = Number(cleanA);
        const numB = Number(cleanB);

        if (!isNaN(numA) && !isNaN(numB) && cleanA !== '' && cleanB !== '' && !strA.includes('-')) {
          cmp = numA - numB;
        } else {
          // Check if both look like valid dates
          const dateA = strA.includes('-') || strA.includes('/') ? Date.parse(strA) : NaN;
          const dateB = strB.includes('-') || strB.includes('/') ? Date.parse(strB) : NaN;

          if (!isNaN(dateA) && !isNaN(dateB)) {
            cmp = dateA - dateB;
          } else {
            cmp = strA.localeCompare(strB, undefined, { numeric: true, sensitivity: 'base' });
          }
        }
      }

      if (cmp !== 0) {
        return rule.dir === 'desc' ? -cmp : cmp;
      }
    }

    return 0;
  }

  /**
   * Sorts a copy of an array according to the sort rules
   * @param {Array<any>} items
   * @param {Array<{key: string, dir: 'asc'|'desc'}>} sortRules
   * @param {Record<string, (item: any) => any>} extractors
   * @returns {Array<any>}
   */
  function sortList(items, sortRules, extractors = {}) {
    if (!Array.isArray(items) || !Array.isArray(sortRules) || sortRules.length === 0) {
      return [...items];
    }
    return [...items].sort((a, b) => compareItems(a, b, sortRules, extractors));
  }

  /**
   * Updates the UI state of header <th> elements matching [data-sort-key]
   * @param {HTMLElement|string} container - table, thead, or CSS selector
   * @param {Array<{key: string, dir: 'asc'|'desc'}>} sortRules
   */
  function updateHeaderUI(container, sortRules) {
    const root = typeof container === 'string' ? document.querySelector(container) : container;
    if (!root) return;

    const headers = root.querySelectorAll('th[data-sort-key]');
    headers.forEach(th => {
      const key = th.dataset.sortKey;
      if (!key) return;

      const ruleIndex = sortRules.findIndex(r => r.key === key);

      let icon = th.querySelector('.sort-icon');
      if (!icon) {
        icon = document.createElement('span');
        icon.className = 'sort-icon';
        th.appendChild(icon);
      }

      let badge = th.querySelector('.sort-badge');

      if (ruleIndex === -1) {
        th.classList.remove('is-sorted', 'is-asc', 'is-desc');
        th.setAttribute('aria-sort', 'none');
        th.title = 'Click to sort ascending';
        icon.textContent = '↕';
        if (badge) badge.remove();
      } else {
        const rule = sortRules[ruleIndex];
        th.classList.add('is-sorted');
        th.classList.toggle('is-asc', rule.dir === 'asc');
        th.classList.toggle('is-desc', rule.dir === 'desc');
        th.setAttribute('aria-sort', rule.dir === 'asc' ? 'ascending' : 'descending');

        if (rule.dir === 'asc') {
          icon.textContent = '▲';
          th.title = 'Click to sort descending';
        } else {
          icon.textContent = '▼';
          th.title = 'Click to remove sort';
        }

        if (sortRules.length > 1) {
          if (!badge) {
            badge = document.createElement('span');
            badge.className = 'sort-badge';
            th.appendChild(badge);
          }
          badge.textContent = String(ruleIndex + 1);
          badge.title = `Sort order: ${ruleIndex + 1}`;
        } else if (badge) {
          badge.remove();
        }
      }
    });
  }

  /**
   * Attaches click listener to thead for sorting
   * @param {HTMLElement|string} theadOrTable
   * @param {Array<{key: string, dir: 'asc'|'desc'}>} sortRules
   * @param {() => void} onChange
   */
  function bindHeaderClicks(theadOrTable, sortRules, onChange) {
    const root = typeof theadOrTable === 'string' ? document.querySelector(theadOrTable) : theadOrTable;
    if (!root || root.dataset.sortBound === 'true') return;

    root.dataset.sortBound = 'true';
    root.addEventListener('click', (event) => {
      const th = event.target.closest('th[data-sort-key]');
      if (!th || !root.contains(th)) return;

      const key = th.dataset.sortKey;
      if (!key) return;

      cycleRule(sortRules, key);
      updateHeaderUI(root, sortRules);
      if (typeof onChange === 'function') {
        onChange(sortRules);
      }
    });

    updateHeaderUI(root, sortRules);
  }

  return {
    cycleRule,
    compareItems,
    sortList,
    updateHeaderUI,
    bindHeaderClicks
  };
})();
