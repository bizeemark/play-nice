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
    theme: 'auto', // settings page and popup: 'auto' follows the browser, or 'light' / 'dark'
    accent: 'orange', // settings page and popup: their highlight color (ACCENTS; the palettes are in ui.css)
    logoColor: 'orange', // the Play Nice logo, in the popup, settings and toolbar: 'orange' as drawn, 'accent' to match, or another of ACCENTS
    maxSpeed: 6, // speed controls stop here (installs from before 0.24.0 were moved to 16; see background.js)
    step: 0.25,
    includeAudio: false,
    respectManual: true,
    minDuration: 0, // seconds; 0 = speed up every video
    overlay: true, // the − 1.5x + pill shown while hovering a video
    overlayPosition: 'tr',
    overlayReveal: 'near', // 'near': only when the pointer is near the pill itself; 'video': anywhere over the video; 'always'
    pillFold: true, // − and + fold away until the pointer rests on the speed
    pillCenter: 'speed', // the pill's middle: 'speed' (− 1.5x +), or 'play' (a play/pause button; speed, − and + move to the hold menu)
    pillScroll: 'speed', // scrolling over the pill: 'speed' changes the speed, 'seek' scrubs back/ahead, 'off' leaves the scroll to the page
    scrubStep: 5, // seconds per wheel notch when pillScroll is 'seek'
    pillScrollReverse: false, // scrolling over the pill: down for faster / ahead instead of up
    pillMenuOn: true, // the hold menu at all (off: resting on the pill's middle opens nothing)
    popupTabHover: false, // the popup's tabs are picked by pointing at them (off: by clicking)
    popupTabs: 'below', // where the popup's tabs sit: 'below' the options, or 'side' (down the left)
    pillMenu: Object.freeze(['popout']), // the hold menu's quick actions, in order (PILL_ACTIONS, up to MAX_PILL_ACTIONS); [] for no menu
    pillMenuDelay: 1, // seconds the pointer rests on the speed before the hold menu opens (MIN_/MAX_PILL_MENU_DELAY)
    overlayOpacity: 30, // % opacity of the pill's dark background, like YouTube's own controls
    dock: true, // try the player's own control row first (falling back to the site's position); YouTube's included
    siteDock: Object.freeze({}), // per-site exception to dock, set from the popup: { "cbsnews.com": "off" } ('on' or 'off')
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
    sitePillCenter: Object.freeze({}), // per-site middle of the pill, overriding pillCenter: { "instagram.com": "play" }
    unmuteSites: Object.freeze({}), // sites whose videos start with sound: { "x.com": true }
    muteSites: Object.freeze({}), // sites whose videos are always muted: { "example.com": true }
    autoplaySites: Object.freeze({}), // sites whose videos play when they're on screen: { "facebook.com": true }
    theaterSites: Object.freeze({}), // sites switched to theater view on each video page: { "youtube.com": true }
    blockAutoplaySites: Object.freeze({}), // sites whose videos wait for the viewer to press play: { "example.com": true }
    noNextSites: Object.freeze({}), // sites whose players shouldn't start the next video by themselves: { "apnews.com": true }
    standardSites: Object.freeze({}), // sites switched out of theater view on each video page: { "youtube.com": true }
    liveOffSites: Object.freeze({}), // sites where nothing is treated as a live stream: { "abcnews.com": true }
    hideChatSites: Object.freeze({}), // sites whose live chat is closed on each video page: { "rumble.com": true }
    darkSites: Object.freeze({}), // sites turned dark (colors flipped, pictures and players kept): { "udemy.com": true }
    darkShade: 'black', // how dark a flipped page gets: 'gray', 'darker' (gray darker) or 'black' (blackout)
    darkShadeSites: Object.freeze({}), // per-site shade, overriding darkShade: { "udemy.com": "gray" }
    noReplayAll: false, // stop videos replaying when they finish, on every site
    noReplaySites: Object.freeze({}), // per-site exceptions to the above: { "instagram.com": true, "x.com": false }
    bgPauseAll: false, // pause what's playing when its tab goes out of sight, and play it again on return, on every site
    bgPauseSites: Object.freeze({}), // per-site exceptions to the above: { "youtube.com": true, "twitch.tv": false }
    experimental: false, // experimental settings shown and working (the settings page's logo clicked 10 times)
    pauseBoostAll: false, // speed through pauses in speech (quiet stretches play faster), on every site; experimental
    pauseBoostSites: Object.freeze({}), // per-site exceptions to the above: { "youtube.com": true, "x.com": false }
    pauseBoostSpeed: 3, // how fast a pause plays (PAUSE_BOOST_SPEEDS); never slower than the video's own speed
    paceMatch: false, // with Speed through pauses: talk sped up to the target pace (slow speakers faster), changed only in pauses
    paceTarget: 4, // syllables a second to bring speech up to (PACE_TARGETS)
    paceMax: 2, // never faster than this for talk (PACE_MAXES)
    skipAudioSites: true, // leave music, podcast, radio and audiobook sites (AUDIO_SITES) alone
    audioSites: Object.freeze({}), // the viewer's own additions to AUDIO_SITES: { "example.fm": true }
    audioSitesOff: Object.freeze({}), // built-in AUDIO_SITES the viewer took off the list: { "bandcamp.com": true }
    // Recap on resume: after a long pause, playing again starts a little
    // earlier, further back the longer it was paused (see recapSeconds).
    recapAll: false, // on every site
    recapSites: Object.freeze({}), // per-site exceptions to the above: { "youtube.com": true, "x.com": false }
    recapLevel: 'standard', // one of RECAP_LEVELS' keys, or 'custom'
    recapCustom: Object.freeze({ after: 1, first: 3, add: 1, every: 2, max: 60 }), // minutes, s, s, minutes, s
    recapShare: 15, // never rewind more than this % of the video's length
    ytQuality: 'auto', // YouTube: the quality each video starts at (YT_QUALITIES); 'auto' leaves it to YouTube
    ytPreviewTab: true, // YouTube: an "Open in new tab" button on hover previews (yt-preview.js)
    ytPreviewTabSwitch: false, // ...and the new tab: false opens it in the background, true switches to it
    ytCodec: 'site', // YouTube: video formats to avoid (YT_CODECS, see yt-codec.js); 'site' leaves it to YouTube
    ytColumns: 'auto', // YouTube Home and Subscriptions: videos per row (YT_COLUMNS); 'auto' leaves it to YouTube
    ytFeed: 'all', // YouTube Home and Subscriptions: show 'all', only 'videos' (no Shorts), or only 'shorts' (YT_FEEDS)
    ytStartSubs: false, // YouTube: opening youtube.com goes to Subscriptions instead of Home
    ytExpandRelevant: false, // YouTube Subscriptions: press "Show more" on the "Most relevant" shelf
    ytHideMembers: false, // YouTube: members-only videos left out of every list (feeds, channels, search, Up next)
    ytAdSound: 'site', // YouTube ads' sound (YT_AD_SOUNDS): 'site' leaves it, 'quieter' a quarter of the volume, 'mute' off
    ytAdDim: false, // YouTube: the picture darkened while an ad plays
  });

  // YouTube video quality choices: 'auto' is YouTube's own, 'best' the
  // highest a video has, a height the highest at or below it.
  const YT_QUALITIES = Object.freeze(['auto', 'best', '2160', '1440', '1080', '720', '480', '360']);
  // YouTube ads' sound: left alone, turned down, or off. AD_VOLUME is the share of the normal volume.
  const YT_AD_SOUNDS = Object.freeze(['site', 'quieter', 'mute']);
  // How fast pauses in speech play with "Speed through pauses".
  const PAUSE_BOOST_SPEEDS = Object.freeze([2, 3, 4]);
  // "Match speaking pace": target syllables a second (relaxed … fast), and the most talk is sped up.
  // Relaxed conversation runs about 3.3–4 a second (150–170 words a minute);
  // 5 is about 210 words a minute. Measured on a YouTube interview: 2.6–4.1.
  const PACE_TARGETS = Object.freeze([3.5, 4, 4.5, 5]);
  const PACE_MAXES = Object.freeze([1.5, 2, 2.5, 3]);
  const AD_VOLUME = Object.freeze({ quieter: 0.25, mute: 0 });
  const YT_CODECS = Object.freeze(['site', 'hardware', 'noav1', 'h264']);
  // YouTube Home and Subscriptions layout (yt-layout.js).
  const YT_COLUMNS = Object.freeze(['auto', '3', '4', '5']);
  const YT_FEEDS = Object.freeze(['all', 'videos', 'shorts']);

  // Recap on resume presets. after: paused at least this many minutes; first:
  // seconds to go back then; add: seconds more for every `every` minutes after
  // that; max: never more than this many seconds.
  const RECAP_LEVELS = Object.freeze({
    gentle: Object.freeze({ after: 2, first: 2, add: 1, every: 3, max: 30 }),
    standard: Object.freeze({ after: 1, first: 3, add: 1, every: 1, max: 60 }),
    generous: Object.freeze({ after: 0.5, first: 5, add: 2, every: 1, max: 90 }),
  });
  const RECAP_LEVEL_NAMES = Object.freeze({ gentle: 'Gentle', standard: 'Standard', generous: 'Generous', custom: 'Custom' });
  // Limits for each custom field: [min, max].
  const RECAP_LIMITS = Object.freeze({ after: [0.25, 600], first: [0, 300], add: [0, 60], every: [0.25, 600], max: [1, 600] });

  // Audio-only sites: music, podcasts, radio and audiobooks. Their players are
  // often <video> elements with no picture (Spotify's is), so Play Nice would
  // otherwise speed up songs and show its pill on them. Subdomains match too.
  const AUDIO_SITES = Object.freeze([
    // Music
    'spotify.com', 'music.apple.com', 'music.youtube.com', 'pandora.com', 'soundcloud.com',
    'deezer.com', 'tidal.com', 'qobuz.com', 'napster.com', 'bandcamp.com', 'audiomack.com',
    'mixcloud.com', 'last.fm', 'anghami.com', 'jiosaavn.com', 'gaana.com', 'boomplay.com',
    'music.yandex.ru', 'music.yandex.com',
    'music.amazon.com', 'music.amazon.co.uk', 'music.amazon.de', 'music.amazon.ca',
    'music.amazon.com.au', 'music.amazon.fr', 'music.amazon.it', 'music.amazon.es',
    'music.amazon.co.jp', 'music.amazon.in',
    // Radio
    'iheart.com', 'tunein.com', 'siriusxm.com', 'audacy.com', 'radio.garden', 'radio.net',
    'accuradio.com', 'live365.com', 'somafm.com', 'nts.live', 'streema.com', 'onlineradiobox.com',
    // Podcasts
    'podcasts.apple.com', 'pocketcasts.com', 'overcast.fm', 'castbox.fm', 'castro.fm',
    'podbean.com', 'player.fm', 'podchaser.com', 'listennotes.com', 'podcastaddict.com',
    'goodpods.com', 'spreaker.com', 'acast.com', 'audioboom.com', 'buzzsprout.com',
    'simplecast.com', 'libsyn.com', 'transistor.fm', 'omny.fm', 'megaphone.fm', 'art19.com',
    // Audiobooks
    'audible.com', 'audible.co.uk', 'audible.de', 'audible.ca', 'audible.com.au', 'audible.fr',
    'audible.it', 'audible.es', 'audible.in', 'audible.co.jp', 'libro.fm', 'audiobooks.com',
    'chirpbooks.com', 'storytel.com', 'everand.com', 'libbyapp.com', 'bookbeat.com',
    'downpour.com', 'librivox.org',
  ]);
  const AUDIO_SET = Object.freeze(Object.fromEntries(AUDIO_SITES.map((h) => [h, true])));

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
  const PILL_SCROLLS = Object.freeze(['speed', 'seek', 'off']);
  const PILL_CENTERS = Object.freeze(['speed', 'play']);
  const POPUP_TABS = Object.freeze(['below', 'side']);
  // Quick actions the pill's hold menu can offer, and the keyboard shortcut
  // (manifest command) that does the same, if there is one.
  const PILL_ACTIONS = Object.freeze([
    'popout', 'normal', 'default', 'mute', 'restart', 'theater', 'dark',
    'autoplay', 'nonext', 'replay', 'recap', 'chat', 'hide',
  ]);
  const PILL_ACTION_COMMANDS = Object.freeze({
    popout: 'pop-out', normal: 'speed-normal', default: 'speed-default',
    mute: 'toggle-mute', restart: 'restart', theater: 'theater', dark: 'dark-theme',
    autoplay: 'autoplay', nonext: 'up-next', replay: 'looping', recap: 'recap', chat: 'live-chat',
  });
  const MAX_PILL_ACTIONS = 5;
  // Hold delay, seconds: the settings slider runs 0.25–3 s; the box beside it takes any time in here.
  const MIN_PILL_MENU_DELAY = 0.1;
  const MAX_PILL_MENU_DELAY = 10;
  const THEMES = Object.freeze(['auto', 'light', 'dark']);
  const ACCENTS = Object.freeze(['orange', 'red', 'pink', 'purple', 'blue', 'teal', 'green', 'yellow', 'gray']);
  const LOGO_COLORS = Object.freeze(['accent', ...ACCENTS]);
  // Recoloring the orange logo: each of its colors keeps its lightness and
  // part of its spread of hues around the logo's orange (28°), moved to `hue`;
  // `sat` and `light` scale saturation and lightness (true red needs it darker).
  const LOGO_TINTS = Object.freeze({
    red: Object.freeze({ hue: 356, spread: 0.5, sat: 1, light: 0.88 }),
    pink: Object.freeze({ hue: 335, spread: 0.6, sat: 1, light: 1 }),
    purple: Object.freeze({ hue: 268, spread: 0.6, sat: 1, light: 0.95 }),
    blue: Object.freeze({ hue: 212, spread: 0.6, sat: 1, light: 0.95 }),
    teal: Object.freeze({ hue: 186, spread: 0.6, sat: 1, light: 0.9 }),
    green: Object.freeze({ hue: 135, spread: 0.6, sat: 0.8, light: 0.85 }),
    yellow: Object.freeze({ hue: 46, spread: 0.5, sat: 1, light: 1 }),
    gray: Object.freeze({ hue: 0, spread: 0, sat: 0, light: 0.95 }),
  });
  /** The logo's color for these settings: a name from ACCENTS ('orange' leaves it as drawn). */
  function logoColorOf(settings) {
    const c = settings && settings.logoColor === 'accent' ? settings.accent : settings && settings.logoColor;
    return ACCENTS.includes(c) ? c : 'orange';
  }
  /** One logo pixel or gradient stop, [r, g, b] 0–255, in `color` (as it was, for orange). */
  function tintRgb(r, g, b, color) {
    const t = LOGO_TINTS[color];
    if (!t) return [r, g, b];
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    const d = mx - mn;
    let l = (mx + mn) / 2;
    let s = 0;
    let h = 0;
    if (d) {
      s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
      h = 60 * (mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4);
    }
    if (h > 180) h -= 360; // the logo's reds, either side of 0°
    h = ((((t.hue + (h - 28) * t.spread) % 360) + 360) % 360) / 360;
    s = Math.min(1, s * t.sat);
    l = Math.min(1, l * t.light);
    if (!s) return [l, l, l].map((v) => Math.round(v * 255));
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const f = (x) => {
      x = (x + 1) % 1;
      return x < 1 / 6 ? p + (q - p) * 6 * x : x < 0.5 ? q : x < 2 / 3 ? p + (q - p) * (2 / 3 - x) * 6 : p;
    };
    return [f(h + 1 / 3), f(h), f(h - 1 / 3)].map((v) => Math.round(v * 255));
  }
  /** A logo SVG's text with every #rrggbb color moved to `color`. */
  function tintSvg(svg, color) {
    if (!LOGO_TINTS[color]) return svg;
    return svg.replace(/#([0-9a-f]{6})\b/gi, (_, hex) => {
      const n = parseInt(hex, 16);
      const [r, g, b] = tintRgb(n >> 16, (n >> 8) & 255, n & 255, color);
      return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
    });
  }
  // Site dark theme, flipped colors: how dark the page's white goes. The page
  // is plainly inverted (no hue-rotate: that one can't give back strong bright
  // colors, Amazon's yellow came out pale gold), and what's flipped back
  // (pictures, videos, players, parts already dark) gets the same, so it
  // looks just as it was. The gray shades are made by content.js giving the
  // page's backgrounds and outlines a gray that comes out lighter once
  // inverted, not by dimming the whole page: that put a gray haze over
  // videos (nothing under the dimmed page could be darker than its gray).
  // `dim`: how much the page's light backgrounds are dimmed before inverting
  // (white → 1 − dim). Literal strings: content.js compares them with what
  // the page's style reads back.
  const DARK_SHADES = Object.freeze({
    gray: Object.freeze({ dim: 0.82, page: 'invert(1)', back: 'invert(1)' }), // white → #2e2e2e
    darker: Object.freeze({ dim: 0.9, page: 'invert(1)', back: 'invert(1)' }), // white → #1a1a1a
    black: Object.freeze({ dim: 1, page: 'invert(1)', back: 'invert(1)' }), // white → black
  });
  const darkShade = (shade) => DARK_SHADES[shade] || DARK_SHADES[DEFAULTS.darkShade];

  const MAX_SKIP = 600; // seconds

  /** A usable hold delay in seconds (to the nearest 0.05 s, within the limits), else the default. */
  function menuDelay(value) {
    const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (typeof n !== 'number' || !Number.isFinite(n)) return DEFAULTS.pillMenuDelay;
    return round(Math.min(MAX_PILL_MENU_DELAY, Math.max(MIN_PILL_MENU_DELAY, Math.round(n * 20) / 20)));
  }

  // Durations players use for "live, no end": Infinity, or a huge stand-in
  // such as 2^30 s (Twitch, Amazon IVS). No real video runs past ~115 days.
  const LIVE_DURATION = 1e7;
  const LIVE_EDGE = 6; // seconds: a live stream this close to its newest part is "at the live edge"

  function round(n, places = 2) {
    const f = 10 ** places;
    return Math.round(n * f) / f;
  }

  /** A usable speed between MIN_SPEED and `max` (the viewer's maximum, or Chrome's 16x), else `fallback`. */
  function clampSpeed(value, fallback = DEFAULTS.defaultSpeed, max = MAX_SPEED) {
    const n = typeof value === 'string' ? parseFloat(value) : value;
    if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return fallback;
    return round(Math.min(max, MAX_SPEED, Math.max(MIN_SPEED, n)));
  }

  /** The "Maximum speed" setting: 1x to 16x, in quarter steps. */
  function normalizeMaxSpeed(value) {
    const n = typeof value === 'string' ? parseFloat(value) : value;
    if (typeof n !== 'number' || !Number.isFinite(n)) return DEFAULTS.maxSpeed;
    return Math.min(MAX_SPEED, Math.max(1, Math.round(n * 4) / 4));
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
    const maxSpeed = normalizeMaxSpeed(s.maxSpeed);
    const rules = {};
    if (s.siteRules && typeof s.siteRules === 'object') {
      for (const [host, value] of Object.entries(s.siteRules)) {
        const h = normalizeHost(host);
        const v = normalizeRule(value);
        if (h && v !== undefined) rules[h] = v === OFF ? v : Math.min(v, maxSpeed); // no saved speed above the maximum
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
    const sitePillCenter = {};
    if (s.sitePillCenter && typeof s.sitePillCenter === 'object') {
      for (const [host, center] of Object.entries(s.sitePillCenter)) {
        const h = normalizeHost(host);
        if (h && PILL_CENTERS.includes(center)) sitePillCenter[h] = center;
      }
    }
    const darkShadeSites = {};
    if (s.darkShadeSites && typeof s.darkShadeSites === 'object') {
      for (const [host, shade] of Object.entries(s.darkShadeSites)) {
        const h = normalizeHost(host);
        if (h && Object.hasOwn(DARK_SHADES, shade)) darkShadeSites[h] = shade;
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
    const darkSites = siteSet(s.darkSites);
    const liveOffSites = siteSet(s.liveOffSites);
    const standardSites = siteSet(s.standardSites);
    const blockAutoplaySites = siteSet(s.blockAutoplaySites);
    const noNextSites = siteSet(s.noNextSites);
    const audioSites = siteSet(s.audioSites);
    const audioSitesOff = siteSet(s.audioSitesOff);
    for (const h of Object.keys(audioSitesOff)) if (!AUDIO_SET[h]) delete audioSitesOff[h];
    // { host: true|false } exceptions to an "every site" switch.
    const siteChoice = (value) => {
      const out = {};
      if (value && typeof value === 'object') {
        for (const [host, on] of Object.entries(value)) {
          const h = normalizeHost(host);
          if (h && typeof on === 'boolean') out[h] = on;
        }
      }
      return out;
    };
    const noReplaySites = siteChoice(s.noReplaySites);
    const bgPauseSites = siteChoice(s.bgPauseSites);
    const pauseBoostSites = siteChoice(s.pauseBoostSites);
    const recapSites = siteChoice(s.recapSites);
    const recapCustom = {};
    const rc = s.recapCustom && typeof s.recapCustom === 'object' ? s.recapCustom : {};
    for (const [k, [lo, hi]] of Object.entries(RECAP_LIMITS)) {
      const n = Number(rc[k]);
      recapCustom[k] = rc[k] !== null && rc[k] !== '' && Number.isFinite(n) ? round(Math.min(hi, Math.max(lo, n))) : DEFAULTS.recapCustom[k];
    }
    const recapShare = Number(s.recapShare);
    const skip = (v, d) => {
      const n = Math.round(Number(v));
      return v !== null && v !== '' && Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_SKIP) : d;
    };
    const bool = (k) => (typeof s[k] === 'boolean' ? s[k] : DEFAULTS[k]);
    const minDuration = Number(s.minDuration);
    const step = Number(s.step);
    return {
      enabled: typeof s.enabled === 'boolean' ? s.enabled : DEFAULTS.enabled,
      defaultSpeed: clampSpeed(s.defaultSpeed, DEFAULTS.defaultSpeed, maxSpeed),
      maxSpeed,
      theme: THEMES.includes(s.theme) ? s.theme : DEFAULTS.theme,
      accent: ACCENTS.includes(s.accent) ? s.accent : DEFAULTS.accent,
      logoColor: LOGO_COLORS.includes(s.logoColor) ? s.logoColor : DEFAULTS.logoColor,
      darkShade: Object.hasOwn(DARK_SHADES, s.darkShade) ? s.darkShade : DEFAULTS.darkShade,
      darkShadeSites,
      step: Number.isFinite(step) && step >= 0.05 && step <= 4 ? round(step) : DEFAULTS.step,
      includeAudio: typeof s.includeAudio === 'boolean' ? s.includeAudio : DEFAULTS.includeAudio,
      respectManual: typeof s.respectManual === 'boolean' ? s.respectManual : DEFAULTS.respectManual,
      minDuration: Number.isFinite(minDuration) && minDuration > 0 ? Math.min(minDuration, 36000) : 0,
      overlay: typeof s.overlay === 'boolean' ? s.overlay : DEFAULTS.overlay,
      overlayOpacity: Number.isFinite(Number(s.overlayOpacity)) && s.overlayOpacity !== null && s.overlayOpacity !== ''
        ? Math.round(Math.min(100, Math.max(0, Number(s.overlayOpacity))))
        : DEFAULTS.overlayOpacity,
      dock: bool('dock'),
      siteDock,
      overlayPosition: POSITIONS.includes(s.overlayPosition) ? s.overlayPosition : DEFAULTS.overlayPosition,
      overlayReveal: REVEALS.includes(s.overlayReveal) ? s.overlayReveal : DEFAULTS.overlayReveal,
      pillFold: bool('pillFold'),
      pillCenter: PILL_CENTERS.includes(s.pillCenter) ? s.pillCenter : DEFAULTS.pillCenter,
      pillScroll: PILL_SCROLLS.includes(s.pillScroll) ? s.pillScroll : DEFAULTS.pillScroll,
      pillScrollReverse: bool('pillScrollReverse'),
      pillMenu: Array.isArray(s.pillMenu)
        ? [...new Set(s.pillMenu.filter((a) => PILL_ACTIONS.includes(a)))].slice(0, MAX_PILL_ACTIONS)
        : [...DEFAULTS.pillMenu],
      pillMenuOn: bool('pillMenuOn'),
      popupTabHover: bool('popupTabHover'),
      popupTabs: POPUP_TABS.includes(s.popupTabs) ? s.popupTabs : DEFAULTS.popupTabs,
      pillMenuDelay: menuDelay(s.pillMenuDelay),
      skipButtons: bool('skipButtons'),
      skipBack: skip(s.skipBack, DEFAULTS.skipBack),
      scrubStep: skip(s.scrubStep, DEFAULTS.scrubStep),
      skipAhead: skip(s.skipAhead, DEFAULTS.skipAhead),
      liveNormal: bool('liveNormal'),
      gifNormal: bool('gifNormal'),
      rememberPosition: bool('rememberPosition'),
      easeOnBuffer: bool('easeOnBuffer'),
      siteRules: rules,
      siteOverlay,
      sitePosition,
      sitePillCenter,
      unmuteSites,
      muteSites,
      autoplaySites,
      theaterSites,
      hideChatSites,
      darkSites,
      liveOffSites,
      standardSites,
      blockAutoplaySites,
      noNextSites,
      noReplayAll: bool('noReplayAll'),
      noReplaySites,
      bgPauseAll: bool('bgPauseAll'),
      bgPauseSites,
      experimental: bool('experimental'),
      pauseBoostAll: bool('pauseBoostAll'),
      pauseBoostSites,
      pauseBoostSpeed: PAUSE_BOOST_SPEEDS.includes(Number(s.pauseBoostSpeed)) ? Number(s.pauseBoostSpeed) : DEFAULTS.pauseBoostSpeed,
      paceMatch: bool('paceMatch'),
      paceTarget: PACE_TARGETS.includes(Number(s.paceTarget)) ? Number(s.paceTarget) : DEFAULTS.paceTarget,
      paceMax: PACE_MAXES.includes(Number(s.paceMax)) ? Number(s.paceMax) : DEFAULTS.paceMax,
      skipAudioSites: bool('skipAudioSites'),
      audioSites,
      audioSitesOff,
      recapAll: bool('recapAll'),
      recapSites,
      recapLevel: RECAP_LEVELS[s.recapLevel] || s.recapLevel === 'custom' ? s.recapLevel : DEFAULTS.recapLevel,
      recapCustom,
      recapShare: s.recapShare !== null && s.recapShare !== '' && Number.isFinite(recapShare)
        ? Math.round(Math.min(100, Math.max(1, recapShare)))
        : DEFAULTS.recapShare,
      ytQuality: YT_QUALITIES.includes(String(s.ytQuality)) ? String(s.ytQuality) : DEFAULTS.ytQuality,
      ytColumns: YT_COLUMNS.includes(String(s.ytColumns)) ? String(s.ytColumns) : DEFAULTS.ytColumns,
      ytFeed: YT_FEEDS.includes(s.ytFeed) ? s.ytFeed : DEFAULTS.ytFeed,
      ytStartSubs: bool('ytStartSubs'),
      ytExpandRelevant: bool('ytExpandRelevant'),
      ytHideMembers: bool('ytHideMembers'),
      ytAdSound: YT_AD_SOUNDS.includes(s.ytAdSound) ? s.ytAdSound : DEFAULTS.ytAdSound,
      ytAdDim: bool('ytAdDim'),
      ytCodec: YT_CODECS.includes(s.ytCodec) ? s.ytCodec : DEFAULTS.ytCodec,
      ytPreviewTab: bool('ytPreviewTab'),
      ytPreviewTabSwitch: bool('ytPreviewTabSwitch'),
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

  /** Every audio-only site in effect: the built-in ones still on the list, plus the viewer's own, sorted. */
  function audioSiteList(settings) {
    const off = (settings && settings.audioSitesOff) || {};
    const own = Object.keys((settings && settings.audioSites) || {});
    return [...new Set([...AUDIO_SITES.filter((h) => !off[h]), ...own])].sort();
  }

  /** The audio-only list entry `hostname` falls under (switch or no), or null. */
  function audioSiteMatch(settings, hostname) {
    const own = matchRule(settings && settings.audioSites, hostname);
    if (own) return own;
    const builtIn = matchRule(AUDIO_SET, hostname);
    return builtIn && !(settings && settings.audioSitesOff && settings.audioSitesOff[builtIn]) ? builtIn : null;
  }

  /** Whether Play Nice leaves `hostname` alone for being an audio-only site. */
  function audioOnly(settings, hostname) {
    return !!(settings && settings.skipAudioSites) && !!audioSiteMatch(settings, hostname);
  }

  /**
   * The audioSites / audioSitesOff fields with `host` taken off the audio-only
   * list: a built-in entry is switched off, the viewer's own is deleted.
   */
  function withoutAudioSite(settings, host) {
    const audioSites = { ...settings.audioSites };
    const audioSitesOff = { ...settings.audioSitesOff };
    delete audioSites[host];
    if (AUDIO_SET[host]) audioSitesOff[host] = true;
    return { audioSites, audioSitesOff };
  }

  /** The same fields with `host` put (back) on the audio-only list. */
  function withAudioSite(settings, host) {
    const audioSites = { ...settings.audioSites };
    const audioSitesOff = { ...settings.audioSitesOff };
    if (AUDIO_SET[host]) delete audioSitesOff[host];
    else audioSites[host] = true;
    return { audioSites, audioSitesOff };
  }

  function isExcluded(settings, hostname) {
    const key = matchRule(settings && settings.siteRules, hostname);
    return !!key && settings.siteRules[key] === OFF;
  }

  /** Speed to apply on `hostname`, or null when Play Nice should not touch it. */
  function resolveSpeed(settings, hostname) {
    if (!settings || !settings.enabled || audioOnly(settings, hostname)) return null;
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
    const active = !!(settings && settings.enabled) && rule !== OFF && !audioOnly(settings, hostname);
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
    return key ? settings.siteDock[key] === 'on' : !!(settings && settings.dock);
  }

  /** Whether `hostname` is in one of the { host: true } site lists (subdomains included). */
  /** The pill's middle on `hostname` ('speed' or 'play'): its own, else the setting for all sites. */
  function pillCenterOn(settings, hostname) {
    const key = matchRule(settings && settings.sitePillCenter, hostname);
    const center = key ? settings.sitePillCenter[key] : settings && settings.pillCenter;
    return PILL_CENTERS.includes(center) ? center : DEFAULTS.pillCenter;
  }

  /** How dark Play Nice makes `hostname` when it flips its colors: its own shade, else the setting for all sites. */
  function siteDarkShade(settings, hostname) {
    const key = matchRule(settings && settings.darkShadeSites, hostname);
    const shade = key ? settings.darkShadeSites[key] : settings && settings.darkShade;
    return Object.hasOwn(DARK_SHADES, shade) ? shade : DEFAULTS.darkShade;
  }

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

  /** Whether what plays on `hostname` should pause while its tab is out of sight: its own choice, else the every-site switch. */
  function bgPauseOn(settings, hostname) {
    const key = matchRule(settings && settings.bgPauseSites, hostname);
    return key ? settings.bgPauseSites[key] : !!(settings && settings.bgPauseAll);
  }

  /**
   * Whether pauses in speech on `hostname` play faster: its own choice, else
   * the every-site switch. Experimental: never while experimental settings are off.
   */
  function pauseBoostOn(settings, hostname) {
    if (!settings || !settings.experimental) return false;
    const key = matchRule(settings && settings.pauseBoostSites, hostname);
    return key ? settings.pauseBoostSites[key] : !!(settings && settings.pauseBoostAll);
  }

  /** Whether "Recap on resume" is on for `hostname`: its own choice, else the every-site switch. */
  function recapOn(settings, hostname) {
    const key = matchRule(settings && settings.recapSites, hostname);
    return key ? settings.recapSites[key] : !!(settings && settings.recapAll);
  }

  /** The recap rule in use: a preset's, or the custom one. */
  function recapRule(settings) {
    const s = settings || DEFAULTS;
    return s.recapLevel === 'custom' ? s.recapCustom || DEFAULTS.recapCustom : RECAP_LEVELS[s.recapLevel] || RECAP_LEVELS.standard;
  }

  /**
   * How many whole seconds to go back when a video paused for `pausedMs`
   * plays again: none for a short pause; `first` once it's been `after`
   * minutes; `add` more for every further `every` minutes; never more than
   * `max`, nor more than `share`% of a video `duration` seconds long.
   */
  function recapSeconds(pausedMs, rule, duration, share = DEFAULTS.recapShare) {
    const r = rule || RECAP_LEVELS.standard;
    const mins = pausedMs / 60000;
    if (!(mins >= r.after)) return 0;
    let back = r.first + r.add * Math.floor((mins - r.after) / r.every + 1e-9);
    back = Math.min(back, r.max);
    if (Number.isFinite(duration) && duration > 0 && !isLiveDuration(duration)) back = Math.min(back, (duration * share) / 100);
    return Math.max(0, Math.floor(back));
  }

  /** "45 s", "2 min", "1 hr 30 min": a pause length for the settings' examples. */
  function formatPause(minutes, t) {
    // `t`: the translation lookup (PlayNiceI18n.t), for the units; English without it.
    const say = (key, english, subs) => (t && t(key, subs)) || english;
    if (minutes < 1) return say('seconds_short', `${Math.round(minutes * 60)} s`, Math.round(minutes * 60));
    if (minutes < 60) return say('minutes_short', `${round(minutes, 1)} min`, round(minutes, 1));
    const h = Math.floor(minutes / 60);
    const m = Math.round(minutes % 60);
    return m ? say('hours_minutes_short', `${h} hr ${m} min`, [h, m]) : say('hours_short', `${h} hr`, h);
  }

  /** Whether videos on `hostname` should be unmuted when they start playing. */
  function unmuteOn(settings, hostname) {
    return !!matchRule(settings && settings.unmuteSites, hostname);
  }

  /** Step a rate up/down by `step`, snapping to the step grid first, and never above `max`. */
  function stepSpeed(current, direction, step = DEFAULTS.step, max = MAX_SPEED) {
    const c = clampSpeed(current, 1);
    const grid = Math.round(c / step) * step;
    let next;
    if (Math.abs(grid - c) < 1e-6) next = c + direction * step;
    else next = direction > 0 ? Math.ceil(c / step) * step : Math.floor(c / step) * step;
    return clampSpeed(Math.max(MIN_SPEED, next), Math.min(c, max), max);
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

  /**
   * Live: how many seconds a skip ahead may go from `current`, stopping
   * LIVE_EDGE short of the newest part `end` (right at it, a player stalls).
   * Under 1 means it's at the live edge already: nothing to skip ahead to.
   */
  function liveAheadRoom(current, end) {
    if (!Number.isFinite(current) || !Number.isFinite(end)) return 0;
    return Math.max(0, end - LIVE_EDGE - current);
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

  // Icons for the hold menu's quick actions (stroke drawings on a 24 grid).
  const ACTION_PATHS = {
    popout: '<rect x="2" y="4" width="20" height="16" rx="2"/><rect x="12" y="12" width="7" height="5" rx="1" fill="currentColor"/>',
    normal: '<path d="M3.3 19a9 9 0 1 1 17.4 0"/><path d="m12 14 4-4"/>',
    default: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
    mute: '<path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/>',
    restart: '<path d="M19 20 9 12l10-8z"/><path d="M5 19V5"/>',
    theater: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10v4M18 10v4"/>',
    dark: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"/>',
    autoplay: '<circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4z"/>',
    nonext: '<path d="m5 4 10 8-10 8z"/><path d="M19 5v14"/><path d="m3 3 18 18"/>',
    replay: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
    recap: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
    chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    hide: '<path d="M9.9 4.2A10 10 0 0 1 12 4c7 0 10 8 10 8a13 13 0 0 1-1.7 2.7"/><path d="M6.6 6.6A13 13 0 0 0 2 12s3 8 10 8a9.7 9.7 0 0 0 5.4-1.6"/><path d="m2 2 20 20"/>',
  };
  function actionIcon(action) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      (ACTION_PATHS[action] || '') + '</svg>';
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
    AUDIO_SITES,
    audioSiteList,
    audioSiteMatch,
    audioOnly,
    withoutAudioSite,
    withAudioSite,
    resolveSpeed,
    siteState,
    stepSpeed,
    OVERLAY_MODES,
    defaultOverlayMode,
    overlayMode,
    pillPosition,
    unmuteOn,
    noReplayOn,
    bgPauseOn,
    pauseBoostOn,
    RECAP_LEVELS,
    RECAP_LEVEL_NAMES,
    RECAP_LIMITS,
    recapOn,
    recapRule,
    recapSeconds,
    formatPause,
    autoplayOn,
    siteListed,
    dockOn,
    pillCenterOn,
    MAX_SKIP,
    skipTime,
    liveAheadRoom,
    isLiveDuration,
    parseBackup,
    makeBackup,
    skipIcon,
    PILL_ACTIONS,
    PILL_CENTERS,
    ACCENTS,
    LOGO_COLORS,
    logoColorOf,
    tintRgb,
    tintSvg,
    PILL_ACTION_COMMANDS,
    MAX_PILL_ACTIONS,
    MIN_PILL_MENU_DELAY,
    MAX_PILL_MENU_DELAY,
    menuDelay,
    actionIcon,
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
    DARK_SHADES,
    darkShade,
    siteDarkShade,
    YT_QUALITIES,
    YT_AD_SOUNDS,
    PAUSE_BOOST_SPEEDS,
    PACE_TARGETS,
    PACE_MAXES,
    AD_VOLUME,
    YT_CODECS,
    YT_COLUMNS,
    YT_FEEDS,
  };

  root.PlayNiceSpeed = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
