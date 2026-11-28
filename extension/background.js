// Speedrunner service worker: routes keyboard shortcuts to the active tab.
'use strict';
importScripts('lib/speed.js', 'lib/store.js');

// One-time settings changes for installs made before a new default.
const MIGRATIONS = 1;
async function migrate(reason) {
  const { migrations = 0 } = await chrome.storage.local.get('migrations');
  if (migrations >= MIGRATIONS) return;
  if (reason === 'update' && migrations < 1) {
    // 0.7.0: the overlay shows only near the pill by default. Earlier versions
    // saved the old default ("over the video") with everything else, so move
    // it over; it can be changed back in settings.
    await globalThis.SpeedrunnerStore.update((s) => {
      if (s.overlayReveal !== 'video') return null;
      s.overlayReveal = 'near';
      return s;
    });
  }
  await chrome.storage.local.set({ migrations: MIGRATIONS });
}

const ACTIONS = {
  'speed-up': 'up',
  'speed-down': 'down',
  'speed-default': 'default',
  'speed-normal': 'normal',
};
const SKIPS = { 'skip-back': -1, 'skip-ahead': 1 };

chrome.commands.onCommand.addListener(async (command, tab) => {
  const action = ACTIONS[command];
  const dir = SKIPS[command];
  if (!action && !dir) return;
  const target = tab && tab.id != null ? tab : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (!target || target.id == null) return;
  try {
    // Every frame with media acts on its own videos (embedded players included).
    await chrome.tabs.sendMessage(target.id, action ? { type: 'qs-adjust', action } : { type: 'qs-skip', dir });
  } catch (_) {
    // No content script here (chrome:// pages, the Web Store, PDFs…).
  }
});

// Content scripts only reach pages loaded after install; cover tabs that were
// already open so nobody has to reload them.
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason !== 'install' && reason !== 'update') return;
  try {
    await migrate(reason);
  } catch (_) { /* settings stay as they were */ }
  const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
  await Promise.all(
    tabs.map(async (tab) => {
      const target = { tabId: tab.id, allFrames: true };
      try {
        await chrome.scripting.executeScript({ target, files: ['shadow-hook.js'], world: 'MAIN' });
        await chrome.scripting.executeScript({ target, files: ['lib/speed.js', 'lib/store.js', 'content.js'] });
      } catch (_) {
        // Restricted or discarded tab; it picks the script up on its next load.
      }
    })
  );
});
