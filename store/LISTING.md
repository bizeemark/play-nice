# Play Nice: Chrome Web Store submission

Everything the Chrome Web Store Developer Dashboard asks for, in the order of its tabs. Copy each block into the matching field.

- Upload package: `play-nice.zip` (build it with `npm run package` from the project root).
- Images: in `store/images/`.
- Privacy policy: `store/PRIVACY.md`, published from the public GitHub repo; see "Privacy policy URL" below.
- To remake the images after changes: `node tools/make_icons.js` (icons, including the store icon) and `node tools/store_images.js` (screenshots and promo tiles; needs Playwright, see the top of that file). `node tools/store_images.js all` also remakes every language's screenshots in `store/images/<lang>/`; their captions are in `tools/store_text.js`.

---

## 1. Package

Upload `play-nice.zip`. It holds the contents of the `extension/` folder, with `manifest.json` at the top level of the zip.

---

## 2. Store listing

### Name (from the manifest)

```
Play Nice
```

### Summary (from the manifest description, 132 characters max)

```
Makes web video players behave: per-site speed, skips, autoplay and sound control, no loops or up-next, theater view and more.
```

### Description

```
Play Nice makes your website media players play nice!

Every video starts at the speed you choose for that site, and the annoying habits are gone: unwanted autoplay, surprise sound, endless loops, auto-playing the next video, and live streams that stall.

YOUR SPEED, EVERYWHERE
• Set speeds per site: YouTube at 2x, a news site at 1.5x, everything else at your default.
• A small on-video controller changes speed and skips back or ahead.
• Keeps your speed when a site tries to reset it.

A CONTROLLER THAT STAYS OUT OF THE WAY
• Show it on hover, near the pointer, always, or never, per site.
• Place it in any corner, or optionally dock it in the website player's own control bar on YouTube and many other players.
• Rest the pointer on its speed to open a menu of up to five quick actions you pick, such as pop-out player, 1x, mute, start over, theater view or dark theme. Each can have its own keyboard shortcut.

TAME THE PLAYER, SITE BY SITE
• Autoplay: force it or block it.
• Sound: force unmute or force mute.
• Block looping and up-next videos.
• Open videos in theater or standard view.
• Hide live chat beside streams.
• Dark theme: turns on the site's own dark theme when it has one, or else darkens the page.
• Pop-out player: watch a video in its own window that stays on top.
• Optional: Recap on resume. After a long pause, play starts a few seconds back (adjustable in settings).
• Optional: remember where you left off in longer videos for 24 hours.

SMART ABOUT LIVE STREAMS AND BUFFERING
• Live streams play at 1x automatically.
• Optional: if a video keeps buffering, Play Nice eases off the speed and steps back up once it's smooth again.

YOURS TO CONTROL
• Set things per site from the toolbar popup, or everywhere from settings.
• You can disable Play Nice everywhere or per site.
• Leaves music, podcast, radio and audiobook sites alone. Edit the list any time.
• Settings sync through Chrome, and you can back them up and restore them any time.

PRIVATE BY DESIGN
Play Nice works entirely in your browser. No data collected, nothing sent, no account required, and no ads ever!

Works on any site with standard HTML5 video.
```

### Category

```
Tools
```

(If you'd rather it sit with similar extensions: "Entertainment" also fits. "Tools" is where most video speed controllers are listed.)

### Language

```
English
```

### Other languages

The package also carries Spanish, Portuguese (Brazil), French, German, Japanese, Chinese (China), Finnish and Romanian. Their store text is in `store/listings/` (`es.md`, `pt_BR.md`, `fr.md`, `de.md`, `ja.md`, `zh_CN.md`, `fi.md`, `ro.md`). For each one, pick the language from the menu at the top of **Store listing**, paste its description and upload its screenshots from `store/images/<lang>/`. The name and summary come from the package by themselves. The promo tiles above are shared by every language.

These descriptions name no websites (an earlier listing was rejected for keyword spam). `npm test` checks that.

### Graphic assets

| Field | File | Size |
|---|---|---|
| Store icon | `store/images/icon-128.png` | 128 × 128 |
| Screenshot 1 | `store/images/screenshot-1-speed.png` | 1280 × 800 |
| Screenshot 2 | `store/images/screenshot-2-popup.png` | 1280 × 800 |
| Screenshot 3 | `store/images/screenshot-3-docked.png` | 1280 × 800 |
| Screenshot 4 | `store/images/screenshot-4-skip.png` | 1280 × 800 |
| Screenshot 5 | `store/images/screenshot-5-settings.png` | 1280 × 800 |
| Small promo tile | `store/images/promo-small-440x280.png` | 440 × 280 |
| Marquee promo tile (optional) | `store/images/promo-marquee-1400x560.png` | 1400 × 560 |

### Additional fields

- Official URL: leave empty, or choose a verified site of your own if you have one.
- Homepage URL: optional. The GitHub repo is public, so `https://github.com/bizeemark/play-nice` works.
- Support URL: optional. The repo's issues page, `https://github.com/bizeemark/play-nice/issues`, or another public page where people can reach you.
- Mature content: No.

---

## 3. Privacy practices

### Single purpose

```
Play Nice controls how HTML5 video plays on web pages: the playback speed you choose for each site, and how each site's video player behaves (autoplay, sound, looping, up-next videos, viewing mode and live chat), from one on-video control and the toolbar popup.
```

### Permission justifications

storage

```
Stores the user's settings: their default and per-site playback speeds, and per-site choices for the overlay, autoplay, sound, looping, up-next videos, viewing mode, live chat and recap on resume. Optionally also a list of video positions (for "Remember where you left off"), kept for 24 hours on the user's computer only. Settings use chrome.storage.sync (or chrome.storage.local if the user turns sync off).
```

scripting

```
Used once, when the extension is installed or updated, to add its content script to tabs that are already open, so videos in those tabs work without the user reloading every page. All other pages get the content script declared in the manifest.
```

alarms

```
Runs an hourly cleanup that deletes saved video positions older than 24 hours (the optional "Remember where you left off" feature), so nothing is kept longer than promised.
```

Host permissions (<all_urls>)

```
Video plays on every kind of site, and the user decides which sites Play Nice works on. The content script needs to run on any page with an HTML5 video to set its playback speed, show the on-video control, and apply the user's per-site choices (autoplay, sound, looping, up-next videos, viewing mode, live chat, recap on resume). It reads and changes only the page's video elements and the player's own buttons; it does not read page content for any other purpose, and nothing is sent anywhere. The user can turn Play Nice off for any site from the popup.
```

### Remote code

```
No, I am not using remote code.
```

All JavaScript is in the package. Play Nice loads nothing from the internet.

### Data usage

Tick none of the data types. Play Nice collects no user data: no personally identifiable information, health, financial, authentication or personal communications information, location, web history, user activity or website content.

Then tick all three certifications:

- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

### Privacy policy URL

The GitHub repo is public, so link the policy file there:

```
https://github.com/bizeemark/play-nice/blob/master/store/PRIVACY.md
```

It always shows the version on `master`, so pushing a change to `store/PRIVACY.md` updates the published policy; there's nothing to paste anywhere else.

---

## 4. Distribution

- Payments: Free.
- Visibility: Public (or Unlisted while you try it with a few people first).
- Regions: All regions.

---

## Before you submit

- [ ] Build the package with `npm run package` and check the version in `extension/manifest.json`.
- [ ] Pay the one-time Chrome Web Store developer registration fee if this account hasn't before.
- [ ] Push any change to `store/PRIVACY.md`, and paste its link (above) if it isn't in the dashboard yet.
- [ ] Expect the first review to take longer than usual: an extension that runs on all sites gets an in-depth review. The permission justifications above are written for that review.
