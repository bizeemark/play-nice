// Runs in the page's own JavaScript world, for the two things the
// isolated-world content script can't do from where it sits.

// 1. Shadow roots attached after load can't be seen by a MutationObserver,
//    so announce each new one to the content script, which then watches it
//    for <video>s.
(() => {
  'use strict';
  const proto = Element.prototype;
  const original = proto.attachShadow;
  if (typeof original !== 'function' || original.__speedrunner) return;
  const wrapped = function attachShadow(init) {
    const root = original.call(this, init);
    try {
      this.dispatchEvent(new CustomEvent('speedrunner:shadow', { bubbles: true, composed: true }));
    } catch (_) { /* never break the page */ }
    return root;
  };
  Object.defineProperty(wrapped, '__speedrunner', { value: true });
  Object.defineProperty(wrapped, 'name', { value: 'attachShadow' });
  Object.defineProperty(wrapped, 'length', { value: original.length });
  wrapped.toString = () => original.toString();
  proto.attachShadow = wrapped;
})();

// 2. "Force unmute" sites: some players (x.com's, for one) mute a video
//    again from their own code as soon as it has sound. While the content
//    script marks the page with data-speedrunner-unmute, a page script that
//    mutes a playing video with sound is ignored, unless in the last second
//    the viewer clicked on or beside that video (its mute button) or pressed a key.
//    The content script's own changes don't pass through here.
(() => {
  'use strict';
  const proto = HTMLMediaElement.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, 'muted');
  if (!desc || !desc.set || !desc.configurable || desc.set.__speedrunner) return;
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

  const root = document.documentElement;
  const set = function (value) {
    try {
      if (
        value &&
        this instanceof HTMLVideoElement &&
        !this.paused &&
        !desc.get.call(this) &&
        !viewerActed(this) &&
        (root || document.documentElement).hasAttribute('data-speedrunner-unmute')
      ) {
        return; // the site re-muting a video the viewer wants to hear
      }
    } catch (_) { /* fall through to the real setter */ }
    desc.set.call(this, value);
  };
  Object.defineProperty(set, '__speedrunner', { value: true });
  Object.defineProperty(proto, 'muted', { ...desc, set });
})();

// 3. YouTube (the site and its embeds, as on apnews.com): the player itself
//    knows whether the video is live, whatever its controls look like. Mark
//    the player with data-speedrunner-live for the content script, which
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
      if (live !== player.hasAttribute('data-speedrunner-live')) player.toggleAttribute('data-speedrunner-live', live);
    }
  }, 1000);
})();
