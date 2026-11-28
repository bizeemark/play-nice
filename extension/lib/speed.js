// Quickstep — shared, side-effect-free settings logic.
// Loaded by the content script, popup, options page, service worker and the
// Node unit tests, so it must not touch `chrome.*` or the DOM.
(function (root) {
  'use strict';

  const MIN_SPEED = 0.1;
  const MAX_SPEED = 16; // Chrome rejects playbackRate outside [0.0625, 16].
  const OFF = 'off'; // Site rule value meaning "leave this site's videos alone".

  const DEFAULTS = Object.freeze({
    enabled: true,
    defaultSpeed: 1.5,
    step: 0.25,
    includeAudio: false,
    respectManual: true,
    minDuration: 0, // seconds; 0 = speed up every video
    showToast: true,
    siteRules: Object.freeze({}), // { "youtube.com": 2, "example.org": "off" }
  });

  const PRESETS = Object.freeze([1, 1.25, 1.5, 1.75, 2, 2.5, 3]);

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
    return `${round(value).toString()}×`;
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
    const minDuration = Number(s.minDuration);
    const step = Number(s.step);
    return {
      enabled: typeof s.enabled === 'boolean' ? s.enabled : DEFAULTS.enabled,
      defaultSpeed: clampSpeed(s.defaultSpeed, DEFAULTS.defaultSpeed),
      step: Number.isFinite(step) && step >= 0.05 && step <= 4 ? round(step) : DEFAULTS.step,
      includeAudio: typeof s.includeAudio === 'boolean' ? s.includeAudio : DEFAULTS.includeAudio,
      respectManual: typeof s.respectManual === 'boolean' ? s.respectManual : DEFAULTS.respectManual,
      minDuration: Number.isFinite(minDuration) && minDuration > 0 ? Math.min(minDuration, 36000) : 0,
      showToast: typeof s.showToast === 'boolean' ? s.showToast : DEFAULTS.showToast,
      siteRules: rules,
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

  /** Speed to apply on `hostname`, or null when Quickstep should not touch it. */
  function resolveSpeed(settings, hostname) {
    if (!settings || !settings.enabled) return null;
    const key = matchRule(settings.siteRules, hostname);
    if (key) {
      const rule = settings.siteRules[key];
      return rule === OFF ? null : rule;
    }
    return settings.defaultSpeed;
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

  const api = {
    MIN_SPEED,
    MAX_SPEED,
    OFF,
    DEFAULTS,
    PRESETS,
    clampSpeed,
    formatSpeed,
    normalizeHost,
    normalizeRule,
    normalizeSettings,
    matchRule,
    resolveSpeed,
    stepSpeed,
  };

  root.QuickstepSpeed = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
