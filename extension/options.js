'use strict';
(async () => {
  const S = globalThis.PlayNiceSpeed;
  const Store = globalThis.PlayNiceStore;
  const $ = (id) => document.getElementById(id);
  const { t } = PlayNiceI18n;
  PlayNiceI18n.localize();

  let settings = await Store.load();
  let saveTimer = 0;
  let savedTimer = 0;

  function save(delay = 300) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      saveTimer = 0;
      await Store.save(settings);
      $('saved').textContent = t('saved');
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
    renderMiniPills();
  }
  /** The position picker's pills: the default speed, as the overlay will show it, or a play button with "Play and pause". */
  function renderMiniPills() {
    const text = settings.pillCenter === 'play' ? '▶' : `− ${S.formatSpeed(settings.defaultSpeed)} +`;
    for (const pill of picker.querySelectorAll('.mini-pill')) pill.textContent = text;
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

  const POSITION_NAMES = PlayNiceI18n.positionNames();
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
  $('dock').addEventListener('change', (e) => {
    settings.dock = e.target.checked;
    save(0);
  });

  $('pillCenter').addEventListener('change', (e) => {
    settings.pillCenter = e.target.value;
    renderOverlay();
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

  // Hold menu: up to MAX_PILL_ACTIONS quick actions, in order.
  // Hold delay: a slider for the usual times, and a box for any time of your own.
  function setMenuDelay(value, { fromBox = false } = {}) {
    settings.pillMenuDelay = S.menuDelay(value);
    renderMenuDelay({ skipBox: fromBox });
    save(0);
  }
  function renderMenuDelay({ skipBox = false } = {}) {
    const d = settings.pillMenuDelay;
    $('pillMenuDelay-range').value = String(d); // past either end, the slider just sits at that end
    if (!skipBox) $('pillMenuDelay').value = String(d);
  }
  $('pillMenuDelay-range').addEventListener('input', (e) => setMenuDelay(e.target.value));
  $('pillMenuDelay').addEventListener('input', (e) => {
    if (e.target.value !== '' && e.target.checkValidity()) setMenuDelay(e.target.value, { fromBox: true });
  });
  $('pillMenuDelay').addEventListener('change', (e) => setMenuDelay(e.target.value === '' ? settings.pillMenuDelay : e.target.value));
  const ACTION_NAMES = {
    popout: t('pop_out_player'),
    normal: t('action_normal'),
    default: t('action_default'),
    mute: t('action_mute'),
    restart: t('menu_start_over'),
    theater: t('menu_theater_view'),
    dark: t('force_dark_theme'),
    autoplay: t('action_autoplay'),
    nonext: t('block_playing_up_next_videos'),
    replay: t('block_looping_videos'),
    recap: t('recap_on_resume'),
    chat: t('hide_live_chat'),
    hide: t('hide_on_this_video'),
  };
  let commandKeys = {}; // command name -> its shortcut, from Chrome
  $('pillMenuOn').addEventListener('change', (e) => {
    settings.pillMenuOn = e.target.checked;
    renderPillMenu();
    save(0);
  });
  function renderPillMenu() {
    $('pillMenuOn').checked = settings.pillMenuOn;
    $('hold-menu-setup').classList.toggle('off', !settings.pillMenuOn);
    if (document.activeElement !== $('pillMenuDelay')) renderMenuDelay();
    const chosen = settings.pillMenu;
    const full = chosen.length >= S.MAX_PILL_ACTIONS;
    $('pill-actions-count').textContent = t('n_of_m_chosen', [String(chosen.length), String(S.MAX_PILL_ACTIONS)]);
    const order = [...chosen, ...S.PILL_ACTIONS.filter((a) => !chosen.includes(a))];
    const list = $('pill-actions');
    list.replaceChildren();
    const play = settings.pillCenter === 'play';
    $('hold-delay-note').textContent = play ? t('hold_delay_note_play') : t('hold_delay_note');
    if (play) {
      // "Play and pause" in the middle of the pill: the speed, − and + are
      // always in the menu, next to the pill, besides the (up to five) chosen actions.
      const li = document.createElement('li');
      li.className = 'fixed';
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = true;
      box.disabled = true;
      const icon = document.createElement('span');
      icon.innerHTML = S.actionIcon('normal');
      const name = document.createElement('span');
      name.textContent = t('menu_speed_controls');
      label.append(box, icon.firstChild, name);
      const keys = document.createElement('span');
      keys.className = 'keys muted';
      keys.textContent = t('always_first');
      const move = document.createElement('span');
      move.className = 'move';
      li.append(label, keys, move);
      list.appendChild(li);
    }
    for (const action of order) {
      const i = chosen.indexOf(action);
      const li = document.createElement('li');
      li.classList.toggle('off', i < 0 && full);
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = i >= 0;
      box.disabled = i < 0 && full;
      box.addEventListener('change', () => {
        settings.pillMenu = box.checked ? [...settings.pillMenu, action] : settings.pillMenu.filter((a) => a !== action);
        renderPillMenu();
        save(0);
      });
      const icon = document.createElement('span');
      icon.innerHTML = S.actionIcon(action);
      const name = document.createElement('span');
      name.textContent = ACTION_NAMES[action];
      label.append(box, icon.firstChild, name);
      const keys = document.createElement('span');
      keys.className = 'keys';
      const cmd = S.PILL_ACTION_COMMANDS[action];
      if (cmd && commandKeys[cmd]) {
        const kbd = document.createElement('kbd');
        kbd.textContent = commandKeys[cmd];
        keys.appendChild(kbd);
      } else {
        keys.classList.add('muted');
        keys.textContent = cmd ? t('not_set') : '';
      }
      const move = document.createElement('span');
      move.className = 'move';
      const arrow = (text, aria, to) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn';
        b.textContent = text;
        b.setAttribute('aria-label', aria);
        b.title = aria;
        b.addEventListener('click', () => {
          const next = [...settings.pillMenu];
          [next[i], next[to]] = [next[to], next[i]];
          settings.pillMenu = next;
          renderPillMenu();
          save(0);
        });
        return b;
      };
      if (i > 0) move.appendChild(arrow('↑', t('move_up'), i - 1));
      if (i >= 0 && i < chosen.length - 1) move.appendChild(arrow('↓', t('move_down'), i + 1));
      li.append(label, keys, move);
      list.appendChild(li);
    }
  }

  $('overlayReveal').addEventListener('change', (e) => {
    settings.overlayReveal = e.target.value;
    renderSiteOverlays();
    save(0);
  });

  // ------------------------------------------------- per-site overlay

  // Each site can have its own overlay mode and/or pill position; "" = use the default.
  const MODE_NAMES = { video: t('mouse_over_the_video'), near: t('mouse_near_the_pill'), always: t('always_shown'), off: t('always_hidden') };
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
  const modeSelect = (value, onChange) => choiceSelect(MODE_NAMES, value, t('default'), onChange);
  const positionSelect = (value, onChange) => choiceSelect(POSITION_NAMES, value, t('default'), onChange);
  const dockSelect = (value, onChange) => choiceSelect({ on: t('on'), off: t('off') }, value, t('default'), onChange);
  const centerSelect = (value, onChange) => choiceSelect({ speed: t('pill_center_speed'), play: t('pill_center_play') }, value, t('default'), onChange);

  for (const [id, make, label] of [
    ['site-overlay-mode', modeSelect, t('overlay_on_this_site')],
    ['site-overlay-pos', positionSelect, t('pill_position_on_this_site')],
    ['site-overlay-dock', dockSelect, t('dock_in_the_players_controls_on')],
    ['site-overlay-center', centerSelect, t('pill_center_on_this_site')],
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
    const hosts = [...new Set([...Object.keys(settings.siteOverlay), ...Object.keys(settings.sitePosition), ...Object.keys(settings.siteDock), ...Object.keys(settings.sitePillCenter)])].sort();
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
      modeSel.setAttribute('aria-label', t('overlay_on_host', host));
      mode.appendChild(modeSel);
      const pos = document.createElement('td');
      const posSel = positionSelect(settings.sitePosition[host], (v) => {
        setSiteChoice('sitePosition', host, v);
        save(0);
      });
      posSel.setAttribute('aria-label', t('pill_position_on_host', host));
      pos.appendChild(posSel);
      const dock = document.createElement('td');
      const dockSel = dockSelect(settings.siteDock[host], (v) => {
        setSiteChoice('siteDock', host, v);
        save(0);
      });
      dockSel.setAttribute('aria-label', t('dock_on_host', host));
      dock.appendChild(dockSel);
      const center = document.createElement('td');
      const centerSel = centerSelect(settings.sitePillCenter[host], (v) => {
        setSiteChoice('sitePillCenter', host, v);
        save(0);
      });
      centerSel.setAttribute('aria-label', t('pill_center_on_host', host));
      center.appendChild(centerSel);
      const actions = document.createElement('td');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove';
      remove.textContent = '×';
      remove.title = t('remove_host_defaults', host);
      remove.setAttribute('aria-label', remove.title);
      remove.addEventListener('click', () => {
        setSiteChoice('siteOverlay', host, '');
        setSiteChoice('sitePosition', host, '');
        setSiteChoice('siteDock', host, '');
        setSiteChoice('sitePillCenter', host, '');
        renderSiteOverlays();
        save(0);
      });
      actions.appendChild(remove);
      tr.append(site, mode, pos, dock, center, actions);
      tbody.appendChild(tr);
    }
  }

  $('add-site-overlay').addEventListener('submit', (e) => {
    e.preventDefault();
    const host = S.normalizeHost($('site-overlay-host').value);
    const mode = $('site-overlay-mode').value;
    const pos = $('site-overlay-pos').value;
    const dockChoice = $('site-overlay-dock').value;
    const centerChoice = $('site-overlay-center').value;
    if (!host) {
      $('site-overlay-error').textContent = t('enter_a_site_like', 'example.com');
      return;
    }
    if (!mode && !pos && !dockChoice && !centerChoice) {
      $('site-overlay-error').textContent = t('pick_overlay_setting');
      return;
    }
    setSiteChoice('siteOverlay', host, mode);
    setSiteChoice('sitePosition', host, pos);
    setSiteChoice('siteDock', host, dockChoice);
    setSiteChoice('sitePillCenter', host, centerChoice);
    $('site-overlay-error').textContent = '';
    $('site-overlay-host').value = '';
    $('site-overlay-mode').value = '';
    $('site-overlay-pos').value = '';
    $('site-overlay-dock').value = '';
    $('site-overlay-center').value = '';
    renderSiteOverlays();
    save(0);
  });

  function renderOverlay() {
    $('overlay').checked = settings.overlay;
    $('overlayOpacity').value = String(settings.overlayOpacity);
    $('opacity-out').textContent = `${settings.overlayOpacity}%`;
    picker.style.setProperty('--qs-bg', String(settings.overlayOpacity / 100));
    $('dock').checked = settings.dock;
    $('overlayReveal').value = settings.overlayReveal;
    $('pillCenter').value = settings.pillCenter;
    $('pillFold').checked = settings.pillFold;
    // With a play button in the middle, − and + live in the hold menu: nothing to fold.
    // Fold away − and + does nothing where the middle is play and pause: greyed out when that's every site.
    const allPlay = settings.pillCenter === 'play' && !Object.values(settings.sitePillCenter).includes('speed');
    $('pillFold').disabled = allPlay;
    $('pillFold-row').classList.toggle('off', allPlay);
    renderMiniPills();
    $('pillScroll').value = settings.pillScroll;
    $('scrubStep').disabled = settings.pillScroll !== 'seek';
    $('pillScrollReverse').checked = settings.pillScrollReverse;
    $('pillScrollReverse').disabled = settings.pillScroll === 'off';
    renderPillMenu();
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
      input.setAttribute('aria-label', t('speed_for_host', host));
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
    remove.title = t('remove_host', host);
    remove.setAttribute('aria-label', t('remove_host', host));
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
      $('rule-error').textContent = t('enter_a_site_like', 'example.com');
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
      $('excluded-error').textContent = t('enter_a_site_like', 'example.com');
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
  /** A site list; `extra(host)` gives a control to show beside a site, `onRemove(host)` tidies up after one goes. */
  function siteList(field, prefix, example, opposite, extra, onRemove) {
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
        remove.title = t('remove_host', host);
        remove.setAttribute('aria-label', remove.title);
        remove.addEventListener('click', () => {
          const map = { ...settings[field] };
          delete map[host];
          settings[field] = map;
          if (onRemove) onRemove(host);
          render();
          save(0);
        });
        li.append(name);
        if (extra) li.append(extra(host));
        li.append(remove);
        list.appendChild(li);
      }
    }
    $(`add-${prefix}`).addEventListener('submit', (e) => {
      e.preventDefault();
      const host = S.normalizeHost($(`${prefix}-host`).value);
      if (!host) {
        $(`${prefix}-error`).textContent = t('enter_a_site_like', example);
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
  // Each dark site's shade (for sites Play Nice darkens itself): its own, or the one above.
  const SHADE_NAMES = { gray: 'dark_shade_gray', darker: 'dark_shade_darker', black: 'dark_shade_black' };
  const renderDark = siteList('darkSites', 'dark', 'udemy.com', null, (host) => {
    const sel = document.createElement('select');
    sel.className = 'site-shade';
    sel.setAttribute('aria-label', t('shade_for_host', host));
    const def = new Option(t('default_with', t(SHADE_NAMES[settings.darkShade])), '');
    sel.append(def, ...Object.entries(SHADE_NAMES).map(([v, k]) => new Option(t(k), v)));
    sel.value = settings.darkShadeSites[host] || '';
    sel.addEventListener('change', () => {
      const map = { ...settings.darkShadeSites };
      if (sel.value) map[host] = sel.value;
      else delete map[host];
      settings.darkShadeSites = map;
      save(0);
    });
    return sel;
  }, (host) => {
    const map = { ...settings.darkShadeSites };
    delete map[host];
    settings.darkShadeSites = map;
  });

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
      remove.title = t('remove_host', host);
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
    $('audio-restore').textContent = removed === 1 ? t('audio_restore_one') : t('audio_restore_many', removed);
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
      $('audio-error').textContent = t('enter_a_site_like', 'example.fm');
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
      for (const [v, label] of [['stop', t('block_looping')], ['allow', t('allow_looping')]]) {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = label;
        sel.appendChild(o);
      }
      sel.value = settings.noReplaySites[host] ? 'stop' : 'allow';
      sel.setAttribute('aria-label', t('replays_on_host', host));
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
      remove.title = t('remove_host_switch', host);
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
      $('replay-error').textContent = t('enter_a_site_like', 'instagram.com');
      return;
    }
    settings.noReplaySites = { ...settings.noReplaySites, [host]: $('replay-mode').value === 'stop' };
    $('replay-error').textContent = '';
    $('replay-host').value = '';
    renderReplay();
    save(0);
  });

  // ------------------------------------------------- pause in background tabs

  $('bgPauseAll').addEventListener('change', (e) => {
    settings.bgPauseAll = e.target.checked;
    save(0);
  });

  function renderBgPause() {
    $('bgPauseAll').checked = settings.bgPauseAll;
    const tbody = $('bgpause-sites').tBodies[0];
    tbody.replaceChildren();
    const hosts = Object.keys(settings.bgPauseSites).sort();
    $('bgpause-sites').hidden = hosts.length === 0;
    $('bgpause-empty').hidden = hosts.length > 0;
    for (const host of hosts) {
      const tr = document.createElement('tr');
      const site = document.createElement('td');
      site.textContent = host;
      const mode = document.createElement('td');
      const sel = document.createElement('select');
      for (const [v, label] of [['pause', t('pause_in_background')], ['play', t('keep_playing_in_background')]]) {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = label;
        sel.appendChild(o);
      }
      sel.value = settings.bgPauseSites[host] ? 'pause' : 'play';
      sel.setAttribute('aria-label', t('background_tabs_on_host', host));
      sel.addEventListener('change', () => {
        settings.bgPauseSites = { ...settings.bgPauseSites, [host]: sel.value === 'pause' };
        save(0);
      });
      mode.appendChild(sel);
      const actions = document.createElement('td');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove';
      remove.textContent = '×';
      remove.title = t('remove_host_switch', host);
      remove.setAttribute('aria-label', remove.title);
      remove.addEventListener('click', () => {
        const map = { ...settings.bgPauseSites };
        delete map[host];
        settings.bgPauseSites = map;
        renderBgPause();
        save(0);
      });
      actions.appendChild(remove);
      tr.append(site, mode, actions);
      tbody.appendChild(tr);
    }
  }

  $('add-bgpause').addEventListener('submit', (e) => {
    e.preventDefault();
    const host = S.normalizeHost($('bgpause-host').value);
    if (!host) {
      $('bgpause-error').textContent = t('enter_a_site_like', 'youtube.com');
      return;
    }
    settings.bgPauseSites = { ...settings.bgPauseSites, [host]: $('bgpause-mode').value === 'pause' };
    $('bgpause-error').textContent = '';
    $('bgpause-host').value = '';
    renderBgPause();
    save(0);
  });

  // ----------------------------------------------------- experimental settings

  // Hidden until the logo is clicked 10 times in a row (each within 2 s of
  // the last), as in Bread Crumbs; a countdown shows from the 7th click. 10
  // more hide them again. Hidden means off: an experimental setting only
  // works while experimental settings are on.
  const UNLOCK_CLICKS = 10;
  let unlockClicks = 0;
  let unlockLast = 0;
  function renderExperimental() {
    const on = settings.experimental;
    for (const el of document.querySelectorAll('[data-experimental]')) el.hidden = !on;
    $('experimental-note').hidden = !on;
  }
  $('logo').addEventListener('click', () => {
    const now = Date.now();
    unlockClicks = now - unlockLast > 2000 ? 1 : unlockClicks + 1;
    unlockLast = now;
    const left = UNLOCK_CLICKS - unlockClicks;
    const count = $('unlock-count');
    clearTimeout(count.timer);
    if (left > 0) {
      count.textContent = unlockClicks >= 7 ? (left === 1 ? t('unlock_one_more') : t('unlock_more', String(left))) : '';
      count.timer = setTimeout(() => { count.textContent = ''; }, 2000); // the run ran out
      return;
    }
    unlockClicks = 0;
    count.textContent = '';
    settings.experimental = !settings.experimental;
    renderExperimental();
    save(0);
  });
  $('logo').addEventListener('mousedown', (e) => { if (e.detail > 1) e.preventDefault(); }); // quick clicks don't select the title

  // ----------------------------------------------------- speed through pauses

  $('pauseBoostAll').addEventListener('change', (e) => {
    settings.pauseBoostAll = e.target.checked;
    save(0);
  });
  $('pauseBoostSpeed').addEventListener('change', (e) => {
    settings.pauseBoostSpeed = Number(e.target.value);
    save(0);
  });
  $('paceMatch').addEventListener('change', (e) => {
    settings.paceMatch = e.target.checked;
    renderPauseBoost();
    save(0);
  });
  for (const id of ['paceTarget', 'paceMax']) {
    $(id).addEventListener('change', (e) => {
      settings[id] = Number(e.target.value);
      save(0);
    });
  }

  function renderPauseBoost() {
    $('pauseBoostAll').checked = settings.pauseBoostAll;
    $('pauseBoostSpeed').value = String(settings.pauseBoostSpeed);
    $('paceMatch').checked = settings.paceMatch;
    $('paceTarget').value = String(settings.paceTarget);
    $('paceMax').value = String(settings.paceMax);
    $('paceTarget').disabled = $('paceMax').disabled = !settings.paceMatch;
    const tbody = $('pauseboost-sites').tBodies[0];
    tbody.replaceChildren();
    const hosts = Object.keys(settings.pauseBoostSites).sort();
    $('pauseboost-sites').hidden = hosts.length === 0;
    $('pauseboost-empty').hidden = hosts.length > 0;
    for (const host of hosts) {
      const tr = document.createElement('tr');
      const site = document.createElement('td');
      site.textContent = host;
      const mode = document.createElement('td');
      const sel = document.createElement('select');
      for (const [v, label] of [['on', t('speed_through')], ['off', t('play_as_is')]]) {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = label;
        sel.appendChild(o);
      }
      sel.value = settings.pauseBoostSites[host] ? 'on' : 'off';
      sel.setAttribute('aria-label', t('pauses_on_host', host));
      sel.addEventListener('change', () => {
        settings.pauseBoostSites = { ...settings.pauseBoostSites, [host]: sel.value === 'on' };
        save(0);
      });
      mode.appendChild(sel);
      const actions = document.createElement('td');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove';
      remove.textContent = '×';
      remove.title = t('remove_host_switch', host);
      remove.setAttribute('aria-label', remove.title);
      remove.addEventListener('click', () => {
        const map = { ...settings.pauseBoostSites };
        delete map[host];
        settings.pauseBoostSites = map;
        renderPauseBoost();
        save(0);
      });
      actions.appendChild(remove);
      tr.append(site, mode, actions);
      tbody.appendChild(tr);
    }
  }

  $('add-pauseboost').addEventListener('submit', (e) => {
    e.preventDefault();
    const host = S.normalizeHost($('pauseboost-host').value);
    if (!host) {
      $('pauseboost-error').textContent = t('enter_a_site_like', 'youtube.com');
      return;
    }
    settings.pauseBoostSites = { ...settings.pauseBoostSites, [host]: $('pauseboost-mode').value === 'on' };
    $('pauseboost-error').textContent = '';
    $('pauseboost-host').value = '';
    renderPauseBoost();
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
      return `${S.formatPause(m, t)}: ${back ? t('seconds_short', back) : t('recap_none')}`;
    });
    return t('recap_examples', parts.join(' · '));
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
      for (const [v, label] of [['on', t('recap_on')], ['off', t('recap_off')]]) {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = label;
        sel.appendChild(o);
      }
      sel.value = settings.recapSites[host] ? 'on' : 'off';
      sel.setAttribute('aria-label', t('recap_on_host', host));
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
      remove.title = t('remove_host_switch', host);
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
      $('recap-error').textContent = t('enter_a_site_like', 'youtube.com');
      return;
    }
    settings.recapSites = { ...settings.recapSites, [host]: $('recap-mode').value === 'on' };
    $('recap-error').textContent = '';
    $('recap-host').value = '';
    renderRecap();
    save(0);
  });

  // ------------------------------------------------------------ behavior

  const TOGGLES = ['enabled', 'respectManual', 'includeAudio', 'liveNormal', 'gifNormal', 'rememberPosition', 'easeOnBuffer', 'skipButtons', 'ytStartSubs', 'ytExpandRelevant', 'ytHideMembers', 'ytAdDim'];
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
    commandKeys = Object.fromEntries(commands.filter((c) => c.shortcut).map((c) => [c.name, c.shortcut]));
    renderPillMenu();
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
        keys.textContent = t('not_set');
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
    if (!confirm(t('confirm_reset'))) return;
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
      backupStatus(on ? t('sync_now_on') : t('sync_now_off'));
    } catch (err) {
      e.target.checked = !on;
      backupStatus(t('sync_failed', err.message || err), true);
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
    backupStatus(t('exported_n', Object.keys(backup.settings.siteRules).length));
  });

  $('import').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 1024 * 1024) return backupStatus(t('backup_too_big'), true);
    const imported = S.parseBackup(await file.text());
    if (!imported) return backupStatus(t('backup_not_ours'), true);
    const sites = Object.keys(imported.siteRules).length;
    if (!confirm(t('confirm_import', [file.name, sites]))) return;
    clearTimeout(saveTimer);
    saveTimer = 0;
    try {
      await Store.save(imported);
    } catch (err) {
      return backupStatus(t('import_failed', err.message || err), true);
    }
    settings = await Store.load();
    renderAll();
    backupStatus(t('imported_from', file.name));
  });

  $('dark-shade').addEventListener('change', (e) => {
    settings.darkShade = e.target.value;
    renderDark(); // the sites' "Default (…)" names it
    save(0);
  });

  $('popupTabs').addEventListener('change', (e) => {
    settings.popupTabs = e.target.value;
    save(0);
  });
  $('popupTabHover').addEventListener('change', (e) => {
    settings.popupTabHover = e.target.checked;
    save(0);
  });

  // Accent color: a ring of swatches, one per color (arrow keys move between them, like radio buttons).
  const ACCENT_NAMES = {
    orange: t('color_orange'), red: t('color_red'), pink: t('color_pink'),
    purple: t('color_purple'), blue: t('color_blue'), teal: t('color_teal'),
    green: t('color_green'), yellow: t('color_yellow'), gray: t('color_gray'),
  };
  function setAccent(accent) {
    settings.accent = accent;
    PlayNiceTheme.apply(settings.theme, settings.accent);
    PlayNiceTheme.logo(S.logoColorOf(settings), S.tintSvg);
    renderAccent();
    save(0);
  }
  for (const accent of S.ACCENTS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.dataset.accent = accent;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', ACCENT_NAMES[accent]);
    b.title = ACCENT_NAMES[accent];
    b.addEventListener('click', () => setAccent(accent));
    $('accent').appendChild(b);
  }
  $('accent').addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const list = S.ACCENTS;
    const next = list[(list.indexOf(settings.accent) + step + list.length) % list.length];
    setAccent(next);
    $('accent').querySelector(`[data-accent="${next}"]`).focus();
  });
  // Logo color: each choice shows the play logo in that color.
  let playSvg = null;
  fetch('icons/play.svg').then((r) => r.text()).then((svg) => {
    playSvg = svg;
    renderLogoSwatches();
  }, () => {});
  function setLogoColor(color) {
    settings.logoColor = color;
    PlayNiceTheme.logo(S.logoColorOf(settings), S.tintSvg);
    renderAccent();
    save(0);
  }
  for (const color of S.LOGO_COLORS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = color === 'accent' ? 'logo-swatch same' : 'logo-swatch';
    b.dataset.color = color;
    b.setAttribute('role', 'radio');
    const name = color === 'accent' ? t('same_as_accent') : ACCENT_NAMES[color];
    b.setAttribute('aria-label', name);
    b.title = name;
    b.appendChild(document.createElement('i')); // the logo, once drawn
    if (color === 'accent') {
      const span = document.createElement('span');
      span.textContent = t('same_as_accent');
      b.appendChild(span);
    }
    b.addEventListener('click', () => setLogoColor(color));
    $('logoColor').appendChild(b);
  }
  $('logoColor').addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const list = S.LOGO_COLORS;
    const next = list[(list.indexOf(settings.logoColor) + step + list.length) % list.length];
    setLogoColor(next);
    $('logoColor').querySelector(`[data-color="${next}"]`).focus();
  });
  /** The swatches' logos: each in its color, "Same as accent" in the accent's. */
  function renderLogoSwatches() {
    if (!playSvg) return;
    for (const b of $('logoColor').children) {
      const color = b.dataset.color === 'accent' ? settings.accent : b.dataset.color;
      if (b.dataset.shown === color) continue;
      b.dataset.shown = color;
      const svg = PlayNiceTheme.svgNode(S.tintSvg(playSvg, color));
      svg.setAttribute('aria-hidden', 'true');
      b.firstElementChild.replaceWith(svg);
    }
  }
  function renderAccent() {
    for (const b of $('accent').children) {
      const on = b.dataset.accent === settings.accent;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    }
    for (const b of $('logoColor').children) {
      const on = b.dataset.color === settings.logoColor;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    }
    renderLogoSwatches();
  }

  $('theme').addEventListener('change', (e) => {
    settings.theme = e.target.value;
    PlayNiceTheme.apply(settings.theme, settings.accent);
    PlayNiceTheme.logo(S.logoColorOf(settings), S.tintSvg);
    save(0);
  });

  $('ytPreviewTab').addEventListener('change', (e) => {
    settings.ytPreviewTab = e.target.checked;
    renderPreviewTab();
    save(0);
  });
  $('ytPreviewTabSwitch').addEventListener('change', (e) => {
    settings.ytPreviewTabSwitch = e.target.value === 'switch';
    save(0);
  });
  function renderPreviewTab() {
    $('ytPreviewTab').checked = settings.ytPreviewTab;
    $('ytPreviewTabSwitch').value = settings.ytPreviewTabSwitch ? 'switch' : 'background';
    $('ytPreviewTabSwitch').disabled = !settings.ytPreviewTab;
    $('ytPreviewTabSwitch-row').classList.toggle('off', !settings.ytPreviewTab);
  }
  $('ytCodec').addEventListener('change', (e) => {
    settings.ytCodec = e.target.value;
    save(0);
  });
  $('ytQuality').addEventListener('change', (e) => {
    settings.ytQuality = e.target.value;
    save(0);
  });
  $('ytAdSound').addEventListener('change', (e) => {
    settings.ytAdSound = e.target.value;
    save(0);
  });
  for (const id of ['ytColumns', 'ytFeed']) {
    $(id).addEventListener('change', (e) => {
      settings[id] = e.target.value;
      save(0);
    });
  }

  function renderAll() {
    $('ytQuality').value = settings.ytQuality;
    $('ytAdSound').value = settings.ytAdSound;
    $('ytCodec').value = settings.ytCodec;
    renderPreviewTab();
    $('ytColumns').value = settings.ytColumns;
    $('ytFeed').value = settings.ytFeed;
    PlayNiceTheme.apply(settings.theme, settings.accent);
    PlayNiceTheme.logo(S.logoColorOf(settings), S.tintSvg);
    $('theme').value = settings.theme;
    renderAccent();
    $('popupTabHover').checked = settings.popupTabHover;
    $('popupTabs').value = settings.popupTabs;
    $('dark-shade').value = settings.darkShade;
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
    renderDark();
    renderReplay();
    renderBgPause();
    renderPauseBoost();
    renderExperimental();
    renderRecap();
    renderRules();
    renderExcluded();
    renderAudio();
    renderBehavior();
  }

  $('version').textContent = t('version_n', chrome.runtime.getManifest().version);
  renderAll();
  renderShortcuts();
})();
