'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../../extension/lib/speed.js');

test('clampSpeed keeps speeds in Chrome’s range and rounds to hundredths', () => {
  assert.equal(S.clampSpeed(1.5), 1.5);
  assert.equal(S.clampSpeed('2.25'), 2.25);
  assert.equal(S.clampSpeed(100), 16);
  assert.equal(S.clampSpeed(0.01), 0.1);
  assert.equal(S.clampSpeed(1.23456), 1.23);
  assert.equal(S.clampSpeed(0, 1), 1);
  assert.equal(S.clampSpeed(-2, 1), 1);
  assert.equal(S.clampSpeed('abc', 1.75), 1.75);
  assert.equal(S.clampSpeed(NaN, 1), 1);
});

test('formatSpeed', () => {
  assert.equal(S.formatSpeed(1.5), '1.5×');
  assert.equal(S.formatSpeed(2), '2×');
  assert.equal(S.formatSpeed(1.25), '1.25×');
  assert.equal(S.formatSpeed(null), '—');
});

test('normalizeHost accepts hostnames and pasted URLs', () => {
  assert.equal(S.normalizeHost('YouTube.com'), 'youtube.com');
  assert.equal(S.normalizeHost('www.youtube.com'), 'youtube.com');
  assert.equal(S.normalizeHost('https://www.youtube.com/watch?v=abc'), 'youtube.com');
  assert.equal(S.normalizeHost('vimeo.com/12345'), 'vimeo.com');
  assert.equal(S.normalizeHost('localhost:8080'), 'localhost');
  assert.equal(S.normalizeHost('*.example.org'), 'example.org');
  assert.equal(S.normalizeHost('  '), '');
  assert.equal(S.normalizeHost('bad host!'), '');
  assert.equal(S.normalizeHost('a..b'), '');
  assert.equal(S.normalizeHost(42), '');
});

test('normalizeSettings fills defaults and drops junk', () => {
  assert.deepEqual(S.normalizeSettings(null), { ...S.DEFAULTS, siteRules: {} });
  const s = S.normalizeSettings({
    enabled: false,
    defaultSpeed: 40,
    step: 'nope',
    minDuration: -5,
    siteRules: { 'WWW.YouTube.com': '2', 'bad host': 3, 'example.org': 'off', 'x.com': 0 },
  });
  assert.equal(s.enabled, false);
  assert.equal(s.defaultSpeed, 16);
  assert.equal(s.step, S.DEFAULTS.step);
  assert.equal(s.minDuration, 0);
  assert.deepEqual(s.siteRules, { 'youtube.com': 2, 'example.org': 'off' });
});

test('matchRule prefers the most specific domain', () => {
  const rules = { 'youtube.com': 2, 'music.youtube.com': 1 };
  assert.equal(S.matchRule(rules, 'www.youtube.com'), 'youtube.com');
  assert.equal(S.matchRule(rules, 'm.youtube.com'), 'youtube.com');
  assert.equal(S.matchRule(rules, 'music.youtube.com'), 'music.youtube.com');
  assert.equal(S.matchRule(rules, 'notyoutube.com'), null);
  assert.equal(S.matchRule(rules, ''), null);
});

test('resolveSpeed honours enable switch, site speeds and "off" rules', () => {
  const settings = S.normalizeSettings({
    defaultSpeed: 1.5,
    siteRules: { 'youtube.com': 2, 'netflix.com': 'off' },
  });
  assert.equal(S.resolveSpeed(settings, 'example.com'), 1.5);
  assert.equal(S.resolveSpeed(settings, 'www.youtube.com'), 2);
  assert.equal(S.resolveSpeed(settings, 'netflix.com'), null);
  assert.equal(S.resolveSpeed({ ...settings, enabled: false }, 'example.com'), null);
});

test('stepSpeed moves along the step grid', () => {
  assert.equal(S.stepSpeed(1, 1, 0.25), 1.25);
  assert.equal(S.stepSpeed(1.5, -1, 0.25), 1.25);
  assert.equal(S.stepSpeed(1.1, 1, 0.25), 1.25); // off-grid snaps up
  assert.equal(S.stepSpeed(1.1, -1, 0.25), 1); // off-grid snaps down
  assert.equal(S.stepSpeed(16, 1, 0.25), 16);
  assert.equal(S.stepSpeed(0.25, -1, 0.25), 0.1);
  assert.equal(S.stepSpeed(0.1, -1, 0.25), 0.1);
});
