// YouTube video quality. Runs in the page's own JavaScript world on
// youtube.com (and YouTube embeds), because only page scripts can reach the
// player's own methods (getAvailableQualityLevels, setPlaybackQualityRange).
//
// content.js says which quality to use with a playnice:quality event:
// 'auto' (leave it to YouTube), 'best', or a height such as '1080'. Each new
// video in the main player starts at that quality, or the nearest one below
// it that the video has. A quality the viewer picks in YouTube's own menu
// stays until the next video. Hover previews on the feed have their own
// player and are left alone. Nothing is left on the page for sites to see.
(() => {
  'use strict';

  // YouTube's names for its quality levels, and their heights.
  const HEIGHT = {
    highres: 4320,
    hd2880: 2880,
    hd2160: 2160,
    hd1440: 1440,
    hd1080: 1080,
    hd720: 720,
    large: 480,
    medium: 360,
    small: 240,
    tiny: 144,
  };
  const TRY_EVERY = 250; // ms between tries while the player gets ready
  const TRIES = 40; // ~10 s

  let want = 'auto';
  let doneFor = ''; // the video id the quality was last set for
  let timer = 0;
  let retired = false;

  // After an update Play Nice injects a new copy into open YouTube tabs; the
  // old copy, still listening, stands down so the two never disagree.
  try {
    dispatchEvent(new CustomEvent('playnice:quality-new'));
  } catch (_) { /* never break the page */ }
  addEventListener('playnice:quality-new', () => {
    retired = true;
    clearInterval(timer);
  });

  /** The level to ask for: the highest at or below `choice`, or the lowest there is. */
  function pick(levels, choice) {
    const known = levels.filter((l) => l in HEIGHT).sort((a, b) => HEIGHT[b] - HEIGHT[a]);
    if (!known.length) return null;
    if (choice === 'best') return known[0];
    const max = Number(choice);
    return known.find((l) => HEIGHT[l] <= max) || known[known.length - 1];
  }

  /** The main player (watch page, miniplayer or embed), once its methods are there. */
  function player() {
    const p = document.getElementById('movie_player');
    return p && typeof p.getAvailableQualityLevels === 'function' && typeof p.setPlaybackQualityRange === 'function'
      ? p
      : null;
  }

  /** Sets this video's quality. True when there's nothing more to do. */
  function setNow(force) {
    const p = player();
    if (!p) return false;
    if (p.classList.contains('ad-showing')) return false; // waits for the video after the ad
    let id = '';
    try {
      id = (p.getVideoData && p.getVideoData() || {}).video_id || '';
    } catch (_) { /* not ready */ }
    if (!id) return false;
    if (!force && id === doneFor) return true;
    if (want === 'auto') {
      // Back to YouTube's own choice: only undo a quality set by us, and only
      // when told to (force), so a quality the viewer picked stays.
      if (force) {
        try {
          p.setPlaybackQualityRange('auto', 'auto');
        } catch (_) { /* older player: the next video is YouTube's choice anyway */ }
      }
      doneFor = id;
      return true;
    }
    let levels = [];
    try {
      levels = p.getAvailableQualityLevels() || [];
    } catch (_) { /* not ready */ }
    const level = pick(levels, want);
    if (!level) return false; // the levels show once the video starts loading
    try {
      p.setPlaybackQualityRange(level, level);
    } catch (_) {
      return false;
    }
    doneFor = id;
    return true;
  }

  /** Keeps trying for a few seconds, since the levels only show once the video loads. */
  function schedule(force = false) {
    clearInterval(timer);
    if (retired) return;
    if (setNow(force)) return;
    let tries = 0;
    timer = setInterval(() => {
      if (setNow(force) || ++tries > TRIES) clearInterval(timer);
    }, TRY_EVERY);
  }

  const inMainPlayer = (e) => e.target instanceof HTMLVideoElement && !!e.target.closest('#movie_player');

  // Media events don't bubble: caught on the way down instead.
  for (const type of ['loadedmetadata', 'playing']) {
    document.addEventListener(type, (e) => {
      if (inMainPlayer(e)) schedule();
    }, true);
  }
  document.addEventListener('yt-navigate-finish', () => schedule());

  addEventListener('playnice:quality', (e) => {
    const next = typeof e.detail === 'string' ? e.detail : 'auto';
    if (!/^(auto|best|\d{3,4})$/.test(next) || next === want) return;
    want = next;
    schedule(true); // applies to the video playing now, if there is one
  });
})();
