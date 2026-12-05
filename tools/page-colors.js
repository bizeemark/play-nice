// Play Nice: what a page's backgrounds are made of, for tuning "Site dark
// theme". Paste into the DevTools console (F12 › Console) on the page and
// press Enter: the result is copied to the clipboard (and printed), ready to
// paste into a chat or an issue. Run it with Site dark theme off for the
// site's own colors, or on to see what Play Nice did ("dark": true).
// It reads only colors, sizes, tag names, ids and class names: no text, links
// or form values.
(() => {
  const vw = innerWidth;
  const vh = innerHeight;
  const name = (el) => {
    let s = el.localName;
    if (el.id) s += `#${el.id}`;
    const cls = [...el.classList].slice(0, 4).join('.');
    if (cls) s += `.${cls}`;
    return s;
  };
  const path = (el) => {
    const parts = [];
    for (let n = el; n && n !== document.documentElement && parts.length < 5; n = n.parentElement) parts.unshift(name(n));
    return parts.join(' > ');
  };
  const opaque = (c) => c && c !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(c);
  const out = {
    url: location.host + location.pathname.replace(/\/[^/]*\d{4,}[^/]*/g, '/…'), // long ids trimmed
    viewport: [vw, vh],
    dark: getComputedStyle(document.documentElement).filter !== 'none',
    scrollbar: vw - document.documentElement.clientWidth,
    html: ['backgroundColor', 'margin', 'padding', 'width', 'overflow'].map((k) => getComputedStyle(document.documentElement)[k]).join(' / '),
    body: ['backgroundColor', 'margin', 'padding', 'width', 'overflow'].map((k) => getComputedStyle(document.body)[k]).join(' / '),
    fixed: [], // panels fixed to the window
    backgrounds: [], // big parts with a solid background
    sprites: {}, // small parts with a stylesheet picture: class → count
    filters: [], // parts with a filter of their own
  };
  const colors = {};
  for (const el of document.body.querySelectorAll('*')) {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const bg = cs.backgroundColor;
    if (opaque(bg)) {
      colors[bg] = (colors[bg] || 0) + 1;
      if (r.width >= vw * 0.25 && r.height >= 30 && out.backgrounds.length < 80) {
        out.backgrounds.push({ el: path(el), bg, w: Math.round(r.width), h: Math.round(r.height), y: Math.round(r.top + scrollY) });
      }
    }
    if (cs.backgroundImage.includes('url(') && r.width * r.height < vw * vh * 0.4) {
      const k = name(el).replace(/^[a-z0-9-]+/, el.localName);
      out.sprites[k] = (out.sprites[k] || 0) + 1;
    }
    if (cs.filter !== 'none' && out.filters.length < 20) out.filters.push({ el: path(el), filter: cs.filter });
    // Panels fixed to the window (Amazon's cart strip): where they sit and why.
    if ((cs.position === 'fixed' || cs.position === 'sticky') && r.width >= 40 && out.fixed.length < 20) {
      out.fixed.push({
        el: path(el), position: cs.position, left: Math.round(r.left), right: Math.round(vw - r.right), w: Math.round(r.width), h: Math.round(r.height),
        css: { left: cs.left, right: cs.right, transform: cs.transform, margin: cs.margin, bg: cs.backgroundColor, filter: cs.filter },
        topLayer: el.matches(':popover-open, dialog:modal'),
      });
    }
  }
  out.colorCounts = Object.entries(colors).sort((a, b) => b[1] - a[1]).slice(0, 25);
  out.sprites = Object.entries(out.sprites).sort((a, b) => b[1] - a[1]).slice(0, 30);
  const text = JSON.stringify(out, null, 1);
  try {
    copy(text); // DevTools' own helper
    console.log('Copied to the clipboard:');
  } catch (_) { /* not in DevTools: just print it */ }
  console.log(text);
  return `${out.backgrounds.length} backgrounds, ${out.sprites.length} sprite kinds, ${out.fixed.length} fixed panels`;
})();
