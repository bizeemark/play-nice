// Play Nice: the settings page and popup theme. Loaded in <head>, before the
// page draws, so a chosen theme never flashes the other one first: the last
// choice is kept in localStorage (shared by this extension's pages) and
// applied straight away; the page then calls apply() with the saved setting.
(function (root) {
  'use strict';
  const KEY = 'playNiceTheme';
  function apply(theme) {
    const html = document.documentElement;
    if (theme === 'light' || theme === 'dark') html.dataset.theme = theme;
    else delete html.dataset.theme; // follow the browser
    try {
      localStorage.setItem(KEY, theme || 'auto');
    } catch (_) { /* storage blocked: the setting still applies once loaded */ }
  }
  let last = null;
  try {
    last = localStorage.getItem(KEY);
  } catch (_) { /* first paint follows the browser */ }
  apply(last);
  root.PlayNiceTheme = { apply };
})(globalThis);
