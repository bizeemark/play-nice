// Play Nice: an "Open in new tab" button on YouTube's hover previews, as a
// third round button under YouTube's own mute and captions buttons.
//
// The button goes inside the preview's own controls, so it moves with the
// preview as the page scrolls (no positioning by script, nothing to lag
// behind). Its circle uses YouTube's own class for those buttons, so it
// picks up YouTube's look as it is, including the smaller sizes on small
// previews; the button itself is in a closed shadow root, out of reach of
// YouTube's styles and scripts. A click opens the video in a new background
// tab, from where the preview had got to.
//
// content.js calls PlayNiceYtPreview.apply(on, switchTo) with the settings:
// the button or not, and whether the new tab opens in the background or is
// switched to.
'use strict';
(function (root) {
  const STACK = '.ytInlinePlayerControlsTopRightControls';
  const CIRCLE = 'ytInlinePlayerControlsTopRightControlsCircleButton';
  const ICON = 'ytInlinePlayerControlsButtonIcon';
  const MIN_RESUME = 3; // s: a preview this far in opens from there; before, from the start
  // "Open in new" (Material Symbols, Apache 2.0), 24 px like YouTube's own icons.
  const OPEN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 19H5V5h7V3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7h-2v7ZM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7Z"/></svg>';

  let on = false;
  let switchTo = false; // switch to the new tab (else it opens in the background)
  let observer = null;
  let watched = null; // the #video-preview element observed
  const mine = new WeakSet(); // our circles: a stack that has one needs nothing more

  const t = (key) => (root.PlayNiceI18n && root.PlayNiceI18n.t ? root.PlayNiceI18n.t(key) : '') || 'Open in new tab';

  /** The video the preview shows, as a full link, from where it had got to. */
  function target(preview) {
    const a = preview.querySelector('a[href*="/watch?"], a[href^="/shorts/"]');
    if (!a) return null;
    let url;
    try {
      url = new URL(a.getAttribute('href'), location.origin);
    } catch (_) {
      return null;
    }
    if (!/(^|\.)youtube\.com$/.test(url.hostname)) return null;
    const video = preview.querySelector('video');
    const at = video && Number.isFinite(video.currentTime) ? Math.floor(video.currentTime) : 0;
    if (url.pathname === '/watch') {
      // Only the video (and where to start): the feed's tracking parameters stay behind.
      const v = url.searchParams.get('v');
      if (!v) return null;
      url = new URL('/watch', location.origin);
      url.searchParams.set('v', v);
      if (at >= MIN_RESUME) url.searchParams.set('t', `${at}s`);
    }
    return url.href;
  }

  function button(preview) {
    const circle = document.createElement('div');
    circle.className = CIRCLE;
    const icon = document.createElement('div');
    icon.className = ICON;
    const host = document.createElement('span');
    const shadow = host.attachShadow({ mode: 'closed' });
    const label = t('yt_open_new_tab');
    shadow.innerHTML = `<style>
      :host { display: block; width: var(--yt-player-controls-button-width, 48px); height: var(--yt-player-controls-button-height, 48px); }
      button {
        all: unset; box-sizing: border-box; cursor: pointer;
        display: flex; align-items: center; justify-content: center;
        width: 100%; height: 100%; padding: var(--yt-player-controls-button-padding, 12px);
        border-radius: 48px; color: #fff;
        transition: background-color .2s cubic-bezier(.05, 0, 0, 1);
      }
      button:hover, button:active { background-color: rgba(255, 255, 255, .1); }
      button:focus-visible { box-shadow: inset 0 0 0 2px #fff; }
      svg { width: 24px; height: 24px; fill: currentColor; filter: drop-shadow(rgba(0, 0, 0, .8) 0 0 1px); }
    </style><button type="button"></button>`;
    const b = shadow.querySelector('button');
    b.innerHTML = OPEN_ICON;
    b.setAttribute('aria-label', label);
    // YouTube's preview opens the video on a click anywhere on it: this
    // button's clicks go no further than the button.
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick']) {
      host.addEventListener(type, (e) => {
        e.stopPropagation();
        if (type === 'mousedown') e.preventDefault(); // no focus taken from the page
      });
    }
    b.addEventListener('click', (e) => {
      e.preventDefault();
      const url = target(preview);
      if (url) chrome.runtime.sendMessage({ type: 'playnice-open-tab', url, active: switchTo }).catch(() => {});
    });
    icon.appendChild(host);
    circle.appendChild(icon);
    mine.add(circle);
    return circle;
  }

  /** Puts the button under YouTube's own in each preview's controls (once). */
  function place() {
    if (!on) return;
    const preview = document.getElementById('video-preview');
    if (!preview) return;
    if (watched !== preview) watch(preview);
    for (const stack of preview.querySelectorAll(STACK)) {
      const last = stack.lastElementChild;
      if (last && mine.has(last)) continue;
      for (const old of [...stack.children]) if (mine.has(old)) old.remove(); // YouTube added one after ours
      stack.appendChild(button(preview));
    }
  }

  function unplace() {
    const preview = document.getElementById('video-preview');
    if (!preview) return;
    for (const stack of preview.querySelectorAll(STACK)) {
      for (const el of [...stack.children]) if (mine.has(el)) el.remove();
    }
  }

  // YouTube builds the preview's controls as a preview starts, and rebuilds
  // them now and then: watch the preview (only it, not the whole page).
  let queued = false;
  function watch(preview) {
    if (observer) observer.disconnect();
    watched = preview;
    observer = new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        place();
      });
    });
    observer.observe(preview, { childList: true, subtree: true });
  }

  // The preview element itself appears with the first hover over a thumbnail.
  document.addEventListener('mouseover', () => on && watched !== document.getElementById('video-preview') && place(), { capture: true, passive: true });

  function apply(want, switchToTab) {
    on = !!want;
    switchTo = !!switchToTab;
    if (on) {
      place();
    } else {
      if (observer) observer.disconnect();
      observer = null;
      watched = null;
      unplace();
    }
  }

  root.PlayNiceYtPreview = { apply, target };
})(globalThis);
