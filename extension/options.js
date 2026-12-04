'use strict';
(async () => {
  const S = globalThis.PlayNiceSpeed;
  const Store = globalThis.PlayNiceStore;
  const $ = (id) => document.getElementById(id);

  let settings = await Store.load();
  let saveTimer = 0;
  let savedTimer = 0;

  function save(delay = 300) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      saveTimer = 0;
      await Store.save(settings);
      $('saved').textContent = 'Saved';
      clearTimeout(savedTimer);
      savedTimer = setTimeout(() => ($('saved').textContent = ''), 1500);
    }, delay);
  }

  function setRule(host, value) {
    settings.siteRules = { ...settings.siteRules, [host]: value };
  }
  function removeRule(host) {
    const rules = { ...settings.siteRules };
    delete rules[host];
    settings.siteRules = rules;
  }

  // ------------------------------------------------------- default speed

  const presets = $('presets');
  for (const p of S.PRESETS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = S.formatSpeed(p);
    b.dataset.speed = String(p);
    b.addEventListener('click', () => setDefault(p));
    presets.appendChild(b);
  }

  function setDefault(value, { fromNumber = false } = {}) {
    settings.defaultSpeed = S.clampSpeed(value, settings.defaultSpeed, settings.maxSpeed);
    renderDefault({ skipNumber: fromNumber });
    save();
  }

  function renderDefault({ skipNumber = false } = {}) {
    const v = settings.defaultSpeed;
    const max = settings.maxSpeed;
    $('speed-range').max = String(Math.min(4, max));
    $('speed-num').max = String(max);
    $('rule-speed').max = String(max);
    if (document.activeElement !== $('maxSpeed')) $('maxSpeed').value = String(max);
    $('speed-range').value = String(Math.min(4, Math.max(0.25, v)));
    if (!skipNumber) $('speed-num').value = String(v);
    for (const b of presets.children) {
      b.hidden = Number(b.dataset.speed) > max; // past "Maximum speed"
      b.setAttribute('aria-pressed', String(Math.abs(Number(b.dataset.speed) - v) < 0.001));
    }
    // The position picker's pills show the default speed, as the overlay will.
    for (const pill of picker.querySelectorAll('.mini-pill')) pill.textContent = `− ${S.formatSpeed(v)} +`;
  }

  $('speed-range').addEventListener('input', (e) => setDefault(e.target.value));
  $('speed-num').addEventListener('input', (e) => {
    if (e.target.value !== '' && Number(e.target.value) > 0) setDefault(e.target.value, { fromNumber: true });
  });
  $('speed-num').addEventListener('change', () => renderDefault());

  // Lowering it brings the default and any site speeds above it down too.
  $('maxSpeed').addEventListener('change', (e) => {
    settings = S.normalizeSettings({ ...settings, maxSpeed: e.target.value === '' ? settings.maxSpeed : e.target.value });
    e.target.value = String(settings.maxSpeed);
    renderDefault();
    renderRules();
    save(0);
  });

  // -------------------------------------------------------------- overlay

  const POSITION_NAMES = S.POSITION_NAMES;
  const picker = $('pos-picker');
  // A 3×3 grid drawn as a little video frame; the middle cell is the "screen".
  for (const code of ['tl', 'tc', 'tr', 'ml', null, 'mr', 'bl', 'bc', 'br']) {
    if (!code) {
      const mid = document.createElement('div');
      mid.className = 'pos-center';
      mid.setAttribute('aria-hidden', 'true');
      picker.appendChild(mid);
      continue;
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pos';
    b.dataset.pos = code;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', POSITION_NAMES[code]);
    b.title = POSITION_NAMES[code];
    b.innerHTML = '<span class="mini-pill"></span>'; // the speed is filled in by renderDefault
    b.addEventListener('click', () => {
      settings.overlayPosition = code;
      renderOverlay();
      save(0);
    });
    picker.appendChild(b);
  }
  // Arrow keys move between positions, as a radio group should.
  picker.addEventListener('keydown', (e) => {
    const order = S.POSITIONS;
    const grid = { tl: [0, 0], tc: [0, 1], tr: [0, 2], ml: [1, 0], mr: [1, 2], bl: [2, 0], bc: [2, 1], br: [2, 2] };
    const delta = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    if (!delta) return;
    e.preventDefault();
    let [r, c] = grid[settings.overlayPosition];
    for (let i = 0; i < 3; i++) {
      r = Math.min(2, Math.max(0, r + delta[0]));
      c = Math.min(2, Math.max(0, c + delta[1]));
      const next = order.find((p) => grid[p][0] === r && grid[p][1] === c);
      if (next) {
        settings.overlayPosition = next;
        renderOverlay();
        picker.querySelector(`[data-pos="${next}"]`).focus();
        save(0);
        return;
      }
    }
  });

  $('overlay').addEventListener('change', (e) => {
    settings.overlay = e.target.checked;
    renderOverlay();
    save(0);
  });

  $('overlayOpacity').addEventListener('input', (e) => {
    settings.overlayOpacity = Number(e.target.value);
    renderOverlay();
    save();
  });
  $('dockOther').addEventListener('change', (e) => {
    settings.dockOther = e.target.checked;
    save(0);
  });
  $('ytDock').addEventListener('change', (e) => {
    settings.ytDock = e.target.checked;
    save(0);
  });

  $('pillFold').addEventListener('change', (e) => {
    settings.pillFold = e.target.checked;
    save(0);
  });
  $('pillScroll').addEventListener('change', (e) => {
    settings.pillScroll = e.target.value;
    $('scrubStep').disabled = settings.pillScroll !== 'seek';
    $('pillScrollReverse').disabled = settings.pillScroll === 'off';
    save(0);
  });
  $('pillScrollReverse').addEventListener('change', (e) => {
    settings.pillScrollReverse = e.target.checked;
    save(0);
  });

  $('overlayReveal').addEventListener('change', (e) => {
    settings.overlayReveal = e.target.value;
    renderSiteOverlays();
    save(0);
  });

  // ------------------------------------------------- per-site overlay

  // Each site can have its own overlay mode and/or pill position; "" = use the default.
  const MODE_NAMES = { video: 'Mouse over the video', near: 'Mouse near the pill', always: 'Always shown', off: 'Always hidden' };
  function choiceSelect(names, value, defaultLabel, onChange) {
    const sel = document.createElement('select');
    for (const [v, label] of [['', defaultLabel], ...Object.entries(names)]) {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = label;
      sel.appendChild(o);
    }
    sel.value = value || '';
    if (onChange) sel.addEventListener('change', () => onChange(sel.value));
    return sel;
  }
  const modeSelect = (value, onChange) => choiceSelect(MODE_NAMES, value, 'Default', onChange);
  const positionSelect = (value, onChange) => choiceSelect(POSITION_NAMES, value, 'Default', onChange);
  const dockSelect = (value, onChange) => choiceSelect({ on: 'On', off: 'Off' }, value, 'Default', onChange);

  for (const [id, make, label] of [
    ['site-overlay-mode', modeSelect, 'Overlay on this site'],
    ['site-overlay-pos', positionSelect, 'Pill position on this site'],
    ['site-overlay-dock', dockSelect, 'Dock in the player’s controls on this site'],
  ]) {
    const sel = make('');
    sel.id = id;
    sel.setAttribute('aria-label', label);
    $(id).replaceWith(sel);
  }

  function setSiteChoice(field, host, value) {
    const map = { ...settings[field] };
    if (value) map[host] = value;
    else delete map[host];
    settings[field] = map;
  }

  function renderSiteOverlays() {
    const tbody = $('site-overlays').tBodies[0];
    tbody.replaceChildren();
    const hosts = [...new Set([...Object.keys(settings.siteOverlay), ...Object.keys(settings.sitePosition), ...Object.keys(settings.siteDock)])].sort();
    $('site-overlays').hidden = hosts.length === 0;
    $('site-overlays-empty').hidden = hosts.length > 0;
    for (const host of hosts) {
      const tr = document.createElement('tr');
      const site = document.createElement('td');
      site.textContent = host;
      const mode = document.createElement('td');
      const modeSel = modeSelect(settings.siteOverlay[host], (v) => {
        setSiteChoice('siteOverlay', host, v);
        save(0);
      });
      modeSel.setAttribute('aria-label', `Overlay on ${host}`);
      mode.appendChild(modeSel);
      const pos = document.createElement('td');
      const posSel = positionSelect(settings.sitePosition[host], (v) => {
        setSiteChoice('sitePosition', host, v);
        save(0);
      });
      posSel.setAttribute('aria-label', `Pill position on ${host}`);
      pos.appendChild(posSel);
      const dock = document.createElement('td');
      const dockSel = dockSelect(settings.siteDock[host], (v) => {
        setSiteChoice('siteDock', host, v);
        save(0);
      });
      dockSel.setAttribute('aria-label', `Dock in the player’s controls on ${host}`);
      dock.appendChild(dockSel);
      const actions = document.createElement('td');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove';
      remove.textContent = '×';
      remove.title = `Remove ${host} (use the defaults)`;
      remove.setAttribute('aria-label', remove.title);
      remove.addEventListener('click', () => {
        setSiteChoice('siteOverlay', host, '');
        setSiteChoice('sitePosition', host, '');
        setSiteChoice('siteDock', host, '');
        renderSiteOverlays();
        save(0);
      });
      actions.appendChild(remove);
      tr.append(site, mode, pos, dock, actions);
      tbody.appendChild(tr);
    }
  }

  $('add-site-overlay').addEventListener('submit', (e) => {
    e.preventDefault();
    const host = S.normalizeHost($('site-overlay-host').value);
    const mode = $('site-overlay-mode').value;
    const pos = $('site-overlay-pos').value;
    const dockChoice = $('site-overlay-dock').value;
    if (!host) {
      $('site-overlay-error').textContent = 'Enter a site like example.com.';
      return;
    }
    if (!mode && !pos && !dockChoice) {
      $('site-overlay-error').textContent = 'Pick an overlay setting, a position or docking for this site.';
      return;
    }
    setSiteChoice('siteOverlay', host, mode);
    setSiteChoice('sitePosition', host, pos);
    setSiteChoice('siteDock', host, dockChoice);
    $('site-overlay-error').textContent = '';
    $('site-overlay-host').value = '';
    $('site-overlay-mode').value = '';
    $('site-overlay-pos').value = '';
    $('site-overlay-dock').value = '';
    renderSiteOverlays();
    save(0);
  });

  function renderOverlay() {
    $('overlay').checked = settings.overlay;
    $('overlayOpacity').value = String(settings.overlayOpacity);
    $('opacity-out').textContent = `${settings.overlayOpacity}%`;
    picker.style.setProperty('--qs-bg', String(settings.overlayOpacity / 100));
    $('ytDock').checked = settings.ytDock;
    $('dockOther').checked = settings.dockOther;
    $('overlayReveal').value = settings.overlayReveal;
    $('pillFold').checked = settings.pillFold;
    $('pillScroll').value = settings.pillScroll;
    $('scrubStep').disabled = settings.pillScroll !== 'seek';
    $('pillScrollReverse').checked = settings.pillScrollReverse;
    $('pillScrollReverse').disabled = settings.pillScroll === 'off';
    $('overlay-setup').classList.toggle('off', !settings.overlay);
    for (const b of picker.querySelectorAll('.pos')) {
      const on = b.dataset.pos === settings.overlayPosition;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    }
    $('pos-label').textContent = POSITION_NAMES[settings.overlayPosition];
  }

  // ---------------------------------------------------------- site speeds

  function renderRules() {
    const tbody = $('rules').tBodies[0];
    tbody.replaceChildren();
    const hosts = Object.keys(settings.siteRules)
      .filter((h) => settings.siteRules[h] !== S.OFF)
      .sort();
    $('rules').hidden = hosts.length === 0;
    $('rules-empty').hidden = hosts.length > 0;
    for (const host of hosts) {
      const value = settings.siteRules[host];
      const tr = document.createElement('tr');

      const site = document.createElement('td');
      site.textContent = host;

      const speed = document.createElement('td');
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '0.1';
      input.max = String(settings.maxSpeed);
      input.step = '0.05';
      input.value = String(value);
      input.setAttribute('aria-label', `Speed for ${host}`);
      input.addEventListener('change', () => {
        setRule(host, S.clampSpeed(input.value, value, settings.maxSpeed));
        input.value = String(settings.siteRules[host]);
        save(0);
      });
      speed.append(input, ' x');

      const actions = document.createElement('td');
      actions.appendChild(removeButton(host, renderRules));

      tr.append(site, speed, actions);
      tbody.appendChild(tr);
    }
  }

  function removeButton(host, rerender) {
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove';
    remove.textContent = '×';
    remove.title = `Remove ${host}`;
    remove.setAttribute('aria-label', `Remove ${host}`);
    remove.addEventListener('click', () => {
      removeRule(host);
      rerender();
      save(0);
    });
    return remove;
  }

  $('add-rule').addEventListener('submit', (e) => {
    e.preventDefault();
    const host = S.normalizeHost($('rule-host').value);
    if (!host) {
      $('rule-error').textContent = 'Enter a site like example.com.';
      return;
    }
    setRule(host, S.clampSpeed($('rule-speed').value, settings.defaultSpeed, settings.maxSpeed));
    $('rule-error').textContent = '';
    $('rule-host').value = '';
    renderRules();
    renderExcluded();
    save(0);
  });

  // ------------------------------------------------------- excluded sites

  function renderExcluded() {
    const list = $('excluded');
    list.replaceChildren();
    const hosts = Object.keys(settings.siteRules)
      .filter((h) => settings.siteRules[h] === S.OFF)
      .sort();
    list.hidden = hosts.length === 0;
    $('excluded-empty').hidden = hosts.length > 0;
    for (const host of hosts) {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = host;
      li.append(name, removeButton(host, renderExcluded));
      list.appendChild(li);
    }
  }

  $('add-excluded').addEventListener('submit', (e) => {
    e.preventDefault();
    const host = S.normalizeHost($('excluded-host').value);
    if (!host) {
      $('excluded-error').textContent = 'Enter a site like example.com.';
      return;
    }
    setRule(host, S.OFF);
    $('excluded-error').textContent = '';
    $('excluded-host').value = '';
    renderExcluded();
    renderRules();
    save(0);
  });

  // ------------------------------------------- unmute and autoplay sites

  /** A { host: true } list in settings[field], shown in #<prefix>-list with an add form. */
  function siteList(field, prefix, example, opposite) {
    function render() {
      const list = $(`${prefix}-list`);
      list.replaceChildren();
      const hosts = Object.keys(settings[field]).sort();
      list.hidden = hosts.length === 0;
      $(`${prefix}-empty`).hidden = hosts.length > 0;
      for (const host of hosts) {
        const li = document.createElement('li');
        const name = document.createElement('span');
        name.textContent = host;
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'remove';
        remove.textContent = '×';
        remove.title = `Remove ${host}`;
        remove.setAttribute('aria-label', remove.title);
        remove.addEventListener('click', () => {
          const map = { ...settings[field] };
          delete map[host];
          settings[field] = map;
          render();
          save(0);
        });
        li.append(name, remove);
        list.appendChild(li);
      }
    }
    $(`add-${prefix}`).addEventListener('submit', (e) => {
      e.preventDefault();
      const host = S.normalizeHost($(`${prefix}-host`).value);
      if (!host) {
        $(`${prefix}-error`).textContent = `Enter a site like ${example}.`;
        return;
      }
      settings[field] = { ...settings[field], [host]: true };
      if (opposite && settings[opposite][host]) {
        // Opposite choices (unmute/mute, autoplay/block) can't both apply to one site.
        const map = { ...settings[opposite] };
        delete map[host];
        settings[opposite] = map;
      }
      $(`${prefix}-error`).textContent = '';
      $(`${prefix}-host`).value = '';
      renderAll();
      save(0);
    });
    return render;
  }
  const renderUnmute = siteList('unmuteSites', 'unmute', 'x.com', 'muteSites');
  const renderMute = siteList('muteSites', 'mute', 'example.com', 'unmuteSites');
  const renderAutoplay = siteList('autoplaySites', 'autoplay', 'facebook.com', 'blockAutoplaySites');
  const renderBlockAutoplay = siteList('blockAutoplaySites', 'blockautoplay', 'example.com', 'autoplaySites');
  const renderNoNext = siteList('noNextSites', 'nonext', 'apnews.com');
  const renderLiveOff = siteList('liveOffSites', 'liveoff', 'abcnews.com');
  const renderTheater = siteList('theaterSites', 'theater', 'youtube.com', 'standardSites');
  const renderStandard = siteList('standardSites', 'standard', 'youtube.com', 'theaterSites');
  const renderHideChat = siteList('hideChatSites', 'hidechat', 'rumble.com');

  // -------------------------------------------------------- audio-only sites

  $('skipAudioSites').addEventListener('change', (e) => {
    settings.skipAudioSites = e.target.checked;
    renderAudio();
    save(0);
  });

  function renderAudio() {
    $('skipAudioSites').checked = settings.skipAudioSites;
    $('audio-list').classList.toggle('off', !settings.skipAudioSites);
    const list = $('audio-list');
    list.replaceChildren();
    const hosts = S.audioSiteList(settings);
    list.hidden = hosts.length === 0;
    $('audio-empty').hidden = hosts.length > 0;
    for (const host of hosts) {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = host;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove';
      remove.textContent = '×';
      remove.title = `Remove ${host}`;
      remove.setAttribute('aria-label', remove.title);
      remove.addEventListener('click', () => {
        Object.assign(settings, S.withoutAudioSite(settings, host));
        renderAudio();
        save(0);
      });
      li.append(name, remove);
      list.appendChild(li);
    }
    const removed = Object.keys(settings.audioSitesOff).length;
    $('audio-restore-row').hidden = removed === 0;
    $('audio-restore').textContent = `Restore ${removed} removed built-in site${removed === 1 ? '' : 's'}`;
  }

  $('audio-restore').addEventListener('click', () => {
    settings.audioSitesOff = {};
    renderAudio();
    save(0);
  });

  $('add-audio').addEventListener('submit', (e) => {
    e.preventDefault();
    const host = S.normalizeHost($('audio-host').value);
    if (!host) {
      $('audio-error').textContent = 'Enter a site like example.fm.';
      return;
    }
    Object.assign(settings, S.withAudioSite(settings, host));
    $('audio-error').textContent = '';
    $('audio-host').value = '';
    renderAudio();
    save(0);
  });

  // -------------------------------------------- block looping videos (stop replays)

  $('noReplayAll').addEventListener('change', (e) => {
    settings.noReplayAll = e.target.checked;
    save(0);
  });

  function renderReplay() {
    $('noReplayAll').checked = settings.noReplayAll;
    const tbody = $('replay-sites').tBodies[0];
    tbody.replaceChildren();
    const hosts = Object.keys(settings.noReplaySites).sort();
    $('replay-sites').hidden = hosts.length === 0;
    $('replay-empty').hidden = hosts.length > 0;
    for (const host of hosts) {
      const tr = document.createElement('tr');
      const site = document.createElement('td');
      site.textContent = host;
      const mode = document.createElement('td');
      const sel = document.createElement('select');
      for (const [v, label] of [['stop', 'Block looping'], ['allow', 'Allow looping']]) {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = label;
        sel.appendChild(o);
      }
      sel.value = settings.noReplaySites[host] ? 'stop' : 'allow';
      sel.setAttribute('aria-label', `Replays on ${host}`);
      sel.addEventListener('change', () => {
        settings.noReplaySites = { ...settings.noReplaySites, [host]: sel.value === 'stop' };
        save(0);
      });
      mode.appendChild(sel);
      const actions = document.createElement('td');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove';
      remove.textContent = '×';
      remove.title = `Remove ${host} (follow the switch above)`;
      remove.setAttribute('aria-label', remove.title);
      remove.addEventListener('click', () => {
        const map = { ...settings.noReplaySites };
        delete map[host];
        settings.noReplaySites = map;
        renderReplay();
        save(0);
      });
      actions.appendChild(remove);
      tr.append(site, mode, actions);
      tbody.appendChild(tr);
    }
  }

  $('add-replay').addEventListener('submit', (e) => {
    e.preventDefault();
    const host = S.normalizeHost($('replay-host').value);
    if (!host) {
      $('replay-error').textContent = 'Enter a site like instagram.com.';
      return;
    }
    settings.noReplaySites = { ...settings.noReplaySites, [host]: $('replay-mode').value === 'stop' };
    $('replay-error').textContent = '';
    $('replay-host').value = '';
    renderReplay();
    save(0);
  });

  // ---------------------------------------------------------- recap on resume

  const RECAP_FIELDS = ['after', 'first', 'add', 'every', 'max'];

  $('recapAll').addEventListener('change', (e) => {
    settings.recapAll = e.target.checked;
    save(0);
  });
  $('recapLevel').addEventListener('change', (e) => {
    settings.recapLevel = e.target.value;
    renderRecap();
    save(0);
  });
  for (const k of RECAP_FIELDS) {
    $(`recap-${k}`).addEventListener('change', (e) => {
      settings = S.normalizeSettings({ ...settings, recapCustom: { ...settings.recapCustom, [k]: e.target.value } });
      renderRecap();
      save(0);
    });
  }
  $('recapShare').addEventListener('change', (e) => {
    settings = S.normalizeSettings({ ...settings, recapShare: e.target.value });
    renderRecap();
    save(0);
  });

  /** "Paused 1 min: back 3 s · 10 min: 12 s · …" for the rule in use. */
  function recapExamples() {
    const rule = S.recapRule(settings);
    const mins = [...new Set([0.5, rule.after, 5, 10, 30, 60, 120].filter((m) => m >= 0.5))].sort((a, b) => a - b);
    const parts = mins.map((m) => {
      const back = S.recapSeconds(m * 60000, rule, Infinity);
      return `${S.formatPause(m)}: ${back ? `${back} s` : 'none'}`;
    });
    return `Paused for ${parts.join(' · ')} (in videos long enough for the share above not to matter).`;
  }

  function renderRecap() {
    $('recapAll').checked = settings.recapAll;
    $('recapLevel').value = settings.recapLevel;
    const custom = settings.recapLevel === 'custom';
    $('recap-custom').hidden = !custom;
    // Custom fields show the custom rule; a preset's numbers are shown in the examples.
    for (const k of RECAP_FIELDS) $(`recap-${k}`).value = String(settings.recapCustom[k]);
    $('recapShare').value = String(settings.recapShare);
    $('recap-examples').textContent = recapExamples();

    const tbody = $('recap-sites').tBodies[0];
    tbody.replaceChildren();
    const hosts = Object.keys(settings.recapSites).sort();
    $('recap-sites').hidden = hosts.length === 0;
    $('recap-empty').hidden = hosts.length > 0;
    for (const host of hosts) {
      const tr = document.createElement('tr');
      const site = document.createElement('td');
      site.textContent = host;
      const mode = document.createElement('td');
      const sel = document.createElement('select');
      for (const [v, label] of [['on', 'Recap on'], ['off', 'Recap off']]) {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = label;
        sel.appendChild(o);
      }
      sel.value = settings.recapSites[host] ? 'on' : 'off';
      sel.setAttribute('aria-label', `Recap on resume on ${host}`);
      sel.addEventListener('change', () => {
        settings.recapSites = { ...settings.recapSites, [host]: sel.value === 'on' };
        save(0);
      });
      mode.appendChild(sel);
      const actions = document.createElement('td');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove';
      remove.textContent = '×';
      remove.title = `Remove ${host} (follow the switch above)`;
      remove.setAttribute('aria-label', remove.title);
      remove.addEventListener('click', () => {
        const map = { ...settings.recapSites };
        delete map[host];
        settings.recapSites = map;
        renderRecap();
        save(0);
      });
      actions.appendChild(remove);
      tr.append(site, mode, actions);
      tbody.appendChild(tr);
    }
  }

  $('add-recap').addEventListener('submit', (e) => {
    e.preventDefault();
    const host = S.normalizeHost($('recap-host').value);
    if (!host) {
      $('recap-error').textContent = 'Enter a site like youtube.com.';
      return;
    }
    settings.recapSites = { ...settings.recapSites, [host]: $('recap-mode').value === 'on' };
    $('recap-error').textContent = '';
    $('recap-host').value = '';
    renderRecap();
    save(0);
  });

  // ------------------------------------------------------------ behavior

  const TOGGLES = ['enabled', 'respectManual', 'includeAudio', 'liveNormal', 'gifNormal', 'rememberPosition', 'easeOnBuffer', 'skipButtons'];
  const NUMBERS = ['minDuration', 'step', 'skipBack', 'skipAhead', 'scrubStep'];
  for (const id of TOGGLES) {
    $(id).addEventListener('change', (e) => {
      settings[id] = e.target.checked;
      save(0);
    });
  }
  for (const id of NUMBERS) {
    $(id).addEventListener('change', (e) => {
      settings = S.normalizeSettings({ ...settings, [id]: e.target.value });
      e.target.value = String(settings[id]);
      save(0);
    });
  }

  function renderBehavior() {
    for (const id of TOGGLES) $(id).checked = settings[id];
    for (const id of NUMBERS) $(id).value = String(settings[id]);
  }

  // ----------------------------------------------------------- shortcuts

  async function renderShortcuts() {
    const list = $('shortcuts');
    list.replaceChildren();
    const commands = await chrome.commands.getAll();
    for (const c of commands) {
      if (!c.description) continue;
      const li = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = c.description;
      const keys = document.createElement('span');
      if (c.shortcut) {
        const kbd = document.createElement('kbd');
        kbd.textContent = c.shortcut;
        keys.appendChild(kbd);
      } else {
        keys.className = 'muted';
        keys.textContent = 'Not set';
      }
      li.append(label, keys);
      list.appendChild(li);
    }
  }

  $('edit-shortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
  // Shortcuts are edited on Chrome's own page; refresh when the viewer comes back.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) renderShortcuts();
  });

  // --------------------------------------------------------------- reset

  $('reset').addEventListener('click', async () => {
    if (!confirm('Reset Play Nice to its default settings? Your site speeds and excluded sites will be removed.')) return;
    clearTimeout(saveTimer);
    saveTimer = 0;
    await Store.reset();
    settings = S.normalizeSettings(null);
    renderAll();
  });

  // Keep in sync with the popup and the on-video overlay while this page is open.
  Store.onChange(async () => {
    if (saveTimer) return;
    settings = await Store.load();
    $('sync').checked = await Store.syncOn();
    const focused = document.activeElement;
    if (focused && focused.matches('input[type="number"], input[type="text"]')) return; // don't clobber typing
    renderAll();
  });

  // ------------------------------------------------------ sync and backup

  function backupStatus(text, error = false) {
    $('backup-status').textContent = text;
    $('backup-status').classList.toggle('error', error);
  }

  $('sync').checked = await Store.syncOn();
  $('sync').addEventListener('change', async (e) => {
    const on = e.target.checked;
    e.target.disabled = true;
    try {
      await flush();
      await Store.setSync(on);
      settings = await Store.load();
      renderAll();
      backupStatus(on ? 'Syncing with Chrome. Site speeds from your other computers were kept.' : 'Settings are now kept on this computer only.');
    } catch (err) {
      e.target.checked = !on;
      backupStatus(`Couldn’t change sync: ${err.message || err}`, true);
    }
    e.target.disabled = false;
  });

  /** Write a pending change now, so it isn't lost or applied to the wrong place. */
  async function flush() {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    saveTimer = 0;
    await Store.save(settings);
  }

  $('export').addEventListener('click', async () => {
    await flush();
    const backup = S.makeBackup(await Store.load(), chrome.runtime.getManifest().version);
    const blob = new Blob([JSON.stringify(backup, null, 2) + '\n'], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const d = new Date();
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    a.download = `play-nice-settings-${day}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    backupStatus(`Exported ${Object.keys(backup.settings.siteRules).length} site settings.`);
  });

  $('import').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 1024 * 1024) return backupStatus('That file is too big to be a Play Nice backup.', true);
    const imported = S.parseBackup(await file.text());
    if (!imported) return backupStatus('That file isn’t a Play Nice settings backup.', true);
    const sites = Object.keys(imported.siteRules).length;
    if (!confirm(`Replace your current settings with the ones in “${file.name}” (${sites} site settings)?`)) return;
    clearTimeout(saveTimer);
    saveTimer = 0;
    try {
      await Store.save(imported);
    } catch (err) {
      return backupStatus(`Couldn’t import: ${err.message || err}`, true);
    }
    settings = await Store.load();
    renderAll();
    backupStatus(`Imported settings from ${file.name}.`);
  });

  $('theme').addEventListener('change', (e) => {
    settings.theme = e.target.value;
    PlayNiceTheme.apply(settings.theme);
    save(0);
  });

  function renderAll() {
    PlayNiceTheme.apply(settings.theme);
    $('theme').value = settings.theme;
    renderDefault();
    renderOverlay();
    renderSiteOverlays();
    renderUnmute();
    renderMute();
    renderAutoplay();
    renderBlockAutoplay();
    renderNoNext();
    renderLiveOff();
    renderTheater();
    renderStandard();
    renderHideChat();
    renderReplay();
    renderRecap();
    renderRules();
    renderExcluded();
    renderAudio();
    renderBehavior();
  }

  renderAll();
  renderShortcuts();
})();
