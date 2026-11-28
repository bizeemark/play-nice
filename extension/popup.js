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
  let fitTimer = 0;
  function fit() {
    const root = document.documentElement;
    root.style.zoom = ''; // measure at natural size; nothing paints in between
    const need = root.scrollHeight;
    const have = window.innerHeight;
    if (need > have + 1) root.style.zoom = String(Math.max(MIN_ZOOM, Math.floor((have / need) * 1000) / 1000));
  }
  function scheduleFit() {
    // Give Chrome a moment to resize the popup to its new contents first.
    clearTimeout(fitTimer);
    fitTimer = setTimeout(fit, 50);
  }

  const MODE_NAMES = { video: 'over the video', near: 'near the pill', off: 'hidden' };
  const overlayKey = () => S.matchRule(settings.siteOverlay, host); // existing per-site overlay choice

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
