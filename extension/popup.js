'use strict';
(async () => {
  const S = globalThis.SpeedrunnerSpeed;
  const $ = (id) => document.getElementById(id);

  let settings = S.normalizeSettings(await chrome.storage.sync.get(null));
  let host = ''; // hostname of the active tab's site, '' if Speedrunner can't run there
  let playingRate = null; // speed of the video playing in the tab right now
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
      chrome.storage.sync.set(settings);
    };
    // Slider drags fire constantly; storage.sync allows ~120 writes a minute.
    if (immediate) write();
    else saveTimer = setTimeout(write, 250);
  }
  window.addEventListener('pagehide', () => {
    if (saveTimer) chrome.storage.sync.set(settings);
  });

  function setSiteSpeed(value, immediate) {
    const v = S.clampSpeed(value);
    settings.siteRules = { ...settings.siteRules, [saveKey()]: v };
    // The page follows a moment later; assume it has, so the "playing at"
    // row doesn't flash up while you're still clicking.
    if (playingRate != null) playingRate = v;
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
      for (const b of presets.children) {
        b.setAttribute('aria-pressed', String(own && Math.abs(Number(b.dataset.speed) - speed) < 0.001));
      }
    }
    $('default-out').textContent = S.formatSpeed(settings.defaultSpeed);

    // Offer to keep whatever speed the video is playing at (set with the
    // overlay, a shortcut or the site's own menu) as this site's speed.
    const showSave = !!host && !excluded && settings.enabled && playingRate != null &&
      (!own || Math.abs(playingRate - speed) > 0.001);
    $('playing').hidden = !showSave;
    if (showSave) {
      $('playing-rate').textContent = S.formatSpeed(playingRate);
      $('save-playing').textContent = `Save for ${saveKey()}`;
    }
  }

  // -------------------------------------------------------------- events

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
  chrome.storage.onChanged.addListener((_c, area) => {
    if (area !== 'sync' || saveTimer) return;
    chrome.storage.sync.get(null).then((s) => {
      settings = S.normalizeSettings(s);
      render();
    });
  });

  render();
  // Keep "This video is playing at" current while the popup is open.
  if (host) {
    setInterval(async () => {
      const st = await pageStatus();
      const rate = st ? st.rate : null;
      if (Date.now() - editedAt < 2500) return; // page still catching up with our change
      if (rate !== playingRate) {
        playingRate = rate;
        render();
      }
    }, 1000);
  }
})();
