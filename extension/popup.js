'use strict';
(async () => {
  const S = globalThis.SpeedrunnerSpeed;
  const Store = globalThis.SpeedrunnerStore;
  const $ = (id) => document.getElementById(id);

  let settings = await Store.load();
  let host = ''; // hostname of the active tab's site, '' if Speedrunner can't run there
  let playingRate = null; // speed of the video playing in the tab right now
  let playingLive = false; // ...and whether it's a live stream held at 1x
  let editedAt = 0; // when the popup last changed this site's speed

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  async function pageStatus() {
    try {
      return await chrome.tabs.sendMessage(tab.id, { type: 'qs-status' }, { frameId: 0 });
    } catch (_) {
      return null; // restricted page (chrome://, Web Store) or no content script yet
    }
  }
  const status = await pageStatus();
  if (status && status.host) host = S.normalizeHost(status.host);
  playingRate = status ? status.rate : null;
  playingLive = !!(status && status.live);

  const ruleKey = () => S.matchRule(settings.siteRules, host); // existing rule, if any
  const saveKey = () => S.ruleKeyFor(settings.siteRules, host); // where a new speed goes
  const ruleValue = () => {
    const k = ruleKey();
    return k ? settings.siteRules[k] : undefined;
  };
  const siteSpeed = () => (typeof ruleValue() === 'number' ? ruleValue() : settings.defaultSpeed);

  // ---------------------------------------------------------------- save

  let saveTimer = 0;
  function save(immediate = false) {
    clearTimeout(saveTimer);
    saveTimer = 0;
    const write = () => {
      saveTimer = 0;
      Store.save(settings);
    };
    // Slider drags fire constantly; storage.sync allows ~120 writes a minute.
    if (immediate) write();
    else saveTimer = setTimeout(write, 250);
  }
  window.addEventListener('pagehide', () => {
    if (saveTimer) Store.save(settings);
  });

  function setSiteSpeed(value, immediate) {
    const v = S.clampSpeed(value);
    settings.siteRules = { ...settings.siteRules, [saveKey()]: v };
    // The page follows a moment later; assume it has, so the "playing at"
    // row doesn't flash up while you're still clicking.
    if (playingRate != null && !playingLive) playingRate = v;
    editedAt = Date.now();
    render();
    save(immediate);
  }

  function setDefaultSpeed(value) {
    settings.defaultSpeed = S.clampSpeed(value);
    render();
    save(true);
  }

  // -------------------------------------------------------------- render

  const presets = $('presets');
  for (const p of S.PRESETS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = S.formatSpeed(p);
    b.dataset.speed = String(p);
    b.addEventListener('click', () => setSiteSpeed(p, true));
    presets.appendChild(b);
  }

  const MIN_ZOOM = 0.55;
  const POPUP_MAX_DIP = 600; // Chrome's popup height limit, in screen (device-independent) pixels
  let fitTimer = 0;
  // Chrome's limit in this page's CSS pixels: 600 shrunk by the browser's zoom.
  // Learned from the zoom setting, or failing that from the popup running out of room.
  let maxHeight = 0;
  try {
    const { defaultZoomFactor } = await chrome.tabs.getZoomSettings(tab.id);
    if (defaultZoomFactor > 0) maxHeight = Math.floor(POPUP_MAX_DIP / defaultZoomFactor);
  } catch (_) { /* fall back to watching for overflow */ }

  /**
   * Scale the popup down when its contents are taller than Chrome allows
   * (browser zoom above 100%). The <body> is what's scaled: its offsetHeight
   * stays the unscaled height, so measuring never means un-scaling first,
   * which would make Chrome resize the popup and set off another fit.
   */
  function fit() {
    const body = document.body;
    const natural = body.offsetHeight;
    const current = Number(body.style.zoom) || 1;
    if (natural * current > window.innerHeight + 1) maxHeight = Math.max(maxHeight, window.innerHeight);
    let zoom = 1;
    // A little to spare for rounding.
    if (maxHeight && natural > maxHeight) zoom = Math.max(MIN_ZOOM, Math.floor(((maxHeight * 0.985) / natural) * 1000) / 1000);
    if (Math.abs(zoom - current) > 0.004) body.style.zoom = zoom === 1 ? '' : String(zoom);
    // Only when even the smallest size doesn't fit is a scrollbar any use.
    document.documentElement.style.overflowY = natural * zoom > window.innerHeight + 1 && zoom === MIN_ZOOM ? 'auto' : '';
  }
  function scheduleFit() {
    // Give Chrome a moment to resize the popup to its new contents first.
    clearTimeout(fitTimer);
    fitTimer = setTimeout(fit, 50);
  }

  const MODE_NAMES = { video: 'over video', near: 'near pill', off: 'hidden' };
  const overlayKey = () => S.matchRule(settings.siteOverlay, host); // existing per-site overlay choice
  const positionKey = () => S.matchRule(settings.sitePosition, host);
  for (const pos of S.POSITIONS) {
    const o = document.createElement('option');
    o.value = pos;
    o.textContent = S.POSITION_NAMES[pos];
    $('site-position').appendChild(o);
  }

  function checkRadio(name, value) {
    const radio = document.querySelector(`input[name="${name}"][value="${value}"]`);
    if (radio) radio.checked = true;
  }

  function render() {
    const excluded = ruleValue() === S.OFF;
    const own = typeof ruleValue() === 'number';
    const speed = siteSpeed();

    $('enabled').checked = settings.enabled;
    $('main').classList.toggle('disabled', !settings.enabled);
    $('overlay').checked = settings.overlay;

    $('site').hidden = !host;
    $('unavailable').hidden = !!host;

    if (host) {
      $('site-name').textContent = ruleKey() || saveKey();
      let note;
      if (excluded) note = 'Excluded: Speedrunner leaves videos here alone.';
      else if (own) note = 'This site’s own speed. Overlay + and − change it too.';
      else if (Math.abs(settings.defaultSpeed - 1) < 0.001) note = 'No speed saved: videos keep the site’s own speed. Pick one to save it.';
      else note = `Using your default (${S.formatSpeed(settings.defaultSpeed)}). Pick a speed to save one for this site.`;
      $('site-note').textContent = note;
      $('site-reset').hidden = !own;
      $('speed-editor').classList.toggle('off', excluded);
      $('speed').value = String(Math.min(4, Math.max(0.25, speed)));
      $('speed-out').textContent = S.formatSpeed(speed);
      $('site-off').checked = excluded;
      $('site-overlay-row').hidden = excluded;
      document.querySelector('.selects').hidden = excluded;
      $('site-sound-row').hidden = excluded;
      $('site-position-row').hidden = excluded || S.overlayMode(settings, host) === 'off';
      $('site-position-default').textContent = `Default (${S.POSITION_NAMES[settings.overlayPosition].toLowerCase()})`;
      $('site-position').value = positionKey() ? settings.sitePosition[positionKey()] : '';
      checkRadio('sound', S.unmuteOn(settings, host) ? 'unmute' : S.siteListed(settings, 'muteSites', host) ? 'mute' : '');
      $('site-autoplay-row').hidden = excluded;
      checkRadio('autoplay', S.autoplayOn(settings, host) ? 'autoplay' : S.siteListed(settings, 'blockAutoplaySites', host) ? 'block' : '');
      $('site-theater-row').hidden = excluded;
      $('site-theater').checked = S.siteListed(settings, 'theaterSites', host);
      $('site-hidechat-row').hidden = excluded;
      $('site-hidechat').checked = S.siteListed(settings, 'hideChatSites', host);
      $('site-replay-row').hidden = excluded;
      $('site-replay').checked = S.noReplayOn(settings, host);
      $('site-overlay-default').textContent = `Default (${MODE_NAMES[S.defaultOverlayMode(settings)]})`;
      $('site-overlay').value = overlayKey() ? settings.siteOverlay[overlayKey()] : '';
      $('site-overlay-row').title = /(^|\.)youtube\.com$/.test(host) && settings.ytDock
        ? 'On YouTube the pill sits in the player’s controls and shows whenever they do.'
        : '';
      for (const b of presets.children) {
        b.setAttribute('aria-pressed', String(own && Math.abs(Number(b.dataset.speed) - speed) < 0.001));
      }
    }
    $('default-out').textContent = S.formatSpeed(settings.defaultSpeed);

    // Offer to keep whatever speed the video is playing at (set with the
    // overlay, a shortcut or the site's own menu) as this site's speed.
    // Skip buttons, labelled with the current skip lengths.
    $('skips').hidden = !host || excluded;
    $('skip-back').innerHTML = S.skipIcon(-1, settings.skipBack) + `<span>Back ${settings.skipBack}s</span>`;
    $('skip-ahead').innerHTML = `<span>Ahead ${settings.skipAhead}s</span>` + S.skipIcon(1, settings.skipAhead);
    $('skip-back').title = `Skip back ${settings.skipBack} seconds in the video that’s playing`;
    $('skip-ahead').title = `Skip ahead ${settings.skipAhead} seconds in the video that’s playing`;

    const liveNote = !!host && !excluded && settings.enabled && playingLive;
    $('live-note').hidden = !liveNote;

    const showSave = !!host && !excluded && settings.enabled && !playingLive && playingRate != null &&
      (!own || Math.abs(playingRate - speed) > 0.001);
    $('playing').hidden = !showSave;
    if (showSave) {
      $('playing-rate').textContent = S.formatSpeed(playingRate);
      $('save-playing').textContent = `Save for ${saveKey()}`;
    }
    scheduleFit();
  }


  // -------------------------------------------------------------- events

  async function sendSkip(dir) {
    try {
      // Every frame hears it; each one skips its own playing video (embeds included).
      await chrome.tabs.sendMessage(tab.id, { type: 'qs-skip', dir });
    } catch (_) { /* nothing to skip here */ }
  }
  $('skip-back').addEventListener('click', () => sendSkip(-1));
  $('skip-ahead').addEventListener('click', () => sendSkip(1));

  $('enabled').addEventListener('change', (e) => {
    settings.enabled = e.target.checked;
    render();
    save(true);
  });
  $('overlay').addEventListener('change', (e) => {
    settings.overlay = e.target.checked;
    save(true);
  });

  $('speed').addEventListener('input', (e) => setSiteSpeed(e.target.value, false));
  $('speed').addEventListener('change', (e) => setSiteSpeed(e.target.value, true));
  $('site-up').addEventListener('click', () => setSiteSpeed(S.stepSpeed(siteSpeed(), 1, settings.step), true));
  $('site-down').addEventListener('click', () => setSiteSpeed(S.stepSpeed(siteSpeed(), -1, settings.step), true));

  $('save-playing').addEventListener('click', () => {
    if (playingRate != null) setSiteSpeed(playingRate, true);
  });

  $('site-reset').addEventListener('click', () => {
    const rules = { ...settings.siteRules };
    delete rules[ruleKey()];
    settings.siteRules = rules;
    render();
    save(true);
  });

  $('site-overlay').addEventListener('change', (e) => {
    const map = { ...settings.siteOverlay };
    delete map[overlayKey()];
    if (e.target.value) map[S.siteKey(host)] = e.target.value;
    settings.siteOverlay = map;
    render();
    save(true);
  });

  $('site-position').addEventListener('change', (e) => {
    const map = { ...settings.sitePosition };
    delete map[positionKey()];
    if (e.target.value) map[S.siteKey(host)] = e.target.value;
    settings.sitePosition = map;
    render();
    save(true);
  });

  $('site-replay').addEventListener('change', (e) => {
    const map = { ...settings.noReplaySites };
    const key = S.matchRule(map, host);
    if (key) delete map[key];
    // Only keep a site entry when it differs from the "every site" setting.
    if (e.target.checked !== settings.noReplayAll) map[S.siteKey(host)] = e.target.checked;
    settings.noReplaySites = map;
    render();
    save(true);
  });

  // Sound and Autoplay: each choice is a { host: true } list; "Site default" is in neither.
  for (const [name, lists] of [
    ['sound', { unmute: 'unmuteSites', mute: 'muteSites' }],
    ['autoplay', { autoplay: 'autoplaySites', block: 'blockAutoplaySites' }],
  ]) {
    for (const radio of document.querySelectorAll(`input[name="${name}"]`)) {
      radio.addEventListener('change', () => {
        for (const [value, field] of Object.entries(lists)) {
          const map = { ...settings[field] };
          const key = S.matchRule(map, host);
          if (key) delete map[key];
          if (radio.value === value) map[S.siteKey(host)] = true;
          settings[field] = map;
        }
        render();
        save(true);
      });
    }
  }

  // The other per-site switches: { host: true } lists.
  for (const [id, field] of [
    ['site-theater', 'theaterSites'],
    ['site-hidechat', 'hideChatSites'],
  ]) {
    $(id).addEventListener('change', (e) => {
      const map = { ...settings[field] };
      const key = S.matchRule(map, host);
      if (key) delete map[key];
      if (e.target.checked) map[S.siteKey(host)] = true;
      settings[field] = map;
      render();
      save(true);
    });
  }

  $('site-off').addEventListener('change', (e) => {
    const rules = { ...settings.siteRules };
    if (e.target.checked) rules[saveKey()] = S.OFF;
    else delete rules[ruleKey()];
    settings.siteRules = rules;
    render();
    save(true);
  });

  $('default-up').addEventListener('click', () => setDefaultSpeed(S.stepSpeed(settings.defaultSpeed, 1, settings.step)));
  $('default-down').addEventListener('click', () => setDefaultSpeed(S.stepSpeed(settings.defaultSpeed, -1, settings.step)));

  $('open-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
  $('open-shortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));

  // Overlay clicks on the page update storage while the popup is open.
  Store.onChange(async () => {
    if (saveTimer) return;
    settings = await Store.load();
    render();
  });

  render();
  // Chrome caps a popup at 600 screen pixels tall. With browser zoom (or
  // display scaling) above 100% the popup's contents outgrow that and it
  // scrolls, so scale everything down until it fits.
  window.addEventListener('resize', scheduleFit);
  // Keep "This video is playing at" current while the popup is open.
  if (host) {
    setInterval(async () => {
      const st = await pageStatus();
      const rate = st ? st.rate : null;
      const live = !!(st && st.live);
      if (Date.now() - editedAt < 2500) return; // page still catching up with our change
      if (rate !== playingRate || live !== playingLive) {
        playingRate = rate;
        playingLive = live;
        render();
      }
    }, 1000);
  }
})();
