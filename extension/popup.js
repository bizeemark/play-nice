'use strict';
(async () => {
  const S = globalThis.QuickstepSpeed;
  const $ = (id) => document.getElementById(id);

  let settings = S.normalizeSettings(await chrome.storage.sync.get(null));
  let scope = 'all'; // which speed the slider edits: 'all' or 'site'
  let tabId = null;
  let host = ''; // normalized hostname of the active tab, '' if unavailable

  // Ask the page (top frame) which site it is and what it's playing.
  async function pageStatus() {
    if (tabId == null) return null;
    try {
      return await chrome.tabs.sendMessage(tabId, { type: 'qs-status' }, { frameId: 0 });
    } catch (_) {
      return null; // restricted page or content script not injected yet
    }
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) tabId = tab.id;
  const status = await pageStatus();
  if (status && status.host) host = S.normalizeHost(status.host);

  const ruleKey = () => (host ? S.matchRule(settings.siteRules, host) : null);
  const ruleValue = () => {
    const k = ruleKey();
    return k ? settings.siteRules[k] : undefined;
  };
  if (typeof ruleValue() === 'number') scope = 'site';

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

  function currentSpeed() {
    const r = ruleValue();
    if (scope === 'site' && typeof r === 'number') return r;
    return settings.defaultSpeed;
  }

  function setSpeed(value, immediate) {
    const v = S.clampSpeed(value);
    if (scope === 'site' && host) {
      settings.siteRules = { ...settings.siteRules, [ruleKey() || host]: v };
    } else {
      settings.defaultSpeed = v;
    }
    render();
    save(immediate);
  }

  // -------------------------------------------------------------- render

  const presets = $('presets');
  for (const p of S.PRESETS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = S.formatSpeed(p);
    b.dataset.speed = String(p);
    b.addEventListener('click', () => setSpeed(p, true));
    presets.appendChild(b);
  }

  function render() {
    const off = ruleValue() === S.OFF;
    const speed = currentSpeed();

    $('enabled').checked = settings.enabled;
    $('main').classList.toggle('disabled', !settings.enabled);

    $('scope-all').setAttribute('aria-checked', String(scope === 'all'));
    $('scope-site').setAttribute('aria-checked', String(scope === 'site'));
    $('scope-site').disabled = !host;
    $('site-off-row').hidden = !host;

    const key = ruleKey();
    let note;
    if (!host) note = 'Quickstep can’t run on this page.';
    else if (off) note = `Quickstep is off for ${key}.`;
    else if (scope === 'site') note = `Speed for ${key} only.`;
    else if (key) note = `${host} has its own speed (${S.formatSpeed(ruleValue())}).`;
    else note = `Used on every site, including ${host}.`;
    $('scope-note').textContent = note;

    $('speed-editor').classList.toggle('off', off);
    $('speed').value = String(Math.min(4, Math.max(0.25, speed)));
    $('speed-out').textContent = S.formatSpeed(speed);
    $('site-off').checked = off;
    for (const b of presets.children) {
      b.setAttribute('aria-pressed', String(Math.abs(Number(b.dataset.speed) - speed) < 0.001));
    }
  }

  function renderNow(st) {
    const box = $('now');
    if (!st || !st.count) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    const n = st.count === 1 ? '1 video' : `${st.count} videos`;
    $('now-detail').textContent = st.rate != null ? `${n} · playing at ${S.formatSpeed(st.rate)}` : n;
  }

  // -------------------------------------------------------------- events

  $('enabled').addEventListener('change', (e) => {
    settings.enabled = e.target.checked;
    render();
    save(true);
  });

  $('scope-all').addEventListener('click', () => {
    if (scope === 'all') return;
    // Going back to "All sites" drops this site's own speed.
    const key = ruleKey();
    if (key && typeof settings.siteRules[key] === 'number') {
      const rules = { ...settings.siteRules };
      delete rules[key];
      settings.siteRules = rules;
      save(true);
    }
    scope = 'all';
    render();
  });

  $('scope-site').addEventListener('click', () => {
    if (scope === 'site' || !host) return;
    scope = 'site';
    if (typeof ruleValue() !== 'number') setSpeed(settings.defaultSpeed, true);
    else render();
  });

  $('speed').addEventListener('input', (e) => setSpeed(e.target.value, false));
  $('speed').addEventListener('change', (e) => setSpeed(e.target.value, true));

  $('site-off').addEventListener('change', (e) => {
    const rules = { ...settings.siteRules };
    const key = ruleKey();
    if (e.target.checked) {
      rules[key || host] = S.OFF;
    } else if (key) {
      delete rules[key];
      scope = 'all';
    }
    settings.siteRules = rules;
    render();
    save(true);
  });

  for (const b of document.querySelectorAll('[data-adjust]')) {
    b.addEventListener('click', async () => {
      if (tabId == null) return;
      try {
        await chrome.tabs.sendMessage(tabId, { type: 'qs-adjust', action: b.dataset.adjust });
      } catch (_) { /* page went away */ }
      renderNow(await pageStatus());
    });
  }

  $('open-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
  $('open-shortcuts').addEventListener('click', () =>
    chrome.tabs.create({ url: 'chrome://extensions/shortcuts' })
  );

  chrome.storage.onChanged.addListener((_c, area) => {
    if (area !== 'sync' || saveTimer) return;
    chrome.storage.sync.get(null).then((s) => {
      settings = S.normalizeSettings(s);
      render();
    });
  });

  render();
  renderNow(status);
  // Our own new default takes a moment to reach the page; refresh the readout.
  setInterval(async () => renderNow(await pageStatus()), 1000);
})();
