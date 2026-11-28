# Speedrunner Playback Control

A Manifest V3 Chrome extension that starts every HTML5 video at the playback speed you choose, so you stop reaching for the speed menu on every page.

## Features

- **Speed overlay.** Hover over any HTML5 video (YouTube, X, Facebook, Reddit and others) to get a pill-shaped **− 1.5x +** control. It hides when the pointer leaves the video. You can put it in any of 8 spots: the four corners or the middle of any edge. In the bottom spots it sits just above the player's progress bar. Scrolling over the pill also changes the speed, and double-clicking the speed switches the video between 1x and the speed it had (just for that video). Its background is 30% see-through black with no blur, like YouTube's own controls, and you can change the opacity in settings.
- **When and where it shows.** By default the pill shows while the pointer is anywhere over the video. Set it to "near the pill" and it stays out of sight until the pointer comes within about 56 px of where it sits and pauses there for about a quarter of a second, so sweeping past it doesn't flash it up. Each site can have its own choice (over the video, near the pill, or hidden), set from the popup's "Overlay here" menu or the per-site list in settings; other sites follow the default. On YouTube, with the pill in the control bar, it always shows with the player's controls.
- **Built into YouTube's controls.** On YouTube the pill sits in the control row under the progress bar, as tall as the player's buttons, and hides when YouTube's controls do. The position setting picks left (after the time), center, or right (before the settings buttons). You can turn this off in settings.
- **Per-site speeds.** The overlay's − and +, the shortcuts and the popup all save the speed for the site you're on, so YouTube can be 2x while Reddit is 1.25x. A speed for `youtube.com` also covers `m.youtube.com` and `music.youtube.com`. Videos embedded in a page follow that page's site. Sites you haven't set use your default speed. New installs default to 1x, and a 1x default isn't forced on a site, so players that remember their own speed (YouTube does) keep it. The popup can save whatever speed the current video is playing at as that site's speed.
- **Excluded sites.** Speedrunner doesn't change speeds or show the overlay on these sites. Turn it on from the popup ("Exclude this site") or manage the list in settings.
- **Holds its ground.** Some players (YouTube, for one) reset the speed to 1x between videos. Speedrunner puts your speed back, up to a limit for each video.
- **Respects your choice.** If you change a video's speed in the site's own player menu, Speedrunner leaves that video alone until the next one loads. You can turn this off in settings.
- **Keyboard shortcuts:** <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>.</kbd> speeds up and <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>,</kbd> slows down. Both save the new speed for the site. <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>0</kbd> puts the current video back on the site's speed. You can also add a shortcut that plays the current video at 1x, just for that video.
- **Skip buttons.** Circular arrows at the ends of the pill jump back 15 s and ahead 30 s (both adjustable), and the popup has the same buttons. Skips stay inside what the player can seek to, so on a live stream ahead stops at the live edge. They hide on players narrower than 320 px, during YouTube ads, and on Netflix, whose player errors out when seeked directly. Skip back and skip ahead can have keyboard shortcuts; they have none by default.
- **Live streams play at 1x.** Above 1x a live stream catches up with the broadcast and then keeps stopping to buffer. Speedrunner spots live streams (an endless duration, YouTube's LIVE badge, an HLS program clock, or a duration that keeps growing) and plays them at 1x, marked with a red dot on the pill. Other videos on the site keep its speed. Pressing + or − on a live stream changes only that stream. You can turn this off in settings.
- Finds videos in iframes, in open and closed shadow DOM, and in players added after the page loads.
- Optional: also speed up `<audio>` players, and skip clips shorter than a set length.
- **Sync and backup.** Settings follow your Chrome profile to other computers through `chrome.storage.sync`. Turn that off in settings to keep them on this computer only (`chrome.storage.local`); turning it back on uploads this computer's settings and keeps any site speeds only the Chrome account had. Export saves every setting to a JSON file, and Import loads one, replacing the current settings. The extension makes no network requests.

## Install (unpacked)

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick the `extension/` folder.
3. Pin Speedrunner to the toolbar and click it to set your speed.

## Layout

```
extension/
  manifest.json
  lib/speed.js      settings logic shared by every part, with no chrome.* or DOM calls (unit-tested)
  lib/store.js      reads and writes settings in storage.sync or storage.local, per the "Sync with Chrome" switch
  content.js        finds media, applies site speeds, holds live streams at 1x, skips, draws the hover overlay
  shadow-hook.js    runs in the page's own context and announces new shadow roots to content.js
  background.js     sends keyboard shortcuts to the active tab and injects into tabs already open at install
  popup.*           toolbar popup
  options.*         full settings page
  ui.css            shared styles (light and dark themes)
  icons/            generated by tools/make_icons.py
tools/make_icons.py   draws the PNG icons using only the Python standard library
test/unit/            node:test unit tests for lib/speed.js
```

## Development

```bash
npm test          # unit tests (Node 18+)
npm run icons     # regenerate extension/icons/*.png
npm run package   # build speedrunner-playback-control.zip for the Chrome Web Store
```

### How the speed is applied

For each `<video>` element, `content.js` sets both `playbackRate` and `defaultPlaybackRate`. The browser copies `defaultPlaybackRate` back into `playbackRate` whenever the element loads a new source, so the speed carries over to the next video. It listens for `loadstart`, `loadedmetadata`, `play` and `ratechange`:

- A `ratechange` that matches the speed Speedrunner just set is its own change, and is ignored.
- A `ratechange` while the page has [user activation](https://developer.mozilla.org/docs/Web/API/UserActivation), more than 1.5 s after the source loaded, counts as the viewer's choice and is kept.
- Any other `ratechange` is the site resetting the speed, so Speedrunner re-applies it, up to 12 times per source.

### How the overlay finds the progress bar

On YouTube players (`.html5-video-player`, embeds included), the bottom positions sit above `.ytp-progress-bar-container`. On other players, Speedrunner goes up from the `<video>` to the player wrapper, an ancestor about the same size as the video. Inside it, it looks for a wide bar in the lower half of the video, such as a slider, `progress`, or an element whose class or label mentions progress, scrubber, seek or timeline. The narrow volume slider doesn't count. Videos that use Chrome's built-in controls get a fixed 48px gap. If no bar is found, the pill sits 12px from the bottom edge.
