// Play Nice: the settings page's sections as tabs down the left. A click
// (or the arrow keys, Home and End once a tab has focus) shows its panel.
// The page opens on the tab in its address (#youtube), else the one last
// used, else the first. The settings search calls show() to bring up the
// tab holding what it found.
(() => {
  'use strict';
  const list = document.getElementById('tab-list');
  const tabs = [...list.querySelectorAll('[role="tab"]')];
  const KEY = 'playNiceSettingsTab';
  const panelOf = (tab) => document.getElementById(tab.getAttribute('aria-controls'));

  function select(tab, { focus = false, remember = true } = {}) {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      panelOf(t).classList.toggle('on', on);
    }
    list.dataset.first = String(tab === tabs[0]); // the panel's corner squared off where the top tab meets it
    if (focus) tab.focus();
    if (remember) {
      try { localStorage.setItem(KEY, tab.dataset.tab); } catch (_) { /* storage blocked: just not remembered */ }
      history.replaceState(null, '', `#${tab.dataset.tab}`);
    }
  }

  for (const tab of tabs) tab.addEventListener('click', () => select(tab));
  list.addEventListener('keydown', (e) => {
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    const to = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    select(tabs[(to + tabs.length) % tabs.length], { focus: true });
  });

  const byName = (name) => tabs.find((t) => t.dataset.tab === name);
  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch (_) { /* no storage */ }
  select(byName(location.hash.slice(1)) || byName(saved) || tabs[0], { remember: false });
  addEventListener('hashchange', () => {
    const tab = byName(location.hash.slice(1));
    if (tab) select(tab);
  });

  globalThis.PlayNiceSettingsTabs = {
    /** Show the tab whose panel holds `el` (for the settings search). */
    show(el) {
      const panel = el.closest('.tab-panel');
      const tab = panel && tabs.find((t) => panelOf(t) === panel);
      if (tab && tab.getAttribute('aria-selected') !== 'true') select(tab);
    },
    /** The name of the tab whose panel holds `el`. */
    nameOf(el) {
      const panel = el.closest('.tab-panel');
      const tab = panel && tabs.find((t) => panelOf(t) === panel);
      return tab ? tab.textContent.trim() : '';
    },
  };
})();
