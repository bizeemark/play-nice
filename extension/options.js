'use strict';
(async () => {
  const S = globalThis.SpeedrunnerSpeed;
  const $ = (id) => document.getElementById(id);

  let settings = S.normalizeSettings(await chrome.storage.sync.get(null));
  let saveTimer = 0;
  let savedTimer = 0;

  function save(delay = 300) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      saveTimer = 0;
      await chrome.storage.sync.set(settings);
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
    settings.defaultSpeed = S.clampSpeed(value, settings.defaultSpeed);
    renderDefault({ skipNumber: fromNumber });
    save();
  }

  function renderDefault({ skipNumber = false } = {}) {
    const v = settings.defaultSpeed;
    $('speed-range').value = String(Math.min(4, Math.max(0.25, v)));
    if (!skipNumber) $('speed-num').value = String(v);
    for (const b of presets.children) {
      b.setAttribute('aria-pressed', String(Math.abs(Number(b.dataset.speed) - v) < 0.001));
    }
  }

  $('speed-range').addEventListener('input', (e) => setDefault(e.target.value));
  $('speed-num').addEventListener('input', (e) => {
    if (e.target.value !== '' && Number(e.target.value) > 0) setDefault(e.target.value, { fromNumber: true });
  });
  $('speed-num').addEventListener('change', () => renderDefault());

  // -------------------------------------------------------------- overlay

  const POSITION_NAMES = {
    tl: 'Top left', tc: 'Top center', tr: 'Top right',
    ml: 'Middle left', mr: 'Middle right',
    bl: 'Bottom left', bc: 'Bottom center', br: 'Bottom right',
  };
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
    b.innerHTML = '<span class="mini-pill">− 1.5x +</span>';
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
  $('ytDock').addEventListener('change', (e) => {
    settings.ytDock = e.target.checked;
    save(0);
  });

  function renderOverlay() {
    $('overlay').checked = settings.overlay;
    $('overlayOpacity').value = String(settings.overlayOpacity);
    $('opacity-out').textContent = `${settings.overlayOpacity}%`;
    picker.style.setProperty('--qs-bg', String(settings.overlayOpacity / 100));
    $('ytDock').checked = settings.ytDock;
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
      input.max = '16';
      input.step = '0.05';
      input.value = String(value);
      input.setAttribute('aria-label', `Speed for ${host}`);
      input.addEventListener('change', () => {
        setRule(host, S.clampSpeed(input.value, value));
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
    setRule(host, S.clampSpeed($('rule-speed').value, settings.defaultSpeed));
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

  // ------------------------------------------------------------ behavior

  for (const id of ['enabled', 'respectManual', 'includeAudio']) {
    $(id).addEventListener('change', (e) => {
      settings[id] = e.target.checked;
      save(0);
    });
  }
  for (const id of ['minDuration', 'step']) {
    $(id).addEventListener('change', (e) => {
      settings = S.normalizeSettings({ ...settings, [id]: e.target.value });
      e.target.value = String(settings[id]);
      save(0);
    });
  }

  function renderBehavior() {
    for (const id of ['enabled', 'respectManual', 'includeAudio']) $(id).checked = settings[id];
    $('minDuration').value = String(settings.minDuration);
    $('step').value = String(settings.step);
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
    if (!confirm('Reset Speedrunner to its default settings? Your site speeds and excluded sites will be removed.')) return;
    clearTimeout(saveTimer);
    saveTimer = 0;
    await chrome.storage.sync.clear();
    settings = S.normalizeSettings(null);
    renderAll();
  });

  // Keep in sync with the popup and the on-video overlay while this page is open.
  chrome.storage.onChanged.addListener(async (_c, area) => {
    if (area !== 'sync' || saveTimer) return;
    settings = S.normalizeSettings(await chrome.storage.sync.get(null));
    const focused = document.activeElement;
    if (focused && focused.matches('input[type="number"], input[type="text"]')) return; // don't clobber typing
    renderAll();
  });

  function renderAll() {
    renderDefault();
    renderOverlay();
    renderRules();
    renderExcluded();
    renderBehavior();
  }

  renderAll();
  renderShortcuts();
})();
