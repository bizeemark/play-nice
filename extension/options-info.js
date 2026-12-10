// Play Nice: the settings page's long descriptions fold away behind a small
// (i) beside the setting's name. Pressing it opens the description underneath,
// tinted in the theme's accent; pressing it again folds it. Search still finds
// words in folded descriptions (it reads their text, shown or not), and going
// to a result opens its description (PlayNiceInfo.open).
(() => {
  'use strict';
  const { t } = PlayNiceI18n;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  function icon() {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 7.5v.01"/>';
    return svg;
  }

  /**
   * The button goes right after the name. A heading translated as a whole
   * (data-i18n on the h2/h3 itself) gets its words moved into a span of their
   * own first, so translating it again doesn't wipe the button out.
   */
  function addButton(name, text, holder) {
    if (name.matches('h2, h3') && name.hasAttribute('data-i18n')) {
      const words = document.createElement('span');
      words.setAttribute('data-i18n', name.getAttribute('data-i18n'));
      words.textContent = name.textContent;
      name.removeAttribute('data-i18n');
      name.replaceChildren(words);
    }
    const id = text.id || (text.id = `info-${Math.random().toString(36).slice(2, 9)}`);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'info-btn';
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-controls', id);
    button.setAttribute('aria-label', t('about_this_setting'));
    button.title = t('about_this_setting');
    button.append(icon());
    // Inside a <label> row: the press is the button's alone, not the switch's.
    button.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggle(holder);
    });
    if (name.matches('h2, h3')) name.append(button);
    else name.after(button);
    text.classList.add('info-text');
    // The line break before a row's description folds with it.
    const br = text.previousElementSibling;
    if (br && br.tagName === 'BR') br.classList.add('info-text');
    holder.infoButton = button;
    holder.infoTexts = [text, br && br.tagName === 'BR' ? br : null].filter(Boolean);
  }

  function toggle(holder, open = holder.infoButton.getAttribute('aria-expanded') !== 'true') {
    for (const el of holder.infoTexts) el.classList.toggle('info-shown', open);
    holder.infoButton.setAttribute('aria-expanded', String(open));
  }

  for (const text of document.querySelectorAll('.tab-panel p.muted, .tab-panel .row .muted')) {
    if (text.id || text.classList.contains('empty') || !text.textContent.trim()) continue; // filled in by script, or a list's "No sites"
    if (text.matches('p')) {
      // A description straight under a heading: the card's own (h2, or the
      // h2 beside the card's switch) or a part of the card (h3).
      const prev = text.previousElementSibling;
      const name = !prev ? null : prev.matches('h2, h3') ? prev : prev.matches('.card-head') ? prev.querySelector('h2') : null;
      if (!name) continue;
      // What a search result points at: the card for its h2, the h3 itself.
      addButton(name, text, name.matches('h3') ? name : name.closest('section'));
    } else {
      // A setting's row: the name in bold, the description under it.
      const row = text.closest('.row');
      const name = row && row.querySelector('strong');
      if (name && name.parentElement === text.parentElement) addButton(name, text, row);
    }
  }

  globalThis.PlayNiceInfo = {
    /** Open the description that belongs to `el` (a card, row or heading), if it has one. */
    open(el) {
      if (el && el.infoButton) toggle(el, true);
    },
  };
})();
