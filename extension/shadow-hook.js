// Runs in the page's own JavaScript world, for the two things the
// isolated-world content script can't do from where it sits.

// 1. Shadow roots attached after load can't be seen by a MutationObserver,
//    so announce each new one to the content script, which then watches it
//    for <video>s.
(() => {
  'use strict';
  const proto = Element.prototype;
  const original = proto.attachShadow;
  // No marker left on the page to check for a second copy (one would let
  // sites detect Play Nice): a second copy, after an update, only announces
  // each shadow root twice, which the content script ignores.
  if (typeof original !== 'function') return;
  const wrapped = function attachShadow(init) {
    const root = original.call(this, init);
    try {
      this.dispatchEvent(new CustomEvent('playnice:shadow', { bubbles: true, composed: true }));
    } catch (_) { /* never break the page */ }
    return root;
  };
  Object.defineProperty(wrapped, 'name', { value: 'attachShadow' });
  Object.defineProperty(wrapped, 'length', { value: original.length });
  // Some sites' scripts check that built-ins look untouched and misbehave if not.
  wrapped.toString = () => original.toString();
  proto.attachShadow = wrapped;
})();

// 2. "Force unmute" sites: some players (x.com's, for one) mute a video
//    again from their own code as soon as it has sound. While the content
//    script says so (a playnice:unmute event, only on those sites), the
//    page's "muted" setter is wrapped:
//    - a page script that mutes a playing video with sound is ignored,
//      unless in the last second the viewer clicked on or beside that video
//      (its mute button) or pressed a key;
//    - a page script that unmutes a playing video before the viewer has
//      clicked or typed anything is held back: Chrome would pause the video
//      instead (and log a warning). It plays on muted; Force unmute adds the
//      sound after the first click.
//    Everywhere else the setter is left exactly as it was, so a site's own
//    warnings stay the site's. The content script's changes don't pass through here.
(() => {
  'use strict';
  const proto = HTMLMediaElement.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, 'muted');
  if (!desc || !desc.set || !desc.configurable) return;
  // A copy already running here (after an update) may have the setter
  // wrapped right now; wrapping that again would lose the real one. Checked
  // this way rather than with a marker the page could see.
  if (!/\[native code\]\s*\}$/.test(Function.prototype.toString.call(desc.set))) return;
  const USER_MUTE_MS = 1000;
  let lastInput = -Infinity;
  let lastPoint = null; // where the latest click was; null for a key press
  const onInput = (e) => {
    lastInput = performance.now();
    lastPoint = e.type === 'keydown' ? null : { x: e.clientX, y: e.clientY };
  };
  // A key press, or a click on or beside this video (its mute button), just now.
  const viewerActed = (video) => {
    if (performance.now() - lastInput > USER_MUTE_MS) return false;
    if (!lastPoint) return true;
    const r = video.getBoundingClientRect();
    const pad = 48;
    return lastPoint.x >= r.left - pad && lastPoint.x <= r.right + pad && lastPoint.y >= r.top - pad && lastPoint.y <= r.bottom + pad;
  };
  addEventListener('pointerdown', onInput, true);
  addEventListener('keydown', onInput, true);

  const set = function (value) {
    try {
      if (this instanceof HTMLVideoElement && !this.paused) {
        const muted = desc.get.call(this);
        // The site re-muting a video the viewer wants to hear. Its own sound
        // icon still thinks the video is muted (Instagram's Reels): tell the
        // content script, which presses the site's unmute button so the two
        // agree again.
        if (value && !muted && !viewerActed(this)) {
          try {
            this.dispatchEvent(new CustomEvent('playnice:remute', { bubbles: true, composed: true }));
          } catch (_) { /* never break the page */ }
          return;
        }
        // The site unmuting before the page may play sound: Chrome would pause it.
        if (!value && muted && navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
      }
    } catch (_) { /* fall through to the real setter */ }
    desc.set.call(this, value);
  };

  // Wrapped only while the content script says so; the original setter
  // otherwise. An event rather than a mark on the page, so a site can't read
  // this setting off its own document at any time.
  let wrapped = false;
  addEventListener('playnice:unmute', (e) => {
    const want = e.detail === true;
    if (want === wrapped) return;
    wrapped = want;
    try {
      Object.defineProperty(proto, 'muted', want ? { ...desc, set } : desc);
    } catch (_) { /* leave it */ }
  }, true);
})();

// 3. YouTube (the site and its embeds, as on apnews.com): the player itself
//    knows whether the video is live, whatever its controls look like. Mark
//    the player with data-playnice-live for the content script, which
//    can't call the player's own functions from its isolated world.
(() => {
  'use strict';
  if (!/(^|\.)(youtube\.com|youtube-nocookie\.com)$/.test(location.hostname)) return;
  const isLive = (player) => {
    try {
      const data = typeof player.getVideoData === 'function' ? player.getVideoData() : null;
      if (data && data.isLive) return true;
      const response = typeof player.getPlayerResponse === 'function' ? player.getPlayerResponse() : null;
      return !!(response && response.videoDetails && response.videoDetails.isLive);
    } catch (_) {
      return false;
    }
  };
  setInterval(() => {
    for (const player of document.querySelectorAll('.html5-video-player')) {
      const live = isLive(player);
      if (live !== player.hasAttribute('data-playnice-live')) player.toggleAttribute('data-playnice-live', live);
    }
  }, 1000);
})();
