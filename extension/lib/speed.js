// Play Nice — shared, side-effect-free settings logic.
// Loaded by the content script, popup, options page, service worker and the
// Node unit tests, so it must not touch `chrome.*` or the DOM.
(function (root) {
  'use strict';

  const MIN_SPEED = 0.1;
  const MAX_SPEED = 16; // Chrome rejects playbackRate outside [0.0625, 16].
  const OFF = 'off'; // Site rule value meaning "leave this site's videos alone".

  const DEFAULTS = Object.freeze({
    enabled: true,
    defaultSpeed: 1,
    step: 0.25,
    includeAudio: false,
    respectManual: true,
    minDuration: 0, // seconds; 0 = speed up every video
    overlay: true, // the − 1.5x + pill shown while hovering a video
    overlayPosition: 'tr',
    overlayReveal: 'near', // 'near': only when the pointer is near the pill itself; 'video': anywhere over the video; 'always'
    overlayOpacity: 30, // % opacity of the pill's dark background, like YouTube's own controls
    ytDock: true, // on YouTube, sit in the control row under the progress bar
    dockOther: false, // elsewhere, try the player's own control row first (falling back to the site's position)
    siteDock: Object.freeze({}), // per-site exception to dockOther: { "cbsnews.com": "off" } ('on' or 'off')
    skipButtons: true, // ⟲15 and ⟳30 at the ends of the pill
    skipBack: 15, // seconds
    skipAhead: 30, // seconds
    liveNormal: true, // play live streams at 1x, whatever the site's speed
    gifNormal: true, // play GIFs (short, silent, looping videos) at 1x
    rememberPosition: false, // pick videos up where they were left, for 24 hours
    easeOnBuffer: false, // drop a step when a video above 1x keeps buffering
    siteRules: Object.freeze({}), // { "youtube.com": 2, "example.org": "off" }
    siteOverlay: Object.freeze({}), // per-site overlay mode, overriding the above: { "reddit.com": "near" }
    sitePosition: Object.freeze({}), // per-site pill position, overriding overlayPosition: { "x.com": "bl" }
    unmuteSites: Object.freeze({}), // sites whose videos start with sound: { "x.com": true }
    muteSites: Object.freeze({}), // sites whose videos are always muted: { "example.com": true }
    autoplaySites: Object.freeze({}), // sites whose videos play when they're on screen: { "facebook.com": true }
    theaterSites: Object.freeze({}), // sites switched to theater view on each video page: { "youtube.com": true }
    blockAutoplaySites: Object.freeze({}), // sites whose videos wait for the viewer to press play: { "example.com": true }
    noNextSites: Object.freeze({}), // sites whose players shouldn't start the next video by themselves: { "apnews.com": true }
    standardSites: Object.freeze({}), // sites switched out of theater view on each video page: { "youtube.com": true }
    liveOffSites: Object.freeze({}), // sites where nothing is treated as a live stream: { "abcnews.com": true }
    hideChatSites: Object.freeze({}), // sites whose live chat is closed on each video page: { "rumble.com": true }
    noReplayAll: false, // stop videos replaying when they finish, on every site
    noReplaySites: Object.freeze({}), // per-site exceptions to the above: { "instagram.com": true, "x.com": false }
  });

  const PRESETS = Object.freeze([1, 1.25, 1.5, 1.75, 2, 2.5, 3]);

  // Overlay anchors: first letter is vertical (top/middle/bottom), second horizontal.
  const POSITIONS = Object.freeze(['tl', 'tc', 'tr', 'ml', 'mr', 'bl', 'bc', 'br']);
  // Per site there's one more: in the player's own control bar ("dock"),
  // beside its time display, falling back to floating at the bottom.
  const SITE_POSITIONS = Object.freeze([...POSITIONS, 'dock']);

  const POSITION_NAMES = Object.freeze({
    tl: 'Top left', tc: 'Top center', tr: 'Top right',
    ml: 'Middle left', mr: 'Middle right',
    bl: 'Bottom left', bc: 'Bottom center', br: 'Bottom right',
    dock: 'In the player’s controls',
  });

  // How the overlay appears: not at all, over the whole video, or only near the pill.
  // 'always': shown on the main video on screen without the pointer anywhere near.
  const OVERLAY_MODES = Object.freeze(['off', 'video', 'near', 'always']);
  const REVEALS = Object.freeze(['video', 'near', 'always']);

  const MAX_SKIP = 600; // seconds

  // Durations players use for "live, no end": Infinity, or a huge stand-in
  // such as 2^30 s (Twitch, Amazon IVS). No real video runs past ~115 days.
  const LIVE_DURATION = 1e7;

  function round(n, places = 2) {
    const f = 10 ** places;
    return Math.round(n * f) / f;
  }

  function clampSpeed(value, fallback = DEFAULTS.defaultSpeed) {
    const n = typeof value === 'string' ? parseFloat(value) : value;
    if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return fallback;
    return round(Math.min(MAX_SPEED, Math.max(MIN_SPEED, n)));
  }

  function formatSpeed(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
    return `${round(value).toString()}x`;
  }

  /** Lower-cased hostname with any leading "www." removed; "" if unusable. */
  function normalizeHost(input) {
    if (typeof input !== 'string') return '';
    let s = input.trim().toLowerCase();
    if (!s) return '';
    // Accept pasted URLs as well as bare hostnames.
    if (/^[a-z][a-z0-9+.-]*:\/\//.test(s)) {
      try {
        s = new URL(s).hostname;
      } catch (_) {
        return '';
      }
    } else {
      s = s.split(/[/?#]/)[0].replace(/:\d+$/, '');
    }
    s = s.replace(/^\*\./, '').replace(/^www\./, '').replace(/\.$/, '');
    if (!/^[a-z0-9.-]+$/.test(s) || s.startsWith('.') || s.includes('..')) return '';
    return s;
  }

  function normalizeRule(value) {
    if (value === OFF) return OFF;
    const n = typeof value === 'string' ? parseFloat(value) : value;
    if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return undefined;
    return clampSpeed(n);
  }

  /** Merge stored values over the defaults, dropping anything malformed. */
  function normalizeSettings(stored) {
    const s = stored && typeof stored === 'object' ? stored : {};
    const rules = {};
    if (s.siteRules && typeof s.siteRules === 'object') {
      for (const [host, value] of Object.entries(s.siteRules)) {
        const h = normalizeHost(host);
        const v = normalizeRule(value);
        if (h && v !== undefined) rules[h] = v;
      }
    }
    const siteOverlay = {};
    if (s.siteOverlay && typeof s.siteOverlay === 'object') {
      for (const [host, mode] of Object.entries(s.siteOverlay)) {
        const h = normalizeHost(host);
        if (h && OVERLAY_MODES.includes(mode)) siteOverlay[h] = mode;
      }
    }
    const siteDock = {};
    if (s.siteDock && typeof s.siteDock === 'object') {
      for (const [host, v] of Object.entries(s.siteDock)) {
        const h = normalizeHost(host);
        if (h && (v === 'on' || v === 'off')) siteDock[h] = v;
      }
    }
    const sitePosition = {};
    if (s.sitePosition && typeof s.sitePosition === 'object') {
      for (const [host, pos] of Object.entries(s.sitePosition)) {
        const h = normalizeHost(host);
        if (h && SITE_POSITIONS.includes(pos)) sitePosition[h] = pos;
      }
    }
    // { host: true } site lists (an array of hosts is accepted too).
    const siteSet = (value) => {
      const out = {};
      const list = Array.isArray(value)
        ? value
        : value && typeof value === 'object'
          ? Object.keys(value).filter((h) => value[h] === true)
          : [];
      for (const host of list) {
        const h = normalizeHost(host);
        if (h) out[h] = true;
      }
      return out;
    };
    const unmuteSites = siteSet(s.unmuteSites);
    const muteSites = siteSet(s.muteSites);
    const autoplaySites = siteSet(s.autoplaySites);
    const theaterSites = siteSet(s.theaterSites);
    const hideChatSites = siteSet(s.hideChatSites);
    const liveOffSites = siteSet(s.liveOffSites);
    const standardSites = siteSet(s.standardSites);
    const blockAutoplaySites = siteSet(s.blockAutoplaySites);
    const noNextSites = siteSet(s.noNextSites);
    const noReplaySites = {};
    if (s.noReplaySites && typeof s.noReplaySites === 'object') {
      for (const [host, on] of Object.entries(s.noReplaySites)) {
        const h = normalizeHost(host);
        if (h && typeof on === 'boolean') noReplaySites[h] = on;
      }
    }
    const skip = (v, d) => {
      const n = Math.round(Number(v));
      return v !== null && v !== '' && Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_SKIP) : d;
    };
    const bool = (k) => (typeof s[k] === 'boolean' ? s[k] : DEFAULTS[k]);
    const minDuration = Number(s.minDuration);
    const step = Number(s.step);
    return {
      enabled: typeof s.enabled === 'boolean' ? s.enabled : DEFAULTS.enabled,
      defaultSpeed: clampSpeed(s.defaultSpeed, DEFAULTS.defaultSpeed),
      step: Number.isFinite(step) && step >= 0.05 && step <= 4 ? round(step) : DEFAULTS.step,
      includeAudio: typeof s.includeAudio === 'boolean' ? s.includeAudio : DEFAULTS.includeAudio,
      respectManual: typeof s.respectManual === 'boolean' ? s.respectManual : DEFAULTS.respectManual,
      minDuration: Number.isFinite(minDuration) && minDuration > 0 ? Math.min(minDuration, 36000) : 0,
      overlay: typeof s.overlay === 'boolean' ? s.overlay : DEFAULTS.overlay,
      overlayOpacity: Number.isFinite(Number(s.overlayOpacity)) && s.overlayOpacity !== null && s.overlayOpacity !== ''
        ? Math.round(Math.min(100, Math.max(0, Number(s.overlayOpacity))))
        : DEFAULTS.overlayOpacity,
      ytDock: typeof s.ytDock === 'boolean' ? s.ytDock : DEFAULTS.ytDock,
      dockOther: bool('dockOther'),
      siteDock,
      overlayPosition: POSITIONS.includes(s.overlayPosition) ? s.overlayPosition : DEFAULTS.overlayPosition,
      overlayReveal: REVEALS.includes(s.overlayReveal) ? s.overlayReveal : DEFAULTS.overlayReveal,
      skipButtons: bool('skipButtons'),
      skipBack: skip(s.skipBack, DEFAULTS.skipBack),
      skipAhead: skip(s.skipAhead, DEFAULTS.skipAhead),
      liveNormal: bool('liveNormal'),
      gifNormal: bool('gifNormal'),
      rememberPosition: bool('rememberPosition'),
      easeOnBuffer: bool('easeOnBuffer'),
      siteRules: rules,
      siteOverlay,
      sitePosition,
      unmuteSites,
      muteSites,
      autoplaySites,
      theaterSites,
      hideChatSites,
      liveOffSites,
      standardSites,
      blockAutoplaySites,
      noNextSites,
      noReplayAll: bool('noReplayAll'),
      noReplaySites,
    };
  }

  /**
   * The site rule key that applies to `hostname`: an exact match, else the
   * most specific parent domain ("m.youtube.com" falls back to "youtube.com").
   */
  function matchRule(siteRules, hostname) {
    const host = normalizeHost(hostname);
    if (!host || !siteRules) return null;
    const parts = host.split('.');
    for (let i = 0; i < parts.length; i++) {
      const candidate = parts.slice(i).join('.');
      if (Object.prototype.hasOwnProperty.call(siteRules, candidate)) return candidate;
    }
    return null;
  }

  /**
   * The key a new site speed is saved under: roughly the registrable domain,
   * so "m.youtube.com" and "www.youtube.com" share "youtube.com" and
   * "news.bbc.co.uk" becomes "bbc.co.uk".
   */
  function siteKey(hostname) {
    const host = normalizeHost(hostname);
    if (!host) return '';
    if (/^\d+(\.\d+){3}$/.test(host) || !host.includes('.')) return host; // IPv4, localhost
    const parts = host.split('.');
    const n = parts.length;
    const twoPartSuffix = n >= 3 && parts[n - 1].length === 2 && parts[n - 2].length <= 3; // co.uk, com.au
    return parts.slice(twoPartSuffix ? -3 : -2).join('.');
  }

  /** Rule key that controls `hostname` now, or the key a new rule would use. */
  function ruleKeyFor(siteRules, hostname) {
    return matchRule(siteRules, hostname) || siteKey(hostname);
  }

  function isExcluded(settings, hostname) {
    const key = matchRule(settings && settings.siteRules, hostname);
    return !!key && settings.siteRules[key] === OFF;
  }

  /** Speed to apply on `hostname`, or null when Play Nice should not touch it. */
  function resolveSpeed(settings, hostname) {
    if (!settings || !settings.enabled) return null;
    const key = matchRule(settings.siteRules, hostname);
    if (key) {
      const rule = settings.siteRules[key];
      return rule === OFF ? null : rule;
    }
    return settings.defaultSpeed;
  }

  /**
   * Everything a page needs to know about its site:
   *  active  – Play Nice runs here (on, and the site isn't excluded)
   *  speed   – the site's speed (its own, else the default)
   *  enforce – whether to impose that speed on the site's videos. A plain 1x
   *            default isn't imposed, so players that remember their own
   *            speed (YouTube does) keep it until you set one for the site.
   */
  function siteState(settings, hostname) {
    const key = matchRule(settings && settings.siteRules, hostname);
    const rule = key ? settings.siteRules[key] : undefined;
    const active = !!(settings && settings.enabled) && rule !== OFF;
    const own = typeof rule === 'number';
    const speed = own ? rule : settings ? settings.defaultSpeed : DEFAULTS.defaultSpeed;
    return { active, speed, own, enforce: active && (own || Math.abs(speed - 1) > 1e-6) };
  }

  /** The overlay setting all sites use unless they have their own. */
  function defaultOverlayMode(settings) {
    return settings && settings.overlay ? settings.overlayReveal || 'video' : 'off';
  }

  /** How the overlay appears on `hostname`: its own choice, else the default. */
  function overlayMode(settings, hostname) {
    const key = matchRule(settings && settings.siteOverlay, hostname);
    return key ? settings.siteOverlay[key] : defaultOverlayMode(settings);
  }

  /** Where the pill sits on `hostname`: its own position, else the default. */
  function pillPosition(settings, hostname) {
    const key = matchRule(settings && settings.sitePosition, hostname);
    return key ? settings.sitePosition[key] : (settings && settings.overlayPosition) || DEFAULTS.overlayPosition;
  }

  /** Whether to try the player's own controls first on `hostname`: its own choice, else "Put it in other players' controls". */
  function dockOn(settings, hostname) {
    const key = matchRule(settings && settings.siteDock, hostname);
    return key ? settings.siteDock[key] === 'on' : !!(settings && settings.dockOther);
  }

  /** Whether `hostname` is in one of the { host: true } site lists (subdomains included). */
  function siteListed(settings, field, hostname) {
    return !!matchRule(settings && settings[field], hostname);
  }

  /** Whether videos on `hostname` should start playing when they're on screen. */
  function autoplayOn(settings, hostname) {
    return !!matchRule(settings && settings.autoplaySites, hostname);
  }

  /** Whether videos on `hostname` should stop at the end instead of replaying. */
  function noReplayOn(settings, hostname) {
    const key = matchRule(settings && settings.noReplaySites, hostname);
    return key ? settings.noReplaySites[key] : !!(settings && settings.noReplayAll);
  }

  /** Whether videos on `hostname` should be unmuted when they start playing. */
  function unmuteOn(settings, hostname) {
    return !!matchRule(settings && settings.unmuteSites, hostname);
  }

  /** Step a rate up/down by `step`, snapping to the step grid first. */
  function stepSpeed(current, direction, step = DEFAULTS.step) {
    const c = clampSpeed(current, 1);
    const grid = Math.round(c / step) * step;
    let next;
    if (Math.abs(grid - c) < 1e-6) next = c + direction * step;
    else next = direction > 0 ? Math.ceil(c / step) * step : Math.floor(c / step) * step;
    return clampSpeed(Math.max(MIN_SPEED, next), c);
  }

  /**
   * Where a skip of `delta` seconds from `current` should land, kept inside
   * the seekable window [start, end]. For a video that has ended the window
   * is its whole length; for a live stream it is the buffer behind the live edge.
   */
  function skipTime(current, delta, start, end) {
    const lo = Number.isFinite(start) ? Math.max(0, start) : 0;
    const hi = Number.isFinite(end) ? Math.max(lo, end) : Infinity;
    const t = (Number.isFinite(current) ? current : 0) + delta;
    return Math.min(hi, Math.max(lo, t));
  }

  /** True for durations that mean "live stream" rather than a real length. */
  function isLiveDuration(duration) {
    return duration === Infinity || (Number.isFinite(duration) && duration >= LIVE_DURATION);
  }

  /** Turn an exported file's contents (or bare settings) into settings, or null if it isn't ours. */
  function parseBackup(data) {
    let obj = data;
    if (typeof obj === 'string') {
      try {
        obj = JSON.parse(obj);
      } catch (_) {
        return null;
      }
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    if (obj.settings && typeof obj.settings === 'object') obj = obj.settings;
    if (!Object.keys(DEFAULTS).some((k) => Object.prototype.hasOwnProperty.call(obj, k))) return null;
    return normalizeSettings(obj);
  }

  /** The JSON written by "Export settings". */
  function makeBackup(settings, version, now = new Date()) {
    return {
      app: 'play-nice',
      version: String(version || ''),
      exportedAt: now.toISOString(),
      settings: normalizeSettings(settings),
    };
  }

  /**
   * SVG markup for a skip button: a circular arrow with the seconds inside,
   * anticlockwise for back (dir -1) and clockwise for ahead (dir 1).
   */
  function skipIcon(dir, seconds) {
    const n = String(Math.round(Number(seconds)) || '');
    const size = n.length >= 3 ? 6.2 : n.length === 2 ? 8 : 9.5;
    const flip = dir > 0 ? ' transform="matrix(-1 0 0 1 24 0)"' : '';
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><g${flip}>` +
      '<path d="M12 4.5A8 8 0 1 1 5.7 7.57" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>' +
      '<path d="M8.4 4.5 12.6 1.6v5.8z" fill="currentColor"/></g>' +
      `<text x="12" y="12.9" text-anchor="middle" dominant-baseline="central" font-size="${size}">${n}</text></svg>`;
  }

  // ------------------------------------------------ remembered positions

  // "Remember where you left off": per video, kept in storage.local (this
  // computer only) under "pos:<fingerprint of the page>|<length in seconds>".
  const POSITION_PREFIX = 'pos:';
  const POSITION_TTL_MS = 24 * 60 * 60 * 1000;
  const MAX_POSITIONS = 300;
  const MIN_RESUME_DURATION = 120; // shorter clips (feed videos) aren't remembered
  const MIN_RESUME_TIME = 10; // nor the first few seconds
  // Query parameters that don't change which video a page shows.
  const NOISE_PARAMS = /^(utm_.*|fbclid|gclid|dclid|msclkid|igshid|igsh|si|feature|ref|ref_src|ref_url|source|t|start|time_continue|pp|ab_channel|list|index|autoplay|mute|muted)$/i;

  /** The storage key for a video `duration` seconds long on page `href`, or null. */
  function positionKey(href, duration) {
    if (!(duration >= MIN_RESUME_DURATION) || !Number.isFinite(duration) || isLiveDuration(duration)) return null;
    let u;
    try {
      u = new URL(href);
    } catch (_) {
      return null;
    }
    if (!/^https?:$/.test(u.protocol)) return null;
    const host = normalizeHost(u.hostname) || u.hostname;
    let page;
    const v = u.searchParams.get('v');
    if (/(^|\.)youtube\.com$/.test(host) && v) page = `youtube/${v}`;
    else if (host === 'youtu.be') page = `youtube/${u.pathname.slice(1)}`;
    else {
      const params = [...u.searchParams].filter(([k]) => !NOISE_PARAMS.test(k)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      const q = new URLSearchParams(params).toString();
      page = host + u.pathname.replace(/\/+$/, '') + (q ? `?${q}` : '');
    }
    return `${POSITION_PREFIX}${pageHash(page)}|${Math.round(duration)}`;
  }

  /**
   * A 64-bit fingerprint of `page` (16 hex digits), so storage holds no
   * readable addresses: two 32-bit FNV-1a-style lanes with different seeds,
   * then mixed. Synchronous (crypto.subtle is async and missing on http pages);
   * at 300 entries a collision is vanishingly unlikely.
   */
  function pageHash(page) {
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    for (let i = 0; i < page.length; i++) {
      const c = page.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193);
      h2 = Math.imul(h2 ^ c, 0x5bd1e995);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 0x85ebca6b) ^ Math.imul(h2 ^ (h2 >>> 13), 0xc2b2ae35);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 0x85ebca6b) ^ Math.imul(h1 ^ (h1 >>> 13), 0xc2b2ae35);
    const hex = (n) => (n >>> 0).toString(16).padStart(8, '0');
    return hex(h1) + hex(h2);
  }

  // A key in the current (hashed) form; older versions stored the readable address.
  const POSITION_KEY_FORM = /^pos:[0-9a-f]{16}\|\d+$/;

  /** Whether position `t` is at the end of a video `duration` long (95% in, or the last 30 s). */
  function nearEnd(t, duration) {
    return t >= duration * 0.95 || duration - t <= 30;
  }

  /** Where to pick up a saved `entry` ({ t, at }), or null when it's too old, too early or at the end. */
  function resumePoint(entry, now, duration) {
    if (!entry || typeof entry.t !== 'number' || typeof entry.at !== 'number') return null;
    if (now - entry.at > POSITION_TTL_MS || entry.at > now + 60000) return null;
    if (entry.t < MIN_RESUME_TIME || nearEnd(entry.t, duration)) return null;
    return entry.t;
  }

  /** Whether the page address asks for a start time of its own (?t=90, #t=1m30s, &start=). */
  function linkHasTime(href) {
    try {
      const u = new URL(href);
      return ['t', 'start', 'time_continue'].some((k) => u.searchParams.has(k)) || /(^#|&)t=/.test(u.hash);
    } catch (_) {
      return false;
    }
  }

  /** 754 -> "12:34", 3754 -> "1:02:34". */
  function formatTime(seconds) {
    const total = Math.max(0, Math.floor(seconds));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const sec = String(total % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
  }

  /** Keys of saved positions to drop: expired ones, then the oldest beyond MAX_POSITIONS. */
  function stalePositions(all, now) {
    const kept = [];
    const drop = [];
    for (const [key, entry] of Object.entries(all || {})) {
      if (!key.startsWith(POSITION_PREFIX)) continue;
      if (!POSITION_KEY_FORM.test(key) || !entry || typeof entry.at !== 'number' || now - entry.at > POSITION_TTL_MS) drop.push(key);
      else kept.push([key, entry.at]);
    }
    kept.sort((a, b) => b[1] - a[1]);
    for (const [key] of kept.slice(MAX_POSITIONS)) drop.push(key);
    return drop;
  }

  const api = {
    MIN_SPEED,
    MAX_SPEED,
    OFF,
    DEFAULTS,
    PRESETS,
    POSITIONS,
    POSITION_NAMES,
    SITE_POSITIONS,
    clampSpeed,
    formatSpeed,
    normalizeHost,
    normalizeRule,
    normalizeSettings,
    matchRule,
    siteKey,
    ruleKeyFor,
    isExcluded,
    resolveSpeed,
    siteState,
    stepSpeed,
    OVERLAY_MODES,
    defaultOverlayMode,
    overlayMode,
    pillPosition,
    unmuteOn,
    noReplayOn,
    autoplayOn,
    siteListed,
    dockOn,
    MAX_SKIP,
    skipTime,
    isLiveDuration,
    parseBackup,
    makeBackup,
    skipIcon,
    POSITION_PREFIX,
    POSITION_TTL_MS,
    MAX_POSITIONS,
    MIN_RESUME_TIME,
    positionKey,
    nearEnd,
    resumePoint,
    linkHasTime,
    formatTime,
    stalePositions,
  };

  root.PlayNiceSpeed = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
