#!/usr/bin/env node
// Render Play Nice's PNG icons from the SVG drawings in tools/logo.js:
//   extension/icons/icon{16,32,48,128}.png   the full logo with no background (extensions page, popup, options)
//   extension/icons/toolbar{16,32}.png       just the play button (the Chrome toolbar)
//   extension/icons/play.svg, logo.svg      the same two drawings as SVG (popup and settings headers)
//   store/images/icon-128.png                the logo on its navy square at 96 px, in a transparent 128 px square,
//                                            as the Chrome Web Store asks
//
//   node tools/make_icons.js                 (or: npm run icons)
//
// Needs Playwright's Chromium (see the top of tools/store_images.js).
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');
const { logo, toolbar } = require('./logo');

const ROOT = path.join(__dirname, '..');

// `svg` drawn at `art` px, centred in a transparent `box` px square.
async function png(page, svg, art, box = art) {
  const src = 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
  await page.setViewportSize({ width: box, height: box });
  await page.setContent(`<style>html,body{margin:0;background:transparent}
    body{width:${box}px;height:${box}px;display:flex;align-items:center;justify-content:center}</style>
    <img width="${art}" height="${art}" src="${src}">`);
  await page.waitForFunction(() => document.images[0].complete);
  return page.screenshot({ omitBackground: true });
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const out = [];
  // No navy behind the logo here: Chrome's pages and ours show it on their own background.
  for (const size of [16, 32, 48, 128]) out.push([`extension/icons/icon${size}.png`, await png(page, logo({ bg: 'none' }), size)]);
  for (const size of [16, 32]) out.push([`extension/icons/toolbar${size}.png`, await png(page, toolbar(), size)]);
  out.push(['store/images/icon-128.png', await png(page, logo(), 96, 128)]);
  // Vector copies for the popup and settings page headers, sharp at any size.
  out.push(['extension/icons/play.svg', Buffer.from(toolbar())]);
  out.push(['extension/icons/logo.svg', Buffer.from(logo({ bg: 'none' }))]);
  await browser.close();
  for (const [file, buf] of out) {
    fs.writeFileSync(path.join(ROOT, file), buf);
    console.log('wrote', file);
  }
})();
