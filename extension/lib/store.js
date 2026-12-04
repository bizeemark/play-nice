// Play Nice settings storage, shared by the content script, popup and
// options page. Settings live in chrome.storage.sync (follows the viewer's
// Chrome profile to every computer) or, with "Sync with Chrome" off, in
// chrome.storage.local (this computer only). Which one is itself a
// per-computer choice, kept in storage.local.
(function (root) {
  'use strict';
  const S = root.PlayNiceSpeed;
  const FLAG = 'syncSettings';
  const KEYS = Object.keys(S.DEFAULTS);

  let useSync = null; // cached FLAG; null until first read

  async function syncOn() {
    if (useSync === null) {
      const r = await chrome.storage.local.get(FLAG);
      useSync = r[FLAG] !== false;
    }
    return useSync;
  }

  const areaName = async () => ((await syncOn()) ? 'sync' : 'local');
  const area = async () => chrome.storage[await areaName()];

  async function load() {
    return S.normalizeSettings(await (await area()).get(KEYS));
  }

  async function save(settings) {
    await (await area()).set(S.normalizeSettings(settings));
  }

  /** Read, change and write back in one go (for writers that don't hold the whole state). */
  async function update(change) {
    const next = change(await load()) || undefined;
    if (next) await save(next);
    return next;
  }

  /** Write just these keys, as given (for migrations that must not normalize the rest). */
  async function patch(values) {
    await (await area()).set(values);
  }

  async function reset() {
    await (await area()).remove(KEYS);
  }

  /**
   * Turn Chrome sync on or off for this computer. Turning it off keeps a copy
   * here; turning it on uploads this computer's settings, keeping any site
   * speeds the Chrome account has that this computer doesn't.
   */
  async function setSync(on) {
    if (on === (await syncOn())) return;
    const current = await load();
    if (on) {
      const cloud = S.normalizeSettings(await chrome.storage.sync.get(KEYS));
      await chrome.storage.sync.set({ ...current, siteRules: { ...cloud.siteRules, ...current.siteRules } });
    } else {
      await chrome.storage.local.set(current);
    }
    useSync = on;
    await chrome.storage.local.set({ [FLAG]: on });
  }

  /** Call `listener()` whenever the settings in use change, including a switch of storage area. */
  function onChange(listener) {
    chrome.storage.onChanged.addListener(async (changes, name) => {
      if (name === 'local' && FLAG in changes) {
        useSync = changes[FLAG].newValue !== false;
        listener();
        return;
      }
      if (name === (await areaName()) && KEYS.some((k) => k in changes)) listener();
    });
  }

  root.PlayNiceStore = { load, save, update, patch, reset, syncOn, setSync, onChange };
})(globalThis);
