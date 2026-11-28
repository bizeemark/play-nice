// Quickstep content script: gives every HTML5 <video> (and optionally <audio>)
// on the page its default playback speed, keeps it there when the site tries
// to reset it, and steps out of the way once the viewer picks a speed.
(() => {
  'use strict';
  // Skip a second injection (install-time + manifest), but not one that
  // replaces a copy orphaned by an extension update.
  if (window.__quickstepLoaded && chrome.runtime && chrome.runtime.id) return;
  window.__quickstepLoaded = true;

  const S = globalThis.QuickstepSpeed;
  const EPS = 0.001;
  const SITE_RESET_GRACE_MS = 1500; // rate changes right after a new source are the site's, not the viewer's
  const MAX_FIGHTS = 12; // give up re-applying after this many site resets per source

  let settings = S.normalizeSettings(null);
  let target = null; // speed for this page, or null to leave media alone
  let ready = false;
  const tracked = new WeakMap(); // media element -> per-element state
  const observedRoots = new WeakSet();

  const host = (() => {
    try {
      return location.hostname || new URL(document.referrer).hostname;
    } catch (_) {
      return '';
    }
  })();

  const selector = () => (settings.includeAudio ? 'video, audio' : 'video');
  const isWanted = (el) =>
    el instanceof HTMLVideoElement || (settings.includeAudio && el instanceof HTMLAudioElement);

  // ---------------------------------------------------------------- state

  function stateOf(media) {
    let st = tracked.get(media);
    if (!st) {
      st = { expected: null, userRate: null, fights: 0, loadAt: performance.now() };
      tracked.set(media, st);
      for (const type of ['loadstart', 'loadedmetadata', 'play', 'ratechange']) {
        media.addEventListener(type, onMediaEvent, true);
      }
    }
    return st;
  }

  function setRate(media, rate) {
    const st = stateOf(media);
    st.expected = rate;
    try {
      media.defaultPlaybackRate = rate; // survives the element's next load()
      media.playbackRate = rate;
    } catch (_) {
      st.expected = null; // out-of-range or detached; nothing we can do
    }
  }

  function apply(media) {
    if (!ready || !isWanted(media)) return;
    const st = stateOf(media);
    if (target == null || st.userRate != null) return;
    if (settings.minDuration > 0 && Number.isFinite(media.duration) && media.duration < settings.minDuration) return;
    if (Math.abs(media.playbackRate - target) < EPS && Math.abs(media.defaultPlaybackRate - target) < EPS) return;
    setRate(media, target);
  }

  // ---------------------------------------------------------------- events

  function onMediaEvent(e) {
    const media = e.currentTarget;
    const st = stateOf(media);
    switch (e.type) {
      case 'loadstart':
        // A new source: forget the previous video's manual choice.
        st.userRate = null;
        st.fights = 0;
        st.loadAt = performance.now();
        apply(media);
        break;
      case 'loadedmetadata':
      case 'play':
        apply(media);
        break;
      case 'ratechange':
        onRateChange(media, st);
        break;
    }
  }

  function onRateChange(media, st) {
    const rate = media.playbackRate;
    if (st.expected != null && Math.abs(rate - st.expected) < EPS) {
      st.expected = null; // the echo of our own change
      return;
    }
    st.expected = null;
    if (!ready || target == null || st.userRate != null) return;
    if (Math.abs(rate - target) < EPS) return;

    const sinceLoad = performance.now() - st.loadAt;
    const userDriven =
      settings.respectManual &&
      sinceLoad > SITE_RESET_GRACE_MS &&
      navigator.userActivation &&
      navigator.userActivation.isActive;

    if (userDriven) {
      st.userRate = rate; // the viewer chose this speed in the site's own player
      return;
    }
    // The site reset the speed on its own (YouTube does this between videos).
    if (st.fights++ < MAX_FIGHTS) setRate(media, target);
  }

  // ------------------------------------------------------------ discovery

  // Closed shadow roots too: extensions may read them through chrome.dom.
  const shadowOf = (el) => {
    try {
      return chrome.dom && chrome.dom.openOrClosedShadowRoot
        ? chrome.dom.openOrClosedShadowRoot(el)
        : el.shadowRoot;
    } catch (_) {
      return el.shadowRoot;
    }
  };

  function allMedia(rootNode = document) {
    const found = [];
    const walk = (node) => {
      if (!node || !node.querySelectorAll) return;
      for (const el of node.querySelectorAll(selector())) found.push(el);
      for (const el of node.querySelectorAll('*')) {
        const sr = shadowOf(el);
        if (sr) {
          observe(sr);
          walk(sr);
        }
      }
    };
    walk(rootNode);
    return found;
  }

  function scan(rootNode) {
    for (const media of allMedia(rootNode)) {
      stateOf(media);
      apply(media);
    }
  }

  let pending = [];
  let flushQueued = false;
  function queue(node) {
    pending.push(node);
    if (flushQueued) return;
    flushQueued = true;
    queueMicrotask(() => {
      flushQueued = false;
      const nodes = pending;
      pending = [];
      for (const node of nodes) {
        if (!node.isConnected) continue;
        if (isWanted(node)) {
          stateOf(node);
          apply(node);
        }
        const sr = shadowOf(node);
        if (sr) {
          observe(sr);
          scan(sr);
        }
        if (node.firstElementChild) scan(node);
      }
    });
  }

  const mutationObserver = new MutationObserver((records) => {
    for (const r of records) {
      for (const node of r.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) queue(node);
      }
    }
  });

  function observe(rootNode) {
    if (observedRoots.has(rootNode)) return;
    observedRoots.add(rootNode);
    mutationObserver.observe(rootNode, { childList: true, subtree: true });
  }

  // Media events don't bubble, but they do pass through document in the
  // capture phase — a cheap net for anything the observer missed.
  for (const type of ['loadstart', 'play']) {
    document.addEventListener(
      type,
      (e) => {
        const el = e.target;
        if (isWanted(el) && !tracked.has(el)) {
          stateOf(el);
          apply(el);
        }
      },
      true
    );
  }

  // shadow-hook.js (page world) fires this whenever a shadow root is attached.
  // The event is composed, so composedPath()[0] is the host even across
  // enclosing shadow boundaries.
  document.addEventListener(
    'quickstep:shadow',
    (e) => {
      const hostEl = e.composedPath()[0];
      const sr = hostEl instanceof Element && shadowOf(hostEl);
      if (sr) {
        observe(sr);
        scan(sr);
      }
    },
    true
  );

  // --------------------------------------------------------- hotkeys / UI

  /** The element a hotkey should act on: playing media first, else the biggest visible one. */
  function activeMedia() {
    const media = allMedia().filter((m) => m.isConnected);
    const playing = media.filter((m) => !m.paused && !m.ended);
    if (playing.length) return playing;
    let best = null;
    let bestArea = 0;
    for (const m of media) {
      const r = m.getBoundingClientRect();
      const area = Math.max(0, r.width) * Math.max(0, r.height);
      if (area > bestArea) {
        best = m;
        bestArea = area;
      }
    }
    return best ? [best] : [];
  }

  function adjust(action) {
    const media = activeMedia();
    if (!media.length) return null;
    let rate = null;
    for (const m of media) {
      const st = stateOf(m);
      const current = m.playbackRate;
      if (action === 'up') rate = S.stepSpeed(current, 1, settings.step);
      else if (action === 'down') rate = S.stepSpeed(current, -1, settings.step);
      else if (action === 'normal') rate = 1;
      else if (action === 'default') rate = target != null ? target : settings.defaultSpeed;
      else if (typeof action === 'number') rate = S.clampSpeed(action);
      else return null;
      setRate(m, rate);
      st.userRate = action === 'default' ? null : rate;
    }
    if (rate != null && settings.showToast) toast(media[0], S.formatSpeed(rate));
    return rate;
  }

  let toastHost = null;
  let toastTimer = 0;
  function toast(media, text) {
    if (!toastHost) {
      toastHost = document.createElement('quickstep-toast');
      const shadow = toastHost.attachShadow({ mode: 'closed' });
      shadow.innerHTML = `
        <style>
          :host { all: initial; position: fixed; z-index: 2147483647; pointer-events: none; }
          div {
            font: 600 15px/1 system-ui, -apple-system, "Segoe UI", sans-serif;
            color: #fff; background: rgba(17, 17, 24, .82);
            padding: 8px 11px; border-radius: 8px;
            box-shadow: 0 2px 10px rgba(0,0,0,.3);
            transition: opacity .25s ease; opacity: 0;
          }
          div.show { opacity: 1; }
        </style><div></div>`;
      toastHost._label = shadow.querySelector('div');
    }
    const parent = document.fullscreenElement || document.documentElement;
    if (toastHost.parentNode !== parent) parent.appendChild(toastHost);
    const r = media.getBoundingClientRect();
    const visible = r.width > 40 && r.height > 30;
    toastHost.style.top = `${Math.max(8, (visible ? r.top : 0) + 12)}px`;
    toastHost.style.left = `${Math.max(8, (visible ? r.left : 0) + 12)}px`;
    toastHost._label.textContent = text;
    // Force a frame so the fade-in transition runs.
    requestAnimationFrame(() => toastHost._label.classList.add('show'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastHost._label.classList.remove('show'), 1100);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'qs-status') {
      // Only the top frame answers, so the popup gets one reply per tab.
      if (window !== window.top) return;
      const media = allMedia();
      const playing = media.find((m) => !m.paused) || media[0];
      sendResponse({ host, count: media.length, rate: playing ? playing.playbackRate : null });
    } else if (msg.type === 'qs-adjust') {
      const rate = adjust(msg.action);
      if (rate != null) sendResponse({ rate });
    }
  });

  // ------------------------------------------------------------- settings

  function update(stored) {
    const prevTarget = target;
    settings = S.normalizeSettings(stored);
    target = S.resolveSpeed(settings, host);
    ready = true;
    for (const media of allMedia()) {
      const st = stateOf(media);
      if (prevTarget !== target) {
        // A new default wins over the old one, but not over a viewer's pick.
        st.fights = 0;
        if (target == null && st.userRate == null && prevTarget != null && Math.abs(media.playbackRate - prevTarget) < EPS) {
          setRate(media, 1);
        }
      }
      apply(media);
    }
  }

  chrome.storage.sync.get(null, update);
  chrome.storage.onChanged.addListener((_changes, area) => {
    if (area === 'sync') chrome.storage.sync.get(null, update);
  });

  observe(document);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => scan(document), { once: true });
  }
})();
