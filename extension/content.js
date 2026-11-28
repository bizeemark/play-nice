// Speedrunner content script: gives every HTML5 <video> (and optionally <audio>)
// on the page its site's playback speed, keeps it there when the site tries to
// reset it, plays live streams at 1x, and draws a "⟲15 − 1.5x + ⟳30" pill over
// the video under the pointer.
(() => {
  'use strict';
  // Skip a second injection (install-time + manifest), but not one that
  // replaces a copy orphaned by an extension update.
  if (window.__speedrunnerLoaded && chrome.runtime && chrome.runtime.id) return;
  window.__speedrunnerLoaded = true;

  const S = globalThis.SpeedrunnerSpeed;
  const Store = globalThis.SpeedrunnerStore;
  const EPS = 0.001;
  const SITE_RESET_GRACE_MS = 1500; // rate changes right after a new source are the site's, not the viewer's
  const MAX_FIGHTS = 12; // give up re-applying after this many site resets per source
  const MIN_OVERLAY_W = 160; // no pill on thumbnails and tiny previews
  const MIN_OVERLAY_H = 90;
  const NEAR_PX = 56; // "near the pill" reveal: how close the pointer has to come
  const NEAR_DELAY_MS = 250; // ...and for how long, so sweeping past it doesn't flash it up
  const MIN_SKIP_W = 320; // narrower players get speed only, so the pill doesn't cover the picture
  const LIVE_CHECK_MS = 4000;
  const LIVE_GROWTHS = 3; // duration grew this many checks running: a live stream
  // Netflix's player errors out when its video is seeked directly.
  const skipBlocked = /(^|\.)netflix\.com$/i.test(location.hostname);

  let settings = S.normalizeSettings(null);
  let active = false; // Speedrunner runs on this site (on, and not excluded)
  let siteSpeed = 1; // this site's speed, shown and stepped from
  let target = null; // speed imposed on this page's media, or null to leave them alone
  let overlayMode = 'video'; // this site's overlay: 'off', 'video' (over the video) or 'near' (near the pill)
  let ready = false;
  const tracked = new WeakMap(); // media element -> per-element state
  const known = new Set(); // media elements seen, pruned when they leave the DOM
  const observedRoots = new WeakSet();

  // The tab's site, even inside an embedded player's iframe, so an embedded
  // YouTube video on reddit.com follows reddit.com's speed.
  const pageHost = (() => {
    try {
      const a = location.ancestorOrigins;
      if (a && a.length) return new URL(a[a.length - 1]).hostname;
    } catch (_) { /* fall through */ }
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
      st = { expected: null, userRate: null, fights: 0, loadAt: performance.now(), live: false, durLast: null, durAt: 0, durGrowths: 0 };
      tracked.set(media, st);
      for (const type of ['loadstart', 'loadedmetadata', 'durationchange', 'play', 'ratechange']) {
        media.addEventListener(type, onMediaEvent, true);
      }
    }
    known.add(media);
    return st;
  }

  function liveMedia() {
    const out = [];
    for (const m of known) {
      if (!m.isConnected) known.delete(m);
      else if (isWanted(m)) out.push(m);
    }
    return out;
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
    overlay.refresh(media);
  }

  /** The speed this media should play at: the site's, or 1x for a live stream. */
  function targetFor(st) {
    if (target == null) return null;
    return st.live && settings.liveNormal ? 1 : target;
  }

  /** A live stream being held at 1x instead of the site's speed. */
  function liveHeld(media) {
    const st = tracked.get(media);
    return !!st && st.live && settings.liveNormal && target != null;
  }

  function apply(media) {
    if (!ready || !isWanted(media)) return;
    const st = stateOf(media);
    const want = targetFor(st);
    if (want == null || st.userRate != null) return;
    if (!st.live && settings.minDuration > 0 && Number.isFinite(media.duration) && media.duration < settings.minDuration) return;
    if (Math.abs(media.playbackRate - want) < EPS && Math.abs(media.defaultPlaybackRate - want) < EPS) return;
    setRate(media, want);
  }

  // ---------------------------------------------------------- live streams

  /**
   * Live streams have nowhere to speed ahead to; above 1x they catch up with
   * the live edge and then stall and buffer. Signs of one: an endless
   * duration, YouTube's LIVE badge, a stream clock, or a duration that keeps
   * growing as new segments arrive.
   */
  function looksLive(media, st, sample) {
    if (S.isLiveDuration(media.duration)) return true;
    try {
      if (media.getStartDate && Number.isFinite(media.getStartDate().getTime())) return true; // HLS program date
    } catch (_) { /* not supported */ }
    const yt = media.closest('.html5-video-player');
    if (yt) {
      if (yt.querySelector('.ytp-time-display.ytp-live')) return true;
      const badge = yt.querySelector('.ytp-live-badge');
      if (badge && badge.offsetWidth > 0 && getComputedStyle(badge).display !== 'none') return true;
    }
    if (sample) {
      const now = performance.now();
      const d = media.duration;
      if (Number.isFinite(d) && d > 0 && now - st.loadAt > 8000 && now - st.durAt >= LIVE_CHECK_MS - 500) {
        if (st.durLast != null && d >= st.durLast + 1) st.durGrowths++;
        st.durLast = d;
        st.durAt = now;
        if (st.durGrowths >= LIVE_GROWTHS) return true;
      }
    }
    return false;
  }

  function checkLive(media, sample = false) {
    const st = stateOf(media);
    if (st.live || !looksLive(media, st, sample)) return;
    st.live = true;
    st.userRate = null;
    st.fights = 0;
    apply(media);
    overlay.refresh(media);
  }

  setInterval(() => {
    if (!ready || !active || !settings.liveNormal) return;
    for (const m of liveMedia()) if (m.readyState > 0) checkLive(m, true);
  }, LIVE_CHECK_MS);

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
        st.toggleFrom = null;
        st.live = false;
        st.durLast = null;
        st.durGrowths = 0;
        apply(media);
        overlay.refresh(media);
        break;
      case 'loadedmetadata':
      case 'durationchange':
      case 'play':
        checkLive(media);
        apply(media);
        break;
      case 'ratechange':
        onRateChange(media, st);
        overlay.refresh(media);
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
    const want = targetFor(st);
    if (!ready || want == null || st.userRate != null) return;
    if (Math.abs(rate - want) < EPS) return;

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
    if (st.fights++ < MAX_FIGHTS) setRate(media, want);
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
        if (el === overlay.host) continue;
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
        if (!node.isConnected || node === overlay.host) continue;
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
    'speedrunner:shadow',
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

  // ---------------------------------------------------------- speed changes

  /** The media a shortcut acts on: the hovered video, else playing media, else the biggest one. */
  function activeMedia() {
    if (overlay.hovered && overlay.hovered.isConnected) return [overlay.hovered];
    const media = liveMedia();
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

  let saveTimer = 0;
  function saveSiteSpeed(rate) {
    const key = S.ruleKeyFor(settings.siteRules, pageHost);
    if (!key) return;
    settings.siteRules = { ...settings.siteRules, [key]: rate };
    // Several quick clicks become one write (storage.sync allows ~120 a minute).
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        await Store.update((stored) => {
          stored.siteRules = { ...stored.siteRules, [key]: rate };
          return stored;
        });
      } catch (_) { /* extension was reloaded; nothing to save into */ }
      saveTimer = 0;
    }, 400);
  }

  /**
   * Change the speed. "up", "down" and exact numbers become this site's speed
   * (saved, and applied to every video on the page); "normal" (1x) is a
   * one-off for the current video; "default" puts it back on the site speed.
   * On a live stream held at 1x every change is a one-off for that stream.
   */
  function adjust(action, only) {
    const list = only ? [only] : activeMedia();
    if (!list.length) return null;
    const base = list[0].playbackRate;
    const live = liveHeld(list[0]);
    let rate;
    if (action === 'up') rate = S.stepSpeed(base, 1, settings.step);
    else if (action === 'down') rate = S.stepSpeed(base, -1, settings.step);
    else if (action === 'normal') rate = 1;
    else if (action === 'default') rate = targetFor(stateOf(list[0])) ?? siteSpeed;
    else if (typeof action === 'number') rate = S.clampSpeed(action);
    else return null;

    const persist = !live && action !== 'normal' && action !== 'default' && active && pageHost;
    if (persist) {
      target = siteSpeed = rate;
      for (const m of liveMedia()) {
        if (liveHeld(m)) continue; // live streams stay at 1x
        const st = stateOf(m);
        st.userRate = null;
        st.fights = 0;
        setRate(m, rate);
      }
      saveSiteSpeed(rate);
    } else {
      for (const m of list) {
        setRate(m, rate);
        stateOf(m).userRate = action === 'default' ? null : rate;
      }
    }
    overlay.flash(list[0]);
    return rate;
  }

  /**
   * Double-click on the pill's speed: drop this video to 1x, and back again.
   * "Back" is the speed it had before (else the site's speed). A one-off for
   * this video; the site's saved speed doesn't change.
   */
  function toggleNormal(media) {
    const st = stateOf(media);
    const rate = media.playbackRate;
    let next;
    if (Math.abs(rate - 1) > EPS) {
      st.toggleFrom = rate;
      next = 1;
    } else {
      next = st.toggleFrom || targetFor(st) || siteSpeed;
      st.toggleFrom = null;
      if (Math.abs(next - 1) < EPS) next = siteSpeed;
    }
    setRate(media, next);
    const want = targetFor(st);
    st.userRate = want != null && Math.abs(next - want) < EPS ? null : next;
    overlay.flash(media);
    return next;
  }

  // ------------------------------------------------------------- skipping

  const inAd = (media) => !!media.closest('.html5-video-player.ad-showing'); // YouTube ad playing

  function canSkip(media) {
    if (skipBlocked || !media || media.readyState < 1 || inAd(media)) return false;
    return (media.seekable && media.seekable.length > 0) || Number.isFinite(media.duration);
  }

  /** The video a skip from the popup or a shortcut acts on: hovered, else playing, else one already started. */
  function skipTarget() {
    if (overlay.hovered && overlay.hovered.isConnected) return overlay.hovered;
    const area = (m) => {
      const r = m.getBoundingClientRect();
      return Math.max(0, r.width) * Math.max(0, r.height);
    };
    const pick = (list) => list.sort((a, b) => area(b) - area(a))[0] || null;
    const media = liveMedia();
    return pick(media.filter((m) => !m.paused && !m.ended)) || pick(media.filter((m) => m.currentTime > 0));
  }

  /** Jump back (dir -1) or ahead (dir 1) by the skip setting, inside what the player can seek to. */
  function skip(dir, only) {
    if (!ready || !active) return null;
    const media = only || skipTarget();
    if (!canSkip(media)) return null;
    let start = 0;
    let end = media.duration;
    const ranges = media.seekable;
    if (ranges && ranges.length) {
      start = ranges.start(0);
      end = ranges.end(ranges.length - 1);
    }
    const seconds = dir < 0 ? settings.skipBack : settings.skipAhead;
    const t = S.skipTime(media.currentTime, dir * seconds, start, end);
    try {
      media.currentTime = t;
    } catch (_) {
      return null;
    }
    overlay.flash(media);
    return t;
  }

  // --------------------------------------------------------------- overlay

  const overlay = (() => {
    const FADE_MS = 180;
    const HIDE_DELAY_MS = 250;
    const FLASH_MS = 1200;
    const FLOAT_H = 32; // pill height when floating over a video
    let host = null;
    let pill = null;
    let label = null;
    let backBtn = null;
    let aheadBtn = null;
    let current = null; // video the pill is attached to
    let hovered = null; // video under the pointer
    let overPill = false;
    let visible = false;
    let raf = 0;
    let hideTimer = 0;
    let flashUntil = 0;
    let nearSince = 0; // when the pointer came within reach of the pill
    const barCache = new WeakMap(); // video -> { t, box, bar }

    function build() {
      host = document.createElement('speedrunner-overlay');
      host.style.cssText =
        'all:initial!important;position:fixed!important;top:0!important;left:0!important;' +
        'z-index:2147483647!important;display:block!important;pointer-events:none!important;';
      const root = host.attachShadow({ mode: 'closed' });
      // Sized from --qs-h so the same pill can match YouTube's control height.
      root.innerHTML = `
        <style>
          :host { --qs-h: ${FLOAT_H}px; --qs-bg: .3; }
          .pill {
            box-sizing: border-box;
            display: inline-flex; align-items: center; gap: calc(var(--qs-h) * .04);
            height: var(--qs-h); padding: 0 calc(var(--qs-h) * .1); border-radius: 999px;
            background: rgba(0, 0, 0, var(--qs-bg));
            /* No blur: like YouTube's controls, it only darkens the video behind it. */
            color: #fff; text-shadow: 0 0 2px rgba(0, 0, 0, .6);
            font: 500 calc(var(--qs-h) * .4)/1 "YouTube Sans", Roboto, system-ui, -apple-system, "Segoe UI", sans-serif;
            user-select: none; -webkit-user-select: none;
            opacity: 0; transition: opacity ${FADE_MS}ms ease; pointer-events: none;
          }
          .pill.show { opacity: 1; pointer-events: auto; }
          .pill.show.dim, .pill.show.far { opacity: 0; pointer-events: none; }
          button {
            all: unset; box-sizing: border-box; cursor: pointer;
            width: calc(var(--qs-h) * .78); height: calc(var(--qs-h) * .78); border-radius: 50%;
            display: grid; place-items: center;
            font: 400 calc(var(--qs-h) * .56)/1 "YouTube Sans", Roboto, system-ui, -apple-system, "Segoe UI", sans-serif;
            color: #fff;
          }
          button:hover { background: rgba(255, 255, 255, .18); }
          button:active { background: rgba(255, 255, 255, .3); }
          button:focus-visible { outline: 2px solid #fff; outline-offset: 1px; }
          .speed {
            min-width: calc(var(--qs-h) * 1.3); text-align: center;
            font-weight: 600; font-variant-numeric: tabular-nums; letter-spacing: -.01em;
            white-space: nowrap; cursor: pointer;
            border-radius: calc(var(--qs-h) * .2); padding: calc(var(--qs-h) * .06) 0;
          }
          .speed:hover { background: rgba(255, 255, 255, .12); }
          /* Red dot: a live stream held at 1x. */
          .speed.live::before {
            content: ""; display: inline-block; width: .38em; height: .38em; border-radius: 50%;
            background: #ff4e45; margin-right: .3em; vertical-align: .12em;
          }
          .skip svg { width: calc(var(--qs-h) * .7); height: calc(var(--qs-h) * .7); overflow: visible; }
          .skip text { font-weight: 700; font-family: Roboto, system-ui, -apple-system, "Segoe UI", sans-serif; fill: currentColor; }
          .pill.noskip .skip { display: none; }
        </style>
        <div class="pill" role="group" aria-label="Playback speed">
          <button type="button" class="skip back"></button>
          <button type="button" class="minus" aria-label="Slower" title="Slower">−</button>
          <span class="speed" aria-live="polite"></span>
          <button type="button" class="plus" aria-label="Faster" title="Faster">+</button>
          <button type="button" class="skip ahead"></button>
        </div>`;
      pill = root.querySelector('.pill');
      label = root.querySelector('.speed');
      backBtn = root.querySelector('.back');
      aheadBtn = root.querySelector('.ahead');
      root.querySelector('.minus').addEventListener('click', () => current && adjust('down', current));
      root.querySelector('.plus').addEventListener('click', () => current && adjust('up', current));
      backBtn.addEventListener('click', () => current && skip(-1, current));
      label.addEventListener('dblclick', (e) => {
        e.preventDefault();
        if (current) toggleNormal(current);
      });
      aheadBtn.addEventListener('click', () => current && skip(1, current));
      pill.addEventListener(
        'wheel',
        (e) => {
          if (!current) return;
          e.preventDefault();
          adjust(e.deltaY < 0 ? 'up' : 'down', current);
        },
        { passive: false }
      );
      pill.addEventListener('pointerenter', () => (overPill = true));
      pill.addEventListener('pointerleave', () => (overPill = false));
      // Keep clicks on the pill from reaching the player (play/pause, fullscreen).
      for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu']) {
        host.addEventListener(type, (e) => e.stopPropagation());
      }
      host.addEventListener('mousedown', (e) => e.preventDefault()); // don't steal focus from the player
      applyStyleSettings();
    }


    let iconKey = '';
    function applyStyleSettings() {
      if (!host) return;
      host.style.setProperty('--qs-bg', String(settings.overlayOpacity / 100));
      const key = `${settings.skipBack}/${settings.skipAhead}`;
      if (key === iconKey) return;
      iconKey = key;
      backBtn.innerHTML = S.skipIcon(-1, settings.skipBack);
      aheadBtn.innerHTML = S.skipIcon(1, settings.skipAhead);
      backBtn.title = `Back ${settings.skipBack} seconds`;
      aheadBtn.title = `Ahead ${settings.skipAhead} seconds`;
      backBtn.setAttribute('aria-label', backBtn.title);
      aheadBtn.setAttribute('aria-label', aheadBtn.title);
    }

    /** Show the skip buttons only where skipping works and there's room for them. */
    function setSkipVisible(width) {
      const on = settings.skipButtons && width >= MIN_SKIP_W && canSkip(current);
      pill.classList.toggle('noskip', !on);
    }

    function setLabel(media) {
      label.textContent = S.formatSpeed(media.playbackRate);
      const live = liveHeld(media);
      label.classList.toggle('live', live);
      const hint = 'Double-click to switch between 1x and your speed';
      label.title = live ? `Live stream detected: playing at 1x speed to prevent buffering\n${hint}` : hint;
    }

    const contains = (ancestor, node) => {
      for (let n = node; n; n = n.parentNode || n.host) if (n === ancestor) return true;
      return false;
    };

    /** The box the pill is placed in, and the top edge of the player's progress bar (if any). */
    function frameOf(video) {
      const now = performance.now();
      let c = barCache.get(video);
      if (!c || now - c.t > 1000) {
        c = { t: now, ...findPlayerParts(video) };
        barCache.set(video, c);
      }
      const box = c.box && c.box.isConnected ? c.box.getBoundingClientRect() : video.getBoundingClientRect();
      let barTop = null;
      if (c.bar && c.bar.isConnected) {
        const br = c.bar.getBoundingClientRect();
        if (br.width > 0 && br.height > 0) barTop = br.top;
      } else if (video.controls) {
        barTop = box.bottom - 48; // Chrome's built-in controls
      }
      return { box, barTop };
    }

    const PROGRESS_SELECTOR = [
      '[role="slider"]', 'input[type="range"]', 'progress',
      '[class*="progress" i]', '[class*="scrubber" i]', '[class*="seek" i]', '[class*="timeline" i]',
      '[aria-label*="seek" i]', '[aria-label*="progress" i]', '[data-testid*="progress" i]',
    ].join(',');

    function findPlayerParts(video) {
      // YouTube (including embeds): the player box and its control bar.
      const yt = video.closest('.html5-video-player');
      if (yt) {
        const bar = yt.querySelector('.ytp-progress-bar-container') || yt.querySelector('.ytp-chrome-bottom');
        return { box: yt, bar };
      }
      // Anything else: climb to the player wrapper (an ancestor about the
      // video's size) and look inside for a wide bar in its lower half.
      const vr = video.getBoundingClientRect();
      const up = (n) => n.parentElement || (n.getRootNode && n.getRootNode().host) || null;
      let wrapper = null;
      for (let n = up(video), i = 0; n && i < 8; n = up(n), i++) {
        const r = n.getBoundingClientRect();
        if (r.width > vr.width + 80 || r.height > vr.height + 140) break;
        wrapper = n;
      }
      const scopes = [];
      if (wrapper) scopes.push(wrapper);
      const vroot = video.getRootNode();
      if (vroot !== document && !scopes.some((s) => contains(s, vroot))) scopes.push(vroot);
      if (wrapper) {
        const sr = shadowOf(wrapper);
        if (sr) scopes.push(sr);
      }
      let bar = null;
      let barTop = Infinity;
      for (const scope of scopes) {
        let candidates;
        try {
          candidates = scope.querySelectorAll(PROGRESS_SELECTOR);
        } catch (_) {
          continue;
        }
        for (const el of candidates) {
          if (el === video || contains(el, video)) continue;
          const r = el.getBoundingClientRect();
          if (r.width < vr.width * 0.4 || r.height <= 0 || r.height > 48) continue; // skip volume sliders
          if (r.right < vr.left || r.left > vr.right) continue;
          if (r.top < vr.top + vr.height * 0.5 || r.top > vr.bottom + 4) continue;
          if (r.top < barTop) {
            bar = el;
            barTop = r.top;
          }
        }
      }
      return { box: null, bar };
    }

    /** The YouTube player to dock into, when docking applies to this video. */
    function dockPlayer(video) {
      if (!settings.ytDock) return null;
      const player = video.closest('.html5-video-player');
      if (!player || !player.querySelector('.ytp-chrome-controls')) return null;
      const btn = player.querySelector('.ytp-play-button');
      if (!btn || btn.getBoundingClientRect().height <= 0) return null; // controls not laid out (e.g. Shorts)
      return player;
    }

    function parentFor(video) {
      const player = dockPlayer(video);
      if (player) return player; // inside the player, so hovering the pill keeps YouTube's controls up
      const fs = document.fullscreenElement;
      if (fs && fs !== video && contains(fs, video)) return fs;
      return document.documentElement;
    }

    function setBox(x, y, absolute) {
      host.style.setProperty('position', absolute ? 'absolute' : 'fixed', 'important');
      host.style.setProperty('transform', `translate(${Math.round(x)}px, ${Math.round(y)}px)`, 'important');
    }

    const visibleRect = (el) => {
      const r = el && el.getBoundingClientRect();
      return r && r.width > 0 && r.height > 0 ? r : null;
    };

    /**
     * YouTube: sit in the control row under the progress bar, as tall as the
     * play button, and come and go with YouTube's own controls.
     */
    function placeDocked(player) {
      const pr = player.getBoundingClientRect();
      const btn = visibleRect(player.querySelector('.ytp-play-button'));
      const h = Math.round(Math.min(56, Math.max(26, btn.height)));
      host.style.setProperty('--qs-h', `${h}px`);
      setSkipVisible(pr.width);
      const pw = pill.offsetWidth;
      const ph = pill.offsetHeight;
      const gap = Math.round(h * 0.25);
      const where = settings.overlayPosition[1];
      let x;
      if (where === 'l') {
        let right = btn.right;
        for (const el of player.querySelectorAll('.ytp-left-controls > *')) {
          const r = visibleRect(el);
          if (r && r.right > right && r.right < pr.left + pr.width * 0.6) right = r.right;
        }
        x = right + gap - pr.left;
      } else if (where === 'r') {
        let left = pr.right;
        for (const el of player.querySelectorAll('.ytp-right-controls > *')) {
          const r = visibleRect(el);
          if (r && r.left < left) left = r.left;
        }
        x = left - gap - pw - pr.left;
      } else {
        x = (pr.width - pw) / 2;
      }
      const y = btn.top + (btn.height - ph) / 2 - pr.top;
      setBox(x, y, true);
      // Hide with the controls, unless the pointer is on the pill itself.
      const controlsHidden = player.classList.contains('ytp-autohide') && !overPill && performance.now() > flashUntil;
      pill.classList.toggle('dim', controlsHidden);
      pill.classList.remove('far'); // YouTube: always comes and goes with the player's controls
    }

    function placeFloating() {
      const { box, barTop } = frameOf(current);
      if (box.width < MIN_OVERLAY_W || box.height < MIN_OVERLAY_H) return false;
      host.style.setProperty('--qs-h', `${FLOAT_H}px`);
      pill.classList.remove('dim');
      setSkipVisible(box.width);
      const pw = pill.offsetWidth;
      const ph = pill.offsetHeight;
      const m = 12;
      const [v, h] = settings.overlayPosition;
      let x;
      if (h === 'l') x = box.left + m;
      else if (h === 'r') x = box.right - pw - m;
      else x = box.left + (box.width - pw) / 2;
      let y;
      if (v === 't') y = box.top + m;
      else if (v === 'm') y = box.top + (box.height - ph) / 2;
      else {
        // Bottom: sit just above the progress bar when the player has one.
        const floor = barTop != null && barTop > box.top + box.height * 0.4 ? Math.min(barTop, box.bottom) - 8 : box.bottom - m;
        y = floor - ph;
      }
      // Keep it on screen when the video is partly scrolled out of view.
      x = Math.min(Math.max(x, 4), window.innerWidth - pw - 4);
      y = Math.min(Math.max(y, 4), window.innerHeight - ph - 4);
      setBox(x, y, false);
      // "Near the pill": stay invisible until the pointer comes close to it.
      const near = !!pointer &&
        pointer.x >= x - NEAR_PX && pointer.x <= x + pw + NEAR_PX &&
        pointer.y >= y - NEAR_PX && pointer.y <= y + ph + NEAR_PX;
      const now = performance.now();
      if (!near) nearSince = 0;
      else if (!nearSince) nearSince = now;
      const revealed = near && now - nearSince >= NEAR_DELAY_MS;
      const far = overlayMode === 'near' && !revealed && !overPill && now > flashUntil;
      pill.classList.toggle('far', far);
      return true;
    }

    function place() {
      raf = 0;
      if (!visible || !current) return;
      if (!current.isConnected || document.fullscreenElement === current) return hide(true);
      const parent = parentFor(current);
      if (host.parentNode !== parent) parent.appendChild(host);
      if (parent.matches && parent.matches('.html5-video-player') && dockPlayer(current) === parent) placeDocked(parent);
      else if (!placeFloating()) return hide(true);
      raf = requestAnimationFrame(place);
    }

    function show(video) {
      if (!enabledHere() || !(video instanceof HTMLVideoElement)) return;
      if (!host) build();
      clearTimeout(hideTimer);
      if (current !== video) {
        current = video;
        setLabel(video);
      }
      if (!visible) {
        visible = true;
        if (!host.isConnected) parentFor(video).appendChild(host);
        place(); // position before fading in, so it never flies across the screen
        requestAnimationFrame(() => visible && pill.classList.add('show'));
      }
      if (!raf) raf = requestAnimationFrame(place);
    }

    function hide(now = false) {
      clearTimeout(hideTimer);
      const go = () => {
        if (hovered && hovered === current && !now) return;
        if (performance.now() < flashUntil && !now) {
          hideTimer = setTimeout(go, flashUntil - performance.now());
          return;
        }
        visible = false;
        overPill = false;
        nearSince = 0;
        if (pill) pill.classList.remove('show');
        cancelAnimationFrame(raf);
        raf = 0;
      };
      if (now) go();
      else hideTimer = setTimeout(go, HIDE_DELAY_MS);
    }

    function enabledHere() {
      return ready && active && overlayMode !== 'off';
    }

    return {
      get host() {
        return host;
      },
      get hovered() {
        return hovered;
      },
      hover(video) {
        if (video === hovered) return;
        hovered = video;
        if (video) show(video);
        else hide();
      },
      flash(media) {
        if (!(media instanceof HTMLVideoElement)) return;
        flashUntil = performance.now() + FLASH_MS;
        show(media);
        if (hovered !== media) hide();
      },
      refresh(media) {
        if (media === current && label) setLabel(media);
      },
      sync() {
        // Settings changed: restyle, and drop the pill if it's no longer wanted here.
        applyStyleSettings();
        if (!enabledHere()) hide(true);
        else {
          if (current && label) setLabel(current);
          if (hovered && hovered.isConnected && !visible) show(hovered); // turned back on under the pointer
        }
      },
    };
  })();

  // Videos are usually covered by the player's own layers, so hover is worked
  // out from the pointer position rather than mouseenter on the <video>.
  let pointer = null;
  let hoverQueued = false;
  function checkHover() {
    hoverQueued = false;
    if (!pointer) return overlay.hover(null);
    const { x, y } = pointer;
    let hit = null;
    let hitArea = Infinity;
    for (const m of liveMedia()) {
      if (!(m instanceof HTMLVideoElement)) continue;
      const r = m.closest('.html5-video-player')?.getBoundingClientRect() || m.getBoundingClientRect();
      if (r.width < MIN_OVERLAY_W || r.height < MIN_OVERLAY_H) continue;
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
      const area = r.width * r.height;
      if (area < hitArea) {
        hit = m; // the smallest match wins, e.g. a picture-in-picture video over a larger one
        hitArea = area;
      }
    }
    overlay.hover(hit);
  }
  window.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType === 'touch') return;
      pointer = { x: e.clientX, y: e.clientY };
      if (!hoverQueued) {
        hoverQueued = true;
        requestAnimationFrame(checkHover);
      }
    },
    { capture: true, passive: true }
  );
  // Left the window (or this frame).
  window.addEventListener(
    'mouseout',
    (e) => {
      if (!e.relatedTarget) {
        pointer = null;
        overlay.hover(null);
      }
    },
    true
  );
  // Re-check after scrolling moves a video out from under a still pointer.
  window.addEventListener('scroll', () => pointer && !hoverQueued && ((hoverQueued = true), requestAnimationFrame(checkHover)), {
    capture: true,
    passive: true,
  });

  // -------------------------------------------------------------- messages

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'qs-status') {
      // Only the top frame answers, so the popup gets one reply per tab.
      if (window !== window.top) return;
      const media = liveMedia();
      const playing = media.find((m) => !m.paused) || media[0];
      sendResponse({
        host: pageHost,
        count: media.length,
        rate: playing ? playing.playbackRate : null,
        live: !!playing && liveHeld(playing),
      });
    } else if (msg.type === 'qs-adjust') {
      const rate = adjust(msg.action);
      if (rate != null) sendResponse({ rate });
    } else if (msg.type === 'qs-skip') {
      const t = skip(msg.dir < 0 ? -1 : 1);
      if (t != null) sendResponse({ time: t });
    }
  });

  // ------------------------------------------------------------- settings

  function update(stored) {
    if (saveTimer) return; // our own site-speed write is pending; it wins
    const prevTarget = target;
    settings = S.normalizeSettings(stored);
    const site = S.siteState(settings, pageHost);
    active = site.active;
    siteSpeed = site.speed;
    target = site.enforce ? site.speed : null;
    overlayMode = S.overlayMode(settings, pageHost);
    ready = true;
    for (const media of allMedia()) {
      const st = stateOf(media);
      if (prevTarget !== target) {
        // A new site speed (from the popup or settings) applies to every
        // video on the page, including ones given a speed in the player.
        st.fights = 0;
        st.userRate = null;
        if (target == null && prevTarget != null && Math.abs(media.playbackRate - prevTarget) < EPS) {
          setRate(media, 1);
        }
      }
      apply(media);
    }
    overlay.sync();
  }

  const reload = () => Store.load().then(update, () => {});
  reload();
  Store.onChange(reload);

  observe(document);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => scan(document), { once: true });
  }
})();
