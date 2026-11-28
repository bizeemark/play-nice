# Speedrunner Playback Control

A Manifest V3 Chrome extension that starts every HTML5 video at the playback speed you choose, so you stop reaching for the speed menu on every page.

## Features

- **Speed overlay.** Hover over any HTML5 video (YouTube, X, Facebook, Reddit and others) to get a pill-shaped **− 1.5x +** control. It hides when the pointer leaves the video. You can put it in any of 8 spots: the four corners or the middle of any edge. In the bottom spots it sits just above the player's progress bar. On players that crop the video (Instagram, for example), it's placed on the part you can see. Scrolling over the pill also changes the speed, and double-clicking the speed switches the video between 1x and the speed it had (just for that video). Its background is 30% see-through black with no blur, like YouTube's own controls, and you can change the opacity in settings.
- **When and where it shows.** By default ("near the pill") it stays out of sight until the pointer comes within about 56 px of where it sits and pauses there for about 300 ms, so sweeping past it doesn't flash it up; once it's showing, it stays for 1.5 seconds after the pointer moves away. You can switch to showing it whenever the pointer is anywhere over the video, or **Always shown**: then it stays up on the main video on screen (the playing one, else the biggest) wherever the pointer is, and in a player's control bar it no longer hides with the controls. Each site can have its own choice (over the video, near the pill, always shown, or always hidden) and its own pill position, for sites whose controls get in the way, set from the popup's "Show site overlay controls:" choices and "Site control overlay position:" picker (click where the pill should go on the little video frame: the middle follows the default, and the progress bar along its bottom docks it in the player's controls) or the per-site list in settings; other sites follow the defaults. On YouTube the pill sits in the control bar just right of the time display, sliding along when the volume slider opens. If the bar is too short for it, it drops its skip buttons, and on a player too narrow even for that it moves up to sit just above the progress bar at the left rather than overlap the time or the buttons; there it always shows with the player's controls; and other players can do the same: set a site's position to **In the player's controls** (popup or settings) and the pill sits in that player's control row along the bottom, sized like its buttons. It goes right after the time display (or just before it, when the time is on the right), or after the buttons on the left when there's no time shown, and slides along as the time gets longer. It comes and goes with the player's controls. A player without a recognizable control row, or without room beside its time, gets the floating pill at the bottom center instead. Players built inside shadow DOM (KY3's, for one) are searched too, and the bottom positions sit above such a player's progress bar while its controls are showing.
- **Built into YouTube's controls.** On YouTube the pill sits in the control row under the progress bar, as tall as the player's buttons, and hides when YouTube's controls do. The position setting picks left (after the time), center, or right (before the settings buttons). You can turn this off in settings.
- **Per-site speeds.** The overlay's − and +, the shortcuts and the popup all save the speed for the site you're on, so YouTube can be 2x while Reddit is 1.25x. A speed for `youtube.com` also covers `m.youtube.com` and `music.youtube.com`. Videos embedded in a page follow that page's site. Sites you haven't set use your default speed. New installs default to 1x, and a 1x default isn't forced on a site, so players that remember their own speed (YouTube does) keep it.
- **Excluded sites.** Speedrunner doesn't change speeds or show the overlay on these sites. Set it from the 3-way control at the top of the popup (Off: everywhere · Disable this site · Enabled) or manage the list in settings.
- **Holds its ground.** Some players (YouTube, for one) reset the speed to 1x between videos. Speedrunner puts your speed back, up to a limit for each video.
- **Respects your choice.** If you change a video's speed in the site's own player menu, Speedrunner leaves that video alone until the next one loads. You can turn this off in settings.
- **Keyboard shortcuts:** <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>.</kbd> speeds up and <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>,</kbd> slows down. Both save the new speed for the site. <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>0</kbd> puts the current video back on the site's speed. You can also add a shortcut that plays the current video at 1x, just for that video.
- **Skip buttons.** Circular arrows at the ends of the pill jump back 15 s and ahead 30 s (both adjustable), and the popup has the same buttons. Skips stay inside what the player can seek to, so on a live stream ahead stops at the live edge. They hide on players narrower than 240 px, during YouTube ads, and on Netflix, whose player errors out when seeked directly. Skip back and skip ahead can have keyboard shortcuts; they have none by default.
- **Live streams play at 1x.** Above 1x a live stream catches up with the broadcast and then keeps stopping to buffer. Speedrunner spots live streams (an endless duration, YouTube's own player saying the video is live (on youtube.com and in YouTube embeds on other sites, such as apnews.com), YouTube's LIVE badge or a "LIVE" label on any player such as Rumble's, an HLS program clock, playback near the end of a window that has moved on from 0, or a duration that keeps growing as the stream arrives), usually within a second or two, and plays them at 1x, marked with a red dot on the pill. Other videos on the site keep its speed. Pressing + or − on a live stream changes only that stream. You can turn this off in settings.
- **Sound: force unmute or force mute.** Sites like x.com start every feed video muted. Set the popup's Sound row to "Force unmute" (or add sites in settings) and each video gets its sound when it starts playing. Where the player has its own sound button on the video labelled as muted ("Unmute" on x.com and YouTube, "Audio is muted" on Instagram), Speedrunner presses it, so the site's icon shows the sound is on and its next videos start unmuted too; otherwise it unmutes the video directly. If the site's own code mutes a playing video again, that mute is ignored (`shadow-hook.js` watches the page's `muted` changes), and failing that Speedrunner unmutes it again (up to 6 times in 10 s); if you mute it yourself (a click on or beside the video, or a key press, in the second before), it stays muted. Chrome won't let a page play sound until you've clicked or pressed a key on it, so Speedrunner waits for that: until then videos keep playing muted, and they get their sound on your first click (no "Unmuting failed" warnings). The opposite, "Force mute", is for sites that play sound you didn't ask for: every video there is muted when it starts, and muted again if the site turns its sound back on. Use the player's own sound button to hear one; it keeps its sound until it loads a new video. "Site default" leaves the sound to the site.
- **Autoplay: force or block.** Some sites, like facebook.com, wait for you to press play. Set the popup's Autoplay row to "Force autoplay" (or add sites in settings) and the video that's mostly on screen (60% or more) starts playing, pressing the site's own Play control when it has one (a labelled Play button, or a play overlay in the middle of the video such as Rumble's), and pauses again once you scroll past it. A video you pause yourself stays paused, and nothing autoplays in a background tab. If Chrome won't allow sound yet, it plays muted; with "Force unmute" on too, the sound comes on after your first click.
- **Block autoplay.** The opposite, for sites that start videos by themselves, often with sound (news sites, for one). Set the popup's Autoplay row to "Block autoplay" (or add sites in settings) and a video that starts on its own is paused straight away. It plays once you click it, press its play button, or press a key; after that it's yours until the player moves on to a new video, which waits for you too. If a site keeps restarting a video, Speedrunner gives up after a dozen tries in a few seconds and mutes it instead. "Site default" leaves autoplay to the site.
- **Theater view and live chat.** Per site, Speedrunner can switch the player to theater (wide) view and close the live chat when a video page opens, by pressing the site's own buttons: YouTube's theater button and "Hide chat", Rumble's "Toggle theater mode" and chat collapse button, and on other players a "Theater mode" or "Hide/Close/Collapse chat" button. It does each once per page (pages that change without reloading, like YouTube's, count as new pages), so you can switch back. Turn them on with "Theater view" and "Hide live chat" in the popup, or in settings.
- **Block looping videos.** When a video finishes it stays on its last frame instead of starting over. Speedrunner switches off the video's `loop`, and pauses it if the site restarts it on its own (jumping back to the start right at the end, or playing it again right after it ended). Pressing play or replay yourself still works. Turn it on for every site in settings, or per site with "Block looping videos" in the popup.
- **Block playing up-next videos.** Some players go straight on to the next video in their list when one finishes (apnews.com's, YouTube with autoplay on). With "Block playing up-next videos" on for a site (popup or settings), when a video finishes Speedrunner closes the player's "up next" / "More Videos" countdown if it shows one (pressing its own Close or Cancel button), and any video that then starts by itself is paused until you press play. That holds until you start something yourself (a click on the player, or a key), or for 10 minutes. Ads in between still play (ones in ad containers such as JW Player's and Google's IMA); videos of 31 seconds or less don't count as finished videos.
- **Remember where you left off** (off by default; turn it on under Behavior in settings). Close or reload a page partway through a video and, if you come back within 24 hours, it picks up where you were. The pill briefly shows "Resumed at 12:34" with a **Start over** button. Only videos of 2 minutes or more count (no feed clips, no live streams, nothing in Incognito), and nothing is saved in a video's first 10 seconds. If the site resumes the video itself (YouTube does when you're signed in), or the link has its own start time (`?t=90`), the site's choice wins. Positions are saved every 10 seconds while a video plays, and when it pauses or the page closes. Each takes about 100 bytes in `chrome.storage.local`, on this computer only and never synced. A video is forgotten once it's finished (95% through, or within its last 30 seconds) or taken back to the start, after 24 hours, and all of them when you turn the setting off; there's also a cap of 300.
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
  shadow-hook.js    runs in the page's own context: announces new shadow roots, and ignores sites' re-mutes on unmute sites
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

### Troubleshooting

Run `localStorage.speedrunnerDebug = '1'` in a site's DevTools console and reload the page. Speedrunner then logs what it does with sound (`[Speedrunner] unmute: …`) at the console's Verbose level.
