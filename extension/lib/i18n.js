/**
 * Play Nice: translated text, from _locales/<lang>/messages.json through
 * chrome.i18n. Shared by the popup, the settings page and the content script.
 *
 * In the HTML, elements carry the message to show:
 *   data-i18n="key"             the element's text
 *   data-i18n-html="key"        its markup (for messages with <code> in them)
 *   data-i18n-title="key"       its title
 *   data-i18n-aria="key"        its aria-label
 *   data-i18n-placeholder="key" its placeholder
 * The English written in the HTML stays as it is if a message is missing.
 */
(function (root) {
  'use strict';

  /** The message `key`, with `subs` (a value or a list) for its $1, $2…; '' if there's none. */
  function t(key, subs) {
    try {
      if (subs != null && !Array.isArray(subs)) subs = [subs];
      return chrome.i18n.getMessage(key, subs && subs.map(String)) || '';
    } catch (_) {
      return ''; // no chrome.i18n (tests), or the extension was reloaded under this page
    }
  }

  const ATTRS = [['i18nTitle', 'title'], ['i18nAria', 'aria-label'], ['i18nPlaceholder', 'placeholder']];

  /** Fill in every marked element under `scope`. */
  function localize(scope = document) {
    for (const el of scope.querySelectorAll('[data-i18n], [data-i18n-html], [data-i18n-title], [data-i18n-aria], [data-i18n-placeholder]')) {
      const d = el.dataset;
      let m;
      if (d.i18n && (m = t(d.i18n))) el.textContent = m;
      if (d.i18nHtml && (m = t(d.i18nHtml))) el.innerHTML = m;
      for (const [k, attr] of ATTRS) if (d[k] && (m = t(d[k]))) el.setAttribute(attr, m);
    }
    const lang = t('lang');
    if (lang && scope === document) document.documentElement.lang = lang;
  }

  /** The overlay positions' names (PlayNiceSpeed.POSITION_NAMES, translated). */
  function positionNames() {
    return {
      tl: t('pos_tl'), tc: t('pos_tc'), tr: t('pos_tr'),
      ml: t('pos_ml'), mr: t('pos_mr'),
      bl: t('pos_bl'), bc: t('pos_bc'), br: t('pos_br'),
      dock: t('pos_dock'),
    };
  }

  root.PlayNiceI18n = { t, localize, positionNames };
})(globalThis);
