// Play Nice's logo and toolbar icon as SVG strings, in a 128-unit design space.
//
//   logo()          the full mark: navy rounded square, yellow-to-orange dial
//                   ring and ticks, and the multi-coloured play button ringed
//                   by a sound wave (left), a speedometer (above) and control
//                   sliders (below right).
//   toolbar()       just the play button, filling the canvas, for the Chrome
//                   toolbar where small detail would be lost.
'use strict';

const NAVY = '#1c2a4a';
const C = 64; // dial centre

const rad = (d) => (d * Math.PI) / 180;
const pt = (r, deg, cx = C, cy = C) => [cx + r * Math.cos(rad(deg)), cy + r * Math.sin(rad(deg))];
const f = (n) => +n.toFixed(2);

// A polygon with every corner rounded by r (quadratic corners).
function rounded(points, r) {
  const n = points.length;
  let d = '';
  for (let i = 0; i < n; i++) {
    const [px, py] = points[(i + n - 1) % n];
    const [cx, cy] = points[i];
    const [nx, ny] = points[(i + 1) % n];
    const toward = (ax, ay) => {
      const len = Math.hypot(ax - cx, ay - cy);
      return [cx + ((ax - cx) / len) * r, cy + ((ay - cy) / len) * r];
    };
    const a = toward(px, py), b = toward(nx, ny);
    d += `${i ? 'L' : 'M'}${f(a[0])} ${f(a[1])}Q${f(cx)} ${f(cy)} ${f(b[0])} ${f(b[1])}`;
  }
  return d + 'Z';
}

// `tri` shrunk by d on every side, towards its incentre.
function inset(tri, d) {
  const [[ax, ay], [bx, by], [cx, cy]] = tri;
  const a = Math.hypot(bx - cx, by - cy), b = Math.hypot(ax - cx, ay - cy), c = Math.hypot(ax - bx, ay - by);
  const p = a + b + c, ix = (a * ax + b * bx + c * cx) / p, iy = (a * ay + b * by + c * cy) / p;
  const inr = Math.abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) / p; // inradius
  const k = (inr - d) / inr;
  return tri.map(([x, y]) => [ix + (x - ix) * k, iy + (y - iy) * k]);
}

// The play button, as in the original artwork: a rounded triangle with a
// two-tone rim (orange on the left, gold on the right), and inside it a coral
// left part and a yellow right part. Below the yellow, an orange sweep rises to
// the point; the yellow's lower-left corner is cut into two soft bends rather
// than one square corner. `tri` is its three corners (left-top, left-bottom,
// point).
//
// With `blend`, the same colours are softened into one another (a blur inside
// the rim, and a smooth orange-to-gold rim) so there are no hard lines at all.
function play(id, tri, round, blend = false) {
  const [[lx, top], [, bottom], [rx, my]] = tri;
  const h = bottom - top, w = rx - lx;
  const rim = h * 0.05;
  const inner = inset(tri, rim);
  const split = lx + w * 0.38;
  const outerPath = rounded(tri, round), innerPath = rounded(inner, round * 0.75);
  const X = (t) => f(lx + w * t), Y = (t) => f(top + h * t);
  // Its lower edge runs in from the point along the orange sweep, then turns
  // up the split in one wide, round curve.
  const yellow = `M${f(split)} ${top - 30}L${rx + 30} ${top - 30}L${X(1.15)} ${Y(0.46)}L${X(0.74)} ${Y(0.6)}` +
    `C${X(0.52)} ${Y(0.7)} ${X(0.36)} ${Y(0.76)} ${f(split)} ${Y(0.56)}Z`;
  const big = `x="-200" y="-200" width="600" height="600"`;
  return `<defs>
    <clipPath id="${id}o"><path d="${outerPath}"/></clipPath>
    <clipPath id="${id}i"><path d="${innerPath}"/></clipPath>
    <linearGradient id="${id}rr" x1="0" y1="${top}" x2="0" y2="${bottom}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#f7b23c"/><stop offset="1" stop-color="#f5a03c"/></linearGradient>
    <linearGradient id="${id}rl" x1="0" y1="${top}" x2="0" y2="${bottom}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#ee7440"/><stop offset="1" stop-color="#f89c5c"/></linearGradient>
    <linearGradient id="${id}iy" x1="${X(0.4)}" y1="${Y(0.2)}" x2="${X(0.85)}" y2="${Y(0.62)}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#fee27a"/><stop offset=".5" stop-color="#fbc94f"/><stop offset="1" stop-color="#f6a73e"/></linearGradient>
    <linearGradient id="${id}ic" x1="${X(0.05)}" y1="${Y(0.05)}" x2="${X(0.35)}" y2="${Y(0.85)}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#fcab66"/><stop offset=".45" stop-color="#f47d4b"/><stop offset="1" stop-color="#e5533f"/></linearGradient>
    <linearGradient id="${id}io" x1="${X(0.38)}" y1="${Y(0.8)}" x2="${X(1)}" y2="${Y(0.5)}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#ec6c46"/><stop offset="1" stop-color="#f28544"/></linearGradient>
    <linearGradient id="${id}rb" x1="${lx}" y1="${bottom}" x2="${rx}" y2="${top}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#f58a4e"/><stop offset=".45" stop-color="#f39a45"/><stop offset="1" stop-color="#f7b83e"/></linearGradient>
    <filter id="${id}b" filterUnits="userSpaceOnUse" x="-200" y="-200" width="600" height="600">
      <feGaussianBlur stdDeviation="${f(h * 0.085)}"/></filter>
  </defs>
  <g clip-path="url(#${id}o)">${blend
    ? `<rect ${big} fill="url(#${id}rb)"/>`
    : `<rect ${big} fill="url(#${id}rl)"/>
    <rect x="${f(split)}" y="-200" width="400" height="600" fill="url(#${id}rr)"/>`}
  </g>
  <g clip-path="url(#${id}i)"><g${blend ? ` filter="url(#${id}b)"` : ''}>
    <rect ${big} fill="url(#${id}ic)"/>
    <path d="M${lx - 20} ${Y(0.66)}Q${X(0.2)} ${Y(0.7)} ${X(0.38)} ${Y(0.84)}L${X(0.38)} ${bottom + 20}L${lx - 20} ${bottom + 20}Z" fill="#f47e58"/>
    <rect x="${f(split)}" y="-200" width="400" height="600" fill="url(#${id}io)"/>
    <path d="${yellow}" fill="url(#${id}iy)"/>
  </g></g>`;
}

// `bg`: 'square' (the navy rounded square, for the store), 'disc' (navy only
// inside the ring, transparent around it) or 'none' (no navy at all).
function logo({ blend = true, bg = 'square' } = {}) {
  // Ring and ticks share one sweep: yellow on the left, orange on the right.
  const sweep = `<linearGradient id="sw" x1="8" y1="96" x2="120" y2="32" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#fcd25a"/><stop offset=".45" stop-color="#f9b544"/><stop offset=".7" stop-color="#f6893d"/><stop offset="1" stop-color="#f26a45"/></linearGradient>`;

  const ticks = [];
  for (let i = 0; i < 24; i++) {
    const deg = i * 15 - 90, major = i % 3 === 0;
    const [x1, y1] = pt(major ? 41.5 : 43.5, deg), [x2, y2] = pt(48, deg);
    ticks.push(`<line x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}" stroke-width="${major ? 2.8 : 1.6}"/>`);
  }

  // Speedometer arc over the play button: thin where it starts on the left,
  // swelling to a thick rounded end on the right, yellow turning orange.
  // Centred low so both ends come down close to the button's top edge.
  const G = [64, 66], R = 31, FROM = -108, TO = -17, THIN = 0.7, THICK = 6;
  const outer = [], inner = [];
  for (let k = 0; k <= 48; k++) {
    const t = k / 48, deg = FROM + (TO - FROM) * t, w = (THIN + (THICK - THIN) * t ** 1.4) / 2;
    outer.push(pt(R + w, deg, ...G));
    inner.unshift(pt(R - w, deg, ...G));
  }
  const xy = ([x, y]) => `${f(x)} ${f(y)}`;
  const gauge = `M${xy(outer[0])}${outer.slice(1).map((q) => 'L' + xy(q)).join('')}` +
    `A${THICK / 2} ${THICK / 2} 0 0 1 ${xy(inner[0])}${inner.slice(1).map((q) => 'L' + xy(q)).join('')}Z`;
  const [gsx, gsy] = pt(R, FROM, ...G), [gex, gey] = pt(R, TO, ...G);

  // The needle: a long narrow spike leaning towards "fast", light orange on
  // one side of its spine and deep orange on the other. Its base sits just
  // above the button's top edge and runs parallel to it.
  const [e0, e1] = [[43, 32], [97, 64]];
  const el = Math.hypot(e1[0] - e0[0], e1[1] - e0[1]);
  const [ex, ey] = [(e1[0] - e0[0]) / el, (e1[1] - e0[1]) / el]; // along the edge
  const [nx, ny] = [ey, -ex]; // out of the button
  const along = 37, gap = 2.6, NB = 4.4, LEN = 19.5, nd = -52;
  const nbx = e0[0] + ex * along + nx * gap, nby = e0[1] + ey * along + ny * gap;
  const ntx = nbx + LEN * Math.cos(rad(nd)), nty = nby + LEN * Math.sin(rad(nd));
  const bl = [nbx - ex * NB, nby - ey * NB], br = [nbx + ex * NB, nby + ey * NB];
  const needle = `<path d="M${xy(bl)}L${f(ntx)} ${f(nty)}L${f(nbx)} ${f(nby)}Z" fill="#f79a52" stroke="#f79a52" stroke-width=".6" stroke-linejoin="round"/>
  <path d="M${xy(br)}L${f(ntx)} ${f(nty)}L${f(nbx)} ${f(nby)}Z" fill="#e6553b" stroke="#e6553b" stroke-width=".6" stroke-linejoin="round"/>`;

  // Sound wave: rounded bars left of the play button, light orange above the
  // midline and deeper orange below it.
  const bars = [[27.6, 13], [31.4, 24], [35.2, 30], [39, 17]]
    .map(([x, h]) => `<line x1="${x}" y1="${f(64 - h / 2)}" x2="${x}" y2="${f(64 + h / 2)}"/>`).join('');

  // Control sliders tucked under the button's lower edge: each line runs from
  // just clear of that edge to just inside the ticks, so they step out like
  // stairs, alternating orange and yellow with a hollow knob.
  const edgeX = (y) => 43 + ((96 - y) * 54) / 32; // the lower edge, (43,96)-(97,64)
  const sliders = [[78.5, 0.5, '#f27a45', 0], [86.5, 0.5, '#f9c24c', 0], [94.5, 0.38, '#f27a45', 5]].map(([y, at, c, trim]) => {
    const x1 = edgeX(y) + 7.5, x2 = C + Math.sqrt(38 ** 2 - (y - C) ** 2) - 1 - trim;
    const kx = x1 + (x2 - x1) * at;
    // The knob is a hollow ring: the line stops at it on both sides, so its
    // middle shows whatever is behind the logo.
    const line = (a, b) => (b - a > 0.5 ? `<line x1="${f(a)}" y1="${y}" x2="${f(b)}" y2="${y}" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/>` : '');
    return `${line(x1, kx - 3.2)}${line(kx + 3.2, x2)}
  <circle cx="${f(kx)}" cy="${y}" r="2.8" fill="none" stroke="${c}" stroke-width="1.8"/>`;
  }).join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <defs>${sweep}
    <linearGradient id="gg" x1="${f(gsx)}" y1="${f(gsy)}" x2="${f(gex)}" y2="${f(gey)}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#fcd25a"/><stop offset=".5" stop-color="#f9b443"/><stop offset="1" stop-color="#f27a45"/></linearGradient>
    <linearGradient id="wv" x1="0" y1="50" x2="0" y2="78" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#f9a466"/><stop offset=".5" stop-color="#f58c55"/><stop offset=".5" stop-color="#ea6a44"/><stop offset="1" stop-color="#e45a3c"/></linearGradient></defs>
  ${bg === 'square' ? `<rect width="128" height="128" rx="26" fill="${NAVY}"/>` : bg === 'disc' ? `<circle cx="${C}" cy="${C}" r="57.5" fill="${NAVY}"/>` : ''}
  <circle cx="${C}" cy="${C}" r="54" fill="none" stroke="url(#sw)" stroke-width="7"/>
  <g stroke="url(#sw)" stroke-linecap="round">${ticks.join('')}</g>
  <path d="${gauge}" fill="url(#gg)"/>
  ${needle}
  <g stroke="url(#wv)" stroke-width="2.7" stroke-linecap="round">${bars}</g>
  ${sliders}
  ${play('p', [[43, 32], [43, 96], [97, 64]], 9, blend)}
</svg>`;
}

function toolbar({ blend = true } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  ${play('t', [[16, 6], [16, 122], [124, 64]], 16, blend)}
</svg>`;
}

module.exports = { logo, toolbar };
