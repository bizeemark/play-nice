# Play Nice: Chrome Web Store submission

Everything the Chrome Web Store Developer Dashboard asks for, in the order of its tabs. Copy each block into the matching field.

- Upload package: `play-nice.zip` (build it with `npm run package` from the project root).
- Images: in `store/images/`.
- Privacy policy: `store/PRIVACY.md`. It needs a public web address; see "Privacy policy URL" below.
- To remake the images after changes: `node tools/make_icons.js` (icons, including the store icon) and `node tools/store_images.js` (screenshots and promo tiles; needs Playwright, see the top of that file).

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
Play Nice makes web video players play nice.

Every HTML5 video starts at the speed you choose for that site, so you stop reaching for the speed menu on every page. Beyond speed, Play Nice takes care of the habits that make web players annoying: videos that autoplay when you don't want them to (or won't when you do), start muted or blare out sound, loop forever or roll straight on to the next one, open in the wrong view or with live chat in the way, and live streams that stall above 1x.

YOUR SPEED, EVERYWHERE
• Set a speed per site: YouTube at 2x, a news site at 1.5x, everything else at your default.
• A small − 1.5x + control on the video changes it. Scroll over it to change speed, double-click to jump between 1x and your speed.
• Skip back 15 seconds or ahead 30 (both adjustable), on the video, in the toolbar popup or with keyboard shortcuts. A progress line shows where you are after each skip.
• Keeps your speed when a site tries to reset it between videos or on a seek.

A CONTROL THAT STAYS OUT OF THE WAY
• Show it when the mouse is near it, over the video, all the time, or never, per site.
• Put it in any corner or edge, or dock it right in the player's own control bar, next to the time, on YouTube and many other players.
• Comes and goes with the player's controls when docked.

TAME THE PLAYER, SITE BY SITE
• Autoplay: force it (play the video that's on screen) or block it (videos wait for you to press play).
• Sound: force unmute (feed videos start with sound) or force mute.
• Block looping videos: a finished video stays finished.
• Block playing up-next videos: no more being carried on to the next video in a playlist.
• Viewing mode: open videos in theater view, or keep them in the standard view.
• Hide live chat beside live streams.
• Recap on resume: after a long pause, pressing play starts a few seconds back, further the longer you were away, with an Undo.

SMART ABOUT LIVE STREAMS AND BUFFERING
• Live streams play at 1x automatically, since they can't run ahead of the broadcast. (Turn detection off for a site with one click if a site's videos are wrongly taken for live.)
• Optional: if a video keeps buffering at your speed, Play Nice eases off one step and steps back up once it's playing smoothly.
• Optional: remember where you left off in long videos for 24 hours, stored only on your computer.

YOURS TO CONTROL
• Everything is set per site from the toolbar popup, with defaults and full lists in the settings page.
• Turn Play Nice off everywhere, or just for one site, from the top of the popup.
• Leaves music, podcast, radio and audiobook sites alone, so songs aren't sped up. Add your own or take sites off the list.
• Settings follow you through Chrome sync, or stay on this computer. Export and import a backup any time.

PRIVATE BY DESIGN
Play Nice works entirely in your browser. It collects nothing, sends nothing anywhere, has no accounts, ads or tracking, and loads no code from the internet. Your settings are stored by Chrome, on your computer and, if you choose, in your Chrome sync.

Works on any site that plays standard HTML5 video: video sites, social feeds, news sites, course platforms and blogs.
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
- Homepage URL: optional. The GitHub repo is private, so leave it empty unless you make it public.
- Support URL: optional. An email address or a public page where people can reach you.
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

The store asks for a public link to the policy in `store/PRIVACY.md`. Because the GitHub repo is private, a link to the file there won't work for reviewers. Easy options:

- Publish the policy as its own page (for example a public GitHub Gist, or GitHub Pages from a small public repo).
- Make the repo public and link `https://github.com/bizeemark/play-nice/blob/master/store/PRIVACY.md`.

---

## 4. Distribution

- Payments: Free.
- Visibility: Public (or Unlisted while you try it with a few people first).
- Regions: All regions.

---

## Before you submit

- [ ] Build the package with `npm run package` and check the version in `extension/manifest.json`.
- [ ] Pay the one-time Chrome Web Store developer registration fee if this account hasn't before.
- [ ] Publish the privacy policy and paste its link.
- [ ] Expect the first review to take longer than usual: an extension that runs on all sites gets an in-depth review. The permission justifications above are written for that review.
