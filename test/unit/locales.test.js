'use strict';
// Translations: every _locales/<lang>/messages.json has the same messages as
// English, with the same placeholders, and everything the code asks for exists.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const EXT = path.join(__dirname, '../../extension');
const LOCALES = path.join(EXT, '_locales');
const read = (lang) => JSON.parse(fs.readFileSync(path.join(LOCALES, lang, 'messages.json'), 'utf8'));
const langs = fs.readdirSync(LOCALES).filter((d) => fs.existsSync(path.join(LOCALES, d, 'messages.json')));
const en = read('en');

/** The $NAME$ placeholders a message uses, lower-cased and sorted. */
const used = (message) => [...new Set((message.match(/\$([a-z0-9_]+)\$/gi) || []).map((m) => m.slice(1, -1).toLowerCase()))].sort();
const tags = (message) => (message.match(/<\/?[a-z]+>/g) || []).sort();
// Messages filled in with innerHTML (data-i18n-html): their markup must survive translation.
const htmlKeys = new Set();
for (const f of ['popup.html', 'options.html']) {
  for (const m of fs.readFileSync(path.join(EXT, f), 'utf8').matchAll(/data-i18n-html="([^"]+)"/g)) htmlKeys.add(m[1]);
}

test('English and the first languages are there', () => {
  for (const lang of ['en', 'es', 'pt_BR', 'fr', 'de', 'ja', 'zh_CN', 'fi', 'ro']) assert.ok(langs.includes(lang), lang);
});

for (const lang of langs) {
  test(`${lang}: same messages and placeholders as English`, () => {
    const msgs = read(lang);
    assert.deepEqual(Object.keys(msgs).sort(), Object.keys(en).sort());
    for (const [key, e] of Object.entries(en)) {
      const m = msgs[key];
      assert.equal(typeof m.message, 'string', `${lang}.${key}`);
      assert.ok(m.message.trim(), `${lang}.${key} is empty`);
      const names = Object.keys(e.placeholders || {}).sort();
      assert.deepEqual(Object.keys(m.placeholders || {}).sort(), names, `${lang}.${key} placeholders`);
      for (const n of names) assert.equal(m.placeholders[n].content, e.placeholders[n].content, `${lang}.${key}.${n}`);
      assert.deepEqual(used(m.message), names, `${lang}.${key} uses its placeholders`);
      if (htmlKeys.has(key)) assert.deepEqual(tags(m.message), tags(e.message), `${lang}.${key} markup`);
    }
  });

  test(`${lang}: store description is short and names no sites`, () => {
    const d = read(lang).ext_description.message;
    assert.ok(d.length <= 132, `${lang} description is ${d.length} characters`);
    assert.doesNotMatch(d, /\.(com|tv|net|org)\b|youtube|netflix|twitch|vimeo|facebook|instagram|tiktok|rumble|x\.com|twitter/i);
    assert.equal(read(lang).ext_name.message, 'Play Nice');
  });
}

test('store listings: one per translation, summary as in the package, no site names', () => {
  const dir = path.join(EXT, '../store/listings');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort();
  assert.deepEqual(files, langs.filter((l) => l !== 'en').sort());
  for (const lang of files) {
    const md = fs.readFileSync(path.join(dir, `${lang}.md`), 'utf8');
    const blocks = [...md.matchAll(/```\n([\s\S]*?)\n```/g)].map((m) => m[1]);
    const [name, summary, description] = blocks;
    assert.equal(name, 'Play Nice', lang);
    assert.equal(summary, read(lang).ext_description.message, `${lang} summary`);
    assert.ok(description.length > 400, `${lang} description`);
    assert.doesNotMatch(description, /\.(com|tv|net|org|fm)\b|youtube|netflix|twitch|vimeo|facebook|instagram|tiktok|rumble|twitter/i, lang);
    // Its five screenshots, and slide words for it.
    for (const n of ['1-speed', '2-popup', '3-docked', '4-skip', '5-settings']) {
      assert.ok(fs.existsSync(path.join(EXT, `../store/images/${lang}/screenshot-${n}.png`)), `${lang} screenshot ${n}`);
    }
    assert.equal(require('../../tools/store_text.js')[lang].slides.length, 5, `${lang} slide text`);
  }
});

test('every message the code asks for is in English', () => {
  const wanted = new Set();
  const add = (re, text) => { for (const m of text.matchAll(re)) wanted.add(m[1]); };
  for (const f of ['popup.html', 'options.html']) {
    add(/data-i18n(?:-html|-title|-aria|-placeholder)?="([^"]+)"/g, fs.readFileSync(path.join(EXT, f), 'utf8'));
  }
  for (const f of ['popup.js', 'options.js', 'options-search.js', 'options-info.js', 'content.js', 'yt-preview.js', 'lib/i18n.js', 'lib/speed.js']) {
    add(/\b(?:t|tr|say)\('([a-z0-9_]+)'/g, fs.readFileSync(path.join(EXT, f), 'utf8'));
  }
  add(/__MSG_([a-z0-9_]+)__/g, fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  assert.ok(wanted.size > 250, `found ${wanted.size}`);
  const missing = [...wanted].filter((k) => !en[k]);
  assert.deepEqual(missing, []);
  // And nothing in English that nothing uses.
  const unused = Object.keys(en).filter((k) => !wanted.has(k) && k !== 'lang');
  assert.deepEqual(unused, []);
});
