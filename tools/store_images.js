#!/usr/bin/env node
// Generate the Chrome Web Store images in store/images/ from the real
// extension: five 1280×800 screenshots and the 440×280 and 1400×560 promo
// tiles. (The 128×128 store icon comes from tools/make_icons.js.)
//
// Screenshots in other languages: Chromium runs in that language, so the
// extension shows its translation, and the slides' words come from
// tools/store_text.js. They go to store/images/<lang>/ (screenshots only;
// the promo tiles are English).
//
// Needs Playwright with its Chromium:
//   npm i --no-save @playwright/test && npx playwright install chromium
//   node tools/store_images.js              (English)
//   node tools/store_images.js de ja        (those languages)
//   node tools/store_images.js all          (English and every translation)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('@playwright/test');

const ROOT = path.join(__dirname, '..');
const EXT = path.join(ROOT, 'extension');
const IMAGES = path.join(ROOT, 'store', 'images');
const TEXT = require('./store_text');
// The logo as an SVG data URL (tools/logo.js), so it stays sharp at any size
// on the slides and promo tiles.
const { logo } = require('./logo');
const icon = (size) => 'data:image/svg+xml;utf8,' + encodeURIComponent(logo({ bg: 'none' }).replace('<svg ', `<svg width="${size}" height="${size}" `));

// A silent 3-minute WAV: a seekable "video" with no picture, so the CSS
// background (an illustrated landscape) shows through.
function wav(seconds) {
  const n = 8000 * seconds;
  const b = Buffer.alloc(44 + n, 128);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28);
  b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40);
  return b;
}
const AUDIO = wav(180);
const HEAD_ICON = icon(112); // the slides show it at 56 px

// Illustrated "video" frames (no real footage).
function scene(kind) {
  const s = kind === 'lake'
    ? `<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffb37a"/><stop offset=".55" stop-color="#ffd8a8"/><stop offset="1" stop-color="#fff0d9"/></linearGradient>
       <rect width="1600" height="900" fill="url(#sky)"/><circle cx="1080" cy="330" r="90" fill="#fff4e0"/>
       <path d="M0 520 L220 330 L380 470 L560 280 L760 500 L940 360 L1120 520 L1320 340 L1600 540 L1600 900 L0 900Z" fill="#8a6fa8"/>
       <path d="M0 600 L260 450 L460 580 L700 430 L940 600 L1180 470 L1400 600 L1600 520 L1600 900 L0 900Z" fill="#5e4f8a"/>
       <rect y="640" width="1600" height="260" fill="#3f5f8f"/><rect y="640" width="1600" height="6" fill="#ffe3c2" opacity=".6"/>
       <rect x="980" y="680" width="200" height="6" rx="3" fill="#fff4e0" opacity=".55"/><rect x="1020" y="710" width="120" height="5" rx="3" fill="#fff4e0" opacity=".4"/>`
    : `<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7cc4e8"/><stop offset="1" stop-color="#d6f0fa"/></linearGradient>
       <rect width="1600" height="900" fill="url(#sky)"/><circle cx="360" cy="230" r="70" fill="#fffbe6"/>
       <path d="M0 560 Q400 420 800 540 T1600 500 L1600 900 L0 900Z" fill="#6cb36c"/>
       <path d="M0 660 Q450 560 900 650 T1600 620 L1600 900 L0 900Z" fill="#4c9a52"/>
       <g fill="#2f6f3a"><path d="M1180 560 l40 -150 l40 150Z"/><path d="M1240 580 l50 -190 l50 190Z"/><path d="M1320 570 l40 -140 l40 140Z"/><path d="M200 640 l35 -130 l35 130Z"/><path d="M250 650 l45 -170 l45 170Z"/></g>
       <path d="M640 900 Q760 720 820 640 Q860 600 900 640 Q960 720 1080 900Z" fill="#e9d8a6"/>`;
  // Single quotes outside: this goes in a style="" attribute.
  return `url('data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice"><defs></defs>${s}</svg>`).replace(/'/g, '%27')}')`;
}

// A plain video site, and one whose player has its own control bar (for docking).
const PAGE_CSS = `
  body { margin: 0; font: 15px/1.4 system-ui, sans-serif; background: #f5f5f7; color: #222; }
  .top { height: 56px; background: #fff; border-bottom: 1px solid #e3e3e8; display: flex; align-items: center; gap: 12px; padding: 0 24px; }
  .logo { width: 28px; height: 28px; border-radius: 8px; background: #6c5ce7; }
  .search { margin-left: 40px; width: 420px; height: 34px; border-radius: 17px; background: #f0f0f4; }
  main { width: 1000px; margin: 20px auto; }
  .player { position: relative; width: 1000px; height: 562px; border-radius: 14px; overflow: hidden; }
  video { width: 100%; height: 100%; display: block; background-size: cover; }
  h1 { font-size: 22px; margin: 18px 0 6px; }
  .meta { color: #777; }
  .bar { position: absolute; left: 0; right: 0; bottom: 0; height: 78px; background: linear-gradient(transparent, rgba(0,0,0,.55)); }
  .prog { position: absolute; left: 18px; right: 18px; top: 18px; height: 5px; border-radius: 3px; background: rgba(255,255,255,.35); }
  .prog::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 34%; border-radius: 3px; background: #6c5ce7; }
  .row { position: absolute; left: 14px; right: 14px; bottom: 10px; height: 36px; display: flex; align-items: center; gap: 14px; color: #fff; }
  .row button { all: unset; width: 34px; height: 34px; display: grid; place-items: center; font-size: 18px; color: #fff; }
  .row .time { font-size: 15px; font-variant-numeric: tabular-nums; }
  .sp { flex: 1; }`;
const page = (kind, title, controls, meta, lang) => `<!doctype html><html lang="${lang}"><meta charset="utf-8"><style>${PAGE_CSS}</style>
  <div class="top"><div class="logo"></div><b>Streamsite</b><div class="search"></div></div>
  <main><div class="player"><video id="v" src="/a.wav" autoplay muted style="background-image:${scene(kind)}"></video>
  ${controls ? `<div class="bar"><div class="prog" role="slider" aria-label="Seek"></div><div class="row">
    <button aria-label="Pause">❚❚</button><button aria-label="Volume">🔈</button><span class="time"><span>1:02</span> / <span>3:00</span></span>
    <span class="sp"></span><button aria-label="Captions">CC</button><button aria-label="Settings">⚙</button><button aria-label="Fullscreen">⛶</button></div></div>` : ''}
  </div><h1>${title}</h1><div class="meta">${meta}</div></main>`;

// A store slide: caption on top, the capture below, on a warm background.
function slide(lang, caption, sub, imgs) {
  return `<!doctype html><html lang="${lang}"><meta charset="utf-8"><style>
    body { margin: 0; width: 1280px; height: 800px; overflow: hidden; font-family: system-ui, sans-serif;
      background: linear-gradient(160deg, #fff4ec 0%, #ffe3cf 100%); color: #3b1d0b; }
    .head { position: absolute; left: 64px; top: 46px; right: 64px; display: flex; align-items: center; gap: 18px; }
    .head img { width: 56px; height: 56px; }
    h1 { margin: 0; font-size: 40px; letter-spacing: -0.02em; }
    p { margin: 4px 0 0; font-size: 20px; color: #7a3d14; }
    .shot { position: absolute; border-radius: 16px; box-shadow: 0 18px 50px rgba(120, 50, 10, .25); overflow: hidden; background: #fff; }
    .shot img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: top; }
  </style><div class="head"><img src="${HEAD_ICON}"><div><h1>${caption}</h1><p>${sub}</p></div></div>${imgs}`;
}
const shot = (file, css) => `<div class="shot" style="${css}"><img src="data:image/png;base64,${fs.readFileSync(file).toString('base64')}"></div>`;

async function run(lang) {
  const words = TEXT[lang];
  const ui = lang.replace('_', '-'); // Chrome's name for the language: pt-BR, zh-CN
  const OUT = lang === 'en' ? IMAGES : path.join(IMAGES, lang);
  const rel = (file) => path.relative(ROOT, path.join(OUT, file));
  fs.mkdirSync(OUT, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pn-store-'));
  const ctx = await chromium.launchPersistentContext(path.join(tmp, 'profile'), {
    headless: true, channel: 'chromium', viewport: { width: 1088, height: 700 }, deviceScaleFactor: 2, locale: ui,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--autoplay-policy=no-user-gesture-required', `--lang=${ui}`],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = sw.url().split('/')[2];
  await sw.evaluate(() => chrome.storage.sync.set({
    defaultSpeed: 1.5,
    siteRules: { 'streamsite.example': 2 },
    overlayReveal: 'video',
    pillFold: false, // − and + showing, as the captions describe (and where the skip click lands)
    overlayPosition: 'tr',
    sitePosition: { 'player.example': 'dock' },
    unmuteSites: { 'streamsite.example': true },
    noReplaySites: { 'streamsite.example': true },
    theaterSites: { 'streamsite.example': true },
  }));
  await ctx.route(/https:\/\/(www\.)?(streamsite|player)\.example\/.*/, (route) => {
    const url = route.request().url();
    if (url.endsWith('/a.wav')) return route.fulfill({ status: 200, headers: { 'content-type': 'audio/wav', 'accept-ranges': 'bytes' }, body: AUDIO });
    const docked = url.includes('player.example');
    return route.fulfill({ contentType: 'text/html', body: page(docked ? 'hills' : 'lake', docked ? words.hills : words.lake, docked, words.meta, ui) });
  });

  const PAGE_CLIP = { x: 0, y: 0, width: 1088, height: 652 }; // the site bar and the whole player
  const p = await ctx.newPage();
  const hover = async () => { await p.mouse.move(540, 360); await p.mouse.move(560, 380); await p.waitForTimeout(700); };
  const raw = (name) => path.join(tmp, name);

  // 1. The pill on a video, at the site's speed.
  await p.goto('https://www.streamsite.example/watch'); await p.waitForTimeout(1200); await hover();
  await p.screenshot({ path: raw('speed.png'), clip: PAGE_CLIP });

  // 4. Skip ahead: the progress line.
  const pill = await p.evaluate(() => { const r = document.querySelector('playnice-overlay').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  await p.evaluate(() => { document.getElementById('v').currentTime = 80; });
  await p.mouse.move(pill.x + pill.w - pill.h / 2, pill.y + pill.h / 2); await p.waitForTimeout(300);
  await p.mouse.click(pill.x + pill.w - pill.h / 2, pill.y + pill.h / 2); await p.waitForTimeout(150);
  await p.screenshot({ path: raw('skip.png'), clip: PAGE_CLIP });

  // 2. The popup for this site.
  const pop = await ctx.newPage(); await pop.setViewportSize({ width: 396, height: 600 });
  await p.bringToFront(); await pop.goto(`chrome-extension://${id}/popup.html`); await pop.waitForTimeout(1200);
  await pop.screenshot({ path: raw('popup.png') });
  await pop.close();

  // 3. Docked in the player's own controls.
  await p.goto('https://player.example/watch'); await p.waitForTimeout(1200); await hover();
  await p.screenshot({ path: raw('docked.png'), clip: PAGE_CLIP });

  // 5. The settings page.
  const opt = await ctx.newPage(); await opt.setViewportSize({ width: 1000, height: 900 });
  await opt.goto(`chrome-extension://${id}/options.html`); await opt.waitForTimeout(800);
  await opt.screenshot({ path: raw('settings.png') });

  // Compose the slides.
  const comp = await ctx.newPage(); await comp.setViewportSize({ width: 1280, height: 800 });
  const render = async (html, file, w = 1280, h = 800) => {
    await comp.setViewportSize({ width: w, height: h });
    await comp.setContent(html); await comp.waitForTimeout(150);
    await comp.screenshot({ path: path.join(OUT, file), scale: 'css' });
    console.log('wrote', rel(file));
  };
  const S = words.slides;
  const sl = (i, imgs) => slide(ui, S[i][0], S[i][1], imgs);
  await render(sl(0, shot(raw('speed.png'), 'left:145px; top:168px; width:990px; height:593px;')), 'screenshot-1-speed.png');
  await render(sl(1, shot(raw('speed.png'), 'left:64px; top:205px; width:760px; height:455px; opacity:.55;') +
    shot(raw('popup.png'), 'left:850px; top:150px; width:356px; height:539px;')), 'screenshot-2-popup.png');
  await render(sl(2, shot(raw('docked.png'), 'left:145px; top:168px; width:990px; height:593px;')), 'screenshot-3-docked.png');
  await render(sl(3, shot(raw('skip.png'), 'left:145px; top:168px; width:990px; height:593px;')), 'screenshot-4-skip.png');
  await render(sl(4, shot(raw('settings.png'), 'left:140px; top:170px; width:1000px; height:610px;')), 'screenshot-5-settings.png');

  if (lang !== 'en') {
    await ctx.close();
    fs.rmSync(tmp, { recursive: true, force: true });
    return;
  }
  // Promo tiles: warm cream, so the orange and yellow logo stands out.
  // `iconPx` sets the text sizes; the logo itself is drawn at `logoPx`.
  const tile = (w, h, iconPx, title, sub, extra = '', logoPx = iconPx) => `<!doctype html><meta charset="utf-8"><style>
    body { margin: 0; width: ${w}px; height: ${h}px; overflow: hidden; font-family: system-ui, sans-serif;
      background: linear-gradient(150deg, #fffaf2 0%, #fdebd6 60%, #f9dcbc 100%); color: #3a2316;
      display: flex; align-items: center; justify-content: center; gap: ${Math.round(iconPx * 0.3)}px; }
    img { width: ${logoPx}px; height: ${logoPx}px; filter: drop-shadow(0 8px 20px rgba(120, 60, 10, .2)); }
    h1 { margin: 0; font-size: ${Math.round(iconPx * 0.55)}px; letter-spacing: -0.02em; white-space: nowrap; }
    p { margin: 6px 0 0; font-size: ${Math.round(iconPx * 0.17)}px; opacity: .92; max-width: ${Math.round(w * 0.5)}px; }
  </style><img src="${icon(logoPx * 2)}"><div><h1>${title}</h1><p>${sub}</p>${extra}</div>`;
  await render(tile(440, 280, 96, 'Play Nice', 'Makes web video players behave', '', 150), 'promo-small-440x280.png', 440, 280);
  await render(tile(1400, 560, 220, 'Play Nice', 'Your speed on every site, and web video players that finally behave.', '', 380),
    'promo-marquee-1400x560.png', 1400, 560);

  await ctx.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}

(async () => {
  let langs = process.argv.slice(2);
  if (!langs.length) langs = ['en'];
  if (langs.includes('all')) langs = Object.keys(TEXT);
  const unknown = langs.filter((l) => !TEXT[l]);
  if (unknown.length) throw new Error(`No slide text for ${unknown.join(', ')} (see tools/store_text.js)`);
  for (const lang of langs) await run(lang);
})();
