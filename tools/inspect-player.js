// Paste into the DevTools console on a page with a video (point at the
// video first so its controls are showing). It lists the controls along the
// bottom of the first sizeable video's player, through any shadow roots,
// and copies the result to the clipboard to paste back.
(() => {
  const all = [];
  const collect = (root) => {
    for (const el of root.querySelectorAll('*')) {
      all.push(el);
      if (el.shadowRoot) collect(el.shadowRoot);
    }
  };
  collect(document);
  const video = all.find((el) => el instanceof HTMLVideoElement && el.getBoundingClientRect().width > 200);
  if (!video) return console.log('No sizeable <video> found.');
  const up = (n) => n.parentElement || (n.getRootNode && n.getRootNode().host) || null;
  const vr = video.getBoundingClientRect();
  let player = video;
  for (let n = up(video), i = 0; n && i < 12; n = up(n), i++) {
    const r = n.getBoundingClientRect();
    if (r.width > vr.width + 80 || r.height > vr.height + 140) break;
    player = n;
  }
  const pr = player.getBoundingClientRect();
  const name = (el) => {
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 3).join('.') : '';
    const attrs = ['role', 'aria-label', 'data-testid', 'type', 'slot', 'part']
      .map((a) => (el.getAttribute(a) ? `[${a}=${el.getAttribute(a)}]` : '')).join('');
    return el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') + (cls ? `.${cls}` : '') + attrs;
  };
  const box = (r) => [r.left - pr.left, r.top - pr.top, r.width, r.height].map(Math.round).join(',');
  const lines = [
    `page: ${location.hostname}`,
    `video ${name(video)} ${box(vr)}`,
    `player ${name(player)} ${[pr.width, pr.height].map(Math.round).join('x')} (shadow: ${!!player.shadowRoot})`,
    'bottom 100px of the player (x,y,w,h relative to it):',
  ];
  for (const el of all) {
    if (['path', 'svg', 'g', 'use', 'circle', 'rect', 'style', 'script'].includes(el.tagName.toLowerCase())) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0 || r.width > pr.width + 2) continue;
    if (r.left < pr.left - 2 || r.right > pr.right + 2 || r.top < pr.bottom - 100 || r.bottom > pr.bottom + 2) continue;
    const text = el.children.length === 0 ? el.textContent.trim().slice(0, 24) : '';
    lines.push(`  ${name(el)} ${box(r)}${text ? ` "${text}"` : ''}`);
  }
  const out = lines.slice(0, 120).join('\n');
  try { copy(out); console.log('Copied to the clipboard:'); } catch (_) { /* no copy() here */ }
  console.log(out);
})();
