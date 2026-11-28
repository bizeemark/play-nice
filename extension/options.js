'use strict';
(async () => {
  const S = globalThis.QuickstepSpeed;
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

  // ---------------------------------------------------------- site rules

  function renderRules() {
    const tbody = $('rules').tBodies[0];
    tbody.replaceChildren();
    const hosts = Object.keys(settings.siteRules).sort();
    $('rules').hidden = hosts.length === 0;
    $('rules-empty').hidden = hosts.length > 0;
    for (const host of hosts) {
      const value = settings.siteRules[host];
      const tr = document.createElement('tr');

      const site = document.createElement('td');
      site.textContent = host;

      const speed = document.createElement('td');
      if (value === S.OFF) {
        const tag = document.createElement('span');
        tag.className = 'off-tag';
        tag.textContent = 'left alone';
        speed.appendChild(tag);
      } else {
        const input = document.createElement('input');
        input.type = 'number';
        input.min = '0.1';
        input.max = '16';
        input.step = '0.05';
        input.value = String(value);
        input.setAttribute('aria-label', `Speed for ${host}`);
        input.addEventListener('change', () => {
          settings.siteRules = { ...settings.siteRules, [host]: S.clampSpeed(input.value, value) };
          input.value = String(settings.siteRules[host]);
          save(0);
        });
        speed.append(input, ' ×');
      }

      const actions = document.createElement('td');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove';
      remove.textContent = '×';
      remove.title = `Remove ${host}`;
      remove.setAttribute('aria-label', `Remove ${host}`);
      remove.addEventListener('click', () => {
        const rules = { ...settings.siteRules };
        delete rules[host];
        settings.siteRules = rules;
        renderRules();
        save(0);
      });
      actions.appendChild(remove);

      tr.append(site, speed, actions);
      tbody.appendChild(tr);
    }
  }

  $('rule-mode').addEventListener('change', (e) => {
    $('rule-speed').hidden = e.target.value === 'off';
  });

  $('add-rule').addEventListener('submit', (e) => {
    e.preventDefault();
    const host = S.normalizeHost($('rule-host').value);
    if (!host) {
      $('rule-error').textContent = 'Enter a site like example.com.';
      return;
    }
    const off = $('rule-mode').value === 'off';
    const value = off ? S.OFF : S.clampSpeed($('rule-speed').value, settings.defaultSpeed);
    settings.siteRules = { ...settings.siteRules, [host]: value };
    $('rule-error').textContent = '';
    $('rule-host').value = '';
    renderRules();
    save(0);
  });

  // ------------------------------------------------------------ behavior

  for (const id of ['enabled', 'respectManual', 'includeAudio', 'showToast']) {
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
    for (const id of ['enabled', 'respectManual', 'includeAudio', 'showToast']) $(id).checked = settings[id];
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
    if (!confirm('Reset Quickstep to its default settings? Your site speeds will be removed.')) return;
    clearTimeout(saveTimer);
    saveTimer = 0;
    await chrome.storage.sync.clear();
    settings = S.normalizeSettings(null);
    renderAll();
  });

  // Keep in sync with edits made in the popup while this page is open.
  chrome.storage.onChanged.addListener(async (_c, area) => {
    if (area !== 'sync' || saveTimer) return;
    settings = S.normalizeSettings(await chrome.storage.sync.get(null));
    const focused = document.activeElement;
    if (focused && focused.matches('input[type="number"], input[type="text"]')) return; // don't clobber typing
    renderAll();
  });

  function renderAll() {
    renderDefault();
    renderRules();
    renderBehavior();
  }

  renderAll();
  renderShortcuts();
})();
