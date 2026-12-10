// Play Nice: search the settings page. Typing lists the settings that match
// (a section, a setting in it, or a site on one of its lists); a click, or
// Enter on the highlighted one, scrolls to it, gives it a brief glow and puts
// the keyboard there. "/" anywhere on the page goes to the search box.
(() => {
  'use strict';
  const { t } = PlayNiceI18n;
  const input = document.getElementById('search');
  const list = document.getElementById('search-results');
  const MAX = 8;
  let results = [];
  let active = -1;

  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const fold = (s) => clean(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const shown = (el) => !!el && el.getClientRects().length > 0;

  /** Everything there is to find, as it is on the page now (lists change, languages differ). */
  function index() {
    const items = [];
    for (const section of document.querySelectorAll('.tab-panel > section.card')) {
      const h2 = section.querySelector('h2');
      const where = clean(h2 && h2.textContent);
      if (!where || !shown(section)) continue;
      // The card's own description: the one right under its heading, not
      // the first of its parts' (Sound's first is Force unmute's).
      const next = (h2.closest('.card-head') || h2).nextElementSibling;
      const intro = next && next.matches('p.muted') ? next : null;
      items.push({ title: where, where: '', text: intro ? intro.textContent : '', target: section, rank: 0 });
      // A setting: a row with its name in bold, or a part of the card with a heading of its own.
      for (const row of section.querySelectorAll('.row')) {
        const name = row.querySelector('strong') || row.querySelector(':scope > span:first-child');
        const title = clean(name && name.textContent);
        if (!title || !shown(row)) continue;
        const note = row.querySelector('.muted');
        items.push({ title, where, text: note ? note.textContent : '', target: row, rank: 1 });
      }
      for (const h3 of section.querySelectorAll('h3')) {
        if (!shown(h3)) continue;
        const note = h3.nextElementSibling && h3.nextElementSibling.matches('p.muted') ? h3.nextElementSibling : null;
        items.push({ title: clean(h3.textContent), where, text: note ? note.textContent : '', target: h3, rank: 1 });
      }
      // Sites on its lists, so "udemy" finds where udemy.com is set.
      for (const li of section.querySelectorAll('ul.excluded > li, .rules tbody tr')) {
        const host = clean((li.querySelector('span, td') || li).textContent);
        if (host && shown(li)) items.push({ title: host, where, text: '', target: li, rank: 2 });
      }
    }
    return items;
  }

  /** Each word of the query found in the name (best), the card's name or the description. */
  function search(query) {
    const words = fold(query).split(' ').filter(Boolean);
    if (!words.length) return [];
    const scored = [];
    for (const item of index()) {
      const title = fold(item.title);
      const all = `${title} ${fold(item.where)} ${fold(item.text)}`;
      if (!words.every((w) => all.includes(w))) continue;
      let score = item.rank;
      if (title.startsWith(words[0])) score -= 3;
      else if (words.every((w) => title.includes(w))) score -= 2;
      else if (!words.some((w) => title.includes(w))) score += 3; // only in the description
      scored.push({ ...item, score });
    }
    return scored.sort((a, b) => a.score - b.score).slice(0, MAX);
  }

  /** `text` with the query's words picked out. */
  function marked(text, query) {
    const frag = document.createDocumentFragment();
    const words = fold(query).split(' ').filter(Boolean);
    const lower = fold(text);
    let i = 0;
    while (i < text.length) {
      let at = -1;
      let len = 0;
      for (const w of words) {
        const j = lower.indexOf(w, i);
        if (j !== -1 && (at === -1 || j < at)) [at, len] = [j, w.length];
      }
      if (at === -1) break;
      frag.append(text.slice(i, at));
      const m = document.createElement('mark');
      m.textContent = text.slice(at, at + len);
      frag.append(m);
      i = at + len;
    }
    frag.append(text.slice(i));
    return frag;
  }

  function render() {
    const query = input.value;
    results = search(query);
    active = results.length ? 0 : -1;
    list.replaceChildren();
    if (!clean(query)) return close();
    if (!results.length) {
      const li = document.createElement('li');
      li.className = 'none';
      li.textContent = t('search_no_match', clean(query));
      list.append(li);
    }
    results.forEach((r, i) => {
      const li = document.createElement('li');
      li.id = `search-result-${i}`;
      li.setAttribute('role', 'option');
      li.append(marked(r.title, query));
      if (r.where) {
        const where = document.createElement('span');
        where.className = 'where';
        where.textContent = r.where;
        li.append(where);
      }
      // mousedown, not click: picking it before the box loses focus and closes the list.
      li.addEventListener('mousedown', (e) => {
        e.preventDefault();
        go(i);
      });
      li.addEventListener('mousemove', () => highlight(i));
      list.append(li);
    });
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    highlight(active);
  }
  function highlight(i) {
    active = i;
    [...list.children].forEach((li, j) => li.getAttribute('role') === 'option' && li.setAttribute('aria-selected', String(j === i)));
    const li = list.children[i];
    if (li && li.id) {
      input.setAttribute('aria-activedescendant', li.id);
      li.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }
  function close() {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  /** To the setting: scrolled to the middle of the window, glowing, the keyboard on its control. */
  function go(i) {
    const r = results[i];
    if (!r) return;
    close();
    const el = r.target;
    if (globalThis.PlayNiceSettingsTabs) PlayNiceSettingsTabs.show(el); // its tab first, if it's on another
    if (globalThis.PlayNiceInfo) PlayNiceInfo.open(el); // its description too, if it's folded away
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    el.classList.remove('search-hit');
    void el.offsetWidth; // restart the glow if it's still going
    el.classList.add('search-hit');
    setTimeout(() => el.classList.remove('search-hit'), 2600);
    const control = el.matches('input, select, button')
      ? el
      : el.querySelector('input:not([type="hidden"]), select, button:not(.info-btn), [tabindex]') ||
        (el.matches('h3') && el.nextElementSibling && el.parentElement.querySelector('input, select, button:not(.info-btn)'));
    if (control && shown(control)) control.focus({ preventScroll: true });
  }

  input.addEventListener('input', render);
  input.addEventListener('focus', () => clean(input.value) && render());
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (e) => {
    const n = results.length;
    if (e.key === 'ArrowDown' && n) {
      e.preventDefault();
      if (list.hidden) render();
      else highlight((active + 1) % n);
    } else if (e.key === 'ArrowUp' && n) {
      e.preventDefault();
      highlight((active - 1 + n) % n);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!list.hidden && active >= 0) go(active);
    } else if (e.key === 'Escape') {
      if (!list.hidden) close();
      else input.value = '';
      e.preventDefault();
    }
  });
  // "/" goes to the search box, unless typing somewhere already.
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    const el = document.activeElement;
    if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
    e.preventDefault();
    input.focus();
    input.select();
  });
})();
