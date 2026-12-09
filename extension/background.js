// Play Nice service worker: routes keyboard shortcuts to the active tab.
'use strict';
importScripts('lib/speed.js', 'lib/store.js', 'yt-layout.js');

// One-time settings changes for installs made before a new default.
const MIGRATIONS = 3;
async function migrate(reason) {
  const { migrations = 0 } = await chrome.storage.local.get('migrations');
  if (migrations >= MIGRATIONS) return;
  if (reason === 'update' && migrations < 2) {
    // 0.24.0: speed controls stop at "Maximum speed", 6x for new installs.
    // Installs from before then keep Chrome's full 16x, so no saved speed
    // above 6x is cut down; it can be lowered in settings. Written on its
    // own and before the load-and-save below, either of which would
    // otherwise cap saved speeds at 6x first.
    await globalThis.PlayNiceStore.patch({ maxSpeed: 16 });
  }
  if (reason === 'update' && migrations < 3) {
    // One "Add control pill into the player's dock" setting (on) in
    // place of separate YouTube (on) and other-sites (off) ones, with the
    // popup's per-site switch always winning. Someone who had turned YouTube
    // docking off keeps it off there, as a per-site choice. After the
    // maxSpeed patch above, so this save doesn't cap saved speeds at 6x.
    const Store = globalThis.PlayNiceStore;
    const area = chrome.storage[(await Store.syncOn()) ? 'sync' : 'local'];
    const { ytDock } = await area.get('ytDock');
    if (ytDock === false) {
      await Store.update((s) => {
        if (globalThis.PlayNiceSpeed.matchRule(s.siteDock, 'youtube.com')) return null;
        s.siteDock = { ...s.siteDock, 'youtube.com': 'off' };
        return s;
      });
    }
    await area.remove(['ytDock', 'dockOther']);
  }
  if (reason === 'update' && migrations < 1) {
    // 0.7.0: the overlay shows only near the pill by default. Earlier versions
    // saved the old default ("over the video") with everything else, so move
    // it over; it can be changed back in settings.
    await globalThis.PlayNiceStore.update((s) => {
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
// Quick actions from the pill's hold menu that have a shortcut of their own.
const QUICK = {
  'toggle-mute': 'mute', restart: 'restart', theater: 'theater', 'dark-theme': 'dark',
  autoplay: 'autoplay', 'up-next': 'nonext', looping: 'replay', recap: 'recap', 'live-chat': 'chat',
};

// Pop-out player: content.js does it in each frame. Called straight from the
// key press (no await first), so Chrome still counts it as one and lets the
// picture-in-picture window open.
const popOut = (tabId) =>
  chrome.scripting
    .executeScript({ target: { tabId, allFrames: true }, func: () => (globalThis.__playNicePopOut ? globalThis.__playNicePopOut() : null) })
    .catch(() => []); // chrome:// pages, the Web Store, PDFs…

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command === 'pop-out') {
    if (tab && tab.id != null) return void popOut(tab.id);
    const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (active && active.id != null) popOut(active.id);
    return;
  }
  const action = ACTIONS[command];
  const dir = SKIPS[command];
  const quick = QUICK[command];
  if (!action && !dir && !quick) return;
  const target = tab && tab.id != null ? tab : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (!target || target.id == null) return;
  try {
    // Every frame with media acts on its own videos (embedded players included).
    await chrome.tabs.sendMessage(target.id, quick ? { type: 'qs-action', action: quick } : action ? { type: 'qs-adjust', action } : { type: 'qs-skip', dir });
  } catch (_) {
    // No content script here (chrome:// pages, the Web Store, PDFs…).
  }
});

// Site dark theme, when the site has no theme switch of its own (per site): the page's colors
// flipped, and flipped back on pictures, videos, frames, players and parts
// kept as the site made them (content.js gives those the same filter inline,
// and parts flipped again inside them the page's), so they look as they
// should. A user stylesheet: the page's own styles can't undo it, and it adds
// nothing to the page's DOM. Off while anything is fullscreen, so the video
// plays as it is. Popovers and modal dialogs are drawn above the page, out of
// reach of its filter (Amazon's cart panel stayed white): they get their own.
const MEDIA = 'img, video, canvas, iframe, embed, object, svg image, [style*="background-image"], playnice-overlay, playnice-progress';
const FLIPPED = '[style*="invert(1)"]'; // a part content.js flipped back, or flipped again
const TOP = ':popover-open, dialog:modal';
// The shade (gray, gray darker, blackout) sets the page's own background
// (content.js gives its parts theirs; see DARK_SHADES in lib/speed.js).
const darkCSS = (shade) => {
  const { page, back, dim } = globalThis.PlayNiceSpeed.darkShade(shade);
  const gray = Math.round(dim * 255); // white, dimmed for the shade: inverted, the page's gray
  // Scrollbars in the page's gray with a lighter handle, not the light ones
  // inverted (black with a white handle). Given so they show that way
  // through the page's invert; in a part flipped back, as they are.
  const rgb = (v) => `rgb(${v}, ${v}, ${v})`;
  const THUMB_STEP = 64; // how much lighter the handle shows than the page
  const inverted = `${rgb(Math.max(0, gray - THUMB_STEP))} ${rgb(gray)}`;
  const asIs = `${rgb(Math.min(255, 255 - gray + THUMB_STEP))} ${rgb(255 - gray)}`;
  return `
:root:not(:has(:fullscreen)) { filter: ${page} !important; background-color: rgb(${gray}, ${gray}, ${gray}) !important; }
:root:not(:has(:fullscreen)), :root:not(:has(:fullscreen)) * { scrollbar-color: ${inverted} !important; }
:root:not(:has(:fullscreen)) :is(${FLIPPED}, ${FLIPPED} *) { scrollbar-color: ${asIs} !important; }
:root:not(:has(:fullscreen)) ${FLIPPED} :is(${FLIPPED}, ${FLIPPED} *) { scrollbar-color: ${inverted} !important; }
:root:not(:has(:fullscreen)) :is(${TOP}) { filter: ${page} !important; }
${['before', 'after'].map((ps) => `:root:not(:has(:fullscreen)) [style*="--playnice-${ps}-bg"]::${ps} { background-color: var(--playnice-${ps}-bg) !important; }
:root:not(:has(:fullscreen)) [style*="--playnice-${ps}-shadow"]::${ps} { box-shadow: var(--playnice-${ps}-shadow) !important; }`).join('\n')}
:root:not(:has(:fullscreen)) :is(${MEDIA}) { filter: ${back} !important; }
:root:not(:has(:fullscreen)) :is(${MEDIA}, ${FLIPPED}) :is(${MEDIA}) { filter: none !important; }
:root:not(:has(:fullscreen)) ${FLIPPED} ${FLIPPED} :is(${MEDIA}) { filter: ${back} !important; }
:root:not(:has(:fullscreen)) ${FLIPPED} ${FLIPPED} ${FLIPPED} :is(${MEDIA}) { filter: none !important; }
:root:has(:fullscreen) ${FLIPPED} { filter: none !important; }
`;
};
// The pill's hold menu shows each action's shortcut (content scripts can't read them).
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== 'playnice-shortcuts') return;
  chrome.commands.getAll().then(
    (all) => sendResponse(Object.fromEntries(all.filter((c) => c.shortcut).map((c) => [c.name, c.shortcut]))),
    () => sendResponse({})
  );
  return true;
});
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== 'playnice-dark' || !sender.tab || sender.frameId !== 0) return;
  // Removing takes the same stylesheet as was added: the content script says which shade that was.
  const details = { target: { tabId: sender.tab.id, frameIds: [0] }, css: darkCSS(msg.shade), origin: 'USER' };
  (msg.on ? chrome.scripting.insertCSS(details) : chrome.scripting.removeCSS(details)).catch(() => {});
});

// YouTube Home and Subscriptions layout (yt-layout.js): a user stylesheet, like the dark theme.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== 'playnice-ytlayout' || !sender.tab || sender.frameId !== 0) return;
  const details = (css) => ({ target: { tabId: sender.tab.id, frameIds: [0] }, css, origin: 'USER' });
  (async () => {
    if (msg.add) await chrome.scripting.insertCSS(details(msg.add));
    if (msg.remove) await chrome.scripting.removeCSS(details(msg.remove));
  })().catch(() => {});
});

// YouTube hover previews' "Open in new tab" button (yt-preview.js): a
// tab beside YouTube's, in the background like a middle-click or switched to
// (the setting, sent as `active`), for YouTube links only.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== 'playnice-open-tab' || !sender.tab || typeof msg.url !== 'string') return;
  let url;
  try {
    url = new URL(msg.url);
  } catch (_) {
    return;
  }
  if (url.protocol !== 'https:' || !/(^|\.)youtube\.com$/.test(url.hostname)) return;
  chrome.tabs.create({ url: url.href, active: msg.active === true, index: sender.tab.index + 1, openerTabId: sender.tab.id }).catch(() => {});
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
        if (/^https:\/\/([^/]+\.)?youtube(-nocookie)?\.com\//.test(tab.url || '')) {
          await chrome.scripting.executeScript({ target, files: ['yt-codec.js', 'yt-quality.js'], world: 'MAIN' });
        }
        const ytLayout = /^https:\/\/www\.youtube\.com\//.test(tab.url || '') ? ['yt-layout.js', 'yt-preview.js'] : [];
        await chrome.scripting.executeScript({ target, files: [...ytLayout, 'lib/speed.js', 'lib/store.js', 'lib/i18n.js', 'lib/sitetext.js', 'content.js'] });
      } catch (_) {
        // Restricted or discarded tab; it picks the script up on its next load.
      }
    })
  );
});

// "Remember where you left off": saved positions ("pos:…" in storage.local)
// last 24 hours. Clear out expired ones (and any beyond the cap) at startup and
// every hour, and all of them when the setting is turned off.
async function prunePositions(all = false) {
  const stored = await chrome.storage.local.get(null);
  const S = globalThis.PlayNiceSpeed;
  const drop = all
    ? Object.keys(stored).filter((k) => k.startsWith(S.POSITION_PREFIX))
    : S.stalePositions(stored, Date.now());
  if (drop.length) await chrome.storage.local.remove(drop);
}
const prune = () => prunePositions().catch(() => {});
chrome.runtime.onStartup.addListener(prune);
chrome.runtime.onInstalled.addListener(prune);
// Only when missing: recreating it on every service-worker start would keep pushing it back.
chrome.alarms.get('prune-positions').then((a) => a || chrome.alarms.create('prune-positions', { periodInMinutes: 60 }));
chrome.alarms.onAlarm.addListener((alarm) => alarm.name === 'prune-positions' && prune());
chrome.storage.onChanged.addListener((changes) => {
  const c = changes.rememberPosition;
  if (c && c.oldValue === true && c.newValue !== true) prunePositions(true).catch(() => {});
});

// The toolbar icon in the logo's color (settings > Appearance): the drawn
// icon's pixels moved to it, like the popup's and settings page's logo.
// Chrome keeps a set icon until it restarts or the extension reloads.
const TOOLBAR_ICONS = { 16: 'icons/toolbar16.png', 32: 'icons/toolbar32.png' };
let toolbarColor = null;
async function tintToolbar() {
  const S = globalThis.PlayNiceSpeed;
  const color = S.logoColorOf(await globalThis.PlayNiceStore.load());
  if (color === toolbarColor) return;
  toolbarColor = color;
  if (color === 'orange') {
    await chrome.action.setIcon({ path: TOOLBAR_ICONS });
    return;
  }
  const imageData = {};
  for (const [size, file] of Object.entries(TOOLBAR_ICONS)) {
    const bitmap = await createImageBitmap(await (await fetch(file)).blob());
    const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    const img = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    const px = img.data;
    for (let i = 0; i < px.length; i += 4) {
      if (!px[i + 3]) continue; // see-through
      [px[i], px[i + 1], px[i + 2]] = S.tintRgb(px[i], px[i + 1], px[i + 2], color);
    }
    imageData[size] = img;
  }
  if (color === toolbarColor) await chrome.action.setIcon({ imageData });
}
const retint = () => tintToolbar().catch((e) => {
  toolbarColor = null;
  console.warn('Play Nice: toolbar icon color', e);
});
chrome.runtime.onStartup.addListener(retint);
chrome.runtime.onInstalled.addListener(retint);
chrome.storage.onChanged.addListener((changes) => {
  if (changes.logoColor || changes.accent || changes.syncSettings) retint();
});
