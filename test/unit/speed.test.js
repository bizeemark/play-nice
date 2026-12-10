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
  assert.equal(S.formatSpeed(1.5), '1.5x');
  assert.equal(S.formatSpeed(2), '2x');
  assert.equal(S.formatSpeed(1.25), '1.25x');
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
  assert.equal(s.defaultSpeed, 6); // the default maximum speed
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

test('siteKey groups subdomains under the registrable domain', () => {
  assert.equal(S.siteKey('www.youtube.com'), 'youtube.com');
  assert.equal(S.siteKey('m.youtube.com'), 'youtube.com');
  assert.equal(S.siteKey('old.reddit.com'), 'reddit.com');
  assert.equal(S.siteKey('v.redd.it'), 'redd.it');
  assert.equal(S.siteKey('news.bbc.co.uk'), 'bbc.co.uk');
  assert.equal(S.siteKey('abc.net.au'), 'abc.net.au');
  assert.equal(S.siteKey('x.com'), 'x.com');
  assert.equal(S.siteKey('127.0.0.1'), '127.0.0.1');
  assert.equal(S.siteKey('localhost'), 'localhost');
  assert.equal(S.siteKey(''), '');
});

test('ruleKeyFor reuses an existing rule before inventing a key', () => {
  const rules = { 'music.youtube.com': 1.25 };
  assert.equal(S.ruleKeyFor(rules, 'music.youtube.com'), 'music.youtube.com');
  assert.equal(S.ruleKeyFor(rules, 'www.youtube.com'), 'youtube.com');
});

test('isExcluded and overlay settings', () => {
  const s = S.normalizeSettings({ siteRules: { 'netflix.com': 'off' }, overlayPosition: 'zz', overlay: false });
  assert.equal(S.isExcluded(s, 'www.netflix.com'), true);
  assert.equal(S.isExcluded(s, 'youtube.com'), false);
  assert.equal(s.overlayPosition, 'tr');
  assert.equal(s.overlay, false);
  assert.equal(S.normalizeSettings({ overlayPosition: 'bc' }).overlayPosition, 'bc');
});

test('new installs default to 1x and a translucent overlay', () => {
  const s = S.normalizeSettings(null);
  assert.equal(s.defaultSpeed, 1);
  assert.equal(s.overlayOpacity, 30);
  assert.equal(s.dock, true);
  assert.equal(S.normalizeSettings({ overlayOpacity: 140 }).overlayOpacity, 100);
  assert.equal(S.normalizeSettings({ overlayOpacity: '55' }).overlayOpacity, 55);
  assert.equal(S.normalizeSettings({ overlayOpacity: 'x' }).overlayOpacity, 30);
  assert.equal(S.normalizeSettings({ overlayOpacity: 0 }).overlayOpacity, 0);
});

test('siteState leaves a plain 1x default unenforced', () => {
  const s = S.normalizeSettings({ siteRules: { 'youtube.com': 2, 'reddit.com': 1, 'netflix.com': 'off' } });
  assert.deepEqual(S.siteState(s, 'example.com'), { active: true, speed: 1, own: false, enforce: false });
  assert.deepEqual(S.siteState(s, 'www.youtube.com'), { active: true, speed: 2, own: true, enforce: true });
  assert.deepEqual(S.siteState(s, 'reddit.com'), { active: true, speed: 1, own: true, enforce: true });
  assert.equal(S.siteState(s, 'netflix.com').active, false);
  assert.equal(S.siteState({ ...s, defaultSpeed: 1.5 }, 'example.com').enforce, true);
  assert.equal(S.siteState({ ...s, enabled: false }, 'youtube.com').enforce, false);
});

test('audio-only sites are left alone by default', () => {
  const s = S.normalizeSettings(null);
  assert.equal(s.skipAudioSites, true);
  assert.equal(S.audioOnly(s, 'open.spotify.com'), true);
  assert.equal(S.audioOnly(s, 'www.audible.com'), true);
  assert.equal(S.audioOnly(s, 'music.youtube.com'), true);
  assert.equal(S.audioOnly(s, 'youtube.com'), false); // only YouTube Music
  assert.equal(S.audioOnly(s, 'apple.com'), false); // only Apple's music and podcast sites
  assert.deepEqual(S.siteState(s, 'open.spotify.com'), { active: false, speed: 1, own: false, enforce: false });
  assert.equal(S.resolveSpeed(s, 'soundcloud.com'), null);
  // A site speed doesn't override the list; the switch does.
  const sped = S.normalizeSettings({ siteRules: { 'spotify.com': 2 } });
  assert.equal(S.siteState(sped, 'open.spotify.com').active, false);
  const off = S.normalizeSettings({ skipAudioSites: false, siteRules: { 'spotify.com': 2 } });
  assert.deepEqual(S.siteState(off, 'open.spotify.com'), { active: true, speed: 2, own: true, enforce: true });
});

test('the audio-only list takes the viewer’s own sites and removals', () => {
  let s = S.normalizeSettings(null);
  assert.deepEqual(S.audioSiteList(s), [...S.AUDIO_SITES].sort());
  // Add one of your own.
  s = S.normalizeSettings({ ...s, ...S.withAudioSite(s, 'example.fm') });
  assert.equal(S.audioOnly(s, 'play.example.fm'), true);
  assert.ok(S.audioSiteList(s).includes('example.fm'));
  // Take a built-in one off, then your own.
  s = S.normalizeSettings({ ...s, ...S.withoutAudioSite(s, 'bandcamp.com') });
  assert.equal(S.audioOnly(s, 'artist.bandcamp.com'), false);
  assert.deepEqual(s.audioSitesOff, { 'bandcamp.com': true });
  assert.ok(!S.audioSiteList(s).includes('bandcamp.com'));
  s = S.normalizeSettings({ ...s, ...S.withoutAudioSite(s, 'example.fm') });
  assert.equal(S.audioOnly(s, 'example.fm'), false);
  assert.deepEqual(s.audioSites, {});
  // Adding a built-in back restores it rather than duplicating it.
  s = S.normalizeSettings({ ...s, ...S.withAudioSite(s, 'bandcamp.com') });
  assert.deepEqual(s.audioSitesOff, {});
  assert.deepEqual(s.audioSites, {});
  assert.equal(S.audioOnly(s, 'bandcamp.com'), true);
  // Removals that aren't built-in sites are dropped.
  assert.deepEqual(S.normalizeSettings({ audioSitesOff: { 'example.com': true } }).audioSitesOff, {});
  // Every built-in entry is a valid, normalised host, listed once.
  for (const h of S.AUDIO_SITES) assert.equal(S.normalizeHost(h), h);
  assert.equal(new Set(S.AUDIO_SITES).size, S.AUDIO_SITES.length);
});

test('skip and live settings normalise with sensible defaults', () => {
  const d = S.normalizeSettings(null);
  assert.equal(d.skipButtons, true);
  assert.equal(d.skipBack, 15);
  assert.equal(d.skipAhead, 30);
  assert.equal(d.liveNormal, true);
  const s = S.normalizeSettings({ skipBack: '10', skipAhead: 9999, skipButtons: false, liveNormal: false });
  assert.equal(s.skipBack, 10);
  assert.equal(s.skipAhead, S.MAX_SKIP);
  assert.equal(s.skipButtons, false);
  assert.equal(s.liveNormal, false);
  assert.equal(S.normalizeSettings({ skipBack: 0 }).skipBack, 15);
  assert.equal(S.normalizeSettings({ skipBack: '' }).skipBack, 15);
  assert.equal(S.normalizeSettings({ skipAhead: 'x' }).skipAhead, 30);
});

test('liveAheadRoom stops short of the live edge', () => {
  assert.equal(S.liveAheadRoom(1000, 1003), 0); // at the edge: nothing ahead
  assert.equal(S.liveAheadRoom(980, 1003), 17); // behind it: up to 6 s short
  assert.equal(S.liveAheadRoom(980, NaN), 0); // unknown end
});

test('skipTime stays inside the seekable window', () => {
  assert.equal(S.skipTime(100, 30, 0, 600), 130);
  assert.equal(S.skipTime(5, -15, 0, 600), 0);
  assert.equal(S.skipTime(590, 30, 0, 600), 600);
  assert.equal(S.skipTime(1000, 30, 400, 1010), 1010); // live: stops at the live edge
  assert.equal(S.skipTime(405, -15, 400, 1010), 400); // ...and at the start of the DVR buffer
  assert.equal(S.skipTime(10, 30, 0, NaN), 40); // unknown end
});

test('isLiveDuration spots endless and stand-in durations', () => {
  assert.equal(S.isLiveDuration(Infinity), true);
  assert.equal(S.isLiveDuration(2 ** 30), true);
  assert.equal(S.isLiveDuration(3 * 3600), false);
  assert.equal(S.isLiveDuration(NaN), false);
});

test('backups round-trip and reject other files', () => {
  const settings = S.normalizeSettings({ defaultSpeed: 1.5, skipAhead: 45, siteRules: { 'youtube.com': 2, 'netflix.com': 'off' } });
  const backup = S.makeBackup(settings, '0.4.0', new Date('2026-11-27T00:00:00Z'));
  assert.equal(backup.app, 'play-nice');
  assert.equal(backup.exportedAt, '2026-11-27T00:00:00.000Z');
  assert.deepEqual(S.parseBackup(JSON.stringify(backup)), settings);
  assert.deepEqual(S.parseBackup({ defaultSpeed: 2 }).defaultSpeed, 2); // bare settings
  assert.equal(S.parseBackup('not json'), null);
  assert.equal(S.parseBackup('[1,2]'), null);
  assert.equal(S.parseBackup('{"name":"something else"}'), null);
});

test('skipIcon puts the seconds inside the arrow', () => {
  assert.match(S.skipIcon(-1, 15), />15<\/text>/);
  assert.doesNotMatch(S.skipIcon(-1, 15), /matrix/);
  assert.match(S.skipIcon(1, 30), /matrix\(-1 0 0 1 24 0\)/);
});

test('overlay mode: per-site choice over the default', () => {
  const d = S.normalizeSettings(null);
  assert.equal(d.overlayReveal, 'near');
  assert.deepEqual(d.siteOverlay, {});
  const s = S.normalizeSettings({
    overlayReveal: 'near',
    siteOverlay: { 'www.Reddit.com': 'off', 'x.com': 'video', 'bad.com': 'sometimes' },
  });
  assert.deepEqual(s.siteOverlay, { 'reddit.com': 'off', 'x.com': 'video' });
  assert.equal(S.overlayMode(s, 'old.reddit.com'), 'off');
  assert.equal(S.overlayMode(s, 'x.com'), 'video');
  assert.equal(S.overlayMode(s, 'youtube.com'), 'near');
  assert.equal(S.overlayMode({ ...s, overlay: false }, 'youtube.com'), 'off');
  assert.equal(S.overlayMode({ ...s, overlay: false }, 'x.com'), 'video'); // a site's own choice wins
  assert.equal(S.normalizeSettings({ overlayReveal: 'nope' }).overlayReveal, 'near');
});

test('maximum speed: 6x by default, 1x to 16x, capping saved speeds', () => {
  assert.equal(S.normalizeSettings(null).maxSpeed, 6);
  assert.equal(S.normalizeSettings({ maxSpeed: '3.1' }).maxSpeed, 3);
  assert.equal(S.normalizeSettings({ maxSpeed: 40 }).maxSpeed, 16);
  assert.equal(S.normalizeSettings({ maxSpeed: 0 }).maxSpeed, 1);
  assert.equal(S.normalizeSettings({ maxSpeed: 'x' }).maxSpeed, 6);
  const s = S.normalizeSettings({ defaultSpeed: 8, siteRules: { 'a.com': 10, 'b.com': 2, 'c.com': 'off' } });
  assert.equal(s.defaultSpeed, 6);
  assert.deepEqual(s.siteRules, { 'a.com': 6, 'b.com': 2, 'c.com': 'off' });
  const old = S.normalizeSettings({ maxSpeed: 16, defaultSpeed: 8, siteRules: { 'a.com': 10 } });
  assert.equal(old.defaultSpeed, 8);
  assert.equal(old.siteRules['a.com'], 10);
  assert.equal(S.clampSpeed(9, 1, 6), 6);
  assert.equal(S.clampSpeed(9), 9);
  assert.equal(S.stepSpeed(5.75, 1, 0.25, 6), 6);
  assert.equal(S.stepSpeed(6, 1, 0.25, 6), 6);
  assert.equal(S.stepSpeed(8, -1, 0.25, 6), 6); // above the maximum (the site's own speed): down comes to it
  assert.equal(S.stepSpeed(6, 1, 0.25), 6.25); // no maximum given: Chrome's 16x
});

test('theme: browser default unless light or dark is chosen', () => {
  assert.equal(S.normalizeSettings(null).theme, 'auto');
  assert.equal(S.normalizeSettings({ theme: 'dark' }).theme, 'dark');
  assert.equal(S.normalizeSettings({ theme: 'light' }).theme, 'light');
  assert.equal(S.normalizeSettings({ theme: 'purple' }).theme, 'auto');
});

test('pill scroll: speed by default, seek or off when chosen', () => {
  assert.equal(S.normalizeSettings(null).pillScroll, 'speed');
  assert.equal(S.normalizeSettings({ pillScroll: 'seek' }).pillScroll, 'seek');
  assert.equal(S.normalizeSettings({ pillScroll: 'off' }).pillScroll, 'off');
  assert.equal(S.normalizeSettings({ pillScroll: 'zoom' }).pillScroll, 'speed');
  assert.equal(S.normalizeSettings(null).scrubStep, 5);
  assert.equal(S.normalizeSettings({ scrubStep: '10' }).scrubStep, 10);
  assert.equal(S.normalizeSettings({ scrubStep: 0 }).scrubStep, 5);
  assert.equal(S.normalizeSettings({ scrubStep: 9999 }).scrubStep, 600);
  assert.equal(S.normalizeSettings(null).pillFold, true);
  assert.equal(S.normalizeSettings({ pillFold: false }).pillFold, false);
  assert.equal(S.normalizeSettings({ pillFold: 'no' }).pillFold, true);
  assert.equal(S.normalizeSettings(null).pillCenter, 'speed');
  assert.equal(S.normalizeSettings(null).accent, 'orange');
  assert.equal(S.normalizeSettings(null).ytCodec, 'site');
  assert.equal(S.normalizeSettings(null).ytPreviewTab, true);
  assert.equal(S.normalizeSettings({ ytPreviewTab: false }).ytPreviewTab, false);
  assert.equal(S.normalizeSettings(null).ytPreviewTabSwitch, false);
  assert.equal(S.normalizeSettings({ ytPreviewTabSwitch: true }).ytPreviewTabSwitch, true);
  assert.equal(S.normalizeSettings({ ytCodec: 'hardware' }).ytCodec, 'hardware');
  assert.equal(S.normalizeSettings({ ytCodec: 'hevc' }).ytCodec, 'site');
  assert.equal(S.normalizeSettings({ accent: 'blue' }).accent, 'blue');
  assert.equal(S.normalizeSettings({ accent: 'chartreuse' }).accent, 'orange');
  assert.equal(S.normalizeSettings(null).logoColor, 'orange');
  assert.equal(S.normalizeSettings({ logoColor: 'accent' }).logoColor, 'accent');
  assert.equal(S.normalizeSettings({ logoColor: 'beige' }).logoColor, 'orange');
  assert.equal(S.logoColorOf({ logoColor: 'accent', accent: 'blue' }), 'blue');
  assert.equal(S.logoColorOf({ logoColor: 'green', accent: 'blue' }), 'green');
  assert.equal(S.logoColorOf(null), 'orange');
  assert.equal(S.normalizeSettings({ pillCenter: 'play' }).pillCenter, 'play');
  assert.equal(S.normalizeSettings({ pillCenter: 'volume' }).pillCenter, 'speed');
  assert.equal(S.normalizeSettings(null).pillScrollReverse, false);
  assert.equal(S.normalizeSettings({ pillScrollReverse: true }).pillScrollReverse, true);
  assert.equal(S.normalizeSettings({ pillScrollReverse: 'yes' }).pillScrollReverse, false);
});

test('unmute sites: per site, covering subdomains', () => {
  assert.deepEqual(S.normalizeSettings(null).unmuteSites, {});
  const s = S.normalizeSettings({ unmuteSites: { 'www.X.com': true, 'reddit.com': false, '': true } });
  assert.deepEqual(s.unmuteSites, { 'x.com': true });
  assert.equal(S.unmuteOn(s, 'x.com'), true);
  assert.equal(S.unmuteOn(s, 'mobile.x.com'), true);
  assert.equal(S.unmuteOn(s, 'reddit.com'), false);
  assert.deepEqual(S.normalizeSettings({ unmuteSites: ['twitter.com'] }).unmuteSites, { 'twitter.com': true });
});

test('middle of the pill: per-site choice over the default', () => {
  const s = S.normalizeSettings({ pillCenter: 'play', sitePillCenter: { 'www.YouTube.com': 'speed', 'x.com': 'pause' } });
  assert.deepEqual(s.sitePillCenter, { 'youtube.com': 'speed' });
  assert.equal(S.pillCenterOn(s, 'm.youtube.com'), 'speed');
  assert.equal(S.pillCenterOn(s, 'x.com'), 'play');
  assert.equal(S.pillCenterOn(S.normalizeSettings(null), 'example.com'), 'speed');
});

test('pill position: per-site choice over the default', () => {
  const s = S.normalizeSettings({ overlayPosition: 'bc', sitePosition: { 'www.x.com': 'bl', 'reddit.com': 'nowhere' } });
  assert.deepEqual(s.sitePosition, { 'x.com': 'bl' });
  assert.equal(S.pillPosition(s, 'mobile.x.com'), 'bl');
  assert.equal(S.pillPosition(s, 'reddit.com'), 'bc');
  assert.equal(S.pillPosition(S.normalizeSettings(null), 'example.com'), 'tr');
});

test('no replay: every site, with per-site exceptions', () => {
  const d = S.normalizeSettings(null);
  assert.equal(d.noReplayAll, false);
  assert.equal(S.noReplayOn(d, 'x.com'), false);
  const s = S.normalizeSettings({ noReplaySites: { 'www.Instagram.com': true, 'x.com': false, 'bad.com': 'yes' } });
  assert.deepEqual(s.noReplaySites, { 'instagram.com': true, 'x.com': false });
  assert.equal(S.noReplayOn(s, 'instagram.com'), true);
  assert.equal(S.noReplayOn(s, 'reddit.com'), false);
  const all = { ...s, noReplayAll: true };
  assert.equal(S.noReplayOn(all, 'reddit.com'), true);
  assert.equal(S.noReplayOn(all, 'x.com'), false); // the site's own choice wins
});

test('autoplay sites: per site, covering subdomains', () => {
  assert.deepEqual(S.normalizeSettings(null).autoplaySites, {});
  const s = S.normalizeSettings({ autoplaySites: { 'www.facebook.com': true, 'x.com': false }, unmuteSites: ['x.com'] });
  assert.deepEqual(s.autoplaySites, { 'facebook.com': true });
  assert.equal(S.autoplayOn(s, 'm.facebook.com'), true);
  assert.equal(S.autoplayOn(s, 'x.com'), false);
  assert.deepEqual(s.unmuteSites, { 'x.com': true });
});

test('theater and hide-chat site lists', () => {
  const s = S.normalizeSettings({ theaterSites: { 'www.youtube.com': true }, hideChatSites: ['rumble.com'] });
  assert.deepEqual(s.theaterSites, { 'youtube.com': true });
  assert.deepEqual(s.hideChatSites, { 'rumble.com': true });
  assert.equal(S.siteListed(s, 'theaterSites', 'm.youtube.com'), true);
  assert.equal(S.siteListed(s, 'hideChatSites', 'youtube.com'), false);
  assert.deepEqual(S.normalizeSettings(null).theaterSites, {});
});

test('dark mode site list', () => {
  const s = S.normalizeSettings({ darkSites: { 'www.udemy.com': true } });
  assert.deepEqual(s.darkSites, { 'udemy.com': true });
  assert.equal(S.siteListed(s, 'darkSites', 'udemy.com'), true);
  assert.equal(S.siteListed(s, 'darkSites', 'youtube.com'), false);
  assert.deepEqual(S.normalizeSettings(null).darkSites, {});
});

test('block-autoplay site list', () => {
  const s = S.normalizeSettings({ blockAutoplaySites: { 'www.news.example': true, bad: 'yes' } });
  assert.equal(S.siteListed(s, 'blockAutoplaySites', 'news.example'), true);
  assert.equal(S.siteListed(s, 'blockAutoplaySites', 'other.example'), false);
  assert.deepEqual(S.normalizeSettings(null).blockAutoplaySites, {});
});

test('position keys', () => {
  const yt = S.positionKey('https://www.youtube.com/watch?v=abc123&t=90s&list=PL1', 754.2);
  assert.match(yt, /^pos:[0-9a-f]{16}\|754$/); // hashed: no readable address
  assert.ok(!yt.includes('abc123') && !yt.includes('youtube'));
  assert.equal(S.positionKey('https://youtu.be/abc123?si=x', 754), yt);
  assert.notEqual(S.positionKey('https://youtu.be/abc124', 754), yt);
  const news = S.positionKey('https://www.news.example/video/42/?utm_source=x&id=7&fbclid=1', 300);
  assert.equal(S.positionKey('https://news.example/video/42?id=7', 300), news);
  assert.notEqual(S.positionKey('https://news.example/video/42?id=8', 300), news);
  assert.ok(!news.includes('news'));
  assert.equal(S.positionKey('https://news.example/a?b=2&a=1', 300), S.positionKey('https://news.example/a?a=1&b=2', 300));
  assert.equal(S.positionKey('https://news.example/a', 90), null); // short clip
  assert.equal(S.positionKey('https://news.example/a', Infinity), null); // live
  assert.equal(S.positionKey('https://news.example/a', NaN), null);
  assert.equal(S.positionKey('file:///tmp/a.mp4', 300), null);
});

test('resume points', () => {
  const now = Date.now();
  assert.equal(S.resumePoint({ t: 400, at: now - 1000 }, now, 1000), 400);
  assert.equal(S.resumePoint({ t: 400, at: now - S.POSITION_TTL_MS - 1 }, now, 1000), null); // older than a day
  assert.equal(S.resumePoint({ t: 5, at: now }, now, 1000), null); // barely started
  assert.equal(S.resumePoint({ t: 960, at: now }, now, 1000), null); // 96%: finished
  assert.equal(S.resumePoint({ t: 280, at: now }, now, 300), null); // last 30 s
  assert.equal(S.resumePoint(undefined, now, 1000), null);
  assert.equal(S.nearEnd(950, 1000), true);
  assert.equal(S.nearEnd(500, 1000), false);
});

test('link start times and time formatting', () => {
  assert.equal(S.linkHasTime('https://www.youtube.com/watch?v=a&t=90'), true);
  assert.equal(S.linkHasTime('https://vimeo.com/1#t=1m30s'), true);
  assert.equal(S.linkHasTime('https://news.example/a?id=1'), false);
  assert.equal(S.formatTime(754), '12:34');
  assert.equal(S.formatTime(3754.9), '1:02:34');
  assert.equal(S.formatTime(5), '0:05');
});

test('stale positions', () => {
  const now = Date.now();
  const k = (i) => `pos:${String(i).padStart(16, '0')}|300`;
  const all = {
    [k(1)]: { t: 50, at: now - S.POSITION_TTL_MS - 5 },
    [k(2)]: { t: 50, at: now },
    defaultSpeed: 1.5,
    [k(3)]: null,
    'pos:youtube/abc123|754': { t: 50, at: now }, // readable key from an older version
  };
  assert.deepEqual(S.stalePositions(all, now).sort(), [k(1), k(3), 'pos:youtube/abc123|754'].sort());
  const many = {};
  for (let i = 0; i < S.MAX_POSITIONS + 3; i++) many[k(i)] = { t: 50, at: now - i };
  assert.deepEqual(S.stalePositions(many, now).sort(), [k(S.MAX_POSITIONS), k(S.MAX_POSITIONS + 1), k(S.MAX_POSITIONS + 2)].sort());
  assert.equal(S.normalizeSettings({}).rememberPosition, false);
});

test('always overlay mode and stop auto-next sites', () => {
  const s = S.normalizeSettings({ overlayReveal: 'always', siteOverlay: { 'apnews.com': 'always' }, noNextSites: { 'www.apnews.com': true } });
  assert.equal(s.overlayReveal, 'always');
  assert.equal(S.overlayMode(s, 'apnews.com'), 'always');
  assert.equal(S.siteListed(s, 'noNextSites', 'apnews.com'), true);
  assert.deepEqual(S.normalizeSettings(null).noNextSites, {});
});

test('per-site docking in player controls', () => {
  const s = S.normalizeSettings({ dock: true, siteDock: { 'www.cbsnews.com': 'off', 'ky3.com': 'on', bad: 'maybe' } });
  assert.deepEqual(s.siteDock, { 'cbsnews.com': 'off', 'ky3.com': 'on' });
  assert.equal(S.dockOn(s, 'cbsnews.com'), false);
  assert.equal(S.dockOn(s, 'news.ky3.com'), true);
  assert.equal(S.dockOn(s, 'other.com'), true); // follows dock
  assert.equal(S.dockOn(S.normalizeSettings({ siteDock: { 'ky3.com': 'on' } }), 'other.com'), true); // on by default
  assert.equal(S.dockOn(S.normalizeSettings({ dock: false, siteDock: { 'ky3.com': 'on' } }), 'other.com'), false);
  assert.equal(S.dockOn(S.normalizeSettings({ dock: false, siteDock: { 'ky3.com': 'on' } }), 'ky3.com'), true);
  // The popup's per-site choice wins over the setting for all sites, YouTube included.
  assert.equal(S.dockOn(S.normalizeSettings({ dock: true, siteDock: { 'youtube.com': 'off' } }), 'www.youtube.com'), false);
});

test('GIFs at normal speed is on by default', () => {
  assert.equal(S.normalizeSettings({}).gifNormal, true);
  assert.equal(S.normalizeSettings({ gifNormal: false }).gifNormal, false);
});

test('recap settings: defaults, cleaning and per-site choice', () => {
  const d = S.normalizeSettings(null);
  assert.equal(d.recapAll, false);
  assert.equal(d.recapLevel, 'standard');
  assert.deepEqual(d.recapCustom, { after: 1, first: 3, add: 1, every: 2, max: 60 });
  assert.equal(d.recapShare, 15);
  assert.equal(S.recapOn(d, 'youtube.com'), false);
  const s = S.normalizeSettings({
    recapAll: true,
    recapSites: { 'www.X.com': false, 'youtube.com': true, 'bad.com': 'yes' },
    recapLevel: 'nonsense',
    recapCustom: { after: '0', first: -4, add: 'x', every: 9999, max: 30 },
    recapShare: 0,
  });
  assert.deepEqual(s.recapSites, { 'x.com': false, 'youtube.com': true });
  assert.equal(s.recapLevel, 'standard');
  assert.deepEqual(s.recapCustom, { after: 0.25, first: 0, add: 1, every: 600, max: 30 });
  assert.equal(s.recapShare, 1);
  assert.equal(S.recapOn(s, 'reddit.com'), true);
  assert.equal(S.recapOn(s, 'x.com'), false); // the site's own choice wins
  assert.equal(S.recapOn({ ...s, recapAll: false }, 'm.youtube.com'), true);
  assert.equal(S.normalizeSettings({ recapLevel: 'custom' }).recapLevel, 'custom');
});

test('recapSeconds: nothing for short pauses, growing with the pause, capped', () => {
  const min = 60000;
  const std = S.RECAP_LEVELS.standard; // 1 min -> 3 s, +1 s a minute, 60 s at most
  assert.equal(S.recapSeconds(15000, std), 0);
  assert.equal(S.recapSeconds(59000, std), 0);
  assert.equal(S.recapSeconds(min, std), 3);
  assert.equal(S.recapSeconds(10 * min, std), 12);
  assert.equal(S.recapSeconds(60 * min, std), 60);
  assert.equal(S.recapSeconds(24 * 60 * min, std), 60);
  // The custom default: 1 min -> 3 s, +1 s every 2 minutes.
  const own = S.normalizeSettings(null).recapCustom;
  assert.equal(S.recapSeconds(2 * min, own), 3);
  assert.equal(S.recapSeconds(3 * min, own), 4);
  assert.equal(S.recapSeconds(61 * min, own), 33);
  // Short videos: never more than the share of their length.
  assert.equal(S.recapSeconds(60 * min, std, 100), 15);
  assert.equal(S.recapSeconds(60 * min, std, 100, 5), 5);
  assert.equal(S.recapSeconds(60 * min, std, Infinity), 60); // live length: no share cap
  assert.equal(S.recapRule({ recapLevel: 'gentle' }), S.RECAP_LEVELS.gentle);
  assert.equal(S.recapRule({ recapLevel: 'custom', recapCustom: own }), own);
});

test('formatPause', () => {
  assert.equal(S.formatPause(0.5), '30 s');
  assert.equal(S.formatPause(10), '10 min');
  assert.equal(S.formatPause(60), '1 hr');
  assert.equal(S.formatPause(90), '1 hr 30 min');
});

test('pill hold menu: known actions, no repeats, at most five, in order', () => {
  assert.deepEqual(S.normalizeSettings(null).pillMenu, ['popout']);
  assert.deepEqual(S.normalizeSettings({ pillMenu: [] }).pillMenu, []);
  assert.deepEqual(S.normalizeSettings({ pillMenu: ['mute', 'zoom', 'popout', 'mute'] }).pillMenu, ['mute', 'popout']);
  assert.deepEqual(
    S.normalizeSettings({ pillMenu: ['popout', 'normal', 'default', 'mute', 'restart', 'theater'] }).pillMenu,
    ['popout', 'normal', 'default', 'mute', 'restart']
  );
  assert.deepEqual(S.normalizeSettings({ pillMenu: 'popout' }).pillMenu, ['popout']);
  assert.equal(S.normalizeSettings(null).pillMenuDelay, 1);
  assert.equal(S.normalizeSettings(null).pillMenuOn, true);
  assert.equal(S.normalizeSettings({ pillMenuOn: false }).pillMenuOn, false);
  assert.equal(S.normalizeSettings({ pillMenuDelay: 2 }).pillMenuDelay, 2);
  assert.equal(S.normalizeSettings({ pillMenuDelay: 7 }).pillMenuDelay, 7);
  assert.equal(S.normalizeSettings({ pillMenuDelay: 0.73 }).pillMenuDelay, 0.75);
  assert.equal(S.normalizeSettings({ pillMenuDelay: '2.5' }).pillMenuDelay, 2.5);
  assert.equal(S.normalizeSettings({ pillMenuDelay: 99 }).pillMenuDelay, 10);
  assert.equal(S.normalizeSettings({ pillMenuDelay: 0 }).pillMenuDelay, 0.1);
  assert.equal(S.normalizeSettings({ pillMenuDelay: 'soon' }).pillMenuDelay, 1);
  assert.equal(S.normalizeSettings({ pillMenuDelay: null }).pillMenuDelay, 1);
  for (const a of S.PILL_ACTIONS) assert.match(S.actionIcon(a), /<path|<rect/, a);
});

test('darkShade: gray, darker or black (the default); anything else falls back', () => {
  assert.equal(S.normalizeSettings(null).darkShade, 'black');
  for (const v of ['gray', 'darker', 'black']) assert.equal(S.normalizeSettings({ darkShade: v }).darkShade, v);
  assert.equal(S.normalizeSettings({ darkShade: 'purple' }).darkShade, 'black');
  assert.equal(S.normalizeSettings({ darkShade: 'toString' }).darkShade, 'black');
  for (const v of ['gray', 'darker', 'black']) {
    const { page, back } = S.darkShade(v);
    assert.match(back, /invert\(1\)/); // background.js's stylesheet finds flipped parts by it
    assert.match(page, /invert\(1\)$/);
  }
  assert.equal(S.darkShade('nope'), S.darkShade('black'));
});

test('siteDarkShade: the site’s own shade, else the setting for all sites', () => {
  const s = S.normalizeSettings({ darkShade: 'darker', darkShadeSites: { 'www.udemy.com': 'gray', 'bad.example': 'purple' } });
  assert.deepEqual(s.darkShadeSites, { 'udemy.com': 'gray' });
  assert.equal(S.siteDarkShade(s, 'www.udemy.com'), 'gray');
  assert.equal(S.siteDarkShade(s, 'example.com'), 'darker');
  assert.equal(S.siteDarkShade(S.normalizeSettings(null), 'example.com'), 'black');
});

test('ytQuality: auto by default, only known choices kept', () => {
  assert.equal(S.normalizeSettings(null).ytQuality, 'auto');
  assert.equal(S.normalizeSettings({ ytQuality: '1080' }).ytQuality, '1080');
  assert.equal(S.normalizeSettings({ ytQuality: 1440 }).ytQuality, '1440');
  assert.equal(S.normalizeSettings({ ytQuality: 'best' }).ytQuality, 'best');
  assert.equal(S.normalizeSettings({ ytQuality: '999' }).ytQuality, 'auto');
  assert.equal(S.normalizeSettings({ ytQuality: 'hd1080' }).ytQuality, 'auto');
});

test('ytColumns and ytFeed: YouTube’s own layout by default, only known choices kept', () => {
  const d = S.normalizeSettings(null);
  assert.equal(d.ytColumns, 'auto');
  assert.equal(d.ytFeed, 'all');
  assert.equal(S.normalizeSettings({ ytColumns: 4 }).ytColumns, '4');
  assert.equal(S.normalizeSettings({ ytColumns: '7' }).ytColumns, 'auto');
  assert.equal(S.normalizeSettings({ ytFeed: 'shorts' }).ytFeed, 'shorts');
  assert.equal(S.normalizeSettings({ ytFeed: 'reels' }).ytFeed, 'all');
  assert.equal(d.ytStartSubs, false);
  assert.equal(d.ytExpandRelevant, false);
  assert.equal(S.normalizeSettings({ ytStartSubs: true, ytExpandRelevant: 'yes' }).ytStartSubs, true);
  assert.equal(S.normalizeSettings({ ytExpandRelevant: 'yes' }).ytExpandRelevant, false);
  assert.equal(d.ytHideMembers, false);
  assert.equal(S.normalizeSettings({ ytHideMembers: true }).ytHideMembers, true);
});

test('yt-layout: no stylesheet for YouTube’s own layout, the chosen rules otherwise', () => {
  const L = require('../../extension/yt-layout.js');
  assert.equal(L.css('auto', 'all'), '');
  assert.match(L.css('4', 'all'), /--ytd-rich-grid-items-per-row: 4 !important/);
  assert.doesNotMatch(L.css('4', 'all'), /display: none/);
  assert.match(L.css('auto', 'videos'), /"home"\] ytd-rich-grid-renderer > #contents > ytd-rich-section-renderer,/); // every shelf on Home
  assert.match(L.css('auto', 'videos'), /is-shorts.*display: none/s); // Shorts shelves on Subscriptions too
  assert.match(L.css('auto', 'shorts'), /calc\(100% \/ var\(--ytd-rich-grid-items-per-row\)/);
  assert.match(L.css('4', 'shorts'), /calc\(100% \/ 6 /); // two more Shorts than videos per row
  assert.doesNotMatch(L.css('4', 'all', false), /Commerce/);
  assert.match(L.css('auto', 'all', true), /ytd-rich-item-renderer.*:has\(.*ytBadgeShapeCommerce.*display: none/s);
});

test('logo tint: orange as drawn, other colors keep lightness order', () => {
  assert.deepEqual(S.tintRgb(242, 122, 69, 'orange'), [242, 122, 69]);
  const [r, g, b] = S.tintRgb(242, 122, 69, 'blue');
  assert.ok(b > r && b > g, `blue gave ${[r, g, b]}`);
  const [gr, gg, gb] = S.tintRgb(242, 122, 69, 'gray');
  assert.ok(gr === gg && gg === gb, 'gray is gray');
  assert.equal(S.tintSvg('<stop stop-color="#f27a45"/>', 'orange'), '<stop stop-color="#f27a45"/>');
  assert.match(S.tintSvg('<stop stop-color="#f27a45"/><path fill="#FEE27A"/>', 'red'), /^<stop stop-color="#[0-9a-f]{6}"\/><path fill="#[0-9a-f]{6}"\/>$/);
});

test('bgPauseOn: off by default, the every-site switch, then per-site exceptions (subdomains too)', () => {
  const d = S.normalizeSettings(null);
  assert.equal(d.bgPauseAll, false);
  assert.deepEqual(d.bgPauseSites, {});
  assert.equal(S.bgPauseOn(d, 'www.youtube.com'), false);
  const s = S.normalizeSettings({ bgPauseAll: true, bgPauseSites: { 'twitch.tv': false, 'https://Example.org/x': true, 'bad.com': 'yes' } });
  assert.deepEqual(s.bgPauseSites, { 'twitch.tv': false, 'example.org': true });
  assert.equal(S.bgPauseOn(s, 'www.youtube.com'), true);
  assert.equal(S.bgPauseOn(s, 'm.twitch.tv'), false);
  const off = S.normalizeSettings({ bgPauseAll: false, bgPauseSites: { 'youtube.com': true } });
  assert.equal(S.bgPauseOn(off, 'www.youtube.com'), true);
  assert.equal(S.bgPauseOn(off, 'vimeo.com'), false);
  assert.equal(S.normalizeSettings({ bgPauseAll: 'yes' }).bgPauseAll, false);
});

test('YouTube ads: sound left alone and no dimming by default; only known choices', () => {
  const d = S.normalizeSettings(null);
  assert.equal(d.ytAdSound, 'site');
  assert.equal(d.ytAdDim, false);
  assert.equal(S.normalizeSettings({ ytAdSound: 'quieter', ytAdDim: true }).ytAdSound, 'quieter');
  assert.equal(S.normalizeSettings({ ytAdSound: 'loud' }).ytAdSound, 'site');
  assert.equal(S.normalizeSettings({ ytAdDim: 'yes' }).ytAdDim, false);
  assert.deepEqual(S.YT_AD_SOUNDS, ['site', 'quieter', 'mute']);
  assert.equal(S.AD_VOLUME.quieter, 0.25);
  assert.equal(S.AD_VOLUME.mute, 0);
  const L = require('../../extension/yt-layout.js');
  assert.equal(L.css('auto', 'all', false, false), '');
  assert.match(L.css('auto', 'all', false, true), /\.html5-video-player\.ad-showing video \{ filter: brightness\(\.3\)/);
});

test('pauseBoostOn: off by default at 3x; the every-site switch, then per-site exceptions', () => {
  const d = S.normalizeSettings(null);
  assert.equal(d.pauseBoostAll, false);
  assert.equal(d.pauseBoostSpeed, 3);
  assert.equal(S.pauseBoostOn(d, 'www.youtube.com'), false);
  assert.equal(d.experimental, false);
  // Experimental: off while experimental settings are, whatever its own switches say.
  assert.equal(S.pauseBoostOn(S.normalizeSettings({ pauseBoostAll: true }), 'www.youtube.com'), false);
  const s = S.normalizeSettings({ experimental: true, pauseBoostAll: true, pauseBoostSites: { 'x.com': false }, pauseBoostSpeed: '4' });
  assert.equal(s.pauseBoostSpeed, 4);
  assert.equal(S.pauseBoostOn(s, 'www.youtube.com'), true);
  assert.equal(S.pauseBoostOn(s, 'x.com'), false);
  assert.equal(S.normalizeSettings({ pauseBoostSpeed: 10 }).pauseBoostSpeed, 3);
  assert.equal(S.pauseBoostOn(S.normalizeSettings({ experimental: true, pauseBoostSites: { 'youtube.com': true } }), 'm.youtube.com'), true);
  assert.equal(S.normalizeSettings({ experimental: 'yes' }).experimental, false);
});

test('Match speaking pace: off by default, Natural (4) up to 2x; only known choices', () => {
  const d = S.normalizeSettings(null);
  assert.equal(d.paceMatch, false);
  assert.equal(d.paceTarget, 4);
  assert.equal(d.paceMax, 2);
  const s = S.normalizeSettings({ paceMatch: true, paceTarget: '4.5', paceMax: 2.5 });
  assert.equal(s.paceMatch, true);
  assert.equal(s.paceTarget, 4.5);
  assert.equal(s.paceMax, 2.5);
  assert.equal(S.normalizeSettings({ paceTarget: 5.5, paceMax: 10 }).paceTarget, 4); // the first version's choices fall back
  assert.equal(S.normalizeSettings({ paceTarget: 9, paceMax: 10 }).paceMax, 2);
});
