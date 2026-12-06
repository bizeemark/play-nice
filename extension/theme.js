// Play Nice: the settings page and popup theme and accent color. Loaded in
// <head>, before the page draws, so a chosen theme or color never flashes the
// default first: the last choice is kept in localStorage (shared by this
// extension's pages) and applied straight away; the page then calls apply()
// with the saved settings.
(function (root) {
  'use strict';
  const KEY = 'playNiceTheme';
  const ACCENT_KEY = 'playNiceAccent';
  const remember = (key, value) => {
    try {
      localStorage.setItem(key, value);
    } catch (_) { /* storage blocked: the setting still applies once loaded */ }
  };
  /** theme: 'light', 'dark' or 'auto'; accent: a color name from ui.css (orange when left out). */
  function apply(theme, accent) {
    const html = document.documentElement;
    if (theme === 'light' || theme === 'dark') html.dataset.theme = theme;
    else delete html.dataset.theme; // follow the browser
    remember(KEY, theme || 'auto');
    if (accent && accent !== 'orange') html.dataset.accent = accent;
    else delete html.dataset.accent; // orange, the default
    remember(ACCENT_KEY, accent || 'orange');
  }

  // The logo's color (settings > Appearance): each <img data-logo="icons/…svg">
  // gives way to an inline copy of that SVG with its colors moved
  // (PlayNiceSpeed.tintSvg); the pages' security policy allows images only
  // from the extension itself, so no data: URL. The tinted markup is kept in
  // localStorage too, so the next page shows it from the start; until then a
  // tinted logo is hidden rather than flash orange (ui.css).
  const LOGO_KEY = 'playNiceLogo';
  let logoCache = null; // { color, svgs: { file: markup } }
  try {
    logoCache = JSON.parse(localStorage.getItem(LOGO_KEY) || 'null');
  } catch (_) { /* none */ }
  let uid = 0;
  /** An <svg> element from `markup`, with its ids made unique to it (several copies on one page). */
  function svgNode(markup) {
    const p = `pn${++uid}-`;
    const unique = markup.replace(/\bid="([^"]+)"/g, `id="${p}$1"`).replace(/url\(#([^)]+)\)/g, `url(#${p}$1)`);
    const doc = new DOMParser().parseFromString(unique, 'image/svg+xml');
    return document.importNode(doc.documentElement, true);
  }
  const logoImgs = () => document.querySelectorAll('img[data-logo]');
  /** Show `markup` in place of the logo `img` (null: the image as drawn). */
  function place(img, markup) {
    const old = img.nextElementSibling && img.nextElementSibling.matches('svg.logo-tinted') ? img.nextElementSibling : null;
    if (old) old.remove();
    if (!markup) {
      img.hidden = false;
      delete img.dataset.tinted;
      return;
    }
    const svg = svgNode(markup);
    svg.classList.add('logo-tinted');
    svg.setAttribute('aria-hidden', 'true');
    const cs = getComputedStyle(img);
    svg.style.width = cs.width;
    svg.style.height = cs.height;
    svg.style.flex = 'none';
    img.after(svg);
    img.hidden = true;
    img.dataset.tinted = '';
  }
  /** Show the cached logos; true when every logo on the page was in the cache. */
  function showCached() {
    if (!logoCache || !logoCache.svgs) return false;
    let all = true;
    for (const img of logoImgs()) {
      const markup = logoCache.svgs[img.dataset.logo];
      if (markup) place(img, markup);
      else all = false;
    }
    return all;
  }
  let logoRun = 0;
  let shownColor = null;
  /** Show the logos in `color` ('orange': as drawn), using `tint` (PlayNiceSpeed.tintSvg). */
  async function logo(color, tint) {
    const run = ++logoRun;
    const html = document.documentElement;
    if (!color || color === 'orange') {
      delete html.dataset.logoTint;
      for (const img of logoImgs()) place(img, null);
      shownColor = null;
      logoCache = null;
      try {
        localStorage.removeItem(LOGO_KEY);
      } catch (_) { /* fine */ }
      return;
    }
    if (color === shownColor) return;
    html.dataset.logoTint = color;
    const svgs = logoCache && logoCache.color === color ? { ...logoCache.svgs } : {};
    for (const img of logoImgs()) {
      const file = img.dataset.logo;
      if (!svgs[file]) svgs[file] = tint(await fetch(file).then((r) => r.text()), color);
      if (run !== logoRun) return; // chosen again meanwhile
    }
    for (const img of logoImgs()) place(img, svgs[img.dataset.logo]);
    shownColor = color;
    logoCache = { color, svgs };
    try {
      localStorage.setItem(LOGO_KEY, JSON.stringify(logoCache));
    } catch (_) { /* fine: tinted again next time */ }
  }
  function startCached() {
    if (showCached()) shownColor = logoCache.color; // else logo() fills in the rest
  }
  if (logoCache && logoCache.color) {
    document.documentElement.dataset.logoTint = logoCache.color;
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startCached);
    else startCached();
  }

  let last = null;
  let lastAccent = null;
  try {
    last = localStorage.getItem(KEY);
    lastAccent = localStorage.getItem(ACCENT_KEY);
  } catch (_) { /* first paint follows the browser, in orange */ }
  apply(last, lastAccent && /^[a-z]+$/.test(lastAccent) ? lastAccent : null);
  root.PlayNiceTheme = { apply, logo, svgNode };
})(globalThis);
