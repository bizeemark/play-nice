// Play Nice: YouTube Home and Subscriptions layout. Videos per row, and
// Videos | Shorts: only the feed's videos (every shelf and Short hidden), or
// only the Shorts, as one grid. And members-only videos hidden from every
// list of videos, on any YouTube page. And the picture dimmed while an ad
// plays (its sound is content.js's).
//
// Loaded twice: in the service worker, which builds the stylesheet and
// inserts it as a user stylesheet (nothing added to the page's DOM, like the
// dark theme), and as a content script on youtube.com, where content.js calls
// apply() with the settings and the Shorts view opens the Shorts shelves.
'use strict';
(function (root) {
  const FEEDS = ':is(ytd-browse[page-subtype="home"], ytd-browse[page-subtype="subscriptions"])';
  const GRID = `${FEEDS} ytd-rich-grid-renderer > #contents`;
  const SHELF = 'ytd-rich-shelf-renderer[is-shorts]';
  const SHORTS_SECTION = `${GRID} > ytd-rich-section-renderer:has(${SHELF}, ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2)`;

  // A members-only video's "Members only" badge (also "Members first"): the
  // badge style, not its words, which change with the language. Under the
  // title, not on the thumbnail; the older renderers' class too.
  const MEMBERS_BADGE = ':is(.badge-style-type-members-only, yt-content-metadata-view-model badge-shape:is(.ytBadgeShapeCommerce, .yt-badge-shape--commerce, .badge-shape-wiz--commerce))';
  // Every kind of video card YouTube lists: feeds and channel grids, search,
  // the Up next column, playlists.
  const CARDS = ':is(ytd-rich-item-renderer, ytd-video-renderer, ytd-grid-video-renderer, ytd-compact-video-renderer, ytd-playlist-video-renderer, ytd-playlist-panel-video-renderer, yt-lockup-view-model)';

  // The stylesheet for videos per row ('auto', '3', '4', '5'), the feed
  // ('all', 'videos', 'shorts'), hiding members-only videos and dimming ads;
  // '' when it would change nothing.
  function css(columns, feed, hideMembers, dimAds) {
    const out = [];
    if (hideMembers) out.push(`${CARDS}:has(${MEMBERS_BADGE}) { display: none !important; }`);
    // The ad's picture only: its Skip button and countdown sit over it, not in it.
    if (dimAds) out.push('.html5-video-player.ad-showing video { filter: brightness(.3) !important; transition: filter .4s; }');
    const n = columns === 'auto' ? 0 : Number(columns);
    if (n) {
      // YouTube picks the number from the window width; this sets it, for the
      // loading placeholders too. Its cards' minimum and maximum widths would
      // otherwise stop the row from fitting.
      out.push(`${FEEDS} ytd-rich-grid-renderer, ${FEEDS} ytd-ghost-grid-renderer {
  --ytd-rich-grid-items-per-row: ${n} !important;
  --ytd-ghost-grid-items-per-row: ${n} !important;
}
${GRID} > ytd-rich-item-renderer { min-width: 0 !important; max-width: none !important; }`);
    }
    if (feed === 'videos') {
      // Only the feed's own videos: on Home every shelf YouTube puts between
      // them (Shorts, Top news, Breaking news…) hidden, so the rows run on
      // unbroken; on Subscriptions only the Shorts ones ("Most relevant" stays).
      out.push(`ytd-browse[page-subtype="home"] ytd-rich-grid-renderer > #contents > ytd-rich-section-renderer,
${SHORTS_SECTION},
${GRID} > ytd-rich-item-renderer:has(a[href^="/shorts/"]),
${FEEDS} ytd-reel-shelf-renderer { display: none !important; }`);
    } else if (feed === 'shorts') {
      // Everything but the Shorts shelves hidden, and the shelves' wrappers
      // taken out of the layout so their Shorts sit in the feed's own grid,
      // one grid for all of them. Auto: as many per row as YouTube puts in a
      // Shorts shelf; otherwise two more than the videos per row.
      const perRow = n ? n + 2 : 'var(--ytd-rich-grid-items-per-row)';
      out.push(`${GRID} > ytd-rich-item-renderer,
${GRID} > ytd-rich-section-renderer:not(:has(${SHELF})),
${GRID} > ytd-continuation-item-renderer,
${FEEDS} ytd-ghost-grid-renderer,
${SHORTS_SECTION} ${SHELF} :is(#rich-shelf-header-container, .button-container) { display: none !important; }
${SHORTS_SECTION},
${SHORTS_SECTION} > #content,
${SHORTS_SECTION} ${SHELF},
${SHORTS_SECTION} ${SHELF} > #dismissible,
${SHORTS_SECTION} ${SHELF} #contents-container,
${SHORTS_SECTION} ${SHELF} #contents { display: contents !important; }
${SHORTS_SECTION} ${SHELF} ytd-rich-item-renderer {
  display: block !important;
  width: calc(100% / ${perRow} - var(--ytd-rich-grid-item-margin, 16px)) !important;
  margin: 0 calc(var(--ytd-rich-grid-item-margin, 16px) / 2) 24px !important;
}`);
      // Hiding the "more" spinner (continuation) stops YouTube loading page
      // after page of hidden videos: Home only has a couple of Shorts shelves.
    }
    return out.join('\n');
  }

  const api = { css };

  // Content script side (youtube.com, top frame only).
  if (typeof document !== 'undefined' && typeof chrome !== 'undefined' && chrome.runtime) {
    let sheet = ''; // the stylesheet the service worker last inserted here
    let opener = 0;
    let started = false; // apply() has run once on this page
    let openShorts = false;
    let openRelevant = false;
    const opened = new WeakSet();
    // A shelf shows a row or so until its "Show more" is pressed: press it,
    // once per shelf (Show less then stays pressed). Shorts shelves in the
    // Shorts view, so it has all of them (up to 9 a shelf); Subscriptions'
    // "Most relevant" with "Expand Most relevant" on.
    const openShelves = () => {
      const shelves = [
        ...(openShorts ? document.querySelectorAll(`${FEEDS} ${SHELF}`) : []),
        ...(openRelevant ? document.querySelectorAll('ytd-browse[page-subtype="subscriptions"] ytd-rich-shelf-renderer:not([is-shorts])') : []),
      ];
      for (const shelf of shelves) {
        if (opened.has(shelf)) continue;
        const more = shelf.querySelector('#dismissible > .button-container button');
        if (!more) continue;
        opened.add(shelf);
        more.click();
      }
    };
    api.apply = (layout) => {
      if (window !== window.top || location.hostname !== 'www.youtube.com') return;
      // "Open on Subscriptions": only when youtube.com's Home is opened afresh
      // (typed, bookmarked, a new tab), not on a reload, Back, or the Home
      // button, and not when the setting is switched on while here.
      const first = !started;
      started = true;
      if (first && layout && layout.startSubs && location.pathname === '/' && !location.search) {
        const nav = performance.getEntriesByType('navigation')[0];
        if (!nav || nav.type === 'navigate') return void location.replace('/feed/subscriptions');
      }
      const next = layout ? css(layout.columns, layout.feed, layout.hideMembers, layout.dimAds) : '';
      if (next !== sheet) {
        try {
          chrome.runtime.sendMessage({ type: 'playnice-ytlayout', add: next, remove: sheet }).catch(() => {});
        } catch (_) { /* extension reloaded: nothing to do */ }
        sheet = next;
      }
      openShorts = !!layout && layout.feed === 'shorts';
      openRelevant = !!layout && !!layout.expandRelevant;
      const shelves = openShorts || openRelevant;
      if (shelves && !opener) {
        openShelves();
        opener = setInterval(() => document.visibilityState === 'visible' && openShelves(), 1500);
      } else if (!shelves && opener) {
        clearInterval(opener);
        opener = 0;
      }
    };
  }

  root.PlayNiceYtLayout = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
