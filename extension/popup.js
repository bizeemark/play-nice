'use strict';
(async () => {
  const S = globalThis.PlayNiceSpeed;
  const Store = globalThis.PlayNiceStore;
  const $ = (id) => document.getElementById(id);
  const { t } = PlayNiceI18n;
  PlayNiceI18n.localize();
  const POSITION_NAMES = PlayNiceI18n.positionNames();

  let settings = await Store.load();
  let host = ''; // hostname of the active tab's site, '' if Play Nice can't run there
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
  const syncing = await Store.syncOn();
  if (status && status.host) host = S.normalizeHost(status.host);
  playingRate = status ? status.rate : null;
  playingLive = !!(status && status.live);
  // Whether the page is dark now (its own theme, or Play Nice's): what "Site
  // dark theme" shows, so it's on for a site that's dark of its own accord.
  let pageDark = status && typeof status.dark === 'boolean' ? status.dark : null;
  // Play Nice darkens this site itself: while it's on, a shade menu in place of the switch's words.
  const flips = !!(status && status.flips);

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
    const v = S.clampSpeed(value, undefined, settings.maxSpeed);
    settings.siteRules = { ...settings.siteRules, [saveKey()]: v };
    // The page follows a moment later; assume it has, so the "playing at"
    // row doesn't flash up while you're still clicking.
    if (playingRate != null && !playingLive) playingRate = v;
    editedAt = Date.now();
    render();
    save(immediate);
  }

  function setDefaultSpeed(value) {
    settings.defaultSpeed = S.clampSpeed(value, undefined, settings.maxSpeed);
    render();
    save(true);
  }

  // -------------------------------------------------------------- render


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
  let lockedWidth = 0;
  // Never leave it hidden, whatever happens on the way.
  setTimeout(() => document.documentElement.classList.remove('fitting'), 500);
  function fit() {
    const body = document.body;
    const html = document.documentElement;
    // Keep the window one width: scaling the body down would otherwise make
    // it narrower, Chrome would resize the popup, and that would set off
    // another fit (the popup visibly shaking as it opens).
    if (!lockedWidth) {
      lockedWidth = body.offsetWidth;
      html.style.width = `${lockedWidth}px`;
    }
    const current = Number(body.style.zoom) || 1;
    if (body.offsetHeight * current > window.innerHeight + 1) maxHeight = Math.max(maxHeight, window.innerHeight);
    // Settle the scale and the layout width together, before anything is
    // drawn: a scaled-down body is laid out wider so it still fills the
    // window, which makes it a little shorter, which allows a little less
    // scaling. A few rounds converge.
    let zoom = current;
    let natural = 0;
    for (let i = 0; i < 5; i++) {
      body.style.width = zoom === 1 ? '' : `${lockedWidth / zoom}px`;
      natural = body.offsetHeight;
      // A little to spare for rounding.
      const next = maxHeight && natural * zoom > maxHeight * 0.985 - 1 || (maxHeight && zoom < 1)
        ? Math.min(1, Math.max(MIN_ZOOM, Math.floor(((maxHeight * 0.985) / natural) * 1000) / 1000))
        : 1;
      if (Math.abs(next - zoom) < 0.004) break;
      zoom = next;
    }
    body.style.width = zoom === 1 ? '' : `${lockedWidth / zoom}px`;
    natural = body.offsetHeight;
    if (Math.abs(zoom - current) > 0.0001 || (zoom === 1) !== !body.style.zoom) body.style.zoom = zoom === 1 ? '' : String(zoom);
    // Only when even the smallest size doesn't fit is a scrollbar any use.
    html.style.overflowY = natural * zoom > window.innerHeight + 1 && zoom === MIN_ZOOM ? 'auto' : '';
    if (html.classList.contains('fitting')) requestAnimationFrame(() => html.classList.remove('fitting'));
  }
  function scheduleFit() {
    // Give Chrome a moment to resize the popup to its new contents first.
    clearTimeout(fitTimer);
    fitTimer = setTimeout(fit, 50);
  }

  const MODE_NAMES = { video: t('mode_lc_video'), near: t('mode_lc_near'), always: t('mode_lc_always'), off: t('mode_lc_off') };
  const overlayKey = () => S.matchRule(settings.siteOverlay, host); // existing per-site overlay choice
  const positionKey = () => S.matchRule(settings.sitePosition, host);
  const centerKey = () => S.matchRule(settings.sitePillCenter, host);
  // "Site screen position": a little video frame to click where the pill
  // goes. The middle is "Default" (the position in settings), and the
  // progress bar along the bottom is "In the player's controls".
  const picker = $('site-position');
  for (const pos of ['tl', 'tc', 'tr', 'ml', '', 'mr', 'bl', 'bc', 'br', 'dock']) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.dataset.pos = pos;
    b.className = pos === 'dock' ? 'mp-bar' : pos ? 'mp-cell' : 'mp-cell mp-default';
    if (pos && pos !== 'dock') b.innerHTML = '<span class="mp-pill">−&#8202;1x&#8202;+</span>';
    else if (!pos) b.textContent = t('default');
    b.addEventListener('click', () => {
      const map = { ...settings.sitePosition };
      delete map[positionKey()];
      if (pos) map[S.siteKey(host)] = pos;
      settings.sitePosition = map;
      render();
      save(true);
    });
    picker.appendChild(b);
  }
  $('site-dock').addEventListener('change', (e) => {
    const map = { ...settings.siteDock };
    const key = S.matchRule(map, host);
    if (key) delete map[key];
    // Only keep a site entry when it differs from the setting for all sites.
    if (e.target.checked !== settings.dock) map[S.siteKey(host)] = e.target.checked ? 'on' : 'off';
    settings.siteDock = map;
    render();
    save(true);
  });
  picker.addEventListener('keydown', (e) => {
    // Arrow keys move between the choices, as in a radio group.
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const all = [...picker.children];
    const at = all.indexOf(document.activeElement);
    all[(at + step + all.length) % all.length].focus();
  });

  function checkRadio(name, value) {
    const radio = document.querySelector(`input[name="${name}"][value="${value}"]`);
    if (radio) radio.checked = true;
  }

  // "On this site" groups, as tabs down the left: one shown at a time.
  const GROUPS = ['playback', 'overlay', 'page', 'youtube'];
  const onYouTube = () => /(^|\.)youtube\.com$/.test(host) && !/(^|\.)music\.youtube\.com$/.test(host);
  function renderGroups(excluded) {
    for (const g of ['overlay', 'playback', 'page']) $(`g-${g}`).hidden = excluded;
    $('g-youtube').hidden = excluded || !onYouTube();
    $('tabs').hidden = excluded;
    // The tabs in a row below the group (the default), or down its left side.
    const below = settings.popupTabs === 'below';
    $('tabs').classList.toggle('below', below);
    $('tab-list').setAttribute('aria-orientation', below ? 'horizontal' : 'vertical');
    for (const g of GROUPS) $(`t-${g}`).hidden = $(`g-${g}`).hidden;
    showGroup($(`g-${shownGroup}`).hidden ? 'playback' : shownGroup); // the first and last tabs may have changed
  }
  // One group shown at a time (Playback, each time the popup opens). Its tab
  // is picked by pointing at it (unless "Pick popup tabs by pointing" is
  // off), by clicking it, or with the arrow keys once one has focus.
  let shownGroup = 'playback';
  function showGroup(g) {
    shownGroup = g;
    for (const other of GROUPS) {
      const on = other === g;
      $(`g-${other}`).classList.toggle('on', on);
      const tab = $(`t-${other}`);
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
    }
    // The group's corner squared off where the first or last tab meets it.
    const shown = GROUPS.filter((x) => !$(`t-${x}`).hidden);
    $('tab-list').dataset.first = String(shown[0] === g);
    $('tab-list').dataset.last = String(shown[shown.length - 1] === g);
  }
  // The popup keeps one size whichever tab is shown: as tall as its tallest
  // tab, so Chrome never resizes it and fit() never rescales it.
  function holdSize() {
    const body = document.body;
    const { zoom, width, minHeight } = body.style;
    body.style.zoom = '';
    body.style.width = '';
    body.style.minHeight = '';
    let tallest = 0;
    for (const only of GROUPS) {
      if ($(`g-${only}`).hidden) continue;
      for (const g of GROUPS) $(`g-${g}`).classList.toggle('on', g === only);
      tallest = Math.max(tallest, body.offsetHeight);
    }
    for (const g of GROUPS) $(`g-${g}`).classList.toggle('on', g === shownGroup);
    body.style.zoom = zoom;
    body.style.width = width;
    body.style.minHeight = tallest ? `${tallest}px` : minHeight;
  }

  for (const g of GROUPS) {
    const tab = $(`t-${g}`);
    tab.addEventListener('click', () => showGroup(g));
    tab.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse' && settings.popupTabHover) showGroup(g);
    });
  }
  $('tab-list').addEventListener('keydown', (e) => {
    const shown = GROUPS.filter((g) => !$(`t-${g}`).hidden);
    const i = shown.indexOf(document.activeElement.dataset.g || shownGroup);
    const to = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: shown.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const g = shown[(to + shown.length) % shown.length];
    showGroup(g);
    $(`t-${g}`).focus();
  });
  showGroup('playback');

  function render() {
    PlayNiceTheme.apply(settings.theme, settings.accent);
    PlayNiceTheme.logo(S.logoColorOf(settings), S.tintSvg);
    // Off here: disabled for this site, or an audio-only site left alone.
    const audio = !!host && ruleValue() !== S.OFF && S.audioOnly(settings, host);
    const excluded = ruleValue() === S.OFF || audio;
    const own = typeof ruleValue() === 'number';
    const speed = siteSpeed();

    // Off (everywhere) / Disable this site / Enabled.
    const power = !settings.enabled ? 'off' : host && excluded ? 'site' : 'on';
    for (const r of document.querySelectorAll('input[name="power"]')) r.checked = r.value === power;
    document.querySelector('input[name="power"][value="site"]').disabled = !host;
    $('main').classList.toggle('disabled', !settings.enabled);

    $('site').hidden = !host;
    $('unavailable').hidden = !!host;

    if (host) {
      $('site-name').textContent = ruleKey() || saveKey();
      let note;
      if (audio) note = t('note_audio_only');
      else if (excluded) note = t('note_disabled_here');
      else if (own) note = t('note_own_speed');
      else if (Math.abs(settings.defaultSpeed - 1) < 0.001) note = t('note_no_speed');
      else note = t('note_using_default', S.formatSpeed(settings.defaultSpeed));
      // Site settings are saved to the profile like any others (and synced,
      // with "Sync with Chrome" on), so the site name outlives the private window.
      if (tab && tab.incognito) note += ' ' + (syncing ? t('note_private_synced') : t('note_private'));
      $('site-note').textContent = note;
      $('site-reset').hidden = !own;
      $('speed-editor').classList.toggle('off', excluded);
      // The slider goes in 0.25x steps up to "Maximum speed" (− and + use the speed step).
      $('speed').max = String(settings.maxSpeed);
      $('speed').value = String(Math.min(settings.maxSpeed, Math.max(0.25, speed)));
      $('speed-out').textContent = S.formatSpeed(speed);
      $('site-overlay-row').hidden = excluded;
      $('toggles-head').hidden = true; // the groups below name themselves
      $('site-sound-row').hidden = excluded;
      $('site-position-row').hidden = excluded || S.overlayMode(settings, host) === 'off';
      const chosen = positionKey() ? settings.sitePosition[positionKey()] : '';
      const pillText = `−\u200a${S.formatSpeed(speed)}\u200a+`;
      for (const b of picker.children) {
        const on = b.dataset.pos === chosen;
        b.setAttribute('aria-checked', String(on));
        b.tabIndex = on ? 0 : -1;
        const name = b.dataset.pos ? POSITION_NAMES[b.dataset.pos] : t('default_with', POSITION_NAMES[settings.overlayPosition].toLowerCase());
        b.title = name;
        b.setAttribute('aria-label', name);
        // The spot the default puts it in, faintly marked while Default is chosen.
        b.classList.toggle('mp-implied', !chosen && b.dataset.pos === settings.overlayPosition);
        const pill = b.querySelector('.mp-pill');
        if (pill) pill.textContent = pillText;
      }
      // "Add into player dock": this site's own choice, else the setting for all sites.
      $('site-dock').checked = chosen === 'dock' || S.dockOn(settings, host);
      $('site-dock').disabled = chosen === 'dock'; // the progress-bar spot docks it already
      // Just the position in use, to fit beside "Pill position:" on one line;
      // the picker's highlighted Default cell shows when it's the default.
      const shown = chosen || settings.overlayPosition;
      $('site-position-label').textContent = shown === 'dock' ? t('player_dock') : POSITION_NAMES[shown];
      checkRadio('sound', S.unmuteOn(settings, host) ? 'unmute' : S.siteListed(settings, 'muteSites', host) ? 'mute' : '');
      $('site-autoplay-row').hidden = excluded;
      checkRadio('autoplay', S.autoplayOn(settings, host) ? 'autoplay' : S.siteListed(settings, 'blockAutoplaySites', host) ? 'block' : '');
      $('site-view-row').hidden = excluded;
      checkRadio('view', S.siteListed(settings, 'theaterSites', host) ? 'theater' : S.siteListed(settings, 'standardSites', host) ? 'standard' : '');
      $('site-nonext-row').hidden = excluded;
      $('site-nonext').checked = S.siteListed(settings, 'noNextSites', host);
      $('site-hidechat-row').hidden = excluded;
      $('site-hidechat').checked = S.siteListed(settings, 'hideChatSites', host);
      $('site-dark-row').hidden = excluded;
      $('site-dark').checked = pageDark ?? S.siteListed(settings, 'darkSites', host);
      const shadeMenu = flips && $('site-dark').checked;
      $('site-shade').hidden = !shadeMenu;
      $('site-dark-label').hidden = shadeMenu;
      $('site-shade').value = S.siteDarkShade(settings, host);
      $('pop-out-row').hidden = !host;
      $('yt-quality').value = settings.ytQuality;
      $('yt-codec').value = settings.ytCodec;
      $('yt-preview-tab').checked = settings.ytPreviewTab;
      $('yt-preview-switch').value = settings.ytPreviewTabSwitch ? 'switch' : 'background';
      $('yt-preview-switch').disabled = !settings.ytPreviewTab; // greyed out, not hidden: the popup keeps its size
      $('yt-preview-switch-row').classList.toggle('off', !settings.ytPreviewTab);
      renderCodecNow();
      $('yt-columns').value = settings.ytColumns;
      $('yt-startsubs').checked = settings.ytStartSubs;
      $('yt-relevant').checked = settings.ytExpandRelevant;
      $('yt-members').checked = settings.ytHideMembers;
      $('yt-adsound').value = settings.ytAdSound;
      $('yt-addim').checked = settings.ytAdDim;
      checkRadio('yt-feed', settings.ytFeed === 'all' ? '' : settings.ytFeed);
      renderGroups(excluded);
      $('site-replay-row').hidden = excluded;
      $('site-replay').checked = S.noReplayOn(settings, host);
      $('site-bgpause-row').hidden = excluded;
      $('site-bgpause').checked = S.bgPauseOn(settings, host);
      $('site-bgpause-note').textContent = bgPauseNote();
      $('site-pauseboost-row').hidden = excluded || !settings.experimental; // experimental: shown once unlocked in settings
      $('site-pauseboost').checked = S.pauseBoostOn(settings, host);
      $('site-pauseboost-note').textContent = settings.pauseBoostAll
        ? (S.pauseBoostOn(settings, host) ? t('bgpause_on_all_sites') : t('bgpause_off_here_only'))
        : (S.pauseBoostOn(settings, host) ? t('bgpause_on_here_only') : '');
      $('site-recap-row').hidden = excluded || /(^|\.)netflix\.com$/.test(host);
      $('site-recap').checked = S.recapOn(settings, host);
      $('site-overlay-default').textContent = t('default_with', MODE_NAMES[S.defaultOverlayMode(settings)]);
      $('site-center-row').hidden = excluded;
      checkRadio('site-center', centerKey() ? settings.sitePillCenter[centerKey()] : '');
      $('site-center-default').title = t('pill_middle_default_title', settings.pillCenter === 'play' ? t('pill_center_play') : t('pill_center_speed'));
      const overlayChoice = overlayKey() ? settings.siteOverlay[overlayKey()] : '';
      for (const r of document.querySelectorAll('input[name="site-overlay"]')) r.checked = r.value === overlayChoice;
      $('site-overlay-row').title = /(^|\.)youtube\.com$/.test(host) && S.dockOn(settings, host)
        ? t('youtube_dock_note')
        : '';
    }
    $('default-out').textContent = S.formatSpeed(settings.defaultSpeed);

    // Skip buttons, labelled with the current skip lengths.
    // Skip buttons at the ends of the speed row (the seconds are in the icons).
    $('skip-back').hidden = $('skip-ahead').hidden = !host || excluded;
    $('skip-back').innerHTML = S.skipIcon(-1, settings.skipBack);
    $('skip-ahead').innerHTML = S.skipIcon(1, settings.skipAhead);
    $('skip-back').setAttribute('aria-label', t('back_n_seconds', settings.skipBack));
    $('skip-ahead').setAttribute('aria-label', t('ahead_n_seconds', settings.skipAhead));
    $('skip-back').title = t('skip_back_title', settings.skipBack);
    $('skip-ahead').title = t('skip_ahead_title', settings.skipAhead);

    const liveNote = !!host && !excluded && settings.enabled && playingLive;
    $('live-note').hidden = !liveNote;
    holdSize();
    // The first time, size it straight away (it's hidden until then); later, after Chrome catches up.
    if (document.documentElement.classList.contains('fitting')) fit();
    else scheduleFit();
  }


  // -------------------------------------------------------------- events

  async function sendSkip(dir) {
    try {
      // Every frame hears it; each one skips its own playing video (embeds included).
      await chrome.tabs.sendMessage(tab.id, { type: 'qs-skip', dir });
    } catch (_) { /* nothing to skip here */ }
  }
  // A video wrongly taken for a live stream: turn live detection off for this site.
  $('not-live').addEventListener('click', () => {
    settings.liveOffSites = { ...settings.liveOffSites, [S.siteKey(host)]: true };
    playingLive = false;
    render();
    save(true);
  });
  // Pop-out player: on puts the video in Chrome's floating window, off puts
  // it back. executeScript straight from the click (no await first), so
  // Chrome counts it as the click and lets the window open.
  const popOutIn = (want) =>
    chrome.scripting
      .executeScript({
        target: { tabId: tab.id, allFrames: true },
        func: (on) => (globalThis.__playNicePopOut ? globalThis.__playNicePopOut(on) : null),
        args: [want],
      })
      .then((results) => results.some((r) => r && r.result), () => false);
  $('pop-out').addEventListener('change', async () => {
    const on = $('pop-out').checked;
    const done = await popOutIn(on);
    if (on && !done) {
      $('pop-out').checked = false;
      $('pop-out-label').textContent = t('no_video_to_pop_out');
    }
  });
  // Already popped out (from here, the shortcut or the page)? Show it on.
  if (host) {
    chrome.scripting
      .executeScript({ target: { tabId: tab.id, allFrames: true }, func: () => !!document.pictureInPictureElement })
      .then((results) => ($('pop-out').checked = results.some((r) => r && r.result)), () => {});
  }
  $('skip-back').addEventListener('click', () => sendSkip(-1));
  $('skip-ahead').addEventListener('click', () => sendSkip(1));

  for (const radio of document.querySelectorAll('input[name="power"]')) {
    radio.addEventListener('change', () => {
      if (radio.value === 'off') {
        settings.enabled = false; // this site's own exclusion stays as it was
      } else {
        settings.enabled = true;
        const rules = { ...settings.siteRules };
        if (radio.value === 'site' && host) rules[saveKey()] = S.OFF;
        else if (radio.value === 'on' && ruleValue() === S.OFF) delete rules[ruleKey()];
        settings.siteRules = rules;
        // Enabled on an audio-only site takes it off that list.
        const audioKey = radio.value === 'on' && host && S.audioOnly(settings, host) && S.audioSiteMatch(settings, host);
        if (audioKey) Object.assign(settings, S.withoutAudioSite(settings, audioKey));
      }
      render();
      save(true);
    });
  }

  $('speed').addEventListener('input', (e) => setSiteSpeed(e.target.value, false));
  $('speed').addEventListener('change', (e) => setSiteSpeed(e.target.value, true));
  $('site-up').addEventListener('click', () => setSiteSpeed(S.stepSpeed(siteSpeed(), 1, settings.step, settings.maxSpeed), true));
  $('site-down').addEventListener('click', () => setSiteSpeed(S.stepSpeed(siteSpeed(), -1, settings.step, settings.maxSpeed), true));

  $('site-reset').addEventListener('click', () => {
    const rules = { ...settings.siteRules };
    delete rules[ruleKey()];
    settings.siteRules = rules;
    render();
    save(true);
  });

  // Middle of the pill: this site's own, or "" for the setting for all sites.
  for (const radio of document.querySelectorAll('input[name="site-center"]')) {
    radio.addEventListener('change', () => {
      const map = { ...settings.sitePillCenter };
      delete map[centerKey()];
      if (radio.value) map[S.siteKey(host)] = radio.value;
      settings.sitePillCenter = map;
      render();
      save(true);
    });
  }

  for (const radio of document.querySelectorAll('input[name="site-overlay"]')) {
    radio.addEventListener('change', () => {
      const map = { ...settings.siteOverlay };
      delete map[overlayKey()];
      if (radio.value) map[S.siteKey(host)] = radio.value;
      settings.siteOverlay = map;
      render();
      save(true);
    });
  }

  $('site-recap').addEventListener('change', (e) => {
    const map = { ...settings.recapSites };
    const key = S.matchRule(map, host);
    if (key) delete map[key];
    // Only keep a site entry when it differs from the "every site" setting.
    if (e.target.checked !== settings.recapAll) map[S.siteKey(host)] = e.target.checked;
    settings.recapSites = map;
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

  // Which switch is in effect here, under the row's name: nothing while it's
  // off everywhere, so the row stays one line until it's been used.
  function bgPauseNote() {
    const here = S.bgPauseOn(settings, host);
    if (settings.bgPauseAll) return here ? t('bgpause_on_all_sites') : t('bgpause_off_here_only');
    return here ? t('bgpause_on_here_only') : '';
  }

  function setBgPauseHere(on) {
    const map = { ...settings.bgPauseSites };
    const key = S.matchRule(map, host);
    if (key) delete map[key];
    // Only keep a site entry when it differs from the "every site" setting.
    if (on !== settings.bgPauseAll) map[S.siteKey(host)] = on;
    settings.bgPauseSites = map;
    render();
    save(true);
  }

  $('site-bgpause').addEventListener('change', async (e) => {
    const on = e.target.checked;
    if (on && !settings.bgPauseAll && !(await bgPauseIntroSeen())) {
      e.target.checked = false; // until a choice is made in the explainer
      return bgPauseIntro();
    }
    setBgPauseHere(on);
  });

  // The first time the switch is turned on: what it does, and whether to turn
  // it on everywhere or only here. Shown once, whatever is picked (storage.local, this browser).
  async function bgPauseIntroSeen() {
    try {
      return !!(await chrome.storage.local.get('bgPauseIntroSeen')).bgPauseIntroSeen;
    } catch (_) {
      return true; // can't tell: don't hold the switch up
    }
  }

  function bgPauseIntro() {
    const d = $('bgpause-intro');
    if (d.open) return;
    $('bgpause-intro-here').textContent = t('only_on_host', S.siteKey(host));
    d.returnValue = '';
    d.addEventListener('close', () => {
      chrome.storage.local.set({ bgPauseIntroSeen: true }).catch(() => {});
      if (d.returnValue === 'all') {
        settings.bgPauseAll = true;
        setBgPauseHere(true); // drops a "keep playing" exception for this site, if it had one
      } else if (d.returnValue === 'here') {
        setBgPauseHere(true);
      }
    }, { once: true });
    d.showModal();
    $('bgpause-intro-all').focus();
  }

  $('site-pauseboost').addEventListener('change', (e) => {
    const map = { ...settings.pauseBoostSites };
    const key = S.matchRule(map, host);
    if (key) delete map[key];
    // Only keep a site entry when it differs from the "every site" setting.
    if (e.target.checked !== settings.pauseBoostAll) map[S.siteKey(host)] = e.target.checked;
    settings.pauseBoostSites = map;
    render();
    save(true);
  });

  // Sound, Autoplay and Viewing mode: each choice is a { host: true } list; "Site default" is in neither.
  for (const [name, lists] of [
    ['sound', { unmute: 'unmuteSites', mute: 'muteSites' }],
    ['autoplay', { autoplay: 'autoplaySites', block: 'blockAutoplaySites' }],
    ['view', { standard: 'standardSites', theater: 'theaterSites' }],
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
    ['site-nonext', 'noNextSites'],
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

  // Site dark theme: the page does it (the setting, and, switched off on a page
  // that's dark of its own accord, the site's own theme back to light).
  $('site-dark').addEventListener('change', async (e) => {
    pageDark = e.target.checked;
    if (pageDark) darkCautionOnce();
    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'qs-dark', on: pageDark }, { frameId: 0 });
    } catch (_) {
      // No Play Nice on the page (yet): just the setting, for when there is.
      const map = { ...settings.darkSites };
      const key = S.matchRule(map, host);
      if (key) delete map[key];
      if (pageDark) map[S.siteKey(host)] = true;
      settings.darkSites = map;
      save(true);
    }
    render();
  });

  // The first time Site dark theme is switched on: a word of caution, shown
  // once. Dismissed (however), it never comes back (storage.local, this browser).
  async function darkCautionOnce() {
    try {
      if ((await chrome.storage.local.get('darkCautionSeen')).darkCautionSeen) return;
    } catch (_) { return; }
    const d = $('dark-caution');
    if (d.open) return;
    d.addEventListener('close', () => chrome.storage.local.set({ darkCautionSeen: true }).catch(() => {}), { once: true });
    d.showModal();
    $('dark-caution-ok').focus();
  }

  // The shade menu: this site's own shade.
  // YouTube's video format: the choice (one for all of YouTube), and what's playing now.
  const CODEC_NAMES = { h264: 'H.264', vp9: 'VP9', av1: 'AV1' };
  function renderCodecNow() {
    const [codec, hw] = String((status && status.codec) || '').split('|');
    const name = CODEC_NAMES[codec];
    $('yt-codec-now-row').hidden = !name;
    if (!name) return;
    $('yt-codec-now').textContent = hw === 'hw' ? `${name} · ${t('yt_codec_hw')}` : hw === 'sw' ? `${name} · ${t('yt_codec_sw')}` : name;
    $('yt-codec-now').classList.toggle('slow', hw === 'sw');
  }
  $('yt-preview-switch').addEventListener('change', (e) => {
    settings.ytPreviewTabSwitch = e.target.value === 'switch';
    render();
    save(true);
  });
  $('yt-preview-tab').addEventListener('change', (e) => {
    settings.ytPreviewTab = e.target.checked;
    render();
    save(true);
  });
  $('yt-codec').addEventListener('change', (e) => {
    settings.ytCodec = e.target.value;
    render();
    save(true);
  });
  $('yt-adsound').addEventListener('change', (e) => {
    settings.ytAdSound = e.target.value; // one choice for all of YouTube, as in settings
    save(true);
  });
  $('yt-quality').addEventListener('change', (e) => {
    settings.ytQuality = e.target.value; // one choice for all of YouTube, as in settings
    save(true);
  });
  // Home and Subscriptions layout: one choice for all of YouTube too.
  $('yt-columns').addEventListener('change', (e) => {
    settings.ytColumns = e.target.value;
    render();
    save(true);
  });
  for (const [id, key] of [['yt-startsubs', 'ytStartSubs'], ['yt-relevant', 'ytExpandRelevant'], ['yt-members', 'ytHideMembers'], ['yt-addim', 'ytAdDim']]) {
    $(id).addEventListener('change', (e) => {
      settings[key] = e.target.checked;
      render();
      save(true);
    });
  }
  for (const r of document.querySelectorAll('input[name="yt-feed"]')) {
    r.addEventListener('change', () => {
      settings.ytFeed = r.value || 'all';
      render();
      save(true);
    });
  }

  $('site-shade').addEventListener('change', (e) => {
    const shades = { ...settings.darkShadeSites };
    const key = S.matchRule(shades, host);
    if (key) delete shades[key];
    shades[S.siteKey(host)] = e.target.value;
    settings.darkShadeSites = shades;
    render();
    save(true);
  });

  $('default-up').addEventListener('click', () => setDefaultSpeed(S.stepSpeed(settings.defaultSpeed, 1, settings.step, settings.maxSpeed)));
  $('default-down').addEventListener('click', () => setDefaultSpeed(S.stepSpeed(settings.defaultSpeed, -1, settings.step, settings.maxSpeed)));

  $('open-settings').addEventListener('click', () => chrome.runtime.openOptionsPage());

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
  // Keep the live-stream note current while the popup is open.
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
