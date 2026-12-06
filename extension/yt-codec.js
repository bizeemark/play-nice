// YouTube video format (codec). Runs in the page's own JavaScript world on
// youtube.com (and YouTube embeds), from the very start, because YouTube's
// player picks a format by asking the page's MediaSource, media elements and
// navigator.mediaCapabilities what the browser can play. Answering "no" for a
// format steers the player to another one; H.264 is never refused, since
// every YouTube video has it, so a video always has something to play.
//
// content.js says which formats to allow with a playnice:codec-want event:
//   'site'     leave it to YouTube (nothing refused)
//   'hardware' refuse AV1 and VP9 where Chrome can't decode them in hardware
//              (navigator.mediaCapabilities says they aren't power efficient)
//   'noav1'    refuse AV1
//   'h264'     refuse AV1 and VP9: H.264 only (YouTube has it up to 1080p)
// It takes effect from the next video the player loads.
//
// It tells content.js the format of the video playing now with a
// playnice:codec event, detail "<h264|vp9|av1|other>|<hw|sw|?>".
// Nothing is left on the page for sites to see: the patched functions are
// proxies of the browser's own, so they still read as native code.
(() => {
  'use strict';

  let want = 'site';
  let retired = false;
  // Formats Chrome can play but not decode in hardware here (filled in by probe()).
  const slow = { av1: null, vp9: null, h264: null };

  // After an update Play Nice injects a new copy into open YouTube tabs; the
  // old copy, still hooked in, stands down and lets everything through.
  try {
    dispatchEvent(new CustomEvent('playnice:codec-new'));
  } catch (_) { /* never break the page */ }
  addEventListener('playnice:codec-new', () => (retired = true));

  /** 'av1', 'vp9', 'h264', or '' for a type that isn't one of them (or isn't video). */
  function kind(type) {
    if (typeof type !== 'string' || !/^\s*video\//i.test(type)) return '';
    return codecKind(type);
  }
  /** The same for a bare codec name, such as "av01.0.13M.08". */
  function codecKind(type) {
    if (/av01/i.test(type)) return 'av1';
    if (/vp0?9/i.test(type)) return 'vp9';
    if (/avc1|avc3|h264/i.test(type)) return 'h264';
    return '';
  }

  /** Whether to tell the player this video type can't be played. */
  function refused(type) {
    if (retired) return false;
    const k = kind(type);
    if (k !== 'av1' && k !== 'vp9') return false; // H.264 (and audio) always allowed
    if (want === 'h264') return true;
    if (want === 'noav1') return k === 'av1';
    if (want === 'hardware') return slow[k] === true;
    return false;
  }

  // Wraps `obj[name]` in a proxy of itself: reads as the browser's own function.
  function hook(obj, name, apply) {
    const original = obj && obj[name];
    if (typeof original !== 'function') return null;
    try {
      obj[name] = new Proxy(original, { apply });
    } catch (_) { /* never break the page */ }
    return original;
  }

  const MS = globalThis.MediaSource;
  hook(MS, 'isTypeSupported', (target, self, args) => (refused(args[0]) ? false : Reflect.apply(target, self, args)));
  hook(globalThis.HTMLMediaElement && HTMLMediaElement.prototype, 'canPlayType', (target, self, args) =>
    refused(args[0]) ? '' : Reflect.apply(target, self, args));
  const MC = globalThis.MediaCapabilities && MediaCapabilities.prototype;
  const decodingInfo = hook(MC, 'decodingInfo', (target, self, args) => {
    const config = args[0];
    if (config && config.video && refused(config.video.contentType)) {
      return Promise.resolve({ supported: false, smooth: false, powerEfficient: false, configuration: config });
    }
    return Reflect.apply(target, self, args);
  });

  // Which formats Chrome decodes in hardware here: 1080p at 30 fps, as YouTube streams it.
  const PROBES = {
    av1: 'video/mp4; codecs="av01.0.08M.08"',
    vp9: 'video/webm; codecs="vp09.00.40.08"',
    h264: 'video/mp4; codecs="avc1.640028"',
  };
  if (decodingInfo && navigator.mediaCapabilities) {
    for (const [k, contentType] of Object.entries(PROBES)) {
      Reflect.apply(decodingInfo, navigator.mediaCapabilities, [{
        type: 'media-source',
        video: { contentType, width: 1920, height: 1080, bitrate: 4000000, framerate: 30 },
      }]).then((info) => {
        slow[k] = !info.supported || !info.powerEfficient;
        report();
      }, () => {});
    }
  }

  // The format playing now. YouTube's own player says, as in its "Stats for
  // nerds" (e.g. "av01.0.13M.08 (401) / opus (251)"); else the last video type
  // a stream was opened or switched to (players switch with changeType).
  let playing = '';
  function fromPlayer() {
    const p = document.getElementById('movie_player');
    if (!p || typeof p.getStatsForNerds !== 'function') return '';
    try {
      const codecs = String((p.getStatsForNerds() || {}).codecs || '');
      const video = codecs.split('/')[0].trim();
      return video ? codecKind(video) || 'other' : '';
    } catch (_) {
      return '';
    }
  }
  function report() {
    if (retired) return;
    playing = fromPlayer() || playing;
    if (!playing) return;
    const hw = slow[playing] == null ? '?' : slow[playing] ? 'sw' : 'hw';
    try {
      document.dispatchEvent(new CustomEvent('playnice:codec', { detail: `${playing}|${hw}`, bubbles: true }));
    } catch (_) { /* never break the page */ }
  }
  const opened = (type) => {
    if (!/^\s*video\//i.test(String(type))) return;
    playing = kind(type) || 'other';
    setTimeout(report, 0); // the player's own stats catch up after this call
  };
  hook(MS && MS.prototype, 'addSourceBuffer', (target, self, args) => {
    const buffer = Reflect.apply(target, self, args);
    opened(args[0]);
    return buffer;
  });
  hook(globalThis.SourceBuffer && SourceBuffer.prototype, 'changeType', (target, self, args) => {
    const out = Reflect.apply(target, self, args);
    opened(args[0]);
    return out;
  });

  addEventListener('playnice:codec-want', (e) => {
    const next = typeof e.detail === 'string' ? e.detail : 'site';
    if (/^(site|hardware|noav1|h264)$/.test(next)) want = next;
  });
  // The popup may ask again after it opens: say what's playing.
  addEventListener('playnice:codec-ask', report);
})();
