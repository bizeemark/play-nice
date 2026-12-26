// Play Nice content script: gives every HTML5 <video> (and optionally <audio>)
// on the page its site's playback speed, keeps it there when the site tries to
// reset it, plays live streams at 1x, and draws a "⟲15 − 1.5x + ⟳30" pill over
// the video under the pointer.
(() => {
  'use strict';
  // Skip a second injection (install-time + manifest), but not one that
  // replaces a copy orphaned by an extension update.
  if (window.__playNiceLoaded && chrome.runtime && chrome.runtime.id) return;
  window.__playNiceLoaded = true;

  const S = globalThis.PlayNiceSpeed;
  // Words sites' players show, in every language Play Nice speaks (see lib/sitetext.js).
  const { LIVE_TEXT, UNMUTE_LABEL, PLAY_LABEL, UP_NEXT_TEXT, CANCEL_NEXT, AD_TEXT, THEATER_LABEL, THEATER_ON_LABEL, HIDE_CHAT_LABEL, THEME_DARK_LABEL, THEME_LIGHT_LABEL, THEME_TOGGLE_LABEL } = globalThis.PlayNiceSiteText;
  const tr = globalThis.PlayNiceI18n.t; // translated text (see lib/i18n.js)
  // For a message placed in an attribute of markup built here.
  const attr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  // Troubleshooting: run localStorage.playNiceDebug = '1' in the page's console and reload.
  const DEBUG = (() => {
    try {
      return localStorage.getItem('playNiceDebug') === '1' || localStorage.getItem('speedrunnerDebug') === '1'; // the old name still works
    } catch (_) {
      return false;
    }
  })();
  const debug = (...args) => {
    if (DEBUG) console.debug('[Play Nice]', ...args);
  };
  const Store = globalThis.PlayNiceStore;
  const EPS = 0.001;
  const SITE_RESET_GRACE_MS = 1500; // rate changes right after a new source are the site's, not the viewer's
  const MAX_FIGHTS = 12; // give up re-applying after this many site resets per source
  const SEEK_RESET_MS = 400; // a speed change this close to a seek is the player's doing
  const MIN_OVERLAY_W = 160; // no pill on thumbnails and tiny previews
  const MIN_OVERLAY_H = 90;
  const NEAR_PX = 70; // "near the pill" reveal: how close the pointer has to come
  const NEAR_DELAY_MS = 300; // ...and for how long, so sweeping past it doesn't flash it up
  const MIN_SKIP_W = 240; // narrower players get speed only, so the pill doesn't cover the picture
  const LIVE_CHECK_MS = 1500;
  const LIVE_GROWTHS = 2; // the duration grew by a second or more this many times: a live stream
  // Netflix's player errors out when its video is seeked directly.
  const skipBlocked = /(^|\.)netflix\.com$/i.test(location.hostname);

  let settings = S.normalizeSettings(null);
  let active = false; // Play Nice runs on this site (on, and not excluded)
  let siteSpeed = 1; // this site's speed, shown and stepped from
  let target = null; // speed imposed on this page's media, or null to leave them alone
  let unmuteHere = false; // this site's videos should start with sound
  let noReplayHere = false; // this site's videos should stop at the end instead of replaying
  let recapHere = false; // "Recap on resume": after a long pause, play again from a little earlier
  let overlayMode = 'near';
  let dockHere = false; // try the player's own control row first (see S.dockOn)
  let pillPos = 'tr'; // where the pill sits on this site (see S.pillPosition) // this site's overlay: 'off', 'video' (over the video) or 'near' (near the pill)
  let ready = false;
  const tracked = new WeakMap(); // media element -> per-element state
  const known = new Set(); // media elements seen, pruned when they leave the DOM
  const observedRoots = new WeakSet();

  // The tab's site, even inside an embedded player's iframe, so an embedded
  // YouTube video on reddit.com follows reddit.com's speed.
  const onX = /(^|\.)(x|twitter)\.com$/.test(location.hostname);
  // youtube.com pages and YouTube embeds, where yt-quality.js runs.
  const onYouTubePlayer = /(^|\.)youtube(-nocookie)?\.com$/.test(location.hostname);
  let ytQuality = 'auto'; // the quality last told to yt-quality.js
  let ytCodec = null; // the formats last told to yt-codec.js
  let ytCodecNow = ''; // from yt-codec.js: "<h264|vp9|av1|other>|<hw|sw|?>" for the video playing now
  if (onYouTubePlayer) {
    document.addEventListener('playnice:codec', (e) => {
      if (typeof e.detail === 'string' && /^(h264|vp9|av1|other)\|(hw|sw|\?)$/.test(e.detail)) ytCodecNow = e.detail;
    });
    // Injected again after an update: ask what's playing already.
    try {
      document.dispatchEvent(new CustomEvent('playnice:codec-ask', { bubbles: true }));
    } catch (_) { /* never break the page */ }
  }
  const pageHost = (() => {
    try {
      const a = location.ancestorOrigins;
      if (a && a.length) return new URL(a[a.length - 1]).hostname;
    } catch (_) { /* fall through */ }
    try {
      return location.hostname || new URL(document.referrer).hostname;
    } catch (_) {
      return '';
    }
  })();

  const selector = () => (settings.includeAudio ? 'video, audio' : 'video');
  const isWanted = (el) =>
    el instanceof HTMLVideoElement || (settings.includeAudio && el instanceof HTMLAudioElement);

  // ---------------------------------------------------------------- state

  function stateOf(media) {
    let st = tracked.get(media);
    if (!st) {
      st = { expected: null, userRate: null, fights: 0, loadAt: performance.now(), live: false, durLast: null, durGrowths: 0 };
      tracked.set(media, st);
      for (const type of ['loadstart', 'loadedmetadata', 'durationchange', 'play', 'pause', 'ratechange', 'volumechange', 'ended', 'seeking', 'timeupdate', 'waiting', 'playing']) {
        media.addEventListener(type, onMediaEvent, true);
      }
    }
    known.add(media);
    return st;
  }

  function liveMedia() {
    const out = [];
    for (const m of known) {
      if (!m.isConnected) known.delete(m);
      else if (isWanted(m)) out.push(m);
    }
    return out;
  }

  /**
   * The speed a video is playing at, as far as anything but the pause boost
   * is concerned: while a pause plays faster ("Speed through pauses"), the
   * speed it'll drop back to. What the pill shows, and what − and + step from.
   */
  function rateOf(media) {
    const st = tracked.get(media);
    return st && (st.pbBoosted || st.pbPace != null) && st.pbBase != null ? st.pbBase : media.playbackRate;
  }

  function setRate(media, rate) {
    const st = stateOf(media);
    st.pbBoosted = false; // a real change of speed ends a pause's boost (the next pause boosts from here)
    st.pbPace = null; // and the pace speed (worked out afresh from the new speed)
    st.pbWantPace = undefined;
    if (st.pb) st.pb.token++; // and wins over a boost change still waiting in its dip
    st.expected = rate;
    try {
      media.defaultPlaybackRate = rate; // survives the element's next load()
      media.playbackRate = rate;
    } catch (_) {
      st.expected = null; // out-of-range or detached; nothing we can do
    }
    overlay.refresh(media);
  }

  /** The speed this media should play at: the site's, or 1x for a live stream. */
  function targetFor(st) {
    if (target == null) return null;
    if (st.live && liveHere()) return 1;
    if (st.gif && settings.gifNormal) return 1; // GIFs at normal speed
    return st.cap != null ? Math.min(target, st.cap) : target; // eased off for buffering
  }

  const LIVE_NUDGE = 0.15; // a live player's catch-up speed: within this of 1x

  /** A live stream being held at 1x instead of the site's speed. */
  function liveHeld(media) {
    const st = tracked.get(media);
    return !!st && st.live && liveHere() && target != null;
  }

  function apply(media) {
    if (!ready || !isWanted(media)) return;
    const st = stateOf(media);
    const want = targetFor(st);
    if (want == null || st.userRate != null) return;
    if (!st.live && settings.minDuration > 0 && Number.isFinite(media.duration) && media.duration < settings.minDuration) return;
    if (Math.abs(rateOf(media) - want) < EPS && Math.abs(media.defaultPlaybackRate - want) < EPS) return;
    setRate(media, want);
  }

  // ---------------------------------------------------------- live streams

  /**
   * Live streams have nowhere to speed ahead to; above 1x they catch up with
   * the live edge and then stall and buffer. Signs of one: an endless
   * duration, YouTube's LIVE badge, a stream clock, or a duration that keeps
   * growing as new segments arrive.
   */
  function looksLive(media, st, sample) {
    if (S.isLiveDuration(media.duration)) {
      // Some players (abcnews.com's) give ordinary videos an endless duration
      // too, until they've downloaded them, and those can always be sought
      // back to 0:00. A live stream can't: its oldest part keeps dropping
      // away (a seek window that starts after 0), or it can't be sought at all.
      const ranges = media.seekable;
      if (ranges && ranges.length && ranges.start(0) >= 1) return `endless duration, seekable only from ${Math.round(ranges.start(0))}s`;
      if (ranges && !ranges.length && !media.paused && media.currentTime > 0) return 'endless duration, nothing to seek back to';
    }
    try {
      if (media.getStartDate && Number.isFinite(media.getStartDate().getTime())) return 'stream start date (HLS program date)';
    } catch (_) { /* not supported */ }
    const yt = media.closest('.html5-video-player');
    if (yt) {
      // Set by shadow-hook.js from the player's own "is this live" answer.
      if (yt.hasAttribute('data-playnice-live')) return 'YouTube player says live';
      if (yt.querySelector('.ytp-time-display.ytp-live')) return 'YouTube live time display';
      // The live badge (its look and class differ between the site, embeds and redesigns).
      for (const badge of yt.querySelectorAll('.ytp-live-badge, [class*="live-badge" i]')) {
        if (badge.getClientRects().length && getComputedStyle(badge).display !== 'none' && !badge.hasAttribute('disabled')) return 'YouTube live badge';
      }
    }
    // Players like Rumble's give a live stream an ordinary, growing length.
    // Signs of that, quickest first:
    // a "LIVE" label on the player itself (not on YouTube, whose player
    // answers for itself above, and whose overlays show other videos' badges)...
    if (sample && !yt && hasLiveLabel(media, st)) return 'LIVE label on the player';
    // ...playback near the end of a window that has slid on from 0...
    const d = media.duration;
    const ranges = media.seekable;
    if (Number.isFinite(d) && ranges && ranges.length && !media.paused) {
      const start = ranges.start(0);
      const end = ranges.end(ranges.length - 1);
      if (start > 1 && media.currentTime > start && end - media.currentTime < 45) return `sliding seek window (${Math.round(start)}–${Math.round(end)}s, at ${Math.round(media.currentTime)}s)`;
    }
    // ...or a length that keeps growing as new parts of the stream arrive.
    if (Number.isFinite(d) && d > 0) {
      const now = performance.now();
      const nearEnd = d - media.currentTime < 90; // live viewers watch near the newest part
      if (st.durLast != null && d >= st.durLast + 1 && nearEnd && now - st.loadAt > 2000) st.durGrowths++;
      if (st.durLast == null || d > st.durLast) st.durLast = d;
      if (st.durGrowths >= LIVE_GROWTHS) return `duration keeps growing (now ${Math.round(d)}s)`;
    }
    return false;
  }

  /** A visible "LIVE" label in the player around the video (checked at most every 3 s). */
  function hasLiveLabel(media, st) {
    const now = performance.now();
    if (now - (st.labelAt || -Infinity) < 3000) return false;
    st.labelAt = now;
    const el = labelOnPlayer(media, LIVE_TEXT);
    if (el) debug('live: found a LIVE label on the player', el);
    return !!el;
  }

  // Captions and subtitles drawn over the video: what's said, not the player's
  // labels (a caption line can be just "live" while the words appear).
  const CAPTIONS = '.ytp-caption-window-container, .caption-window, .shaka-text-container, ' +
    '[class*="caption" i], [class*="subtitle" i], [class*="text-track" i]';

  /** A visible element on or beside the video whose whole text matches `re` (the player's own labels), or null. */
  function labelOnPlayer(media, re) {
    const vr = overlay.boxOf(media);
    if (vr.width < MIN_OVERLAY_W || vr.height < MIN_OVERLAY_H) return false;
    const up = (n) => n.parentElement || (n.getRootNode && n.getRootNode().host) || null;
    let scope = null;
    for (let n = up(media), i = 0; n && i < 8; n = up(n), i++) {
      if (n === document.body || n === document.documentElement) break;
      const r = n.getBoundingClientRect();
      if (r.width > vr.width + 120 || r.height > vr.height + 160) break;
      scope = n;
    }
    if (!scope) return null;
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(), seen = 0; node && seen < 2000; node = walker.nextNode(), seen++) {
      if (!re.test(node.data)) continue;
      const el = node.parentElement;
      // A player's own box can carry a "captions on" class too; only a caption layer beside the video counts.
      const cap = el && el.closest(CAPTIONS);
      if (cap && !cap.contains(media)) continue;
      if (el && onVideo(el.getBoundingClientRect(), vr, 48) && isShown(el)) return el;
    }
    return null;
  }

  // ---------------------------------------------------------------- GIFs

  // "Play GIFs at normal speed": sites serve GIFs as short, silent, looping
  // videos (X, Reddit, Imgur). One is a GIF when it has no sound track at all
  // (not just muted: reels often start muted) and loops or lasts 30 s or less,
  // or when the player labels it "GIF". Those play at 1x.
  const GIF_TEXT = /^\s*gif\s*$/i;
  const GIF_MAX_S = 30;

  function checkGif(media, st) {
    if (st.gif || !(media instanceof HTMLVideoElement) || media.paused || st.live) return;
    const now = performance.now();
    if (now - (st.gifAt || -Infinity) < 1500) return;
    st.gifAt = now;
    let why = '';
    const d = media.duration;
    // Chrome counts the audio it decodes; a video without a sound track never has any.
    const silent = typeof media.webkitAudioDecodedByteCount === 'number' &&
      media.webkitAudioDecodedByteCount === 0 && media.webkitVideoDecodedByteCount > 0 && media.currentTime > 1;
    const loops = media.loop || st.wasLooping;
    if (silent && (loops || (Number.isFinite(d) && d <= GIF_MAX_S))) why = loops ? 'no sound track, looping' : `no sound track, ${Math.round(d)}s long`;
    else if (labelOnPlayer(media, GIF_TEXT)) why = 'a GIF label on the player';
    if (!why) return;
    st.gif = true;
    debug(`gif: treating this video as a GIF (${why})`, media);
    if (st.wasLooping) media.loop = true; // "Block looping videos" leaves GIFs looping
    if (settings.gifNormal) {
      st.userRate = null;
      st.fights = 0;
      apply(media);
    }
    overlay.refresh(media);
    pillWantChanged(media); // GIFs don't get the pill
  }

  /** A video stopped wanting the pill (a GIF, or "Hide on this video"): take it off, and look again for one that does. */
  function pillWantChanged(media) {
    overlay.drop(media);
    if (!hoverQueued) {
      hoverQueued = true;
      requestAnimationFrame(checkHover);
    }
  }

  /** Live streams play at 1x here: on in settings, and not turned off for this site. */
  function liveHere() {
    return settings.liveNormal && !S.siteListed(settings, 'liveOffSites', pageHost);
  }

  function checkLive(media, sample = false) {
    const st = stateOf(media);
    if (st.live || !liveHere()) return;
    const why = looksLive(media, st, sample);
    if (!why) return;
    debug(`live: treating this video as live (${why})`, media);
    st.live = true;
    liveLag(media); // start the live edge's clock now, not when the pill first shows
    st.liveByDuration = why.startsWith('endless duration');
    st.userRate = null;
    st.fights = 0;
    apply(media);
    overlay.refresh(media);
  }

  setInterval(() => {
    if (!ready || !active || !liveHere()) return;
    for (const m of liveMedia()) if (m.readyState > 0) checkLive(m, true);
  }, LIVE_CHECK_MS);
  setInterval(() => {
    if (!ready || !active || !settings.gifNormal) return;
    for (const m of liveMedia()) if (m.readyState >= 2) checkGif(m, stateOf(m));
  }, LIVE_CHECK_MS);

  // ---------------------------------------------------------------- events

  function onMediaEvent(e) {
    const media = e.currentTarget;
    const st = stateOf(media);
    // Paused, muted, sought, an ad: a pause playing faster drops back at once.
    if (st.pbBoosted && !pbCanBoost(media, st)) pbBoost(media, st, false);
    // Any change of speed (the viewer's, the site's): the pace counter counts in the video's time.
    if (e.type === 'ratechange' && st.pb && st.pb.node) st.pb.node.port.postMessage({ speed: media.playbackRate });
    switch (e.type) {
      case 'loadstart':
        // A new source: forget the previous video's manual choice.
        st.userRate = null;
        st.fights = 0;
        st.loadAt = performance.now();
        st.liveEdge = null; // a new stream: its live edge is found afresh
        st.lagMin = null;
        st.lagSettled = false;
        st.lagRunAt = 0;
        st.toggleFrom = null;
        st.userMuted = false;
        st.userUnmuted = false;
        st.posKey = undefined; // remembered-position key: undefined until known, null if not remembered
        st.posSavedT = null;
        st.posPastStart = false;
        st.posCleared = false;
        st.muteTimes = [];
        st.unmuteTimes = [];
        st.endedAt = 0;
        st.lastTime = null;
        st.userPaused = false;
        st.autoplayed = false;
        st.autoplayPaused = false;
        st.viewerPlayed = false;
        st.blockTimes = [];
        st.live = false;
        st.durLast = null;
        st.durGrowths = 0;
        st.gif = false;
        st.noPill = false; // "Hide on this video" was for the previous video
        st.wasLooping = false;
        st.cap = null;
        st.stalls = [];
        st.stallAt = 0;
        st.noEase = false;
        st.playingSince = 0;
        st.pauseAt = 0; // recap: when this video was paused (0: not paused, or not counting)
        st.adLabel = false; // stop auto-next: this source labeled an ad
        pbNewSource(media, st);
        // A new video the site started straight away (its play can arrive
        // before this loadstart): it needs the viewer's go-ahead too.
        if (!media.paused && !stopNext(media)) blockAutoplay(media, st);
        forceMute(media, st);
        apply(media);
        overlay.refresh(media);
        break;
      case 'play':
        st.playPauseAt = performance.now();
        overlay.refresh(media); // the pill's play/pause button
        if (siteReplaying(media, st)) break;
        if (stopNext(media)) break;
        if (blockAutoplay(media, st)) break;
        forceMute(media, st);
        checkLive(media);
        apply(media);
        tryUnmute(media);
        recapOnPlay(media, st);
        checkAdSound(media, st);
        break;
      case 'ended':
        st.endedAt = performance.now();
        noteEnded(media);
        savePosition(media, st, true);
        break;
      case 'pause':
        st.playPauseAt = performance.now();
        overlay.refresh(media); // the pill's play/pause button
        savePosition(media, st, true);
        notePause(media, st);
        // Paused by the viewer: autoplay leaves this video alone from now on.
        if (!bgPaused.has(media) && viewerJustActedOn(media)) st.userPaused = true;
        break;
      case 'seeking':
        st.seekAt = performance.now();
        // Moved while paused: the viewer picked where to carry on, so no recap.
        if (st.pauseAt && media.paused && Math.abs(media.currentTime - st.pauseT) > RECAP_MOVED_S) {
          st.pauseAt = 0;
          debug('recap: moved while paused; no recap');
        }
        siteReplaying(media, st);
        break;
      case 'timeupdate':
        if (isLive(media)) liveLag(media); // keep the live edge's clock (and the player's own delay) set while it plays
        if (noReplayHere && media.loop && !st.gif) {
          st.wasLooping = true; // the site meant it to loop (a sign of a GIF; see checkGif)
          media.loop = false; // the browser's own loop: switch it off
          debug('no replay: turned off loop', media);
        }
        if (!media.seeking) st.lastTime = media.currentTime;
        savePosition(media, st, false);
        checkAdSound(media, st);
        break;
      case 'loadedmetadata':
      case 'durationchange':
        if (st.live && st.liveByDuration && Number.isFinite(media.duration) && !S.isLiveDuration(media.duration)) {
          // Taken for live only by its endless duration, and now it has a
          // real one (players that start with no length, abcnews.com's).
          debug(`live: not live after all (the duration is now ${Math.round(media.duration)}s)`, media);
          st.live = false;
          st.liveByDuration = false;
          st.userRate = null;
          st.fights = 0;
        }
        checkLive(media, true);
        apply(media);
        tryResume(media, st);
        break;
      case 'volumechange':
        if (adVolumeChanged(media, st)) break;
        if (muteHere && !media.muted && !st.userUnmuted) {
          // Sound came on. After a click or key press that came after our
          // own mute, it's the viewer using the player's sound button.
          if (lastInputAt > (st.mutedAt || -Infinity) && viewerJustActedOn(media)) {
            st.userUnmuted = true;
            debug('force mute: viewer unmuted the video; leaving its sound on');
          } else {
            forceMute(media, st);
          }
          break;
        }
        if (!unmuteHere || !media.muted) break;
        // Muted right after a click or key press: the viewer used the player's
        // mute button, so leave this video muted.
        if (viewerJustActedOn(media)) {
          st.userMuted = true;
          debug('unmute: viewer muted the video; leaving it muted');
        } else {
          debug('unmute: the site muted the video again');
          tryUnmute(media);
        }
        break;
      case 'waiting':
        noteWaiting(media, st);
        break;
      case 'playing':
        notePlaying(media, st);
        checkAdSound(media, st);
        // A short video: look for an ad label now and once the player's had a moment to show it.
        if (noNextHere && media.duration <= MIN_CONTENT_S) {
          noteAdLabel(media);
          setTimeout(() => noteAdLabel(media), 1500);
        }
        break;
      case 'ratechange':
        onRateChange(media, st);
        overlay.refresh(media);
        break;
    }
  }

  function onRateChange(media, st) {
    const rate = media.playbackRate;
    if (st.expected != null && Math.abs(rate - st.expected) < EPS) {
      st.expected = null; // the echo of our own change
      return;
    }
    st.expected = null;
    if (st.pbBoosted) st.pbBoosted = false; // changed mid-pause by the viewer or the site: that's the speed now
    st.pbPace = null;
    st.pbWantPace = undefined;
    if (st.pb) st.pb.token++;
    // Live, held at 1x: players nudge the speed a little to catch up with the
    // live edge (Twitch's 1.03x after a skip back). That's never the viewer's
    // choice, nor a fight to give up on: back to 1x every time.
    if (ready && liveHeld(media) && Math.abs(rate - 1) <= LIVE_NUDGE && Math.abs(rate - 1) >= EPS) {
      st.userRate = null;
      return setRate(media, 1);
    }
    const want = targetFor(st);
    if (!ready || want == null || st.userRate != null) return;
    if (Math.abs(rate - want) < EPS) return;

    const sinceLoad = performance.now() - st.loadAt;
    // Players reset the speed around a seek (Facebook goes to 1x when you
    // click its progress bar) and around play and pause (Udemy goes back to
    // its own speed ~10ms after it starts playing): those are the site's.
    const playerMoved = (at) => Math.max(st.seekAt || -Infinity, st.playPauseAt || -Infinity) >= at - SEEK_RESET_MS;
    const userDriven =
      settings.respectManual &&
      sinceLoad > SITE_RESET_GRACE_MS &&
      navigator.userActivation &&
      navigator.userActivation.isActive;

    if (userDriven) {
      // Right after a click: the viewer's choice, unless it comes with a seek
      // or a play or pause (the click was on those, not on a speed).
      const at = performance.now();
      if (playerMoved(at)) return siteReset(media, st, want, true);
      clearTimeout(st.rateTimer);
      st.rateTimer = setTimeout(() => {
        if (Math.abs(media.playbackRate - rate) > EPS) return; // changed again since
        if (playerMoved(at)) siteReset(media, st, targetFor(st), true);
        else st.userRate = rate; // the viewer chose this speed in the site's own player
      }, SEEK_RESET_MS);
      return;
    }
    // Resets with every play or seek don't count towards giving up either.
    siteReset(media, st, want, playerMoved(performance.now()));
  }

  /** The site reset the speed on its own (YouTube between videos, Facebook on a seek, Udemy on play): put it back. */
  function siteReset(media, st, want, bySeek = false) {
    if (want == null) return;
    // Resets around seeks, plays and pauses don't count towards giving up.
    if (bySeek || st.fights++ < MAX_FIGHTS) setRate(media, want);
  }

  // ------------------------------------------------- easing off for buffering

  // "Slow down when a video keeps buffering": a video above 1x that stalls
  // twice within a minute (not just after loading or a seek) drops a step,
  // for this video only; after two minutes without a stall it steps back up.
  const STALL_MIN_MS = 400; // shorter hiccups don't count
  const STALL_WINDOW_MS = 60000;
  const STALLS_TO_EASE = 2;
  const EASE_BACK_MS = 120000;

  function noteWaiting(media, st) {
    if (!settings.easeOnBuffer || !(media instanceof HTMLVideoElement) || media.paused || media.seeking || st.live) return;
    const now = performance.now();
    // Not while it's getting going: after loading, starting or a seek.
    if (!st.playingSince || now - st.playingSince < 3000 || now - (st.seekAt || -Infinity) < 2000) return;
    if (rateOf(media) <= 1 + EPS) return;
    st.stallAt = now;
  }

  function notePlaying(media, st) {
    if (!st.playingSince) st.playingSince = performance.now(); // first start of this video
    if (!st.stallAt) return;
    const now = performance.now();
    const length = now - st.stallAt;
    st.stallAt = 0;
    if (length < STALL_MIN_MS) return;
    st.stalls = (st.stalls || []).filter((t) => now - t < STALL_WINDOW_MS);
    st.stalls.push(now);
    st.lastStallAt = now;
    debug(`buffering: stalled ${Math.round(length)}ms at ${S.formatSpeed(media.playbackRate)} (${st.stalls.length} in the last minute)`, media);
    if (st.stalls.length < STALLS_TO_EASE || st.userRate != null || st.noEase) return;
    const from = rateOf(media);
    const to = Math.max(1, S.stepSpeed(from, -1, settings.step));
    if (to >= from - EPS) return;
    st.cap = to;
    st.stalls = [];
    debug(`buffering: easing off to ${S.formatSpeed(to)}`, media);
    apply(media);
    overlay.notify(media, tr('eased_to', S.formatSpeed(to)), tr('undo'), () => {
      st.cap = null;
      st.noEase = true; // the viewer said no: leave this video at their speed
      apply(media);
    });
  }

  // Step back up once it's been playing smoothly for a while.
  setInterval(() => {
    if (!ready || !settings.easeOnBuffer) return;
    const now = performance.now();
    for (const m of liveMedia()) {
      const st = tracked.get(m);
      if (!st || st.cap == null || m.paused || now - (st.lastStallAt || 0) < EASE_BACK_MS) continue;
      const next = S.stepSpeed(st.cap, 1, settings.step, settings.maxSpeed);
      st.cap = target == null || next >= target - EPS ? null : next;
      st.lastStallAt = now; // wait again before the next step
      debug(`buffering: smooth for a while; back up to ${S.formatSpeed(targetFor(st) || next)}`, m);
      apply(m);
    }
  }, 5000);

  // ------------------------------------------------------------ discovery

  // Closed shadow roots too: extensions may read them through chrome.dom.
  const shadowOf = (el) => {
    try {
      return chrome.dom && chrome.dom.openOrClosedShadowRoot
        ? chrome.dom.openOrClosedShadowRoot(el)
        : el.shadowRoot;
    } catch (_) {
      return el.shadowRoot;
    }
  };

  function allMedia(rootNode = document) {
    const found = [];
    const walk = (node) => {
      if (!node || !node.querySelectorAll) return;
      for (const el of node.querySelectorAll(selector())) found.push(el);
      for (const el of node.querySelectorAll('*')) {
        if (el === overlay.host) continue;
        const sr = shadowOf(el);
        if (sr) {
          observe(sr);
          walk(sr);
        }
      }
    };
    walk(rootNode);
    return found;
  }

  function scan(rootNode) {
    for (const media of allMedia(rootNode)) {
      stateOf(media);
      apply(media);
    }
  }

  let pending = [];
  let flushQueued = false;
  function queue(node) {
    pending.push(node);
    if (flushQueued) return;
    flushQueued = true;
    queueMicrotask(() => {
      flushQueued = false;
      const nodes = pending;
      pending = [];
      for (const node of nodes) {
        if (!node.isConnected || node === overlay.host) continue;
        if (isWanted(node)) {
          stateOf(node);
          apply(node);
        }
        const sr = shadowOf(node);
        if (sr) {
          observe(sr);
          scan(sr);
        }
        if (node.firstElementChild) scan(node);
      }
    });
  }

  const mutationObserver = new MutationObserver((records) => {
    for (const r of records) {
      for (const node of r.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) queue(node);
      }
    }
  });

  function observe(rootNode) {
    if (observedRoots.has(rootNode)) return;
    observedRoots.add(rootNode);
    mutationObserver.observe(rootNode, { childList: true, subtree: true });
  }

  // Media events don't bubble, but they do pass through document in the
  // capture phase — a cheap net for anything the observer missed.
  for (const type of ['loadstart', 'play']) {
    document.addEventListener(
      type,
      (e) => {
        const el = e.target;
        if (isWanted(el) && !tracked.has(el)) {
          const st = stateOf(el);
          apply(el);
          if (e.type === 'play' && ready) blockAutoplay(el, st); // its own listener missed this play
        }
      },
      true
    );
  }

  // shadow-hook.js (page world) fires this whenever a shadow root is attached.
  // The event is composed, so composedPath()[0] is the host even across
  // enclosing shadow boundaries.
  document.addEventListener(
    'playnice:shadow',
    (e) => {
      const hostEl = e.composedPath()[0];
      const sr = hostEl instanceof Element && shadowOf(hostEl);
      if (sr) {
        observe(sr);
        scan(sr);
      }
    },
    true
  );

  // ---------------------------------------------------------- speed changes

  /** The media a shortcut acts on: the hovered video, else playing media, else the biggest one. */
  function activeMedia() {
    if (overlay.hovered && overlay.hovered.isConnected) return [overlay.hovered];
    const media = liveMedia();
    const playing = media.filter((m) => !m.paused && !m.ended);
    if (playing.length) return playing;
    let best = null;
    let bestArea = 0;
    for (const m of media) {
      const r = m.getBoundingClientRect();
      const area = Math.max(0, r.width) * Math.max(0, r.height);
      if (area > bestArea) {
        best = m;
        bestArea = area;
      }
    }
    return best ? [best] : [];
  }

  let saveTimer = 0;
  function saveSiteSpeed(rate) {
    const key = S.ruleKeyFor(settings.siteRules, pageHost);
    if (!key) return;
    settings.siteRules = { ...settings.siteRules, [key]: rate };
    // Several quick clicks become one write (storage.sync allows ~120 a minute).
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        await Store.update((stored) => {
          stored.siteRules = { ...stored.siteRules, [key]: rate };
          return stored;
        });
      } catch (_) { /* extension was reloaded; nothing to save into */ }
      saveTimer = 0;
    }, 400);
  }

  /**
   * Change the speed. "up", "down" and exact numbers become this site's speed
   * (saved, and applied to every video on the page); "normal" (1x) is a
   * one-off for the current video; "default" puts it back on the site speed.
   * On a live stream held at 1x every change is a one-off for that stream.
   */
  function adjust(action, only) {
    const list = only ? [only] : activeMedia();
    if (!list.length) return null;
    const base = rateOf(list[0]);
    const live = liveHeld(list[0]);
    let rate;
    if (action === 'up') rate = S.stepSpeed(base, 1, settings.step, settings.maxSpeed);
    else if (action === 'down') rate = S.stepSpeed(base, -1, settings.step, settings.maxSpeed);
    else if (action === 'normal') rate = 1;
    else if (action === 'default') rate = targetFor(stateOf(list[0])) ?? siteSpeed;
    else if (typeof action === 'number') rate = S.clampSpeed(action, undefined, settings.maxSpeed);
    else return null;

    const persist = !live && action !== 'normal' && action !== 'default' && active && pageHost;
    if (persist) {
      target = siteSpeed = rate;
      for (const m of liveMedia()) {
        if (liveHeld(m)) continue; // live streams stay at 1x
        const st = stateOf(m);
        st.userRate = null;
        st.fights = 0;
        setRate(m, rate);
      }
      saveSiteSpeed(rate);
    } else {
      for (const m of list) {
        setRate(m, rate);
        stateOf(m).userRate = action === 'default' ? null : rate;
      }
    }
    overlay.flash(list[0]);
    return rate;
  }

  /** The pill's play/pause button ("Play and pause" in the middle of the pill). */
  function togglePlay(media) {
    const st = stateOf(media);
    if (media.paused || media.ended) {
      debug('pill: play', media);
      st.viewerPlayed = true; // the viewer's own play: Block autoplay leaves it be
      st.userPaused = false;
      media.play().catch((err) => debug('pill: play failed', err));
    } else {
      debug('pill: pause', media);
      st.userPaused = true;
      media.pause();
    }
  }

  /**
   * Double-click on the pill's speed: drop this video to 1x, and back again.
   * "Back" is the speed it had before (else the site's speed). A one-off for
   * this video; the site's saved speed doesn't change.
   */
  function toggleNormal(media) {
    const st = stateOf(media);
    const rate = rateOf(media);
    let next;
    if (Math.abs(rate - 1) > EPS) {
      st.toggleFrom = rate;
      next = 1;
    } else {
      next = st.toggleFrom || targetFor(st) || siteSpeed;
      st.toggleFrom = null;
      if (Math.abs(next - 1) < EPS) next = siteSpeed;
    }
    setRate(media, next);
    const want = targetFor(st);
    st.userRate = want != null && Math.abs(next - want) < EPS ? null : next;
    overlay.flash(media);
    return next;
  }

  // ---------------------------------------------------------------- sound

  // Sites like x.com start every feed video muted. With "Force unmute" on
  // for the site, a muted video gets its sound when it starts playing.
  // Chrome only lets a page play sound once the viewer has clicked or typed
  // on it (or the site is one they often watch with sound); otherwise it
  // pauses the video, so Play Nice puts it back to muted-and-playing and
  // waits for that first click or key press.
  // Against a site that keeps re-muting: at most this many unmutes per video in any 10 s.
  const MAX_UNMUTES = 6;
  const UNMUTE_WINDOW_MS = 10000;
  const USER_MUTE_MS = 1000;
  let soundBlocked = false;
  // Chrome also allows sound before any click on sites the viewer often
  // watches with sound (its "media engagement" score), but says so nowhere a
  // page can ask. So try once per page; if Chrome pauses the video instead,
  // it's put back to muted-and-playing and waits for the first click.
  let soundTried = false;
  let lastInputAt = -Infinity;
  let lastInput = null; // { key } or { x, y } of the viewer's latest click or key press

  /** The viewer clicked on or beside this video (its mute button), or pressed a key, just now. */
  function viewerJustActedOn(media, within = USER_MUTE_MS) {
    if (!lastInput || performance.now() - lastInputAt > within) return false;
    if (lastInput.key) return true;
    const p = { left: lastInput.x, right: lastInput.x, top: lastInput.y, bottom: lastInput.y, width: 1, height: 1 };
    return onVideo(p, overlay.boxOf(media), 48);
  }

  function tryUnmute(media) {
    if (!ready || !active || !unmuteHere || !(media instanceof HTMLVideoElement)) return;
    if (!media.muted || media.paused || media.ended) return;
    const st = stateOf(media);
    if (st.adSaved && !st.adViewer) return; // an ad Play Nice muted: "Ad sound" has it
    if (st.userMuted) return debug('unmute: viewer muted this video');
    const now = performance.now();
    st.unmuteTimes = (st.unmuteTimes || []).filter((t) => now - t < UNMUTE_WINDOW_MS);
    if (st.unmuteTimes.length >= MAX_UNMUTES) return debug('unmute: site keeps re-muting; giving up for now');
    // Chrome only allows sound once the viewer has clicked or pressed a key on
    // the page; trying sooner gets the video paused and a warning logged.
    const activated = !navigator.userActivation || navigator.userActivation.hasBeenActive;
    if (!activated) {
      soundBlocked = true; // the first click or key press tries again
      if (soundTried) return debug('unmute: waiting for a click (Chrome autoplay rules)');
      soundTried = true;
      return trySoundEarly(media, st);
    }
    st.unmuteTimes.push(now);

    // Prefer the player's own sound button, so the site knows it has sound:
    // its icon stops saying "muted", and x.com and Instagram keep the next
    // videos unmuted too.
    // ...but only once in a while, in case its label hasn't caught up yet.
    const button = now - (st.buttonAt || -Infinity) > BUTTON_CLICK_GAP_MS ? playerUnmuteButton(media) : null;
    if (button) st.buttonAt = now;
    debug('unmute:', button ? `clicking the player’s own control (${describe(button)})` : 'setting muted = false', media);
    try {
      if (button) button.click();
      if (media.muted) media.muted = false;
    } catch (_) {
      return;
    }
    const check = () => {
      if (!media.paused || media.muted) return;
      // Chrome paused it rather than play sound: keep it playing, muted.
      debug('unmute: Chrome blocked sound until the first click');
      soundBlocked = true;
      media.muted = true;
      media.play().catch(() => {});
    };
    check();
    setTimeout(check, 60);
  }

  /**
   * Before any click: sound on, straight on the video (not with the site's
   * button, whose own handler shadow-hook.js would hold back). If Chrome
   * allows it, the video keeps playing, and the site's button is pressed
   * after all so its icon says the sound is on; if not, Chrome pauses it:
   * back to muted and playing, and the first click tries again.
   */
  function trySoundEarly(media, st) {
    debug('unmute: no click yet; trying sound in case Chrome allows it here', media);
    try {
      media.muted = false;
    } catch (_) {
      return;
    }
    setTimeout(() => {
      if (media.paused && !media.muted) {
        debug('unmute: Chrome wants a click first; muted again until then');
        media.muted = true;
        media.play().catch(() => {});
        return;
      }
      if (media.muted) return; // the site muted it again (and shadow-hook.js let it, or wasn't there)
      soundBlocked = false;
      const button = playerUnmuteButton(media);
      if (!button) return;
      st.buttonAt = performance.now();
      debug(`unmute: Chrome allowed sound; pressing the player’s own control so its icon agrees (${describe(button)})`, media);
      try {
        button.click();
      } catch (_) { /* leave it */ }
    }, 120);
  }

  // "Force mute": every video on the site starts muted, and stays muted
  // when the site turns its sound on, unless the viewer unmutes it.
  let muteHere = false;
  const MAX_MUTES = 20; // against a site that keeps turning the sound back on

  function forceMute(media, st) {
    if (!ready || !muteHere || !(media instanceof HTMLVideoElement) || st.userUnmuted) return;
    const now = performance.now();
    // Sound that comes on after this, without a fresh click or key press, is the site's doing.
    st.mutedAt = now;
    if (media.muted) return;
    st.muteTimes = (st.muteTimes || []).filter((t) => now - t < UNMUTE_WINDOW_MS);
    if (st.muteTimes.length >= MAX_MUTES) return debug('force mute: site keeps unmuting; giving up for now');
    st.muteTimes.push(now);
    debug('force mute: muting', media);
    media.muted = true;
  }

  // ------------------------------------------------------- YouTube ad sound

  // "Ad sound": while an ad plays in a YouTube player (the player has
  // ad-showing), its sound is turned down to a share of the normal volume, or
  // off, and put back when the video returns. Only the <video> element's own
  // volume is changed: YouTube's slider and the volume it saves never see it,
  // so an ad's level can't stick. YouTube sets the element's volume again each
  // time an ad or the video loads, so it's turned down again each time. Turned
  // up or down by the viewer during an ad (a click or key just before): left
  // as they set it, and not put back afterwards.
  const AD_FIGHTS = 20; // per ad: YouTube re-applying its volume, not an endless tug of war
  let adSoundHere = 'site';

  function inYouTubeAd(media) {
    return media instanceof HTMLVideoElement && !!media.closest('.html5-video-player.ad-showing');
  }

  /** The volume an ad plays at: the normal volume turned down, or muted. */
  function adLevel(saved) {
    const share = S.AD_VOLUME[adSoundHere];
    return share === 0 ? { volume: saved.volume, muted: true } : { volume: saved.volume * share, muted: saved.muted };
  }

  const sameSound = (media, want) => media.muted === want.muted && Math.abs(media.volume - want.volume) < 0.01;

  function checkAdSound(media, st) {
    if (!ready) return;
    if (inYouTubeAd(media) && adSoundHere !== 'site') {
      if (st.adViewer) return;
      if (!st.adSaved) {
        st.adSaved = { volume: media.volume, muted: media.muted };
        st.adFights = 0;
      }
      const want = adLevel(st.adSaved);
      st.adWant = want; // what's put back from, whatever the setting is by then
      if (sameSound(media, want) || st.adFights >= AD_FIGHTS) return;
      st.adFights++;
      debug(`ad sound: ad playing; ${want.muted ? 'muting it' : `turning it down to ${Math.round(want.volume * 100)}%`}`, media);
      media.volume = want.volume;
      media.muted = want.muted;
      return;
    }
    if (!st.adSaved) return;
    // The ad's over (or the setting's off): put the sound back, unless the
    // viewer set it during the ad or YouTube already has.
    const saved = st.adSaved;
    const viewer = st.adViewer;
    const ours = st.adWant;
    st.adSaved = null;
    st.adViewer = false;
    st.adWant = null;
    if (viewer || !ours || !sameSound(media, ours)) return;
    debug('ad sound: ad over; sound back as it was', media);
    media.volume = saved.volume;
    media.muted = saved.muted;
  }

  /** A volume change during an ad Play Nice turned down: the viewer's, or YouTube setting it again. */
  function adVolumeChanged(media, st) {
    if (!st.adSaved || st.adViewer || !inYouTubeAd(media)) return false;
    if (st.adWant && sameSound(media, st.adWant)) return true; // our own change
    if (viewerJustActedOn(media)) {
      st.adViewer = true;
      debug('ad sound: viewer changed the volume during the ad; leaving it', media);
      return true;
    }
    checkAdSound(media, st);
    return true;
  }

  const BUTTON_CLICK_GAP_MS = 2000; // don't toggle a site's button twice while its label catches up

  /** Whether rect `r` lies on, or within `pad` px of, box `vr`. */
  function onVideo(r, vr, pad) {
    return r.width > 0 && r.height > 0 &&
      r.right >= vr.left - pad && r.left <= vr.right + pad && r.bottom >= vr.top - pad && r.top <= vr.bottom + pad;
  }

  /** Everything a control says about itself: its labels and those of its icon. */
  function describe(el) {
    const parts = [el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('data-testid')];
    for (const child of el.querySelectorAll('[aria-label], title')) {
      parts.push(child.tagName.toLowerCase() === 'title' ? child.textContent : child.getAttribute('aria-label'));
    }
    return parts.filter(Boolean).join(' | ');
  }

  /**
   * The site player's own unmute control for this video, if it has one we
   * can recognise: a button in the player (an ancestor about the video's
   * size) whose label says the sound is off.
   */
  function playerUnmuteButton(media) {
    return playerControl(media, (label) => UNMUTE_LABEL.test(label), 'unmute');
  }

  /**
   * A control of the site's own player sitting on or beside the video (in
   * the post or player around it) whose label `matches`.
   */
  /** The post or player around the video (stopping before the page's main column). */
  function playerScope(media) {
    const vr = overlay.boxOf(media);
    const up = (n) => n.parentElement || (n.getRootNode && n.getRootNode().host) || null;
    let scope = null;
    const area = Math.max(1, vr.width * vr.height);
    for (let n = up(media), i = 0; n && i < 12; n = up(n), i++) {
      if (n === document.body || n === document.documentElement) break;
      const r = n.getBoundingClientRect();
      if (r.width * r.height > area * 4 || r.width > vr.width * 2 + 200) break;
      scope = n;
    }
    return scope;
  }

  /** A control of the player around `media`, on or beside the video, whose label (and, with `withText`, its text) `matches`. */
  function playerControl(media, matches, what, withText = false) {
    const vr = overlay.boxOf(media);
    const scope = playerScope(media);
    if (!scope) return null;
    const controls = [...scope.querySelectorAll('button, [role="button"]')].filter((el) => onVideo(el.getBoundingClientRect(), vr, 48));
    for (const el of controls) {
      const text = withText ? (el.textContent || '').trim().slice(0, 40) : '';
      if (matches([describe(el), text].filter(Boolean).join(' | '))) return el;
    }
    if (DEBUG) debug(`${what}: no ${what} control recognised; controls near the video:`, controls.map(describe));
    return null;
  }

  function unmutePlaying() {
    for (const m of liveMedia()) tryUnmute(m);
  }

  // shadow-hook.js kept the sound on when the site tried to mute this video
  // again; the site's own icon still says "muted". Press its unmute button
  // (when it says so), so the site's player knows it has sound too.
  document.addEventListener(
    'playnice:remute',
    (e) => {
      const media = e.composedPath()[0];
      if (!ready || !active || !unmuteHere || !(media instanceof HTMLVideoElement) || media.muted) return;
      const st = stateOf(media);
      const now = performance.now();
      if (now - (st.buttonAt || -Infinity) <= BUTTON_CLICK_GAP_MS) return;
      st.unmuteTimes = (st.unmuteTimes || []).filter((t) => now - t < UNMUTE_WINDOW_MS);
      if (st.unmuteTimes.length >= MAX_UNMUTES) return; // a site that keeps at it: leave its icon be
      const button = playerUnmuteButton(media);
      if (!button) return;
      st.buttonAt = now;
      st.unmuteTimes.push(now);
      debug(`unmute: the site muted this video again; pressing its own control so its icon agrees (${describe(button)})`, media);
      try {
        button.click();
      } catch (_) { /* leave it */ }
    },
    true
  );

  // Clicks on the pill belong to the pill alone. Its element sits in the
  // site's player, and some sites act on clicks on the way down, before the
  // pill can stop them (Instagram opens the video full screen). So catch
  // them first, at the window, before any of the page's own listeners (this
  // runs at document start), and hand the pill its own copy, dispatched
  // inside its closed shadow root where the page never sees it.
  const PILL_EVENTS = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'auxclick', 'dblclick', 'contextmenu', 'touchstart', 'touchend'];
  for (const type of PILL_EVENTS) {
    window.addEventListener(
      type,
      (e) => {
        if (!e.isTrusted) return;
        const el = overlay.targetOf(e);
        if (!el) return;
        e.stopImmediatePropagation();
        if (type === 'pointerdown') noteInput(e); // still counts as the viewer clicking (for sound)
        if (type === 'mousedown') e.preventDefault(); // don't take focus from the player
        // Nor follow a link the player sits in (Instagram's feed: each video
        // is inside a link to its reel), in this tab or, middle-clicked, a new one.
        if (type === 'click' || type === 'auxclick') e.preventDefault();
        if (type.startsWith('touch')) return; // the pointer and mouse events that follow do the work
        const init = {
          bubbles: true, cancelable: true, composed: false, view: window, detail: e.detail,
          screenX: e.screenX, screenY: e.screenY, clientX: e.clientX, clientY: e.clientY,
          ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey, button: e.button, buttons: e.buttons,
        };
        const copy = e instanceof PointerEvent
          ? new PointerEvent(type, { ...init, pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary, width: e.width, height: e.height, pressure: e.pressure })
          : new MouseEvent(type, init);
        el.dispatchEvent(copy);
        if (copy.defaultPrevented) e.preventDefault(); // e.g. no browser menu on right-click
      },
      true
    );
  }

  /** A click or key press by the viewer (for Force unmute's first-click rule). */
  function noteInput(e) {
    lastInputAt = performance.now();
    lastInput = e.type === 'keydown' ? { key: e.key } : { x: e.clientX, y: e.clientY };
    if (!soundBlocked) return;
    soundBlocked = false;
    setTimeout(unmutePlaying, 0); // after the page has handled the click
  }

  // The first click or key press lets the page play sound.
  for (const type of ['pointerdown', 'keydown']) {
    window.addEventListener(
      type,
      noteInput,
      true
    );
  }

  // -------------------------------------------------------------- replays

  // With "Block looping videos" (stop replays) on, a video that reaches the end stays there. The
  // browser's loop is switched off, and if the site itself starts the video
  // over (back to the start just after the end, or play() right after it
  // ended) without the viewer clicking on it or pressing a key, it's paused
  // on its last frame. Pressing play or replay yourself still works.
  const REPLAY_WINDOW_MS = 1500;

  function siteReplaying(media, st) {
    if (!noReplayHere || !(media instanceof HTMLVideoElement) || st.ownSeek || viewerJustActedOn(media)) return false;
    if (st.gif) return false; // GIFs are meant to loop
    const d = media.duration;
    if (!Number.isFinite(d) || d <= 0) return false; // live streams don't end
    const justEnded = st.endedAt && performance.now() - st.endedAt < REPLAY_WINDOW_MS;
    const wasAtEnd = st.lastTime != null && st.lastTime > d - 1;
    if (!(justEnded || wasAtEnd) || media.currentTime > Math.min(1, d / 2)) return false;
    debug('no replay: the site started the video over; stopping it at the end', media);
    st.lastTime = d;
    try {
      media.loop = false;
      media.pause();
    } catch (_) { /* leave it */ }
    // Then, once the site's own seek and play() have run, go to the last
    // frame ("ended", so pressing play starts it over).
    setTimeout(() => {
      if (!media.paused || viewerJustActedOn(media)) return;
      const ranges = media.seekable;
      const end = ranges && ranges.length ? ranges.end(ranges.length - 1) : media.duration;
      try {
        st.ownSeek = true; // not the site starting it over
        media.currentTime = end;
        // Some files wrap a seek to the very end back to 0; stop just short of it instead.
        if (media.currentTime < end - 0.5) media.currentTime = Math.max(0, end - 0.05);
      } catch (_) { /* leave it at the start */ }
      setTimeout(() => (st.ownSeek = false), 300);
    }, 50);
    return true;
  }

  // -------------------------------------------------------------- autoplay

  // With "Force autoplay" on, the video that's mostly on screen plays
  // (pressing the site's own Play control when there is one, so its player
  // knows), and one Play Nice started pauses again once scrolled away.
  // Videos the viewer paused stay paused; nothing plays in a background tab.
  const AUTOPLAY_SHOWN = 0.6; // play once this much of the video is on screen
  const AUTOPLAY_GONE = 0.2; // pause ours once less than this is left
  const AUTOPLAY_CHECK_MS = 500;
  // --------------------------------------------- remember where you left off

  // With "Remember where you left off" on, each video of 2 minutes or more
  // saves its position (every 10 s while it plays, and when it pauses or the
  // page goes away) in storage.local, and picks up there when it's opened
  // again within 24 hours. Finished videos (95%, or the last 30 s) are
  // forgotten; background.js clears out expired ones.
  const POSITION_SAVE_MS = 10000;
  const RESUME_LATE_S = 5; // the video's already past this: the site resumed it itself
  const incognito = !!(chrome.extension && chrome.extension.inIncognitoContext);
  let resumeHere = false;

  const storeLocal = (op, arg) => {
    try {
      return chrome.storage.local[op](arg).catch(() => {});
    } catch (_) {
      return Promise.resolve(); // extension reloaded: this page's script is orphaned
    }
  };

  function positionKeyOf(media, st) {
    if (!(media instanceof HTMLVideoElement) || st.live) return null;
    return S.positionKey(location.href, media.duration);
  }

  async function tryResume(media, st) {
    if (!resumeHere || st.posKey !== undefined) return;
    const key = positionKeyOf(media, st);
    if (!key) return; // not known yet, or too short: check again when the length changes
    st.posKey = key;
    if (S.linkHasTime(location.href)) return debug('resume: the link has a start time of its own');
    const got = await storeLocal('get', key);
    const entry = got && got[key];
    const saved = S.resumePoint(entry, Date.now(), media.duration);
    if (saved == null || st.posKey !== key) return;
    if (media.currentTime > RESUME_LATE_S) return debug('resume: the site already picked a start time');
    // With "Recap on resume" on, picking up after time away starts a little earlier too.
    const back = recapHere && !skipBlocked ? S.recapSeconds(Date.now() - entry.at, S.recapRule(settings), media.duration, settings.recapShare) : 0;
    const at = Math.max(0, saved - back);
    resumeTo(media, st, key, at, saved - at);
    // Some players set their own start time once they're ready: insist once.
    setTimeout(() => {
      if (st.posKey === key && media.currentTime < RESUME_LATE_S && !viewerJustActedOn(media, 3000)) {
        debug('resume: the player went back to the start; resuming again');
        media.currentTime = at;
      }
    }, 1500);
  }

  function resumeTo(media, st, key, at, recapped = 0) {
    debug(`resume: picking up at ${S.formatTime(at)}${recapped ? ` (recap: ${Math.round(recapped)} s back)` : ''}`, media);
    st.posSavedT = at;
    st.posPastStart = true;
    media.currentTime = at;
    const note = recapped >= 1 ? tr('resumed_at_recap', [S.formatTime(at), Math.round(recapped)]) : tr('resumed_at', S.formatTime(at));
    overlay.notify(media, note, tr('start_over'), () => {
      media.currentTime = 0;
      st.posPastStart = false;
      st.posSavedT = null;
      storeLocal('remove', key);
      debug('resume: starting over');
    });
  }

  function savePosition(media, st, now) {
    const key = st.posKey;
    if (!resumeHere || !key || media.seeking) return;
    const wall = Date.now();
    if (!now && wall - (st.posSavedAt || 0) < POSITION_SAVE_MS) return;
    st.posSavedAt = wall;
    const t = media.currentTime;
    const d = media.duration;
    if (t >= S.MIN_RESUME_TIME) st.posPastStart = true;
    // Finished, or taken back to the start: forget it.
    if (S.nearEnd(t, d) || (t < S.MIN_RESUME_TIME && st.posPastStart)) {
      if (!st.posCleared) {
        st.posCleared = true;
        st.posSavedT = null;
        storeLocal('remove', key);
        debug('resume: forgot this video (finished or back at the start)');
      }
      return;
    }
    if (t < S.MIN_RESUME_TIME || (st.posSavedT != null && Math.abs(t - st.posSavedT) < 1)) return;
    st.posSavedT = t;
    st.posCleared = false;
    storeLocal('set', { [key]: { t: Math.round(t), at: wall } });
  }

  // Closing or reloading the page, or switching tabs: save every video's place now.
  const saveAll = () => {
    if (!resumeHere) return;
    for (const m of liveMedia()) savePosition(m, stateOf(m), true);
  };
  window.addEventListener('pagehide', saveAll, true);
  document.addEventListener('visibilitychange', () => document.hidden && saveAll(), true);

  // ---------------------------------------------------- recap on resume

  // With "Recap on resume" on, a video that's been paused a while plays again
  // from a little earlier, further back the longer the pause (S.recapSeconds),
  // with an Undo on the pill. Not for ads, live streams without that much
  // still buffered behind where they're paused, a different video
  // than the one paused, or when the viewer moved the playhead while paused.
  const RECAP_MOVED_S = 1.5;

  const srcOf = (media) => media.currentSrc || media.src || '';

  function notePause(media, st) {
    st.pauseAt = 0;
    if (isLive(media)) liveLag(media); // set the live edge's clock before the pause
    if (!recapHere || media.ended || isAdVideo(media)) return;
    st.pauseAt = Date.now(); // wall clock, so time asleep counts too
    st.pauseT = media.currentTime;
    st.pauseSrc = srcOf(media);
  }

  function recapOnPlay(media, st) {
    const pausedAt = st.pauseAt;
    st.pauseAt = 0;
    if (!pausedAt || !recapHere || !canSkip(media) || isAdVideo(media)) return;
    if (srcOf(media) !== st.pauseSrc) return debug('recap: a different video; no recap');
    const from = media.currentTime;
    if (Math.abs(from - st.pauseT) > RECAP_MOVED_S) return debug('recap: moved while paused; no recap');
    const away = Date.now() - pausedAt;
    const back = S.recapSeconds(away, S.recapRule(settings), media.duration, settings.recapShare);
    if (back < 1) return;
    // Live: only as far back as the player still has (a live stream's
    // seekable start can't be trusted, and going back further would stall).
    if (isLive(media) && liveBehind(media) < back) {
      return debug(`recap: live, only ${Math.round(liveBehind(media))} s buffered behind (wanted ${back} s); no recap`);
    }
    const ranges = media.seekable;
    const start = ranges && ranges.length ? ranges.start(0) : 0;
    const t = Math.max(start, from - back);
    if (from - t < 1) return;
    try {
      media.currentTime = t;
    } catch (_) {
      return;
    }
    const went = Math.round(from - t);
    debug(`recap: paused ${Math.round(away / 1000)} s; going back ${went} s to ${S.formatTime(t)}`, media);
    overlay.notify(media, tr('recap_back', went), tr('undo'), () => {
      media.currentTime = from;
      debug('recap: undone');
    });
  }

  // ------------------------------------------------------ stop auto-next

  // "Block playing up-next videos" (stop auto-next): for players that go
  // straight on to the next video in their list (AP's, YouTube's autoplay).
  // When a video (not an ad) ends, the player's "up next" panel is closed if
  // it shows one, and any video that starts by itself after that, on that
  // player or another, is paused until the viewer starts something
  // themselves. Ads in between still play. Replays of the same video are
  // "Block looping videos".
  // A short video (MIN_CONTENT_S or less) may be an ad playing in the video
  // itself, before the real one: it counts as one if it's marked as an ad
  // (an ad class, or an "Ad" / "Skip ad" label on the player, AD_TEXT in
  // lib/sitetext.js). Otherwise it's a short news clip (KY3's are 25 s), and
  // the next video on the same player waits; others (a feed's) don't.
  const NEXT_WINDOW_MS = 10 * 60 * 1000; // until the viewer starts something themselves (or 10 minutes)
  const MIN_CONTENT_S = 31; // shorter videos are checked for ad labels
  const AD_CLASS = /(^|[-_\s])(ad|ads|ima|googima|imasdk|vast|vpaid|preroll|midroll|postroll|sell|advert\w*)([-_\s]|$)/i;
  // An "up next" panel the player shows when a video ends (JW Player's "More
  // Videos", "Up next" countdowns): UP_NEXT_TEXT and CANCEL_NEXT in lib/sitetext.js.
  let noNextHere = false;
  let lastEnded = { at: -Infinity, src: '', media: null, sameOnly: false };

  function isAdVideo(media) {
    const yt = media.closest && media.closest('.html5-video-player');
    if (yt) return yt.classList.contains('ad-showing');
    for (let n = media, i = 0; n && i < 8; n = n.parentElement || (n.getRootNode && n.getRootNode().host) || null, i++) {
      const name = `${typeof n.className === 'string' ? n.className : ''} ${n.id || ''}`;
      if (AD_CLASS.test(name)) return true;
    }
    return false;
  }

  function noteEnded(media) {
    if (!noNextHere || !(media instanceof HTMLVideoElement)) return;
    const now = performance.now();
    const short = !(media.duration > MIN_CONTENT_S);
    if (short) noteAdLabel(media);
    if (isAdVideo(media) || (short && stateOf(media).adLabel)) {
      // An ad between videos: keep a window that's already open going.
      if (now - lastEnded.at < NEXT_WINDOW_MS) lastEnded.at = now;
      return;
    }
    if (short) debug('stop auto-next: a short video with no ad label ended; holding the next one on this player', media);
    lastEnded = { at: now, src: media.currentSrc || media.src || '', media, sameOnly: short };
    // Close the player's "up next" countdown, if it shows one, so it doesn't
    // even start the next video (or keep counting down).
    let tries = 0;
    const cancel = () => {
      if (!noNextHere || lastEnded.at !== now || !media.isConnected) return;
      if (upNextShown(media)) {
        const btn = playerControl(media, (label) => CANCEL_NEXT.test(label), 'cancel up next', true);
        if (btn) {
          debug(`stop auto-next: closing the player’s up-next panel (${describe(btn) || btn.textContent.trim()})`);
          btn.click();
          return;
        }
      }
      if (++tries < 4) setTimeout(cancel, 700);
    };
    setTimeout(cancel, 400);
  }

  /** Whether the player around `media` shows a text that `pattern` matches (inside open shadow roots too: KY3's player is in one). */
  function playerShowsText(media, pattern) {
    const scope = playerScope(media);
    if (!scope) return false;
    let budget = 1500;
    const search = (root) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      for (let n = walker.nextNode(); n && budget-- > 0; n = walker.nextNode()) {
        if (n.nodeType === Node.ELEMENT_NODE) {
          if (n.shadowRoot && search(n.shadowRoot)) return true;
        } else if (n.data.length <= 80 && pattern.test(n.data) && n.parentElement && n.parentElement.getClientRects().length && isShown(n.parentElement)) {
          return true;
        }
      }
      return false;
    };
    return search(scope);
  }

  /** Whether the player around `media` is showing an "up next" / "more videos" panel. */
  function upNextShown(media) {
    return playerShowsText(media, UP_NEXT_TEXT);
  }

  /** Short videos only: remember if the player marks this one as an ad (its label may be gone by the end). */
  function noteAdLabel(media) {
    if (!noNextHere || !(media instanceof HTMLVideoElement) || media.duration > MIN_CONTENT_S) return;
    const st = stateOf(media);
    if (!st.adLabel && playerShowsText(media, AD_TEXT)) {
      st.adLabel = true;
      debug('stop auto-next: the player labels this video an ad', media);
    }
  }

  function stopNext(media) {
    if (!noNextHere || !(media instanceof HTMLVideoElement) || performance.now() - lastEnded.at > NEXT_WINDOW_MS) return false;
    if (isAdVideo(media)) return false; // the ad plays; the video after it is the one to stop
    if (lastEnded.sameOnly && media !== lastEnded.media) return false; // after a short clip: only its own player's next
    const src = media.currentSrc || media.src || '';
    if (src && src === lastEnded.src && media.currentTime < 1) return false; // the same video again: a replay
    if (viewerJustActedOn(media, VIEWER_PLAY_MS)) {
      lastEnded.at = -Infinity; // the viewer moved on themselves
      return false;
    }
    debug('stop auto-next: the player started the next video by itself; pausing', media);
    media.pause();
    return true;
  }

  // ------------------------------------------------------- block autoplay

  // "Block autoplay": a video that starts without the viewer pressing play
  // (or clicking it, or a key) is paused at once. Once the viewer has started
  // it, the video is theirs until it loads something new.
  const VIEWER_PLAY_MS = 3000; // a click can take a moment to start the player
  const MAX_BLOCKS = 12;
  const BLOCK_WINDOW_MS = 8000;
  let blockAutoplayHere = false;

  function blockAutoplay(media, st) {
    if (!blockAutoplayHere || !(media instanceof HTMLVideoElement) || st.viewerPlayed) return false;
    if (viewerJustActedOn(media, VIEWER_PLAY_MS)) {
      st.viewerPlayed = true;
      return false;
    }
    const now = performance.now();
    st.blockTimes = (st.blockTimes || []).filter((t) => now - t < BLOCK_WINDOW_MS);
    if (st.blockTimes.length >= MAX_BLOCKS) {
      // The site keeps starting it again: settle for silence instead.
      if (!media.muted) {
        debug('block autoplay: the site keeps restarting this video; muting it instead', media);
        media.muted = true;
      }
      return false;
    }
    st.blockTimes.push(now);
    debug('block autoplay: paused a video that started on its own', media);
    media.pause();
    return true;
  }

  let autoplayHere = false;

  /** How much of the video's visible box is inside the window (0–1). */
  function onScreen(media) {
    const r = overlay.boxOf(media);
    if (r.width < MIN_OVERLAY_W || r.height < MIN_OVERLAY_H) return 0;
    const w = Math.min(r.right, window.innerWidth) - Math.max(r.left, 0);
    const h = Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0);
    return w > 0 && h > 0 ? (w * h) / (r.width * r.height) : 0;
  }

  // While a video Play Nice is starting takes its time (Rumble's can take a
  // few seconds), say so over the player; gone once it's really playing.
  const PREPARING_AFTER_MS = 1000;
  const PREPARING_MAX_MS = 12000;
  function notePreparing(media, st) {
    if (!(media instanceof HTMLVideoElement) || overlayMode === 'off') return;
    let lastT = media.currentTime;
    let shown = false;
    const begun = performance.now();
    const tick = setInterval(() => {
      const moving = !media.paused && media.readyState >= 3 && media.currentTime !== lastT;
      lastT = media.currentTime;
      const age = performance.now() - begun;
      if (moving || st.userPaused || !media.isConnected || age > PREPARING_MAX_MS) {
        clearInterval(tick);
        if (shown) overlay.hideMessage(media);
        return;
      }
      if (!shown && age >= PREPARING_AFTER_MS) {
        shown = true;
        overlay.message(media, tr('preparing_video'));
      }
    }, 250);
  }

  function startPlaying(media, st) {
    st.autoplayed = true;
    notePreparing(media, st);
    // Before the viewer has clicked anything, Chrome won't play sound: start
    // muted rather than have play() refused ("Force unmute" adds the sound later).
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive && !media.muted) media.muted = true;
    const button =
      playerControl(media, (label) => label.split(' | ').some((part) => PLAY_LABEL.test(part.trim())), 'play') ||
      centerPlayOverlay(media);
    // A video the site hasn't loaded yet (Rumble loads it when its own Play is
    // pressed) can't be started with play(): the site's controls would show it
    // playing while nothing does. Only the site's own Play control will do.
    const unloaded = !hasSource(media);
    debug('autoplay:', button ? `clicking the player’s own control (${describe(button) || button.className})`
      : unloaded ? 'not loaded yet and no Play control found; leaving it' : 'calling play()', media);
    if (button) button.click();
    if (unloaded && !button) return;
    // After pressing the site's own Play, give its player time to start (it
    // may still be loading), then check on it.
    const playDirectly = () => {
      if (!media.isConnected || st.userPaused || !media.paused || !hasSource(media)) return;
      media.play().catch((err) => {
        if (err && err.name === 'NotAllowedError' && !media.muted) {
          // Chrome won't play sound yet: play muted ("Force unmute" adds it after a click).
          debug('autoplay: Chrome blocked sound; playing muted');
          media.muted = true;
          media.play().catch(() => {});
        }
      });
    };
    if (!button) return playDirectly();
    setTimeout(() => {
      if (!media.isConnected || st.userPaused) return;
      if (!media.paused && media.readyState === 0 && media.currentTime === 0) {
        // "Playing" with nothing loaded: the player took the press half-way.
        // Pause and play it through the player itself, as a viewer clicking
        // the video would.
        debug('autoplay: the player says it is playing but has loaded nothing; clicking the video to pause and play it');
        media.click();
        setTimeout(() => media.isConnected && media.paused && media.click(), 400);
        return;
      }
      if (!media.paused) return;
      // The press didn't start it (Rumble ignores a scripted press on its big
      // Play button). Click the video, which most players take as play, and
      // only then fall back to play(): play() under a player that hasn't
      // loaded the video leaves it "playing" with nothing to show.
      debug('autoplay: the player didn’t start; clicking the video');
      media.click();
      setTimeout(playDirectly, 1200);
    }, 3000);
  }

  /** Whether the video has something to play yet (a src, a <source>, or a stream attached). */
  function hasSource(media) {
    return !!(media.currentSrc || media.src || media.srcObject || media.querySelector('source[src]')) &&
      media.networkState !== HTMLMediaElement.NETWORK_NO_SOURCE;
  }

  /**
   * A big play button over the middle of the video that has no label, known
   * by its class name instead ("bigPlayUI" on Rumble, "vjs-big-play-button"
   * on video.js players): not "player", "playlist", "playback" or "pause".
   */
  const PLAY_CLASS = /play(?!er|list|back|ing)/i;
  function centerPlayOverlay(media) {
    const r = overlay.boxOf(media);
    if (r.width <= 0 || r.height <= 0) return null;
    const hits = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    for (const hit of hits) {
      if (hit === media || hit === overlay.host) break; // reached the video: nothing over it
      for (let el = hit, i = 0; el && i < 4; el = el.parentElement, i++) {
        if (!(el instanceof HTMLElement) || el === media) continue;
        const cls = typeof el.className === 'string' ? el.className : '';
        if (PLAY_CLASS.test(cls) && !/pause/i.test(cls) && isShown(el)) return el;
      }
    }
    return null;
  }

  function checkAutoplay() {
    if (!ready || !autoplayHere || document.hidden) return;
    let best = null;
    let bestShown = AUTOPLAY_SHOWN;
    for (const m of liveMedia()) {
      if (!(m instanceof HTMLVideoElement)) continue;
      const st = stateOf(m);
      const shown = onScreen(m);
      if (st.autoplayed && shown < AUTOPLAY_GONE) {
        st.autoplayPaused = true; // play it again when it comes back
        if (!m.paused) {
          debug('autoplay: scrolled away; pausing', m);
          m.pause();
        }
        continue;
      }
      if (shown >= bestShown && !st.userPaused) {
        best = m;
        bestShown = shown;
      }
    }
    if (!best || !best.paused || best.ended) return;
    const st = stateOf(best);
    if (st.autoplayed && !st.autoplayPaused) return; // started once and something else paused it: leave it
    st.autoplayPaused = false;
    // Something else is already playing on screen (the site's own autoplay): leave it be.
    if (liveMedia().some((m) => m !== best && m instanceof HTMLVideoElement && !m.paused && onScreen(m) >= AUTOPLAY_SHOWN)) return;
    startPlaying(best, st);
  }

  setInterval(checkAutoplay, AUTOPLAY_CHECK_MS);
  let autoplayQueued = false;
  window.addEventListener(
    'scroll',
    () => {
      if (!autoplayHere || autoplayQueued) return;
      autoplayQueued = true;
      setTimeout(() => {
        autoplayQueued = false;
        checkAutoplay();
      }, 150);
    },
    { capture: true, passive: true }
  );

  // ---------------------------------------------- pause in background tabs

  // "Pause playback of background tabs": when this tab goes out of sight (another tab
  // picked in its window, the window minimized, or, on Windows and Mac, the
  // window fully covered), whatever is playing pauses, and plays again when
  // the tab is seen again. Losing focus isn't going out of sight: a video in a
  // window beside the one you're working in keeps playing. So does one in
  // picture-in-picture, which is what picture-in-picture is for, and video
  // calls (see liveFeed). Audio-only sites never get here (Play Nice isn't
  // active on them).
  const BG_PAUSE_AFTER_MS = 400; // a quick look at another tab and straight back doesn't pause
  const BG_REPAUSE_MS = 2000; // started again this soon after the pause: the site, not the viewer
  const BG_MAX_REPAUSES = 5;
  let bgPauseHere = false;
  let bgTimer = 0;
  const bgPaused = new Map(); // media Play Nice paused → { at, repauses }

  function inPictureInPicture(media) {
    if (document.pictureInPictureElement === media) return true;
    // Document picture-in-picture moves the player into a window of its own.
    if (media.ownerDocument !== document) return true;
    const pip = window.documentPictureInPicture && window.documentPictureInPicture.window;
    return !!(pip && pip.document.contains(media));
  }

  /**
   * Media fed straight from a camera, microphone or call (Meet, Zoom, Teams,
   * Discord show the other people this way): pausing it would cut you off
   * from the call, and there's nothing to come back to later anyway.
   */
  function liveFeed(media) {
    return typeof MediaStream !== 'undefined' && media.srcObject instanceof MediaStream;
  }

  function pauseForBackground() {
    bgTimer = 0;
    if (!ready || !bgPauseHere || !document.hidden) return;
    // <audio> too, whether or not "Also speed up audio players" is on: sound
    // from a tab you can't see is the point.
    const all = new Set(liveMedia());
    for (const m of document.querySelectorAll('video, audio')) all.add(m);
    for (const m of all) {
      if (m.paused || m.ended || inPictureInPicture(m) || liveFeed(m)) continue;
      bgPaused.set(m, { at: performance.now(), repauses: 0 });
      m.addEventListener('play', onBackgroundPlay, true); // added once however often it's called
      debug('background pause: tab out of sight; pausing', m);
      m.pause();
    }
  }

  function onBackgroundPlay(e) {
    const m = e.currentTarget;
    const b = bgPaused.get(m);
    if (!b || !document.hidden) return;
    if (performance.now() - b.at < BG_REPAUSE_MS && b.repauses < BG_MAX_REPAUSES) {
      // The site started it straight back up: pause it again.
      b.repauses++;
      b.at = performance.now();
      debug('background pause: the site started it again; pausing', m);
      m.pause();
      return;
    }
    // Played a while after the pause (a media key, or Chrome's media
    // controls in the toolbar): the viewer wants it playing, so it's theirs.
    debug('background pause: played while out of sight; leaving it playing', m);
    bgPaused.delete(m);
  }

  function resumeFromBackground() {
    for (const m of [...bgPaused.keys()]) {
      bgPaused.delete(m);
      if (!m.isConnected || !m.paused || m.ended) continue;
      debug('background pause: tab back in sight; playing', m);
      m.play().catch(() => {});
    }
  }

  // Watched by polling as well as by the event: some pages (YouTube, or an
  // extension running there before Play Nice) swallow visibilitychange at
  // the window, so it never reaches anyone else. document.hidden itself
  // can't be hidden from Play Nice's own world, so reading it always works.
  // A hidden tab's timers run at most once a second, which is soon enough.
  const BG_POLL_MS = 500;
  let bgWasHidden = document.hidden;
  function checkBackground() {
    const hidden = document.hidden;
    if (hidden === bgWasHidden) return;
    bgWasHidden = hidden;
    clearTimeout(bgTimer);
    bgTimer = 0;
    if (!hidden) resumeFromBackground();
    else if (bgPauseHere) bgTimer = setTimeout(pauseForBackground, BG_PAUSE_AFTER_MS);
  }
  window.addEventListener('visibilitychange', checkBackground, true);
  setInterval(checkBackground, BG_POLL_MS);

  // ----------------------------------------------------- speed through pauses

  // "Speed through pauses": Play Nice listens to the video (Web Audio), and
  // while nobody's talking it plays at the pause speed, dropping straight
  // back the moment there's sound again. What counts as quiet follows the
  // video: well below its speech level (the loud end of the last ten
  // seconds), so a quiet recording works as well as a loud one.
  //
  // Connecting a video to Web Audio can't be undone, and its sound goes
  // through Play Nice from then on, so:
  //  - only once the audio context is running (a suspended one would play
  //    nothing; it waits for a click or key if Chrome wants one);
  //  - only a video whose sound Web Audio is allowed to read: a stream
  //    (blob:, YouTube's), the page's own site's, or one marked crossorigin.
  //    Any other comes out silent through Web Audio;
  //  - its sound always goes straight on to the speakers as well, so
  //    switching the setting off later changes nothing you hear.
  // Listening: on the audio thread (pause-worklet.js, 128 samples at a time)
  // where the page allows it; else from here, every PB_TICK_MS.
  const PB_TICK_MS = 25; // at 3x that's 75 ms of video between looks: speech coming back is caught within a syllable
  const PB_SLOW_MS = 250; // with the worklet listening, the timer only watches for pausing, muting, ads
  const PB_QUIET_MS = 250; // quiet this long before speeding up
  const PB_BELOW_DB = 15; // quiet: this far below the speech level
  const PB_FLOOR_DB = -70; // always quiet below this
  const PB_HISTORY = 200; // ten seconds of levels for the speech level
  const PB_WARMUP = 40; // two seconds of listening before the first speed-up
  const PB_DEAD_MS = 8000; // not a sound since connecting, for this long: Play Nice can't hear this video
  // Changing the speed restarts Chrome's pitch-keeping stretcher, which clicks,
  // and the first moment of new speech has already played fast. So each change
  // happens inside a dip in the sound: faded out, the speed changed in the
  // silence, held a moment while the stretcher settles, faded back in.
  // With the worklet in the sound's path, it hides the click itself instead (pause-worklet.js).
  const PB_DIP = { out: 0.006, hold: 0.03, in: 0.025 };
  let pauseBoostHere = false;
  let audioCtx = null;
  let audioWaiting = false;
  let pbTimer = 0;
  let workletLoaded = null; // a promise: whether pause-worklet.js loaded into audioCtx

  /** pause-worklet.js in the page's audio context, once; false where the page won't allow it. */
  function loadWorklet() {
    if (!workletLoaded) {
      workletLoaded = audioCtx.audioWorklet
        .addModule(chrome.runtime.getURL('pause-worklet.js'))
        .then(() => true, (err) => {
          debug(`pauses: the audio worklet can’t load here (${err && err.name}); listening from the page instead`);
          return false;
        });
    }
    return workletLoaded;
  }

  /** Listen on the audio thread from now on, if the worklet loads. */
  function pbUseWorklet(media, st) {
    const pb = st.pb;
    loadWorklet().then((ok) => {
      if (!ok || st.pb !== pb) return;
      try {
        // In the sound's path from now on (pause-worklet.js): source → worklet → gain → speakers.
        const node = new AudioWorkletNode(audioCtx, 'playnice-pauses', { numberOfInputs: 1, numberOfOutputs: 1 });
        node.port.onmessage = (e) => pbHeard(media, st, e.data);
        pb.source.disconnect(pb.gain);
        pb.source.connect(node);
        node.connect(pb.gain);
        pb.node = node;
        pb.quiet = false;
        node.port.postMessage({ speed: media.playbackRate });
        debug('pauses: listening on the audio thread', media);
      } catch (err) {
        debug(`pauses: the audio worklet didn’t start (${err && err.name}); listening from the page instead`, media);
      }
    });
  }

  /** What the worklet heard: a pause began, sound came back, or nothing reaches it at all. */
  function pbHeard(media, st, msg) {
    const pb = st.pb;
    if (!pb) return;
    if (msg.deaf) {
      pb.deaf = true;
      debug('pauses: no sound reaches Play Nice from this video; leaving its speed alone', media);
      if (st.pbBoosted) pbBoost(media, st, false);
      return;
    }
    if (msg.click) return debug(`pauses: hid a click ${msg.click.ms} ms after the speed change (${msg.click.ratio}× sharper than around it)`, media);
    if (msg.noClick) return debug(`pauses: no click after the speed change (sharpest ${msg.noClick.best}×)`, media);
    if (msg.pace) return pbPaced(media, st, msg.pace);
    if (!('quiet' in msg)) return;
    pb.quiet = msg.quiet;
    if (!msg.quiet) {
      if (st.pbBoosted) pbBoost(media, st, false);
    } else if (!st.pbBoosted && pbCanBoost(media, st)) {
      pbTakePace(st);
      pbBoost(media, st, true);
    }
  }

  // "Match speaking pace": the worklet counts syllables; the speed while
  // someone talks is whatever brings them to the target pace, never slower
  // than the viewer's own speed nor faster than the pace limit. Changed only
  // in a pause (pbTakePace), so a change of speed never lands mid-word.
  function pbPaced(media, st, p) {
    if (!settings.paceMatch || !pbCanBoost(media, st) || !(p.speechS > 0)) return;
    const own = rateOf(media);
    const natural = p.syllables / p.speechS; // the speaker's own pace (the worklet counts in the video's time)
    if (!(natural > 0.5)) return;
    let want = Math.min(settings.paceTarget / natural, settings.paceMax, settings.maxSpeed || 16);
    want = Math.round(want * 20) / 20; // 0.05x steps
    if (want < own + 0.05) want = null; // no faster than their own speed: leave it at that
    const now = st.pbPace != null ? st.pbPace : null;
    // Small wobbles aren't worth a change.
    if ((want == null) === (now == null) && (want == null || Math.abs(want - now) < 0.1)) {
      st.pbWantPace = undefined;
      return;
    }
    st.pbWantPace = want;
    debug(`pauses: speaker at ${natural.toFixed(1)} syllables a second; at the next pause, talk plays at ${S.formatSpeed(want != null ? want : own)}`, media);
  }

  /** At the start of a pause: the pace speed worked out since the last one takes over. */
  function pbTakePace(st) {
    if (st.pbWantPace === undefined) return;
    if (st.pbPace == null && !st.pbBoosted) st.pbBase = null; // set from the playing speed below
    st.pbPace = st.pbWantPace;
    st.pbWantPace = undefined;
    st.pbPaceNew = true;
  }

  /** Whether Web Audio may read this video's sound (else it'd come out silent). */
  function readableAudio(media) {
    if (media.crossOrigin != null) return true; // the site allows it (CORS)
    const src = media.currentSrc || media.src;
    if (!src) return false; // nothing yet, or a camera or call (srcObject)
    if (/^(blob|data):/.test(src)) return true;
    try {
      return new URL(src, location.href).origin === location.origin;
    } catch (_) {
      return false;
    }
  }

  function pbCanBoost(media, st) {
    return pauseBoostHere && media instanceof HTMLVideoElement && !media.paused && !media.ended && !media.seeking &&
      media.readyState >= 3 && !media.muted && media.volume > 0 && !st.live && !st.gif && !isAdVideo(media);
  }

  /** The analyser listening to this video, connected the first time it's needed; null if it can't be (yet). */
  function pbListen(media, st) {
    if (st.pb || st.pbFailed) return st.pb || null;
    if (!readableAudio(media)) return null;
    try {
      if (!audioCtx) audioCtx = new AudioContext();
      if (audioCtx.state !== 'running') {
        // Chrome wants a click or key on the page first: connect then.
        audioCtx.resume().catch(() => {});
        if (!audioWaiting) {
          audioWaiting = true;
          const go = () => {
            audioWaiting = false;
            audioCtx.resume().catch(() => {});
          };
          window.addEventListener('pointerdown', go, { capture: true, once: true });
          window.addEventListener('keydown', go, { capture: true, once: true });
        }
        return null;
      }
      const source = audioCtx.createMediaElementSource(media);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      const gain = audioCtx.createGain(); // full volume, but for the dip around each speed change
      source.connect(gain);
      gain.connect(audioCtx.destination); // the sound as ever
      source.connect(analyser); // and Play Nice listening (before the dip, so it hears speech start)
      st.pb = { source, analyser, gain, buf: new Float32Array(analyser.fftSize), token: 0 };
      pbNewSource(media, st);
      debug('pauses: listening to this video', media);
      pbUseWorklet(media, st);
    } catch (err) {
      st.pbFailed = true; // another extension already has its sound, or the browser won't allow it
      debug(`pauses: can’t listen to this video (${err && err.name})`, media);
    }
    return st.pb || null;
  }

  /** A new video in the element: its levels are learned afresh. */
  function pbNewSource(media, st) {
    pbClear(media, st);
    if (!st.pb) return;
    Object.assign(st.pb, { levels: [], speech: null, speechAt: 0, quietSince: 0, heard: false, silentSince: 0, deaf: false, quiet: false });
    if (st.pb.node) st.pb.node.port.postMessage('reset');
  }

  /** Back to the viewer's own speed: no boost, no pace (a new video, the setting off). */
  function pbClear(media, st) {
    const changed = st.pbBoosted || st.pbPace != null;
    st.pbBoosted = false;
    st.pbPace = null;
    st.pbWantPace = undefined;
    if (changed) pbMove(media, st);
  }

  function pbBoost(media, st, on) {
    if (on) {
      if (st.pbBase == null || (!st.pbBoosted && st.pbPace == null && !st.pbPaceNew)) st.pbBase = media.playbackRate;
      if (st.pbBase == null) st.pbBase = media.playbackRate;
      st.pbPaceNew = false;
      const speech = st.pbPace != null ? st.pbPace : st.pbBase;
      // Pauses no faster than talk (the pace is already that fast): no boost,
      // but the pause still moves the talk to its new pace.
      st.pbBoosted = Math.min(Math.max(settings.pauseBoostSpeed, speech), settings.maxSpeed || 16) > speech + EPS;
    } else {
      st.pbBoosted = false;
    }
    pbMove(media, st);
  }

  /** The speed the state calls for: boosted in a pause, else the pace speed, else the viewer's own. */
  function pbMove(media, st) {
    overlay.refresh(media);
    if (st.pbBase == null) return;
    const speech = st.pbPace != null ? st.pbPace : st.pbBase;
    const rate = st.pbBoosted ? Math.min(Math.max(settings.pauseBoostSpeed, speech), settings.maxSpeed || 16) : speech;
    if (Math.abs(media.playbackRate - rate) < EPS) return;
    const pb = st.pb;
    const set = () => {
      st.expected = rate;
      media.playbackRate = rate;
      if (pb && pb.node) pb.node.port.postMessage({ speed: rate }); // so the worklet's pace is the speaker's own
    };
    if (!pb || !pb.gain || !audioCtx) return set();
    if (pb.node) {
      // The worklet watches for this change's click and hides just that.
      pb.node.port.postMessage({ change: true });
      pb.token++;
      return set();
    }
    // Listening from the page: out, change, hold, in (see PB_DIP).
    const dip = PB_DIP;
    const g = pb.gain.gain;
    const t = audioCtx.currentTime;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0, t + dip.out);
    g.setValueAtTime(0, t + dip.out + dip.hold);
    g.linearRampToValueAtTime(1, t + dip.out + dip.hold + dip.in);
    const token = ++pb.token;
    setTimeout(() => {
      if (token !== pb.token) return; // changed again since: that change does it
      set();
    }, dip.out * 1000 + 2);
  }

  function pbCheck(media, st) {
    if (!pbCanBoost(media, st)) {
      if (st.pbBoosted) pbBoost(media, st, false);
      if (st.pb) st.pb.quietSince = 0;
      return;
    }
    const pb = pbListen(media, st);
    if (!pb || pb.deaf) return;
    if (pb.node) {
      // The worklet does the listening; here, only catch up with a pause that
      // began while the video couldn't be sped up (paused, muted, an ad).
      if (pb.quiet && !st.pbBoosted) pbBoost(media, st, true);
      return;
    }
    pb.analyser.getFloatTimeDomainData(pb.buf);
    let sum = 0;
    for (const x of pb.buf) sum += x * x;
    const rms = Math.sqrt(sum / pb.buf.length);
    const now = performance.now();
    if (rms < 1e-6) {
      // Nothing at all. Since connecting, for a long while: Play Nice can't
      // hear this video, so it never speeds it up (rather than speeding
      // through the whole thing as one long "pause").
      if (!pb.heard) {
        if (!pb.silentSince) pb.silentSince = now;
        else if (now - pb.silentSince > PB_DEAD_MS) {
          pb.deaf = true;
          debug('pauses: no sound reaches Play Nice from this video; leaving its speed alone', media);
          return;
        }
      }
    } else pb.heard = true;
    const db = rms < 1e-7 ? -140 : 20 * Math.log10(rms);
    pb.levels.push(db);
    if (pb.levels.length > PB_HISTORY) pb.levels.shift();
    if (!pb.heard || pb.levels.length < PB_WARMUP) return;
    if (now - pb.speechAt > 1000) {
      const sorted = [...pb.levels].sort((a, b) => a - b);
      pb.speech = sorted[Math.floor(sorted.length * 0.8)];
      pb.speechAt = now;
    }
    const quiet = db < PB_FLOOR_DB || db < pb.speech - PB_BELOW_DB;
    if (!quiet) {
      pb.quietSince = 0;
      if (st.pbBoosted) pbBoost(media, st, false);
      return;
    }
    if (!pb.quietSince) pb.quietSince = now;
    if (!st.pbBoosted && now - pb.quietSince >= PB_QUIET_MS) pbBoost(media, st, true);
  }

  /** One look at every video; whether any is listened to from the page (and so needs the next look soon). */
  function pbTick() {
    if (!ready) return true;
    let fast = false;
    for (const m of liveMedia()) {
      const st = tracked.get(m);
      if (!st) continue;
      pbCheck(m, st);
      if (st.pb ? !st.pb.node && !st.pb.deaf : pbCanBoost(m, st)) fast = true;
    }
    return fast;
  }

  function pbLoop() {
    pbTimer = setTimeout(pbLoop, pbTick() ? PB_TICK_MS : PB_SLOW_MS);
  }

  /** On, a listener ticks; off, any pause playing faster drops back. */
  function pbSetting(on) {
    pauseBoostHere = on;
    if (on && !pbTimer) pbLoop();
    if (!on && pbTimer) {
      clearTimeout(pbTimer);
      pbTimer = 0;
      for (const m of liveMedia()) {
        const st = tracked.get(m);
        if (st) pbClear(m, st);
      }
    }
    // "Match speaking pace" off: talk back at the viewer's speed now.
    if (on && !settings.paceMatch) {
      for (const m of liveMedia()) {
        const st = tracked.get(m);
        if (st && st.pbPace != null) {
          st.pbPace = null;
          pbMove(m, st);
        }
      }
    }
  }

  // ------------------------------------------------- theater view and chat

  // Per-site page tweaks, done once on each video page (the top frame only):
  // switch the player to theater (or standard) view and close the live chat, by pressing
  // the site's own buttons. Once done for a page, Play Nice leaves them
  // alone, so you can switch back. Sites like YouTube change pages without
  // reloading; a new address counts as a new page.
  const TWEAK_TRIES_MS = 20000; // keep looking this long while the page builds its controls
  let theaterHere = false;
  let standardHere = false; // "Viewing mode: Standard": out of theater view
  let hideChatHere = false;
  let darkHere = false; // "Site dark theme" on this site (the top frame only)
  // original: the view before Play Nice first switched it on this page (true
  // for theater), so "Site default" can put it back; undo: that, to do now.
  const tweaks = { url: '', since: 0, theater: false, chat: false, pressedAt: 0, presses: 0, chatPressedAt: 0, chatPresses: 0, original: null, undo: null };
  const VIEW_RETRY_MS = 1500; // after pressing a view button, check it took this long after
  const VIEW_MAX_PRESSES = 4;

  // Site dark theme. First the site's own: a theme switch on the page
  // (Odysee's ☀ button), pressed until the page says or looks dark; the
  // site keeps it from then on. YouTube's is in its account (or ⋮) menu,
  // Appearance: picking a theme there reloads the page. Which way worked is
  // remembered per site ("theme:<site>" in storage.local: 'site', or on
  // YouTube 'site:device' / 'site:light' for the choice it had before, or
  // 'flip'), so a site without a switch goes straight to flipping, and
  // turning the setting off switches a site back only when Play Nice
  // switched it. It's noted before pressing, as the page may reload.
  //
  // Otherwise, flipping: background.js flips the page's colors with a user
  // stylesheet, and flips back pictures, videos and frames. Some parts need
  // flipping back as a whole, with the same filter inline (which the
  // stylesheet knows to leave what's inside alone for):
  // - a player (the video's wrapper, about its size): its own controls,
  //   captions and the pill sit over the video;
  // - big parts the site already made dark (Udemy's header, the dark band
  //   around its player): flipped, they'd turn light. Small dark things
  //   (a black button on a white page) do flip, so they stand out as before.
  // - pictures a stylesheet puts behind a part (CSS sprites: Amazon's star
  //   ratings and Prime badges), which would otherwise come out in negative;
  // - buttons in a bright, strong color (Amazon's yellow "Add to cart" and
  //   orange "Buy Now"), which flipped turn a muddy brown.
  // Only the outermost of these: inside one flipped back, all is as it was.
  // How dark the page goes is the "darkShade" setting: gray, gray darker or
  // blackout. The flip back is that shade's (lib/speed.js DARK_SHADES).
  let darkShade = S.normalizeSettings(null).darkShade;
  let DARK_FLIP = S.darkShade(darkShade).back;
  let DARK_PAGE = S.darkShade(darkShade).page; // the page's own filter, for parts flipped again inside a flipped-back one
  const darkFlipped = new Set();
  let darkPlayers = new Set(); // of those, the players (kept for being one, not for being dark)
  let darkObserver = null;
  let darkScanTimer = 0;
  let darkScanAt = 0;
  let flipping = false;
  const DARK_MEDIA_EVENTS = ['loadedmetadata', 'playing', 'resize'];
  const DARK_SCAN_MS = 800; // at most this often, as the page changes
  const THEME_WAIT_MS = 4000; // how long to look for a site's theme switch while the page builds
  const THEME_TAKE_MS = 1200; // after pressing it, how long before checking it took
  const THEME_PRESSES = 3; // a switch that cycles (light → dark → system) may need more than one
  const themeKey = `theme:${S.siteKey(pageHost)}`;
  const theme = { task: null, known: null, presses: 0, pressedAt: 0, since: 0, found: false, timer: 0, busy: false, ytTried: false };
  const onYouTubeSite = /(^|\.)youtube\.com$/.test(location.hostname);
  const onTikTokSite = /(^|\.)tiktok\.com$/.test(location.hostname);
  const onXSite = /(^|\.)(x|twitter)\.com$/.test(location.hostname);
  const onRedditSite = /(^|\.)reddit\.com$/.test(location.hostname);
  const onVimeoSite = /(^|\.)vimeo\.com$/.test(location.hostname);
  const onTwitchSite = /(^|\.)twitch\.tv$/.test(location.hostname);
  const onRumbleSite = /(^|\.)rumble\.com$/.test(location.hostname);
  const onOdyseeSite = /(^|\.)odysee\.com$/.test(location.hostname);
  const onFacebookSite = /(^|\.)facebook\.com$/.test(location.hostname);
  /** The page dark now, however it got so (its own theme, or Play Nice's): what the switch shows. */
  const pageDarkNow = () => flipping || (!!document.body && pageIsDark());
  /** "Site dark theme" switched by the viewer (popup, pill menu, shortcut): dark, or light even where the site made itself dark. */
  function switchSiteDark(on) {
    if (window !== window.top || !pageHost) return;
    const listed = S.siteListed(settings, 'darkSites', pageHost);
    if (on !== listed) flipSite((st) => setListed(st, 'darkSites', on)); // the page follows from the setting
    else if (on !== pageDarkNow()) setDark(on, true); // not as the setting says (the site switched itself, say): again
  }
  const switchedTheme = () => typeof theme.known === 'string' && theme.known.startsWith('site');

  let themeChecked = false;
  /**
   * `force` (with on false): the viewer switched it off on a page that's dark
   * of its own accord (the switch shows the page's theme): light all the same.
   */
  function setDark(on, force = false) {
    if (window !== window.top) return; // the page's theme is the top frame's
    // The first time on each page, even when off: a site Play Nice switched
    // dark before (and the setting was turned off elsewhere since) goes back.
    if (on === darkHere && themeChecked && !force) return;
    // Switched off just now, on this page (not off already as it loaded): the
    // viewer wants it light, even where they made it dark themselves.
    const turnedOff = force || (themeChecked && darkHere && !on);
    themeChecked = true;
    darkHere = on;
    clearInterval(theme.timer);
    Object.assign(theme, { task: null, presses: 0, pressedAt: 0, since: performance.now(), found: false, timer: 0, busy: false, ytTried: false });
    storeLocal('get', themeKey).then((r) => {
      if (darkHere !== on) return; // switched again meanwhile
      theme.known = (r && r[themeKey]) || null;
      if (on) theme.task = 'dark';
      else {
        setFlip(false);
        // Play Nice switched it: switch it back. Or the switch was just turned
        // off: light, with the site's own setting where it has one.
        if (switchedTheme() || (turnedOff && (ownTheme() || pageIsDark()))) theme.task = 'light';
      }
      if (theme.task) {
        themeTick();
        theme.timer = setInterval(themeTick, 400);
      }
    });
  }
  function themeDone(remember) {
    if (remember !== undefined) themeDone.note(remember);
    theme.task = null;
    clearInterval(theme.timer);
    theme.timer = 0;
  }
  /** Remember how this site was made dark (or forget, with null). */
  themeDone.note = (remember) => {
    theme.known = remember;
    return storeLocal(remember ? 'set' : 'remove', remember ? { [themeKey]: remember } : themeKey);
  };
  function themeTick() {
    const now = performance.now();
    if (!theme.task || theme.busy || (theme.pressedAt && now - theme.pressedAt < THEME_TAKE_MS)) return;
    const toDark = theme.task === 'dark';
    const dark = pageIsDark();
    if (dark === toDark) {
      debug(`theme: ${toDark ? 'dark' : 'light'}${theme.presses ? ' with the site’s own switch' : ' already'}`);
      // Switched by pressing: remembered (already, before the press), to
      // switch back later. Back to light: forgotten.
      return themeDone(toDark ? (theme.presses && !switchedTheme() ? 'site' : undefined) : null);
    }
    // A site that needed flipping before: straight to that. Not YouTube,
    // whose own Appearance setting is always tried (a 'flip' noted by an
    // earlier version, before Play Nice knew it, is ignored).
    if (toDark && theme.known === 'flip' && !ownTheme()) {
      setFlip(true);
      return themeDone();
    }
    const own = ownTheme();
    if (own) {
      const { opener, apply: siteTheme } = own;
      if (!theme.ytTried) {
        if (!opener() && now - theme.since < THEME_WAIT_MS) return; // the header is still being built
        theme.ytTried = true;
        theme.busy = true;
        // Back to the choice it had (device theme or light), or to dark.
        const pick = toDark ? YT_DARK : theme.known === 'site:device' ? YT_DEVICE : YT_LIGHT;
        siteTheme(pick, (before) =>
          toDark ? storeLocal('set', { [themeKey]: (theme.known = before === YT_DEVICE ? 'site:device' : 'site:light') }) : storeLocal('remove', themeKey),
        ).then((ok) => {
          theme.busy = false;
          if (ok) {
            theme.presses++;
            theme.pressedAt = performance.now(); // YouTube reloads the page; if it doesn't, checked next time round
          }
        });
        return;
      }
      if (!toDark) return themeDone(null);
      debug('theme: the site’s own theme setting didn’t make it dark; flipping its colors');
      setFlip(true);
      return themeDone();
    }
    const btn = themeButton(toDark);
    if (btn && theme.presses < THEME_PRESSES) {
      debug(`theme: pressing the site’s “${btn.label}”`);
      if (toDark && !theme.presses && !switchedTheme()) themeDone.note('site'); // before the press, in case it reloads the page
      theme.found = true;
      theme.presses++;
      theme.pressedAt = now;
      btn.el.click();
      return;
    }
    if (!theme.found && now - theme.since < THEME_WAIT_MS) return; // the page may still be adding it
    if (!toDark) return themeDone(null); // nothing that switches it back: leave it
    debug(theme.found ? 'theme: the site’s switch didn’t make it dark; flipping its colors' : 'theme: no theme switch here; flipping its colors');
    setFlip(true);
    themeDone('flip'); // no switch, or one that didn't take: flip straight away next time
  }

  // YouTube's Appearance menu: "Use device theme", "Dark theme", "Light
  // theme", in that order whatever the language, the current one ticked.
  const YT_DEVICE = 0;
  const YT_DARK = 1;
  const YT_LIGHT = 2;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const shown = (el) => !!el && el.getBoundingClientRect().width > 0;
  /**
   * Picks `pick` in YouTube's Appearance menu (which reloads the page),
   * calling `beforePick(current)` with the one ticked before and waiting for
   * it. Resolves true once picked, false when the menu couldn't be used (or
   * `pick` was ticked already).
   */
  /** The button that opens YouTube's menu with Appearance in it. Signed in: the account menu; signed out: ⋮ beside "Sign in". */
  function ytMenuOpener() {
    const el = document.querySelector('ytd-masthead #avatar-btn') ||
      [...document.querySelectorAll('ytd-masthead #end ytd-topbar-menu-button-renderer button')].filter(shown).pop();
    return shown(el) ? el : null;
  }
  async function youTubeTheme(pick, beforePick) {
    const opener = ytMenuOpener();
    if (!opener) return false;
    const popup = () => document.querySelector('ytd-popup-container');
    const close = () => {
      if (popup() && [...popup().querySelectorAll('ytd-compact-link-renderer')].some(shown)) opener.click();
    };
    try {
      opener.click();
      let app = null;
      for (let i = 0; i < 15 && !shown(app); i++) {
        await sleep(200);
        app = popup() && popup().querySelector('ytd-toggle-theme-compact-link-renderer');
      }
      if (!shown(app)) return close(), false;
      (app.querySelector('tp-yt-paper-item, a') || app).click();
      let items = [];
      for (let i = 0; i < 15 && items.length !== 3; i++) {
        await sleep(200);
        items = [...popup().querySelectorAll('ytd-compact-link-renderer')].filter(shown);
      }
      if (items.length !== 3) return close(), false;
      const ticked = (el) => [...el.querySelectorAll('yt-icon')].some((ic) => !ic.hidden && shown(ic));
      const before = items.findIndex(ticked);
      if (before === pick) return close(), false;
      await beforePick(before);
      debug(`theme: picking “${items[pick].textContent.trim()}” in YouTube’s Appearance menu`);
      (items[pick].querySelector('tp-yt-paper-item, a') || items[pick]).click();
      return true;
    } catch (_) {
      close();
      return false;
    }
  }

  // TikTok's "Dark mode" in its More panel: three buttons, "Device", "Dark"
  // and "Light" in that order, as on YouTube. It switches without a reload.
  function tikTokMenuOpener() {
    const el = document.querySelector('[data-e2e="nav-more-menu"]');
    return shown(el) ? el : null;
  }
  async function tikTokTheme(pick, beforePick) {
    const opener = tikTokMenuOpener();
    if (!opener) return false;
    const items = () => [...document.querySelectorAll('button[data-testid="tux-segment-item"]')].filter(shown);
    const wasOpen = items().length === 3;
    const close = () => !wasOpen && items().length && opener.click();
    try {
      if (!wasOpen) opener.click();
      let list = [];
      for (let i = 0; i < 15 && list.length !== 3; i++) {
        await sleep(200);
        list = items();
      }
      if (list.length !== 3) return close(), false;
      // Which one is chosen: TikTok keeps it in a cookie ("auto" = the device's).
      const cookie = (name) => (document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`)) || [])[1];
      const before = cookie('tiktok_webapp_theme_source') === 'auto' ? YT_DEVICE : cookie('tiktok_webapp_theme') === 'dark' ? YT_DARK : YT_LIGHT;
      if (before === pick) return close(), false;
      await beforePick(before);
      debug(`theme: picking ${['device', 'dark', 'light'][pick]} in TikTok’s Dark mode setting`);
      list[pick].click();
      await sleep(300);
      close();
      return true;
    } catch (_) {
      close();
      return false;
    }
  }

  // x.com: Settings › Accessibility, display and languages › Display ›
  // Background: "Default" or "Lights out", and "Use system setting". Its own
  // address, /i/display, opens it as a dialog over the page: opened that way
  // (no reload), picked, and closed again with Back.
  const xAppReady = () => (shown(document.querySelector('header[role="banner"]')) ? document.body : null);
  async function xTheme(pick, beforePick) {
    if (!xAppReady()) return false;
    const pushed = location.pathname !== '/i/display';
    const close = () => pushed && location.pathname === '/i/display' && history.back();
    try {
      if (pushed) {
        history.pushState(history.state, '', '/i/display');
        dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
      }
      let radios = [];
      for (let i = 0; i < 20 && radios.length < 2; i++) {
        await sleep(200);
        radios = [...document.querySelectorAll('input[name="background-picker"]')];
      }
      if (radios.length < 2) return close(), false;
      const dialog = radios[0].closest('[role="dialog"]') || document;
      const system = [...dialog.querySelectorAll('input[type="checkbox"]')].pop() || null;
      // First is the light one ("Default"), last the darkest ("Lights out"), whatever the language.
      const light = radios[0];
      const dark = radios[radios.length - 1];
      const before = system && system.checked ? YT_DEVICE : dark.checked ? YT_DARK : YT_LIGHT;
      if (before === pick) return close(), false;
      await beforePick(before);
      debug(`theme: picking ${['the system setting', 'Lights out', 'Default'][pick]} in x.com’s Display settings`);
      if (pick === YT_DARK) dark.click(); // turns "Use system setting" off by itself
      else {
        light.click();
        await sleep(300);
        if (pick === YT_DEVICE && system && !system.checked) system.click();
      }
      await sleep(400);
      close();
      return true;
    } catch (_) {
      close();
      return false;
    }
  }

  /** Sites whose own theme setting Play Nice uses (it's hidden in a menu there): how to reach it and pick in it. */
  function ownTheme() {
    if (onYouTubeSite) return { opener: ytMenuOpener, apply: youTubeTheme };
    if (onTikTokSite) return { opener: tikTokMenuOpener, apply: tikTokTheme };
    if (onXSite) return { opener: xAppReady, apply: xTheme };
    if (onRedditSite) return { opener: redditReady, apply: redditTheme };
    if (onVimeoSite) return { opener: vimeoMenuOpener, apply: vimeoTheme };
    if (onTwitchSite) return { opener: twitchMenuOpener, apply: twitchTheme };
    if (onRumbleSite) return { opener: rumbleOption, apply: rumbleTheme };
    if (onOdyseeSite) return { opener: odyseeButton, apply: odyseeTheme };
    if (onFacebookSite) return { opener: facebookMenuOpener, apply: facebookTheme };
    return null;
  }

  // Vimeo: a "Dark mode" switch in the menu under the round account button
  // at the top right (signed in or not). It switches at once, keeping the
  // choice as "dark" or "light" in theme-preference (local storage).
  function vimeoMenuOpener() {
    const list = [...document.querySelectorAll('header button[aria-haspopup="menu"]')].filter(shown);
    // The account button: the topmost one, with a picture rather than words.
    return list.filter((b) => !b.textContent.trim()).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0] || null;
  }
  async function vimeoTheme(pick, beforePick) {
    const opener = vimeoMenuOpener();
    if (!opener) return false;
    const darkSwitch = () => [...document.querySelectorAll('input[type="checkbox"]')].find((el) => {
      if (!shown(el.closest('label') || el)) return false;
      let row = el;
      for (let i = 0; i < 5 && row; i++) {
        row = row.parentElement;
        if (row && /\S/.test(row.textContent)) break;
      }
      return !!row && THEME_DARK_LABEL.test(row.textContent.trim());
    });
    const wasOpen = !!darkSwitch();
    const close = () => {
      if (wasOpen || !darkSwitch()) return;
      for (const t of [document.activeElement, document]) t && t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    };
    try {
      if (!wasOpen) opener.click();
      let sw = null;
      for (let i = 0; i < 15 && !sw; i++) {
        await sleep(200);
        sw = darkSwitch();
      }
      if (!sw) return close(), false;
      let saved = null;
      try {
        saved = JSON.parse(localStorage.getItem('theme-preference'));
      } catch (_) { /* not set, or not as expected */ }
      const before = saved === 'dark' ? YT_DARK : saved === 'light' ? YT_LIGHT : YT_DEVICE;
      if (before === pick || sw.checked === (pick === YT_DARK)) return close(), false;
      await beforePick(before);
      debug(`theme: switching Vimeo’s Dark mode ${pick === YT_DARK ? 'on' : 'off'}`);
      sw.click();
      // Back to how it was before Play Nice: no choice saved, so the device's again from the next page.
      if (pick === YT_DEVICE) {
        await sleep(300);
        try {
          localStorage.removeItem('theme-preference');
        } catch (_) { /* leave it */ }
      }
      await sleep(300);
      close();
      return true;
    } catch (_) {
      close();
      return false;
    }
  }

  // Facebook: account menu (your picture, top right) › "Display &
  // accessibility" › Dark mode: Off, On, Automatic (radio buttons named
  // dark-mode, in that order). It switches at once; the page says which is
  // on with __fb-dark-mode or __fb-light-mode on <html>.
  const FB_DISPLAY = /display|anzeige|affichage|pantalla|visualiza|exibi|tela|näyttö|afișa|表示|显示|顯示/i;
  function facebookMenuOpener() {
    // The account button: the one in the top bar with your picture in it.
    const list = [...document.querySelectorAll('[role="banner"] [role="button"]')].filter((b) => shown(b) && b.querySelector('svg image'));
    return list[list.length - 1] || null;
  }
  async function facebookTheme(pick, beforePick) {
    const opener = facebookMenuOpener();
    if (!opener) return false;
    const radios = () => [...document.querySelectorAll('input[type="radio"][name="dark-mode"]')].filter((r) => shown(r.closest('[role="dialog"]') || r));
    const escape = () => {
      for (const t of [document.activeElement, document]) t && t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    };
    let opened = false;
    const menuOpen = () => [...document.querySelectorAll('[role="dialog"]')].some((d) => shown(d) && (d.querySelector('input[name="dark-mode"], [role="menuitem"]')));
    // Closed the way it was opened: the picture again (an Escape from a
    // script doesn't always reach it); Escape only if it's still open after.
    const close = async () => {
      if (!opened || !menuOpen()) return;
      opener.click();
      await sleep(300);
      if (menuOpen()) escape();
    };
    try {
      if (radios().length !== 3) {
        opened = true;
        opener.click();
        let item = null;
        for (let i = 0; i < 15 && !item; i++) {
          await sleep(200);
          item = [...document.querySelectorAll('[role="dialog"] [role="menuitem"]')].find((m) => shown(m) && FB_DISPLAY.test(m.textContent));
        }
        if (!item) return close(), false;
        item.click();
      }
      let list = [];
      for (let i = 0; i < 15 && list.length !== 3; i++) {
        await sleep(200);
        list = radios();
      }
      if (list.length !== 3) return close(), false;
      // Off, On, Automatic.
      const at = { [YT_LIGHT]: 0, [YT_DARK]: 1, [YT_DEVICE]: 2 };
      const now = list.findIndex((r) => r.checked);
      const before = now === 1 ? YT_DARK : now === 2 ? YT_DEVICE : YT_LIGHT;
      if (before === pick) return close(), false;
      await beforePick(before);
      debug(`theme: picking ${['Automatic', 'On', 'Off'][pick]} in Facebook’s Dark mode`);
      list[at[pick]].click();
      await sleep(400);
      close();
      return true;
    } catch (_) {
      close();
      return false;
    }
  }

  // Odysee: a moon/sun button in the header, named for the theme it gives
  // ("Dark" while light). The page says which is on: <html theme="dark">.
  function odyseeButton() {
    const el = [...document.querySelectorAll('header button')].find((b) => {
      const name = b.getAttribute('aria-label') || b.getAttribute('title') || '';
      return THEME_DARK_LABEL.test(name) || THEME_LIGHT_LABEL.test(name);
    });
    return shown(el) ? el : null;
  }
  async function odyseeTheme(pick, beforePick) {
    const btn = odyseeButton();
    if (!btn) return false;
    const before = document.documentElement.getAttribute('theme') === 'dark' ? YT_DARK : YT_LIGHT;
    if (before === (pick === YT_DARK ? YT_DARK : YT_LIGHT)) return false;
    await beforePick(before);
    debug(`theme: pressing Odysee’s “${btn.getAttribute('aria-label') || btn.title}”`);
    btn.click();
    return true;
  }

  // Rumble: Appearance (account menu): "System Default", "Light Theme",
  // "Dark Theme". The three buttons are in the page even with the menu shut,
  // and a click on one switches at once: no menu to open.
  const RUMBLE_OPTIONS = { [YT_DEVICE]: 'system', [YT_DARK]: 'dark', [YT_LIGHT]: 'light' };
  const rumbleOption = (name) =>
    document.querySelector(name ? `button.theme-option[data-theme-option="${name}"]` : 'button.theme-option[data-theme-option]');
  async function rumbleTheme(pick, beforePick) {
    const btn = rumbleOption(RUMBLE_OPTIONS[pick]);
    if (!btn) return false;
    const chosen = [...document.querySelectorAll('button.theme-option[data-theme-option]')].find((b) => b.classList.contains('is-selected'));
    const now = chosen && chosen.getAttribute('data-theme-option');
    const before = now === 'dark' ? YT_DARK : now === 'light' ? YT_LIGHT : YT_DEVICE;
    if (before === pick) return false;
    await beforePick(before);
    debug(`theme: picking Rumble’s ${RUMBLE_OPTIONS[pick]} theme`);
    btn.click();
    return true;
  }

  // Twitch: "Dark Theme" in the menu under the account button (top right,
  // signed in or not). It switches at once, keeping it as twilight.theme
  // (1 dark, 0 light) in local storage and tw-root--theme-dark on <html>.
  // There's no "the device's" choice: light is what it goes back to.
  function twitchMenuOpener() {
    const el = document.querySelector('[data-a-target="user-menu-toggle"]');
    return shown(el) ? el : null;
  }
  async function twitchTheme(pick, beforePick) {
    const opener = twitchMenuOpener();
    if (!opener) return false;
    const input = () => {
      const el = document.querySelector('[data-a-target="dark-mode-toggle"] input[type="checkbox"]');
      return el && shown(el.closest('[data-a-target="dark-mode-toggle"]')) ? el : null;
    };
    const wasOpen = !!input();
    const close = () => !wasOpen && input() && opener.click();
    try {
      if (!wasOpen) opener.click();
      let sw = null;
      for (let i = 0; i < 15 && !sw; i++) {
        await sleep(200);
        sw = input();
      }
      if (!sw) return close(), false;
      const want = pick === YT_DARK;
      if (sw.checked === want) return close(), false;
      await beforePick(sw.checked ? YT_DARK : YT_LIGHT);
      debug(`theme: switching Twitch’s Dark Theme ${want ? 'on' : 'off'}`);
      sw.click(); // the switch's own checkbox: the box around it doesn't answer clicks
      await sleep(300);
      close();
      return true;
    } catch (_) {
      close();
      return false;
    }
  }

  // Reddit's Display Mode (avatar menu): Auto, Light or Dark. It keeps the
  // choice in its "theme" cookie (2 dark, 1 light, 0 Auto) and shows it as
  // theme-dark / theme-light on <html> (neither for Auto): Play Nice does the same two
  // things, so it switches at once, without the menu or a reload.
  const REDDIT_THEME = { [YT_DEVICE]: '0', [YT_DARK]: '2', [YT_LIGHT]: '1' };
  const redditReady = () => document.documentElement;
  async function redditTheme(pick, beforePick) {
    const now = (document.cookie.match(/(?:^|;\s*)theme=([^;]*)/) || [])[1];
    const before = now === '2' ? YT_DARK : now === '1' ? YT_LIGHT : YT_DEVICE;
    if (before === pick) return false;
    await beforePick(before);
    const year = 365 * 24 * 3600;
    const domain = location.hostname.replace(/^.*?(reddit\.com)$/, '.$1');
    document.cookie = `theme=${REDDIT_THEME[pick]}; domain=${domain}; path=/; max-age=${year}; samesite=lax`;
    const cl = document.documentElement.classList;
    cl.toggle('theme-dark', pick === YT_DARK);
    cl.toggle('theme-light', pick === YT_LIGHT);
    debug(`theme: Reddit set to ${['Auto', 'Dark', 'Light'][pick]}`);
    return true;
  }

  // Signs of the theme the page is in: attributes and classes on <html> and
  // <body> (Odysee's <html theme="dark">, YouTube's <html dark>), else the
  // colors showing behind what's on screen.
  const THEME_ATTRS = ['theme', 'data-theme', 'data-mode', 'data-color-mode', 'data-color-scheme', 'data-bs-theme', 'data-appearance', 'data-scheme'];
  const DARK_CLASS = /^(?:dark|night|dark-?mode|dark-?theme|theme-?dark|mode-?dark|is-?dark|darkmode)$/i;
  const LIGHT_CLASS = /^(?:light|day|light-?mode|light-?theme|theme-?light|mode-?light|is-?light|lightmode)$/i;
  function themeMarker() {
    // YouTube: <html dark> in its dark theme, nothing in its light one (the
    // page itself is no guide: a video in theater view fills most of it).
    if (onYouTubeSite) return document.documentElement.hasAttribute('dark');
    // Twitch: tw-root--theme-dark or -light on <html>; Facebook: __fb-dark-mode or __fb-light-mode.
    const own = /(?:^|\s)(?:tw-root--theme-|__fb-)(dark|light)(?:-mode)?(?=\s|$)/.exec(document.documentElement.className);
    if (own) return own[1] === 'dark';
    for (const el of [document.documentElement, document.body]) {
      if (!el) continue;
      for (const a of THEME_ATTRS) {
        const v = el.getAttribute(a);
        if (!v) continue;
        if (/dark|night/i.test(v)) return true;
        if (/light|day/i.test(v)) return false;
      }
      if (el.hasAttribute('dark')) return true;
      for (const c of el.classList) {
        if (DARK_CLASS.test(c)) return true;
        if (LIGHT_CLASS.test(c)) return false;
      }
    }
    return null;
  }
  function pageIsDark() {
    const m = themeMarker();
    if (m != null) return m;
    // What's behind a few spots on screen: the first solid background up
    // from each. Not spots on a video, its player or a picture: those are
    // dark or bright whatever the page's theme.
    const players = new Set();
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect();
      if (r.width >= MIN_OVERLAY_W && r.height >= MIN_OVERLAY_H) players.add(playerAround(v));
    }
    let dark = 0;
    let seen = 0;
    spots: for (const [fx, fy] of [[0.5, 0.5], [0.15, 0.3], [0.85, 0.3], [0.5, 0.85], [0.5, 0.08], [0.15, 0.7], [0.85, 0.7]]) {
      let el = document.elementFromPoint(innerWidth * fx, innerHeight * fy);
      if (el && el.closest('video, img, picture, canvas, iframe, svg')) continue;
      for (let n = el; n; n = n.parentElement) if (players.has(n)) continue spots;
      let c = null;
      for (; el; el = el.parentElement) {
        if (el.localName.startsWith('playnice-')) continue;
        const rgba = colorRGBA(getComputedStyle(el).backgroundColor);
        if (rgba && rgba[3] >= 0.6) {
          c = rgba;
          break;
        }
      }
      seen++;
      if (c ? luminance(c) < 0.08 : false) dark++; // nothing solid: the browser's white
    }
    return seen > 0 && dark * 2 > seen;
  }
  /** The site's own theme switch for going dark (or light), as { el, label }, or null. */
  function themeButton(toDark) {
    const on = (el) => el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-checked') === 'true' || el.checked === true;
    const list = pageControls('button, [role="button"], [role="switch"], [role="menuitemradio"], [role="menuitemcheckbox"], input[type="checkbox"]')
      .filter((c) => !c.el.closest('playnice-overlay') && c.el.getBoundingClientRect().width > 0)
      .map((c) => ({ el: c.el, parts: c.label.split(' | '), label: c.label.split(' | ').find(Boolean) || '' }));
    const has = (c, re) => c.parts.some((p) => re.test(p));
    const gives = toDark ? THEME_DARK_LABEL : THEME_LIGHT_LABEL;
    const other = toDark ? THEME_LIGHT_LABEL : THEME_DARK_LABEL;
    return (
      // Says it gives that theme (and isn't a switch for it that's on already).
      list.find((c) => has(c, gives) && !has(c, other) && !(toDark && on(c.el))) ||
      list.find((c) => has(c, THEME_TOGGLE_LABEL)) ||
      // Going light: a "Dark mode" switch that's on.
      (!toDark && list.find((c) => has(c, THEME_DARK_LABEL) && on(c.el))) ||
      null
    );
  }

  /** The colors flipped (or not), with what goes with it. */
  function setFlip(on) {
    if (on === flipping) return;
    flipping = on;
    try {
      chrome.runtime.sendMessage({ type: 'playnice-dark', on, shade: darkShade }).catch(() => {});
    } catch (_) { /* the extension was reloaded: this copy of the script is orphaned */ }
    if (darkObserver) darkObserver.disconnect();
    darkObserver = null;
    if (on) {
      // Pages change what's dark by adding parts and switching classes (a
      // menu opening, a player growing): look again after those.
      darkObserver = new MutationObserver((records) => {
        darkQuick(records);
        darkSoon();
      });
      darkObserver.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['class', 'style'] });
      addEventListener('resize', darkSoon);
      // Videos that load, start or change size don't change the page's parts,
      // so the observer never hears of them: Snapchat's cards were sized and
      // playing only after the first look, and their words stayed flipped.
      for (const type of DARK_MEDIA_EVENTS) document.addEventListener(type, darkSoon, true);
      addEventListener('scroll', darkSoon, { capture: true, passive: true });
      document.addEventListener('fullscreenchange', darkScan);
    } else {
      document.removeEventListener('fullscreenchange', darkScan);
      removeEventListener('resize', darkSoon);
      for (const type of DARK_MEDIA_EVENTS) document.removeEventListener(type, darkSoon, true);
      removeEventListener('scroll', darkSoon, { capture: true });
    }
    darkScan();
  }
  /** The "darkShade" setting changed: a flipped page takes the new shade now. */
  function setDarkShade(shade) {
    if (shade === darkShade) return;
    const was = darkShade;
    darkShade = shade;
    DARK_FLIP = S.darkShade(shade).back;
    DARK_PAGE = S.darkShade(shade).page;
    if (!flipping) return;
    try {
      chrome.runtime.sendMessage({ type: 'playnice-dark', on: true, shade }).catch(() => {});
      chrome.runtime.sendMessage({ type: 'playnice-dark', on: false, shade: was }).catch(() => {});
    } catch (_) { /* the extension was reloaded: this copy of the script is orphaned */ }
    for (const el of darkFlipped) el.style.setProperty('filter', DARK_FLIP, 'important');
    for (const el of darkReflipped) el.style.setProperty('filter', DARK_PAGE, 'important');
    darkScan(); // colors given for the old shade: worked out again
  }
  function darkSoon() {
    if (darkScanTimer) return;
    darkScanTimer = setTimeout(() => {
      darkScanTimer = 0;
      darkScan();
    }, Math.max(0, darkScanAt + DARK_SCAN_MS - performance.now()));
  }
  /** The element around `video` that holds its controls: its highest ancestor about its size. */
  function playerAround(video) {
    const vr = video.getBoundingClientRect();
    let player = video;
    for (let n = video.parentElement, i = 0; n && n !== document.body && i < 8; n = n.parentElement, i++) {
      const r = n.getBoundingClientRect();
      if (r.width > vr.width + 80 || r.height > vr.height + 140) break;
      player = n;
    }
    return player;
  }
  /** Pictures, canvases and videos big enough to be a player's backdrop, with their boxes. */
  function bigMedia() {
    const list = [];
    for (const el of document.querySelectorAll('img, canvas, video, [style*="background-image"]')) {
      const r = el.getBoundingClientRect();
      if (r.width >= MIN_OVERLAY_W && r.height >= MIN_OVERLAY_H) list.push({ el, area: r.width * r.height });
    }
    return list;
  }
  /**
   * The player and everything laid over its picture: up from `player`, the
   * outermost part (below <body>) that a picture or video fills almost all
   * of. TikTok shows each video on a blurred copy of itself, with the
   * caption, the account and the controls over that: all of it stays as the
   * site made it, like the video, rather than the words turning dark.
   */
  function mediaArea(player, video, backdrops) {
    const vr = video.getBoundingClientRect();
    let best = player;
    for (let n = player.parentElement, i = 0; n && n !== document.body && i < 12; n = n.parentElement, i++) {
      const r = n.getBoundingClientRect();
      const area = r.width * r.height;
      if (!area) continue; // a wrapper with no height of its own (TikTok's)
      if (area > vr.width * vr.height * 4) break;
      if (backdrops.some((b) => b.area >= area * 0.9 && n.contains(b.el))) best = n;
    }
    return best;
  }
  // Colors as the page gives them, any format (Udemy's are oklch(…)), read
  // through a 1×1 canvas as sRGB [r, g, b, alpha], once each.
  const colorCache = new Map();
  let colorCtx = null;
  function colorRGBA(c) {
    if (!c || c === 'transparent') return null;
    if (colorCache.has(c)) return colorCache.get(c);
    let rgba = null;
    const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/.exec(c);
    if (m) rgba = [+m[1], +m[2], +m[3], m[4] == null ? 1 : m[5] ? m[4] / 100 : +m[4]];
    else {
      try {
        if (!colorCtx) colorCtx = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
        colorCtx.clearRect(0, 0, 1, 1);
        colorCtx.fillStyle = '#0000';
        colorCtx.fillStyle = c;
        colorCtx.fillRect(0, 0, 1, 1);
        const d = colorCtx.getImageData(0, 0, 1, 1).data;
        rgba = [d[0], d[1], d[2], d[3] / 255];
      } catch (_) { /* no canvas here: unknown, then */ }
    }
    if (colorCache.size < 500) colorCache.set(c, rgba);
    return rgba;
  }
  const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const luminance = (rgba) => 0.2126 * lin(rgba[0]) + 0.7152 * lin(rgba[1]) + 0.0722 * lin(rgba[2]);
  /** A color the site chose dark: mostly opaque and dim ("rgb(28, 29, 31)", "oklch(0.2 0.01 285)"): about #4d4d4d and darker. */
  function isDarkColor(c) {
    const rgba = colorRGBA(c);
    return !!rgba && rgba[3] >= 0.6 && luminance(rgba) < 0.08;
  }
  /** The page's own background (body, or html behind a see-through body) dark already. */
  function pageDarkAlready() {
    const bodyBg = getComputedStyle(document.body).backgroundColor;
    const clear = /transparent|rgba\([^)]*[,/]\s*0\)/.test(bodyBg);
    return isDarkColor(bodyBg) || (clear && isDarkColor(getComputedStyle(document.documentElement).backgroundColor));
  }
  /**
   * A picture the site's stylesheet puts behind a part (CSS sprites: icons,
   * star ratings, badges). Pictures given in the part's own style attribute
   * are flipped back by background.js's stylesheet already.
   */
  const stylePicture = (el, cs) => cs.backgroundImage !== 'none' && cs.backgroundImage.includes('url(') && !el.style.backgroundImage && el !== document.body;
  /** Small enough to be a picture on the page, not its backdrop (a texture behind it all). */
  const pictureSize = (r) => r.width > 0 && r.height > 0 && r.width * r.height < innerWidth * innerHeight * 0.4;
  // Colors. The page is flipped with a plain invert, which loses no color: whatever is flipped back (pictures,
  // videos, players, parts already dark, buttons in a strong color) comes
  // out just as the site made it. Plainly inverted, though, a color turns to
  // its opposite (blue links orange), so each part with a color of its own
  // (text, background, outline, an icon's fill) is given, in its style, the
  // one that comes out as the site's with its lightness turned round and its
  // hue kept: blue links a lighter blue, a dark red price a light red.
  //
  // Gray shades: backgrounds and outlines are given a gray that comes out
  // lighter once inverted (white → the shade's gray), so the page is gray
  // while pictures and videos, which only get the invert and its undoing,
  // stay exactly as they are.
  //
  // Cards on a backdrop. Many pages lay white cards on a light gray backdrop
  // (Amazon: #e3e6e6 behind its white boxes). Flipped as they are, that's
  // black cards on dark gray: the wrong way round for a dark theme, where
  // what's in front is the lighter. So the backdrop is given white (flipped,
  // the darkest: the shade itself) and white parts on it a light gray
  // (flipped, a little lighter than the backdrop).
  //
  // Inside a part flipped back (a dark header), big light parts (Amazon's
  // white department bar and search box) are flipped again, so they're dark
  // like the rest of the page. Whether a part shows flipped or as the site
  // made it goes by how many flips are round it: even, it's the page's.
  //
  // All of it is put back as the site had it when the page goes light again.
  /** A gray (0–255) that comes out, inverted, as the shade dims it (white → the shade's gray). */
  const shadeGray = (v) => {
    const g = Math.round(v * S.darkShade(darkShade).dim);
    return `rgb(${g}, ${g}, ${g})`;
  };
  const backdropBg = () => shadeGray(255); // the darkest: the shade itself
  const cardBg = () => shadeGray(235); // a step lighter
  const darkInline = new Map(); // el → Map(prop → { was: [value, priority] in its own style, site: the site's color, value: ours, set: ours as read back })
  const darkReflipped = new Set(); // light parts inside a flipped-back one, flipped again
  let darkBackdrops = [];
  let darkSplit = new Set(); // parts split round a position:fixed one: their children kept one by one
  let darkHoldsFixed = new Set(); // parts holding a position:fixed one, as darkScan last found them
  const NOT_CARDS = 'img, video, canvas, iframe, embed, object, svg, picture, input[type="checkbox"], input[type="radio"]';
  /** The color the site gives `el` for `prop` (not the one Play Nice gave it), from `now` (computed). */
  function siteValue(el, prop, now) {
    const r = darkInline.has(el) && darkInline.get(el).get(prop);
    return r && el.style.getPropertyValue(prop) === r.set ? r.site : now;
  }
  function setInline(el, prop, value, site) {
    let m = darkInline.get(el);
    if (!m) darkInline.set(el, (m = new Map()));
    let r = m.get(prop);
    const ours = r && el.style.getPropertyValue(prop) === r.set;
    if (ours && r.value === value) {
      r.site = site;
      return;
    }
    if (!ours) r = { was: [el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)] };
    el.style.setProperty(prop, value, 'important');
    Object.assign(r, { site, value, set: el.style.getPropertyValue(prop) });
    m.set(prop, r);
    settleColors(el); // shown at once, not faded in from the site's color
  }
  // Colors a part fades between (CSS transitions), and what a transition names for them.
  const FADING_COLORS = new Set(['background-color', 'color', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color', 'outline-color', 'fill', 'stroke']);
  /**
   * A part's color fades run to their end now, so its computed colors are
   * the ones it's headed for. Read mid-fade, a color is partway from the one
   * Play Nice gave it: Instagram's side menu fades its background in on
   * hover, and was given a lighter gray from its own last gray each time.
   */
  function settleColors(el) {
    if (!el.getAnimations) return;
    for (const a of el.getAnimations()) if (FADING_COLORS.has(a.transitionProperty)) a.finish();
  }
  function releaseInline(el, prop, restore = true) {
    const m = darkInline.get(el);
    const r = m && m.get(prop);
    if (!r) return;
    m.delete(prop);
    if (!m.size) darkInline.delete(el);
    if (!restore || !el.isConnected || el.style.getPropertyValue(prop) !== r.set) return; // the site has set its own since
    if (r.was[0]) el.style.setProperty(prop, r.was[0], r.was[1]);
    else el.style.removeProperty(prop);
  }
  const releaseAll = (el, restore = true) => {
    if (darkInline.has(el)) for (const prop of [...darkInline.get(el).keys()]) releaseInline(el, prop, restore);
  };
  /** A light gray behind the page's parts (not white, and lighter than the gray around a product picture's box). */
  const isBackdropColor = (rgba) => !!rgba && rgba[3] >= 0.95 && luminance(rgba) >= 0.5 && luminance(rgba) <= 0.9;
  const isWhiteColor = (rgba) => !!rgba && rgba[3] >= 0.95 && luminance(rgba) >= 0.97;
  const isLightColor = (rgba) => !!rgba && rgba[3] >= 0.9 && luminance(rgba) >= 0.5;
  /** Most of the page: what a backdrop is. */
  const backdropSize = (r) => r.width >= innerWidth * 0.6 && r.height >= innerHeight * 0.5;
  /** Big enough, inside a flipped-back part, to flip again (a bar, a search box; not a small white pill). */
  const reflipSize = (r) => r.width >= Math.min(300, innerWidth * 0.2) && r.height >= 24;
  const chroma = (rgba) => Math.max(rgba[0], rgba[1], rgba[2]) - Math.min(rgba[0], rgba[1], rgba[2]);
  /** A color, not a gray (grays come out right from the invert alone). */
  const isChromatic = (rgba) => !!rgba && rgba[3] > 0.05 && chroma(rgba) >= 24;
  /** A strong color (Amazon's yellow, orange and blue buttons): kept as it is. */
  const isVividColor = (rgba) => !!rgba && rgba[3] >= 0.9 && chroma(rgba) >= 115;
  /** About a button's size (not a banner in that color). */
  const buttonSize = (r) => r.height >= 14 && r.height <= 90 && r.width <= 700 && r.width * r.height <= innerWidth * innerHeight * 0.08;
  // hue-rotate(180deg) as CSS has it: turns a color's lightness round keeping its hue, roughly.
  const HUE180 = [[-0.574, 1.43, 0.144], [0.426, 0.43, 0.144], [0.426, 1.43, -0.856]];
  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  /** The color to give so that, through the page's filter (inverted), it shows as `target` (0–1 each). */
  function preFilter(target, alpha) {
    const c = target.map((t) => Math.round(clamp01(1 - t) * 255));
    return alpha >= 1 ? `rgb(${c[0]}, ${c[1]}, ${c[2]})` : `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${Math.round(alpha * 1000) / 1000})`;
  }
  /** `rgba` with its lightness turned round (light dimmed to the shade's gray) and its hue kept, given so it shows that way. */
  function darkVersion(rgba) {
    const dim = S.darkShade(darkShade).dim;
    const x = rgba.slice(0, 3).map((v) => 1 - (dim * v) / 255);
    return preFilter(HUE180.map((row) => clamp01(row[0] * x[0] + row[1] * x[1] + row[2] * x[2])), rgba[3]);
  }
  /** `rgba` given so it shows just as it is. */
  const asItIs = (rgba) => preFilter(rgba.slice(0, 3).map((v) => v / 255), rgba[3]);
  /**
   * The colors to give a part that shows flipped with the page: { prop: { value, site } }.
   * `pcs`: its parent's computed style (text and fill it only inherits are left
   * to the parent), or null where the parent shows as the site made it.
   */
  function colorWants(el, cs, pcs, out = new Map()) {
    const bg = siteValue(el, 'background-color', cs.backgroundColor);
    const bga = colorRGBA(bg);
    const gray = S.darkShade(darkShade).dim < 1; // grays too, for the gray shades
    if (bga && bga[3] > 0.05 && (gray || isChromatic(bga))) out.set('background-color', { value: darkVersion(bga), site: bg });
    if (!pcs || cs.color !== pcs.color) {
      const c = siteValue(el, 'color', cs.color);
      const ca = colorRGBA(c);
      if (isChromatic(ca)) out.set('color', { value: darkVersion(ca), site: c });
    }
    if (parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none') {
      const b = siteValue(el, 'border-color', cs.borderTopColor);
      const same = darkInline.has(el) && darkInline.get(el).has('border-color') ? true
        : cs.borderRightColor === b && cs.borderBottomColor === b && cs.borderLeftColor === b;
      const ba = same && colorRGBA(b);
      if (ba && ba[3] > 0.05 && (gray || isChromatic(ba))) {
        // A strong outline round a button (Amazon's yellow-ringed quantity box): its own color.
        const exact = isVividColor(ba) && buttonSize(el.getBoundingClientRect());
        out.set('border-color', { value: exact ? asItIs(ba) : darkVersion(ba), site: b });
      }
    }
    // An outline in the page's color, squaring off a rounded part's corners
    // against the page (Instagram's chat bubbles: a thick white outline drawn
    // inside): dimmed with the page's backgrounds, or its corners show.
    const oa = outlineRGBA(el, cs);
    if (oa && (gray || isChromatic(oa))) out.set('outline-color', { value: darkVersion(oa), site: siteValue(el, 'outline-color', cs.outlineColor) });
    if (el instanceof SVGElement) {
      for (const [prop, key] of [['fill', 'fill'], ['stroke', 'stroke']]) {
        if (pcs && cs[key] === pcs[key]) continue;
        const v = siteValue(el, prop, cs[key]);
        const a = v.startsWith('rgb') && colorRGBA(v);
        if (isChromatic(a)) out.set(prop, { value: darkVersion(a), site: v });
      }
    }
    // Its ::before and ::after, asked only of parts with a background of their
    // own (asking every part would cost the page a lot): a bubble's tail drawn
    // in its color (Instagram's note bubble: its dots are an ::after and its
    // shadow). Out of reach of a style attribute: given through variables the
    // stylesheet (background.js) puts on them.
    if (bga && bga[3] > 0.05) for (const ps of ['before', 'after']) pseudoWants(el, ps, gray, out);
    return out;
  }
  /** Colors for a part's ::before or ::after (`ps`), set on the part as --playnice-<ps>-bg and --playnice-<ps>-shadow. */
  function pseudoWants(el, ps, gray, out) {
    const pcs = getComputedStyle(el, `::${ps}`);
    if (pcs.content === 'none' || pcs.content === 'normal') return;
    const wanted = (rgba) => !!rgba && rgba[3] > 0.05 && (gray || isChromatic(rgba));
    const bgKey = `--playnice-${ps}-bg`;
    const bg = siteValue(el, bgKey, pcs.backgroundColor);
    const bga = colorRGBA(bg);
    if (wanted(bga)) out.set(bgKey, { value: darkVersion(bga), site: bg });
    const shKey = `--playnice-${ps}-shadow`;
    const sh = siteValue(el, shKey, pcs.boxShadow);
    if (sh === 'none') return;
    let changed = false;
    const value = sh.replace(/rgba?\([^)]*\)/g, (c) => {
      const ca = colorRGBA(c);
      if (!wanted(ca)) return c;
      changed = true;
      return darkVersion(ca);
    });
    if (changed) out.set(shKey, { value, site: sh });
  }
  /** A part's solid outline color as the site gave it ([r, g, b, a]), or null. */
  function outlineRGBA(el, cs) {
    if (cs.outlineStyle === 'none' || !(parseFloat(cs.outlineWidth) > 0)) return null;
    const a = colorRGBA(siteValue(el, 'outline-color', cs.outlineColor));
    return a && a[3] > 0.05 ? a : null;
  }
  /**
   * A part kept as the site made it with a light outline in the page's color
   * (Instagram's blue bubble): the outline given the page's dark gray as it
   * shows, so its corners match the page round it. `wants` gets the color.
   */
  function keptOutline(el, cs, wants) {
    const oa = outlineRGBA(el, cs);
    if (!oa || isChromatic(oa) || !isLightColor(oa)) return wants;
    const dim = S.darkShade(darkShade).dim;
    const v = Math.round(255 - (dim * (oa[0] + oa[1] + oa[2])) / 3);
    wants.set('outline-color', { value: `rgb(${v}, ${v}, ${v})`, site: siteValue(el, 'outline-color', cs.outlineColor) });
    return wants;
  }
  /** Wide and tall enough to count as a dark part of the page (not a button or a badge). */
  const darkPartSize = (r) => r.width >= Math.min(400, innerWidth * 0.3) && r.height >= 40;
  // Emoji are text, drawn in color by the emoji font: flipped with the page,
  // a red heart shows cyan and yellow faces blue (Instagram's reactions). Parts
  // holding nothing but emoji are kept as the site made them. Emoji in among
  // words stay flipped: setting them apart would mean changing the page's text.
  // An emoji here is one drawn in color: Emoji_Presentation, or any pictograph
  // with VS16 (❤️), or a flag; skin tones, ZWJ sequences and keycaps ride along.
  // Not digits, #, *, ©, ™ alone: those are drawn as plain text.
  const EMOJI_ONLY = /^(?:\s|\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F|[\u{1F1E6}-\u{1F1FF}]|[0-9#*]\uFE0F?\u20E3|\p{Emoji_Modifier}|[\u200D\uFE0F]|[\u{E0020}-\u{E007F}])+$/u;
  const HAS_EMOJI = /\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F|[\u{1F1E6}-\u{1F1FF}]|\u20E3/u;
  /**
   * Holds only emoji, nothing else: no other parts, a see-through background
   * (flipped back, a background shows its light self), and not text being typed.
   */
  function emojiOnly(el, bg) {
    if (el.childElementCount || el.isContentEditable) return false;
    const t = el.textContent;
    if (!t || t.length > 40 || !HAS_EMOJI.test(t) || !EMOJI_ONLY.test(t)) return false;
    const rgba = colorRGBA(bg);
    return !rgba || rgba[3] < 0.05;
  }
  /** Kept as the site made it (its background): dark, a picture, a strong-colored button, emoji. */
  function keepFor(el, cs, bg, kept) {
    if (emojiOnly(el, bg)) return true;
    const rgba = colorRGBA(bg);
    // Kept already: stays so while its background is dark at all, whatever
    // its size now. Instagram's reel view fades its backdrop out and shrinks
    // as it closes, and hides its feed while it's open; let go then, they'd
    // show white for the rest of it.
    if (kept) return (!!rgba && rgba[3] > 0 && luminance(rgba) < 0.08) || stylePicture(el, cs) || isVividColor(rgba);
    if (isDarkColor(bg)) return darkPartSize(el.getBoundingClientRect());
    if (stylePicture(el, cs)) return pictureSize(el.getBoundingClientRect());
    if (isVividColor(rgba)) return buttonSize(el.getBoundingClientRect());
    return false;
  }
  /** Flipped an odd number of times round it (not counting the page's own): showing as the site made it. */
  function oddFlips(el) {
    let odd = false;
    for (let n = el; n; n = n.parentElement) if (darkFlipped.has(n) || darkReflipped.has(n)) odd = !odd;
    return odd;
  }
  /**
   * Parts just added (or just given a class) sorted out right away, in the
   * observer's callback, which runs before the page is drawn again. Left
   * for darkScan, they'd show wrong until it next ran: Instagram's reel view
   * flashed white as it opened, and new links showed in their opposite color.
   * darkScan still checks the lot a moment later.
   */
  // The color declarations in a style attribute, to tell a color change from the many that aren't (animations).
  const COLOR_DECL = /(?:^|;)\s*(?:background(?:-color)?|color|border(?:-[a-z]+)*|outline(?:-color)?|fill|stroke)\s*:[^;]*/g;
  const colorDecls = (style) => (style && style.match(COLOR_DECL) || []).join(';');
  const DARK_QUICK_MAX = 400; // elements looked at per callback, so a big change doesn't hold up the page
  function darkQuick(records) {
    if (!flipping || !document.body || document.fullscreenElement) return;
    // The page's own background turned dark or back (Instagram's goes dark
    // while a reel is open, and white again as it closes): sort it all out now,
    // not up to DARK_SCAN_MS later, with the whole page the wrong way round.
    if (pageDarkAlready() !== darkFlipped.has(document.body)) return darkScan();
    if (darkFlipped.has(document.body)) return;
    // Parts kept that aren't any more, or are gone: let go now too.
    // Not players: they're kept for what they are, whatever their background.
    for (const el of darkFlipped) {
      if (darkPlayers.has(el) && el.isConnected) continue;
      // Kept for being inside a split part, whatever its own background (Amazon's
      // header row is a see-through wrapper): darkScan decides those.
      if (el.isConnected && darkSplit.has(el.parentElement)) continue;
      if (el.isConnected) {
        const cs = getComputedStyle(el);
        if (keepFor(el, cs, siteValue(el, 'background-color', cs.backgroundColor), true)) continue;
      }
      if (el.style.getPropertyValue('filter') === DARK_FLIP) el.style.removeProperty('filter');
      releaseInline(el, 'outline-color'); // the kept part's outline: the page's colors are worked out for it next look
      darkFlipped.delete(el);
    }
    let budget = DARK_QUICK_MAX;
    let rescan = false;
    const restyled = new Set(); // parts looked at for colors put in their style, once per callback
    const check = (el) => {
      if (darkFlipped.has(el) || darkReflipped.has(el) || el.localName.startsWith('playnice-')) return;
      settleColors(el);
      const cs = getComputedStyle(el);
      // A fixed part inside one with a filter (or one holding such a part):
      // darkScan sorts it out, splitting the part round it.
      if (cs.position === 'fixed') {
        for (let n = el.parentElement; n; n = n.parentElement) if (darkFlipped.has(n) || darkReflipped.has(n)) { rescan = true; break; }
        return;
      }
      const bg = siteValue(el, 'background-color', cs.backgroundColor);
      if (oddFlips(el.parentElement)) {
        // Inside a flipped-back part: a big light one is flipped again.
        if (!el.style.getPropertyValue('filter') && isLightColor(colorRGBA(bg)) && !el.matches(NOT_CARDS) && reflipSize(el.getBoundingClientRect()) && !holdsFixedChild(el)) {
          el.style.setProperty('filter', DARK_PAGE, 'important');
          darkReflipped.add(el);
        }
        return;
      }
      if (!el.style.getPropertyValue('filter') && keepFor(el, cs, bg, false)) {
        if (holdsFixedChild(el)) { rescan = true; return; }
        releaseAll(el);
        el.style.setProperty('filter', DARK_FLIP, 'important');
        darkFlipped.add(el);
        for (const [prop, { value, site }] of keptOutline(el, cs, new Map())) setInline(el, prop, value, site);
        return;
      }
      const reflipParent = darkReflipped.has(el.parentElement);
      const wants = colorWants(el, cs, el.parentElement && !reflipParent ? getComputedStyle(el.parentElement) : null);
      // A new white part on the backdrop: a card now, not black until the next look.
      if (darkBackdrops.length && cardOnBackdrop(el, cs)) wants.set('background-color', { value: cardBg(), site: bg });
      for (const [prop, { value, site }] of wants) setInline(el, prop, value, site);
    };
    for (const r of records) {
      if (budget <= 0) break;
      if (r.type === 'attributes') {
        const t = r.target;
        if (t.nodeType !== 1 || !t.isConnected) continue;
        if (r.attributeName === 'style') {
          // A part kept whose style the page just rewrote, taking our filter with it: back on now.
          if (darkFlipped.has(t) && t.style.getPropertyValue('filter') !== DARK_FLIP) t.style.setProperty('filter', DARK_FLIP, 'important');
          if (darkReflipped.has(t) && t.style.getPropertyValue('filter') !== DARK_PAGE) t.style.setProperty('filter', DARK_PAGE, 'important');
          // Colors of ours the page wrote over: the site's new ones, given their dark version.
          const m = darkInline.get(t);
          if (m && [...m].some(([prop, rc]) => t.style.getPropertyValue(prop) !== rc.set)) {
            for (const [prop, rc] of [...m]) if (t.style.getPropertyValue(prop) !== rc.set) releaseInline(t, prop, false);
            budget--;
            check(t);
          } else if (!restyled.has(t) && colorDecls(r.oldValue) !== colorDecls(t.getAttribute('style'))) {
            // A color the site just put in a part's style (Instagram's side
            // menu gets its background so as it opens): given its dark
            // version now, not shown flipped until the next look.
            restyled.add(t);
            budget--;
            check(t);
          }
          continue; // style changes come many a second (animations): only the above for those
        }
        if (r.attributeName === 'class') {
          // A new class may bring new colors: ours off, and looked at afresh.
          releaseAll(t);
          budget--;
          check(t);
        }
        continue;
      }
      for (const n of r.addedNodes) {
        // A new video (TikTok's next one, as you scroll): its player and what's
        // laid over it, sorted out now rather than shown flipped for a moment.
        if (n.nodeType === 1 && n.isConnected && (n.localName === 'video' || n.querySelector('video'))) return darkScan();
        if (n.nodeType !== 1 || !n.isConnected || budget <= 0) continue;
        budget--;
        check(n);
        // In document order, so an outer part is kept before what's inside it.
        for (const d of n.querySelectorAll('*')) {
          if (--budget < 0) break;
          check(d);
        }
      }
    }
    if (rescan) darkScan();
  }
  /**
   * Holds a position:fixed part. Asked only of parts about to be kept (few),
   * so every one inside is looked at: Amazon's cart panel comes well over a
   * thousand parts into its header, and a header given its filter on a
   * partial look moved the panel until darkScan took it off again.
   */
  function holdsFixedChild(el) {
    if (darkHoldsFixed.has(el)) return true;
    for (const d of el.querySelectorAll('*')) if (getComputedStyle(d).position === 'fixed') return true;
    return false;
  }
  /** A white part on a backdrop: to be a card. */
  const cardOnBackdrop = (el, cs) =>
    isWhiteColor(colorRGBA(siteValue(el, 'background-color', cs.backgroundColor))) && !el.style.backgroundImage && !el.matches(NOT_CARDS) && darkBackdrops.some((b) => b !== el && b.contains(el));
  function darkScan() {
    darkScanAt = performance.now();
    const want = new Set(); // kept as the site made them
    const reflip = new Set(); // flipped again, inside those
    const inlineWant = new Map(); // el → Map(prop → { value, site })
    const pageBackdrops = [];
    darkBackdrops = pageBackdrops;
    darkSplit = new Set();
    // While something's fullscreen the page isn't flipped (background.js): the colors given for it come off too.
    if (flipping && document.body && !document.fullscreenElement) {
      const players = new Set();
      const backdrops = bigMedia();
      for (const v of document.querySelectorAll('video')) {
        const r = v.getBoundingClientRect();
        if (r.width < MIN_OVERLAY_W || r.height < MIN_OVERLAY_H) continue;
        const p = mediaArea(playerAround(v), v, backdrops);
        if (p !== v) players.add(p); // a bare video is flipped back by the stylesheet itself
      }
      darkPlayers = players;
      const odd = new Map(); // el → shows as the site made it (an odd number of flips round it)
      const pageColors = (el, cs, pcs) => {
        const wants = colorWants(el, cs, pcs);
        // The backdrop and its cards: found as they come, in document order, a backdrop always before what's on it.
        if (!el.matches(NOT_CARDS) && !el.style.backgroundImage) {
          const bg = siteValue(el, 'background-color', cs.backgroundColor);
          const rgba = colorRGBA(bg);
          if (isBackdropColor(rgba) && backdropSize(el.getBoundingClientRect())) {
            pageBackdrops.push(el);
            wants.set('background-color', { value: backdropBg(), site: bg });
          } else if (pageBackdrops.length && cardOnBackdrop(el, cs)) wants.set('background-color', { value: cardBg(), site: bg });
        }
        if (wants.size) inlineWant.set(el, wants);
      };
      const bodyCs = getComputedStyle(document.body);
      pageColors(document.body, bodyCs, null);
      const styles = new Map([[document.body, bodyCs]]);
      const all = [...document.body.querySelectorAll('*')].filter((el) => !el.localName.startsWith('playnice-'));
      for (const el of all) styles.set(el, getComputedStyle(el));
      // A filter on a part makes it the box its position:fixed children are
      // placed in, rather than the window (Amazon's cart panel, fixed inside
      // its header, landed in the wrong place). Parts holding one aren't
      // given a filter: their other children are, one by one (split).
      const holdsFixed = new Set();
      for (const el of all) {
        if (styles.get(el).position !== 'fixed') continue;
        for (let n = el.parentElement; n && n !== document.body && !holdsFixed.has(n); n = n.parentElement) holdsFixed.add(n);
      }
      darkHoldsFixed = holdsFixed;
      const split = new Set();
      darkSplit = split;
      // In document order, so an outer part comes before what's inside it.
      for (const el of all) {
        const parent = el.parentElement;
        const parentOdd = odd.get(parent) || false;
        const cs = styles.get(el);
        const bg = siteValue(el, 'background-color', cs.backgroundColor);
        let flip = false;
        let splitting = false;
        if (parentOdd) {
          // Inside a flipped-back part: a big light one (a white bar, a search box) flipped again.
          const rgba = colorRGBA(bg);
          flip = !holdsFixed.has(el) && isLightColor(rgba) && !el.matches(NOT_CARDS) && (darkReflipped.has(el) || reflipSize(el.getBoundingClientRect()));
          if (flip) reflip.add(el);
        } else if (split.has(parent) && cs.position !== 'fixed') {
          // A child of a split part: kept as the site made it in its place, or split in turn.
          if (holdsFixed.has(el)) splitting = true;
          else flip = true;
        } else {
          flip = players.has(el) || keepFor(el, cs, bg, darkFlipped.has(el));
          if (flip && holdsFixed.has(el)) {
            flip = false;
            splitting = true;
          }
        }
        if (flip) want.add(el);
        if (splitting) split.add(el);
        const isOdd = parentOdd !== flip;
        odd.set(el, isOdd);
        // Showing flipped with the page: its colors. Where the parent shows
        // as the site made it (just flipped again), its text isn't inherited
        // from a recolored parent: looked at whatever it is.
        if (!isOdd) pageColors(el, cs, parentOdd ? null : styles.get(parent) || null);
        else if (flip && !parentOdd) {
          const w = keptOutline(el, cs, inlineWant.get(el) || new Map());
          if (w.size) inlineWant.set(el, w);
        }
        // A split part's own background shown as the site made it, behind its children.
        if (splitting) {
          const rgba = colorRGBA(bg);
          const wants = inlineWant.get(el) || new Map();
          if (rgba && rgba[3] > 0) wants.set('background-color', { value: asItIs(rgba), site: bg });
          else wants.delete('background-color');
          if (wants.size) inlineWant.set(el, wants);
          else inlineWant.delete(el);
        }
      }
      // The whole page dark already (body or html): leave it as the site made it.
      if (pageDarkAlready()) {
        want.clear();
        want.add(document.body);
        reflip.clear();
        split.clear();
        inlineWant.clear();
        pageBackdrops.length = 0;
      }
    }
    for (const [el, m] of [...darkInline]) {
      const w = inlineWant.get(el);
      for (const prop of [...m.keys()]) if (!w || !w.has(prop)) releaseInline(el, prop);
    }
    for (const [el, w] of inlineWant) for (const [prop, { value, site }] of w) setInline(el, prop, value, site);
    for (const [set, wanted, filter] of [[darkFlipped, want, DARK_FLIP], [darkReflipped, reflip, DARK_PAGE]]) {
      for (const el of set) {
        if (wanted.has(el)) continue;
        if (el.style.getPropertyValue('filter') === filter) el.style.removeProperty('filter');
        set.delete(el);
      }
      for (const el of wanted) {
        const f = el.style.getPropertyValue('filter');
        if (f === filter) {
          set.add(el);
          continue;
        }
        // The page's own filter: leave it. Unless it wiped ours: Snapchat's cards
        // have their style rewritten as the carousel moves, taking ours with it.
        if (f && !set.has(el)) continue;
        el.style.setProperty('filter', filter, 'important');
        set.add(el);
      }
    }
  }

  /** An element's text with its parts kept apart ("T" icon + "Theater mode" → "T Theater mode"). */
  function textOf(el) {
    return [...el.childNodes].map((n) => (n.textContent || '').trim()).filter(Boolean).join(' ').slice(0, 60);
  }

  /**
   * Buttons anywhere on the page, with what they say (labels and visible
   * text), and what they're for where the page names it in English whatever
   * its language (Udemy's data-purpose="theatre-mode-toggle-button").
   */
  function pageControls(selector = 'button, [role="button"], [title]') {
    return [...document.querySelectorAll(selector)]
      .filter((el) => el.getBoundingClientRect().width > 0 || el.hasAttribute('title'))
      .map((el) => ({ el, label: [describe(el), textOf(el), el.getAttribute('data-purpose')].filter(Boolean).join(' | ') }));
  }

  /**
   * Viewing mode: switch the player to theater view (`want` true) or back
   * to its standard view (false). Returns 'ok' when it's that way, 'pressed'
   * after pressing a button whose effect can be checked next time round,
   * 'done' after pressing one whose can't, or false with nothing to press yet.
   */
  function applyViewMode(want) {
    const what = want ? 'theater' : 'standard view';
    // YouTube marks theater view on <ytd-watch-flexy theater>.
    const flexy = document.querySelector('ytd-watch-flexy');
    if (flexy) {
      if (flexy.hasAttribute('fullscreen')) return 'ok'; // leave full screen alone
      if (flexy.hasAttribute('theater') === want) return 'ok';
      const size = document.querySelector('.ytp-size-button');
      if (!size) return false;
      debug(`${what}: pressing YouTube’s theater button`);
      size.click();
      return 'pressed';
    }
    const controls = pageControls().filter((c) => THEATER_LABEL.test(c.label));
    if (!controls.length) return false;
    const onControl = controls.find((c) => THEATER_ON_LABEL.test(c.label)); // "Exit theater mode", "Default view"
    let isOn = !!onControl;
    let checkable = !!onControl;
    const toggle = controls.find((c) => /\btoggle\b/i.test(c.label));
    if (!onControl && window !== window.top) {
      // In a player's frame (BitChute's) the video always fills the frame:
      // theater view is when the frame itself is about as wide as the window.
      try {
        isOn = window.innerWidth >= window.top.innerWidth * 0.85;
        checkable = true;
      } catch (_) {
        isOn = false; // another site's page: can't tell, so take it as standard
      }
    } else if (!onControl && toggle) {
      // A plain "toggle" that doesn't say which way it's set (Rumble): theater
      // view when the video is about as wide as the window.
      const v = [...document.querySelectorAll('video')].map((m) => m.getBoundingClientRect()).sort((a, b) => b.width - a.width)[0];
      isOn = !!v && v.width >= window.innerWidth * 0.85;
      checkable = !!v;
    }
    if (isOn === want) return 'ok';
    const c = want ? toggle || controls[0] : onControl || toggle || (window !== window.top ? controls[0] : null);
    if (!c) return 'done'; // nothing that would switch it back
    debug(`${what}: pressing`, c.label.trim(), c.el);
    c.el.click();
    // A plain "Theater mode" whose label doesn't change: no telling whether it
    // worked, and pressing again would undo it.
    return checkable || THEATER_ON_LABEL.test(c.label) ? 'pressed' : 'done';
  }

  /** Returns true once the live chat is closed (false while there may be one still to come). */
  function applyHideChat() {
    // YouTube: chat open while <ytd-watch-flexy live-chat-present-and-expanded>.
    const flexy = document.querySelector('ytd-watch-flexy');
    if (flexy) {
      const open = flexy.hasAttribute('live-chat-present-and-expanded');
      if (tweaks.chatPressedAt) {
        // Pressed last time round: done once the chat has closed. A press
        // made while the page is still starting up can go unheard; try again.
        if (!open) return true;
        if (performance.now() - tweaks.chatPressedAt < VIEW_RETRY_MS) return false;
        if (tweaks.chatPresses >= VIEW_MAX_PRESSES) return true;
      }
      if (!open) return false;
      const btn = document.querySelector('ytd-live-chat-frame #show-hide-button button, ytd-live-chat-frame #show-hide-button [role="button"]');
      if (!btn) return false;
      debug(`chat: pressing YouTube’s Hide chat${tweaks.chatPresses ? ' again (the last press didn’t take)' : ''}`);
      btn.click();
      tweaks.chatPressedAt = performance.now();
      tweaks.chatPresses++;
      return false; // checked next time round
    }
    // Rumble: the ⇥ button beside "Live Chat"; collapsed chat gets class "collapsed".
    const aside = document.querySelector('.media-page-chat-aside-chat');
    const toggle = document.querySelector('.media-page-chat-container-toggle-btn');
    if (aside && toggle) {
      if (aside.classList.contains('collapsed')) return true;
      debug('chat: collapsing Rumble’s live chat');
      toggle.click();
      // Pressed before Rumble's own script was ready: try again next time round.
      return aside.classList.contains('collapsed');
    }
    // Others (Twitch and the like): "Collapse chat", "Hide chat", "Close chat".
    const c = pageControls('button, [role="button"]').find((x) => x.label.split(' | ').some((part) => HIDE_CHAT_LABEL.test(part)));
    if (!c) return false;
    debug('chat: pressing', c.label.trim(), c.el);
    c.el.click();
    return true;
  }

  function checkTweaks() {
    const top = window === window.top;
    if (tweaks.url !== location.href) {
      tweaks.url = location.href; // a new page: do each once more
      tweaks.since = performance.now();
      tweaks.theater = tweaks.chat = false;
      tweaks.pressedAt = 0;
      tweaks.presses = 0;
      tweaks.chatPressedAt = 0;
      tweaks.chatPresses = 0;
      tweaks.original = tweaks.undo = null;
    }
    // Theater (true), standard (false), or back to how the site had it.
    const view = theaterHere ? true : standardHere ? false : tweaks.undo;
    // Viewing mode also works in a frame holding the player (BitChute's
    // player, theater button and all, is in a frame); live chat is the page's.
    if (!ready || (view == null && !(top && hideChatHere))) return;
    if (performance.now() - tweaks.since > TWEAK_TRIES_MS) return;
    // Only on pages with a video, once the player is there.
    if (!liveMedia().some((m) => m instanceof HTMLVideoElement)) return;
    try {
      if (view != null && tweaks.theater !== true) {
        // Pressed last time round: give the player a moment, then check it
        // took (a player still starting up can miss the first press).
        const now = performance.now();
        if (!tweaks.pressedAt || now - tweaks.pressedAt > VIEW_RETRY_MS) {
          const r = applyViewMode(view);
          // The first switch on this page: remember how the site had it.
          if ((r === 'pressed' || r === 'done') && tweaks.undo == null && tweaks.original == null) tweaks.original = !view;
          if (r === 'ok' || r === 'done') tweaks.theater = true;
          else if (r === 'pressed') {
            tweaks.pressedAt = now;
            if (++tweaks.presses >= VIEW_MAX_PRESSES) tweaks.theater = true;
          }
          if (tweaks.theater && tweaks.undo != null) tweaks.original = tweaks.undo = null; // put back: the site's own again
        }
      }
      if (top && hideChatHere && !tweaks.chat) tweaks.chat = applyHideChat();
    } catch (_) { /* never break the page */ }
  }
  setInterval(checkTweaks, 1000);

  // ------------------------------------------------------------- skipping

  const inAd = (media) => !!media.closest('.html5-video-player.ad-showing'); // YouTube ad playing

  function canSkip(media) {
    if (skipBlocked || !media || media.readyState < 1 || inAd(media)) return false;
    return (media.seekable && media.seekable.length > 0) || Number.isFinite(media.duration);
  }

  /** The video a skip from the popup or a shortcut acts on: hovered, else playing, else one already started. */
  function skipTarget() {
    if (overlay.hovered && overlay.hovered.isConnected) return overlay.hovered;
    const area = (m) => {
      const r = m.getBoundingClientRect();
      return Math.max(0, r.width) * Math.max(0, r.height);
    };
    const pick = (list) => list.sort((a, b) => area(b) - area(a))[0] || null;
    const media = liveMedia();
    return pick(media.filter((m) => !m.paused && !m.ended)) || pick(media.filter((m) => m.currentTime > 0));
  }

  /** Whether `media` is a live stream (detected, or with an endless duration). */
  function isLive(media) {
    const st = tracked.get(media);
    return !!(st && st.live) || S.isLiveDuration(media.duration);
  }

  /**
   * Where a live stream's live edge is now, in media time. Not the seekable
   * end, which players fill with a placeholder (YouTube's runs an hour past
   * the live edge, Twitch's to a huge stand-in duration). Instead: the
   * newest part the player has downloaded, and from then on that plus the
   * time since, as the stream carries on (while paused, too: pause for five
   * minutes and you're five minutes behind, with that much to skip ahead
   * through, before the player has downloaded any of it).
   */
  function liveEdge(media) {
    const st = stateOf(media);
    const now = performance.now();
    let est = st.liveEdge ? st.liveEdge.t + (now - st.liveEdge.wall) / 1000 : -Infinity;
    const ranges = media.buffered;
    const newest = ranges && ranges.length ? ranges.end(ranges.length - 1) : NaN;
    if (Number.isFinite(newest) && !(newest <= est)) {
      st.liveEdge = { t: newest, wall: now };
      est = newest;
    }
    return Number.isFinite(est) ? est : NaN;
  }

  const LIVE_BEHIND_S = 10; // behind the live edge by more than this (past the player's own delay): "behind"

  /**
   * How far a live stream is behind its live edge, past the player's own
   * delay (the least it's been behind while playing: YouTube plays a little
   * short of what it's downloaded). 0 at the live edge.
   */
  const LAG_SETTLE_MS = 5000; // playing this long after a load, play or seek before the player's delay is measured

  function liveLag(media) {
    const st = stateOf(media);
    const lag = liveEdge(media) - media.currentTime;
    if (!Number.isFinite(lag)) return 0;
    // The player's own delay: the least seen once it has been playing a
    // few seconds (just after a load or a seek it hasn't downloaded up to
    // the edge yet, and the delay would come out too small, so the stream
    // would look behind for good). Until then, the first look (a stream that
    // loads paused, and stays paused, is behind by the time since).
    const now = performance.now();
    if (media.paused || media.seeking || media.readyState < 3) st.lagRunAt = 0;
    else if (!st.lagRunAt) st.lagRunAt = now;
    const settled = !!st.lagRunAt && now - st.lagRunAt > LAG_SETTLE_MS;
    if (settled && (!st.lagSettled || lag < st.lagMin)) {
      st.lagMin = lag;
      st.lagSettled = true;
    } else if (st.lagMin == null) st.lagMin = lag;
    // YouTube's badge saying it's at the live edge settles it; saying it
    // isn't doesn't (it's strict: as close as skipping ahead goes, 6 s
    // short of the edge, it still says "behind"), so that's measured.
    if (ytLiveHead(media) === true) return 0;
    return Math.max(0, lag - st.lagMin);
  }

  /** YouTube's own answer, from its Live badge: true at the live edge, false behind it, null when it doesn't say. */
  function ytLiveHead(media) {
    const player = media.closest('.html5-video-player');
    const badge = player && player.querySelector('.ytp-live-badge');
    // Only while it plays: paused, YouTube can leave the badge saying "at
    // the live edge" however long the pause, while the stream runs on.
    if (!badge || !badge.getClientRects().length || media.paused) return null;
    return badge.classList.contains('ytp-live-badge-is-livehead');
  }

  /** How many seconds of a live stream are buffered behind where it's playing (what a recap can go back over). */
  function liveBehind(media) {
    const ranges = media.buffered;
    const t = media.currentTime;
    for (let i = 0; ranges && i < ranges.length; i++) {
      if (ranges.start(i) <= t + 0.5 && ranges.end(i) >= t - 0.5) return t - ranges.start(i);
    }
    return 0;
  }

  const LIVE_PAD = 1.15; // live: skip ahead only with this much room for it (15% to spare)

  /**
   * A live stream too near its newest part to skip `seconds` ahead with
   * room to spare (LIVE_PAD): so the button doesn't flicker between on and
   * off as the buffer grows and shrinks by a second or two.
   */
  function atLiveEdge(media, seconds) {
    if (!media || !isLive(media)) return false;
    if (ytLiveHead(media) === true) return true; // YouTube says it's at the live edge
    return S.liveAheadRoom(media.currentTime, liveEdge(media)) < seconds * LIVE_PAD;
  }

  /** Jump back (dir -1) or ahead (dir 1) by the skip setting (or `by` seconds), inside what the player can seek to. */
  function skip(dir, only, by) {
    if (!ready || !active) return null;
    const media = only || skipTarget();
    if (!canSkip(media)) return null;
    let start = 0;
    let end = media.duration;
    const ranges = media.seekable;
    if (ranges && ranges.length) {
      start = ranges.start(0);
      end = ranges.end(ranges.length - 1);
    }
    const seconds = by || (dir < 0 ? settings.skipBack : settings.skipAhead);
    // Live: ahead only when there's the whole skip (and some to spare)
    // before the live edge; back as far as the buffer allows.
    if (dir > 0 && atLiveEdge(media, seconds)) return null;
    const t = S.skipTime(media.currentTime, dir * seconds, start, end);
    try {
      media.currentTime = t;
    } catch (_) {
      return null;
    }
    overlay.flash(media);
    overlay.progress(media, t);
    return t;
  }

  // --------------------------------------------------------------- overlay

  const overlay = (() => {
    const FADE_MS = 180;
    const HIDE_DELAY_MS = 250;
    const FLASH_MS = 1200;
    const NOTE_MS = 6000; // how long a notice ("Resumed at 12:34") stays up
    const FLOAT_H = 32; // pill height when floating over a video
    const EXPAND_DELAY_MS = 250; // how long the pointer rests on the speed before − and + open out
    const playCenter = () => S.pillCenterOn(settings, pageHost) === 'play';
    const PLAY_ICONS = {
      play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z"/></svg>',
      pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="4" width="5" height="16" rx="1"/><rect x="14" y="4" width="5" height="16" rx="1"/></svg>',
    };
    const NOTCH_PX = 100; // scroll distance of one wheel notch (touchpads send it in small pieces)
    let host = null;
    let pill = null;
    let pillRoot = null; // the pill's closed shadow root
    let label = null;
    let backBtn = null;
    let aheadBtn = null;
    let minusBtn = null;
    let plusBtn = null;
    let note = null;
    let noteText = null;
    let noteBtn = null;
    let noteAction = null;
    let noteTimer = 0;
    let current = null; // video the pill is attached to
    let hovered = null; // video under the pointer
    let overPill = false;
    let visible = false;
    let raf = 0;
    let hideTimer = 0;
    let flashUntil = 0;
    let lastPlaced = { video: null, y: 0 }; // for the debug log
    let nearSince = 0; // when the pointer came within reach of the pill
    let lingerUntil = 0; // "near the pill": a revealed pill stays up until then after the pointer leaves
    const LINGER_MS = 1500;
    const barCache = new WeakMap(); // video -> { t, box, bar }

    function build() {
      host = document.createElement('playnice-overlay');
      // As wide as the pill with − and + out (see fullWidth), with the pill
      // centred in it: they open out evenly, laid out by the browser rather
      // than by moving the pill a rounded pixel at a time as it grows.
      host.style.cssText =
        'all:initial!important;position:fixed!important;top:0!important;left:0!important;' +
        'z-index:2147483647!important;display:block!important;pointer-events:none!important;' +
        'text-align:center!important;white-space:nowrap!important;';
      const root = host.attachShadow({ mode: 'closed' });
      pillRoot = root;
      // Sized from --qs-h so the same pill can match YouTube's control height.
      root.innerHTML = `
        <style>
          :host { --qs-h: ${FLOAT_H}px; --qs-bg: .3; }
          .pill {
            box-sizing: border-box;
            display: inline-flex; align-items: center; gap: calc(var(--qs-h) * .04);
            height: var(--qs-h); padding: 0 calc(var(--qs-h) * .1); border-radius: 999px;
            background: rgba(0, 0, 0, var(--qs-bg));
            /* No blur: like YouTube's controls, it only darkens the video behind it. */
            color: #fff; text-shadow: 0 0 2px rgba(0, 0, 0, .6);
            font: 500 calc(var(--qs-h) * .4)/1 "YouTube Sans", Roboto, system-ui, -apple-system, "Segoe UI", sans-serif;
            user-select: none; -webkit-user-select: none;
            opacity: 0; transition: opacity ${FADE_MS}ms ease; pointer-events: none;
          }
          .pill.show { opacity: 1; pointer-events: auto; }
          .pill.show.dim, .pill.show.far { opacity: 0; pointer-events: none; }
          button {
            all: unset; box-sizing: border-box; cursor: pointer;
            width: calc(var(--qs-h) * .78); height: calc(var(--qs-h) * .78); border-radius: 50%;
            display: grid; place-items: center;
            font: 400 calc(var(--qs-h) * .56)/1 "YouTube Sans", Roboto, system-ui, -apple-system, "Segoe UI", sans-serif;
            color: #fff;
          }
          button:hover { background: rgba(255, 255, 255, .18); }
          /* Skip buttons light up which way they go: back red, ahead green. */
          .skip.back:hover { color: #ff6b6b; }
          .skip.ahead:hover { color: #51cf66; }
          /* − and + light up the same way: slower red, faster green. */
          .minus:hover { color: #ff6b6b; }
          .plus:hover { color: #51cf66; }
          /* Yellow while a double-click holds the video at 1x (double-click again to go back). */
          .speed.held { color: #ffd43b; }
          .speed.boost { color: #74c0fc; } /* a pause playing faster */
          .speed.paced { color: #8ce99a; } /* talk at the matched pace */
          button:active { background: rgba(255, 255, 255, .3); }
          button:focus-visible { outline: 2px solid #fff; outline-offset: 1px; }
          .speed {
            min-width: calc(var(--qs-h) * 1.3); text-align: center;
            font-weight: 600; font-variant-numeric: tabular-nums; letter-spacing: -.01em;
            white-space: nowrap; cursor: pointer;
            border-radius: calc(var(--qs-h) * .2); padding: calc(var(--qs-h) * .06) 0;
          }
          .speed:hover { background: rgba(255, 255, 255, .12); }
          /* Red dot: a live stream held at 1x. */
          .speed.live::before {
            content: ""; display: inline-block; width: .38em; height: .38em; border-radius: 50%;
            background: #ff4e45; margin-right: .3em; vertical-align: .12em;
          }
          /* Faded pink dot: live, but behind the live edge (paused, or gone back). */
          .speed.live.behind::before { background: #ffb3b0; opacity: .7; }
          /* − and + fold away beside the speed until the pointer rests on the
             speed (see EXPAND_DELAY_MS), then stay out while it's on the pill.
             Only with "Fold away − and +" on (the .fold class). */
          .minus, .plus {
            overflow: hidden;
            transition: width 150ms ease, margin 150ms ease, opacity 150ms ease, visibility 0s;
          }
          .pill.fold:not(.expanded) .minus, .pill.fold:not(.expanded) .plus,
          .pill.locked .minus, .pill.locked .plus, .pill.play-center .minus, .pill.play-center .plus {
            width: 0; opacity: 0; visibility: hidden;
            margin: 0 calc(var(--qs-h) * -.02); /* and take their gap with them */
            transition: width 150ms ease, margin 150ms ease, opacity 150ms ease, visibility 0s 150ms;
          }
          @media (prefers-reduced-motion: reduce) {
            .minus, .plus, .pill.fold:not(.expanded) .minus, .pill.fold:not(.expanded) .plus,
            .pill.locked .minus, .pill.locked .plus { transition: none; }
          }
          /* "Play and pause" in the middle of the pill: a play/pause button in
             place of the speed (the speed, − and + head the hold menu). */
          .speed svg {
            width: calc(var(--qs-h) * .44); height: calc(var(--qs-h) * .44);
            fill: currentColor; vertical-align: middle;
          }
          .pill.play-center .speed { padding: calc(var(--qs-h) * .1) 0; }
          /* Scrolling to move through the video: the speed gives way to three
             arrows sweeping the way it's going, for a moment after each notch. */
          .cue {
            display: none; align-items: center; justify-content: center; gap: calc(var(--qs-h) * .03);
            min-width: calc(var(--qs-h) * 1.3); height: calc(var(--qs-h) * .52);
          }
          .cue i {
            width: calc(var(--qs-h) * .24); height: calc(var(--qs-h) * .32); background: currentColor;
            clip-path: polygon(0 0, 100% 50%, 0 100%); opacity: .35;
            animation: cue 600ms linear infinite;
          }
          .cue i:nth-child(2) { animation-delay: 150ms; }
          .cue i:nth-child(3) { animation-delay: 300ms; }
          @keyframes cue { 0%, 100% { opacity: .35; } 30% { opacity: 1; } }
          .pill.scrub-back .cue { transform: scaleX(-1); }
          .pill.scrub-back .speed, .pill.scrub-ahead .speed { display: none; }
          .pill.scrub-back .cue, .pill.scrub-ahead .cue { display: inline-flex; }
          @media (prefers-reduced-motion: reduce) {
            .cue i { animation: none; opacity: .9; }
          }
          /* Live, at the live edge: nothing ahead, so skip ahead is greyed out. */
          .skip.ahead.off { opacity: .35; cursor: default; }
          .skip.ahead.off:hover, .skip.ahead.off:active { color: inherit; background: none; }
          /* Scrolling ahead at the live edge: "Disabled" in place of the speed for a moment. */
          .cue-off {
            display: none; min-width: calc(var(--qs-h) * 1.3); justify-content: center;
            font: 600 calc(var(--qs-h) * .36)/1 Roboto, system-ui, -apple-system, "Segoe UI", sans-serif;
            opacity: .7; white-space: nowrap;
          }
          .pill.scrub-off .speed, .pill.scrub-off .cue { display: none; }
          .pill.scrub-off .cue-off { display: inline-flex; }
          .skip svg { width: calc(var(--qs-h) * .7); height: calc(var(--qs-h) * .7); overflow: visible; }
          .skip text { font-weight: 700; font-family: Roboto, system-ui, -apple-system, "Segoe UI", sans-serif; fill: currentColor; }
          .pill.noskip .skip { display: none; }
          /* A short notice at the end of the pill, with one action. */
          .note {
            display: none; align-items: center; gap: calc(var(--qs-h) * .2);
            margin-left: calc(var(--qs-h) * .1); padding-left: calc(var(--qs-h) * .25);
            border-left: 1px solid rgba(255, 255, 255, .35);
            font-size: calc(var(--qs-h) * .36); white-space: nowrap;
          }
          .pill.noting .note { display: inline-flex; }
          .note-text:empty { display: none; }
          .note button {
            width: auto; height: auto; border-radius: calc(var(--qs-h) * .2);
            padding: calc(var(--qs-h) * .08) calc(var(--qs-h) * .2);
            font: 600 calc(var(--qs-h) * .34)/1 Roboto, system-ui, -apple-system, "Segoe UI", sans-serif;
            text-decoration: underline; text-underline-offset: 2px;
          }
          /* The small menu: opens above the pill (below it, when the pill is at
             the top) once the pointer has rested on the speed a second. Its
             padding bridges the gap, so the pointer can go straight up into it. */
          .menu {
            display: none; position: absolute; left: 50%; bottom: 100%; transform: translateX(-50%);
            padding-bottom: 6px; pointer-events: auto; text-align: left;
          }
          .menu.down { bottom: auto; top: 100%; padding-bottom: 0; padding-top: 6px; }
          .menu.open { display: block; }
          .pill:not(.show) ~ .menu, .pill.dim ~ .menu, .pill.far ~ .menu { display: none; }
          .menu-box {
            min-width: 180px; padding: 4px; border-radius: 10px;
            background: rgba(20, 20, 20, .92); border: 1px solid rgba(255, 255, 255, .18);
            color: #fff; font: 500 13px/1.2 Roboto, system-ui, -apple-system, "Segoe UI", sans-serif;
          }
          .menu button {
            width: 100%; height: auto; border-radius: 6px; justify-content: start;
            display: flex; align-items: center; gap: 8px; padding: 6px 8px;
            font: inherit; white-space: nowrap;
          }
          .menu button svg { width: 16px; height: 16px; flex: none; }
          .menu kbd { margin-left: auto; padding-left: 16px; font: 400 11px/1 ui-monospace, Menlo, Consolas, monospace; opacity: .65; }
          .menu kbd:empty { display: none; }
          /* The hold menu's speed row ("Play and pause" in the middle of the
             pill): the row nearest the pill, at the bottom of a menu above it
             and at the top of one below it. */
          .menu-box { display: flex; flex-direction: column; }
          .menu-speed {
            display: flex; align-items: center; justify-content: center; gap: 6px;
            order: 1; padding: 4px 4px 2px; margin-top: 4px; border-top: 1px solid rgba(255, 255, 255, .18);
          }
          .menu.down .menu-speed {
            order: -1; padding: 2px 4px 4px; margin: 0 0 4px; border-top: 0; border-bottom: 1px solid rgba(255, 255, 255, .18);
          }
          .menu .menu-speed button {
            width: 30px; height: 30px; padding: 0; border-radius: 50%; justify-content: center;
            font: 400 20px/1 "YouTube Sans", Roboto, system-ui, -apple-system, "Segoe UI", sans-serif;
          }
          .menu .menu-speed .menu-rate {
            width: auto; min-width: 56px; border-radius: 6px; padding: 4px 6px;
            font: 600 15px/1 "YouTube Sans", Roboto, system-ui, -apple-system, "Segoe UI", sans-serif;
            font-variant-numeric: tabular-nums;
          }
          .menu .menu-speed .menu-rate.held { color: #ffd43b; }
          .menu .menu-speed [data-speed="down"]:hover { color: #ff6b6b; }
          .menu .menu-speed [data-speed="up"]:hover { color: #51cf66; }
          .menu .menu-speed button:disabled { opacity: .35; cursor: default; background: none; color: inherit; }
        </style>
        <div class="pill" role="group" aria-label="${attr(tr('playback_speed'))}">
          <button type="button" class="skip back"></button>
          <button type="button" class="minus" aria-label="${attr(tr('slower'))}">−</button>
          <span class="speed" aria-live="polite"></span>
          <span class="cue" aria-hidden="true"><i></i><i></i><i></i></span>
          <span class="cue-off" role="status">${attr(tr('pill_disabled'))}</span>
          <button type="button" class="plus" aria-label="${attr(tr('faster'))}">+</button>
          <button type="button" class="skip ahead"></button>
          <span class="note" role="status"><span class="note-text"></span><button type="button" class="note-btn"></button></span>
        </div>
        <div class="menu" role="menu"><div class="menu-box"></div></div>`;
      pill = root.querySelector('.pill');
      label = root.querySelector('.speed');
      backBtn = root.querySelector('.back');
      aheadBtn = root.querySelector('.ahead');
      note = root.querySelector('.note');
      noteText = root.querySelector('.note-text');
      noteBtn = root.querySelector('.note-btn');
      noteBtn.addEventListener('click', () => {
        const action = noteAction;
        endNote();
        if (action) action();
      });
      // − and + open out only once the pointer has rested on the speed
      // (passing over it on the way to a skip button doesn't count), and
      // fold away again when it leaves the pill. A tap opens them at once.
      let expandTimer = 0;
      label.addEventListener('pointerenter', (e) => {
        clearTimeout(expandTimer);
        if (e.pointerType === 'mouse' || e.pointerType === 'pen') expandTimer = setTimeout(() => pill.classList.add('expanded'), EXPAND_DELAY_MS);
      });
      label.addEventListener('pointerleave', () => clearTimeout(expandTimer));
      label.addEventListener('pointerdown', (e) => e.pointerType === 'touch' && pill.classList.add('expanded'));
      pill.addEventListener('pointerleave', () => {
        clearTimeout(expandTimer);
        if (!menu.classList.contains('open')) pill.classList.remove('expanded');
      });
      // The hold menu: opens once the pointer has rested on the speed for
      // "Hold delay" (settings), stays open while the pointer is on the pill
      // or the menu, and closes a moment after it leaves both.
      menu = root.querySelector('.menu');
      menuBox = root.querySelector('.menu-box');
      let menuTimer = 0;
      // Once the pill itself is used (a scroll, a click on it), the menu isn't
      // wanted: it closes, and stays away until the pointer leaves the pill
      // and comes back.
      const pillUsed = () => {
        clearTimeout(menuTimer);
        menuAway = true;
        menuLeft = false;
        closeMenu();
      };
      // Only a real leave counts: the pill can report a leave and enter while
      // the pointer stays on it (its middle swapping for the scroll arrows).
      let menuLeft = false;
      pill.addEventListener('pointerleave', (e) => {
        const r = pill.getBoundingClientRect();
        if (e.clientX <= r.left || e.clientX >= r.right || e.clientY <= r.top || e.clientY >= r.bottom) menuLeft = true;
      });
      pill.addEventListener('pointerenter', () => {
        if (menuLeft) menuAway = false;
        menuLeft = false;
      });
      pill.addEventListener('pointerdown', pillUsed, true);
      pill.addEventListener('wheel', () => current && settings.pillScroll !== 'off' && pillUsed(), { capture: true, passive: true });
      label.addEventListener('pointerenter', (e) => {
        clearTimeout(menuTimer);
        if (menuAway || !settings.pillMenuOn) return;
        if ((e.pointerType === 'mouse' || e.pointerType === 'pen') && (settings.pillMenu.length || playCenter())) {
          menuTimer = setTimeout(openMenu, settings.pillMenuDelay * 1000);
        }
      });
      label.addEventListener('pointerleave', () => clearTimeout(menuTimer));
      const leaveSoon = () => {
        clearTimeout(menuTimer);
        menuTimer = setTimeout(() => {
          if (!pill.matches(':hover') && !menu.matches(':hover')) closeMenu();
        }, 300);
      };
      pill.addEventListener('pointerleave', leaveSoon);
      menu.addEventListener('pointerleave', leaveSoon);
      menu.addEventListener('pointerenter', () => {
        clearTimeout(menuTimer);
        overPill = true;
      });
      menuBox.addEventListener('click', (e) => {
        // The speed row: the menu stays open for more steps.
        const sp = e.target.closest('button[data-speed]');
        if (sp) {
          if (!current) return;
          if (sp.dataset.speed === 'normal') toggleNormal(current);
          else adjust(sp.dataset.speed, current);
          return;
        }
        const btn = e.target.closest('button[data-action]');
        const video = current;
        closeMenu();
        if (btn && video) runAction(btn.dataset.action, video);
      });
      minusBtn = root.querySelector('.minus');
      plusBtn = root.querySelector('.plus');
      minusBtn.addEventListener('click', () => current && adjust('down', current));
      plusBtn.addEventListener('click', () => current && adjust('up', current));
      backBtn.addEventListener('click', () => current && skip(-1, current));
      label.addEventListener('dblclick', (e) => {
        e.preventDefault();
        if (current && !playCenter()) toggleNormal(current);
      });
      // "Play and pause" in the middle: a click plays or pauses.
      label.addEventListener('click', () => {
        if (!current || !playCenter()) return;
        clearTimeout(menuTimer);
        togglePlay(current);
      });
      aheadBtn.addEventListener('click', () => current && skip(1, current));
      // Scrolling over the pill, one step per wheel notch: a speed step, or
      // the scroll step back/ahead ("off" leaves the scroll to the page). A touchpad's
      // many small deltas add up to notches.
      let scrubDelta = 0;
      let scrubAt = 0;
      let cueTimer = 0;
      const CUE_MS = 700; // the arrows stay this long after the last notch
      // `dir` 0: scrolling ahead on a live stream at its live edge ("Disabled").
      const cue = (dir) => {
        pill.classList.toggle('scrub-back', dir < 0);
        pill.classList.toggle('scrub-ahead', dir > 0);
        pill.classList.toggle('scrub-off', dir === 0);
        clearTimeout(cueTimer);
        cueTimer = setTimeout(() => pill.classList.remove('scrub-back', 'scrub-ahead', 'scrub-off'), CUE_MS);
      };
      pill.addEventListener(
        'wheel',
        (e) => {
          const mode = settings.pillScroll;
          if (!current || mode === 'off') return;
          e.preventDefault();
          const px = e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 400 : 1);
          if (!px) return;
          // Up: faster, or ahead; the other way round with "Reverse scroll direction".
          const dir = (px < 0 ? 1 : -1) * (settings.pillScrollReverse ? -1 : 1);
          const step = () => {
            if (mode === 'speed') return adjust(dir > 0 ? 'up' : 'down', current);
            if (dir > 0 && atLiveEdge(current, settings.scrubStep)) return cue(0);
            if (skip(dir, current, settings.scrubStep) != null) cue(dir);
          };
          // A mouse wheel sends one big delta per notch (53 to 120 px, by
          // system): one step each. Touchpads send small ones: add them up.
          if (Math.abs(px) >= 50) {
            scrubDelta = 0;
            step();
            return;
          }
          if (e.timeStamp - scrubAt > 400 || Math.sign(px) !== Math.sign(scrubDelta)) scrubDelta = 0; // a new gesture, or turned around
          scrubAt = e.timeStamp;
          scrubDelta += px;
          if (Math.abs(scrubDelta) >= NOTCH_PX) {
            scrubDelta = 0;
            step();
          }
        },
        { passive: false }
      );
      // Right-click: offer to hide the pill on this video (until it changes or the page reloads).
      pill.addEventListener('contextmenu', (e) => {
        const media = current;
        if (!media) return;
        e.preventDefault();
        notify(media, '', tr('hide_on_this_video'), () => {
          stateOf(media).noPill = true;
          debug('pill: hidden on this video', media);
          pillWantChanged(media);
        });
      });
      pill.addEventListener('pointerenter', () => (overPill = true));
      pill.addEventListener('pointerleave', () => (overPill = false));
      // Keep clicks on the pill from reaching the player (play/pause, fullscreen).
      for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu']) {
        host.addEventListener(type, (e) => e.stopPropagation());
      }
      host.addEventListener('mousedown', (e) => e.preventDefault()); // don't steal focus from the player
      applyStyleSettings();
    }

    let menu = null;
    let menuBox = null;
    let menuAway = false; // the pill was used: no menu until the pointer comes back
    let shortcuts = null; // { command: keys } from Chrome, once asked for
    function openMenu() {
      if (!current || !pill.classList.contains('show') || menuAway || !settings.pillMenuOn) return;
      // Chrome keeps the shortcuts; the service worker can read them, this can't.
      if (shortcuts == null) {
        shortcuts = {};
        chrome.runtime.sendMessage({ type: 'playnice-shortcuts' }).then((all) => {
          if (!all || typeof all !== 'object') return;
          shortcuts = all;
          if (menu.classList.contains('open')) fillMenu();
        }, () => {});
      }
      if (!fillMenu()) return;
      menu.classList.remove('down');
      menu.classList.add('open');
      pill.classList.add('expanded');
      // No room above (a pill at the top of the video, or the page): below.
      if (menu.getBoundingClientRect().top < 0 || pillPos[0] === 't') menu.classList.add('down');
    }
    /** The chosen quick actions that work here, for the current video; false if none do. */
    function fillMenu() {
      const items = [];
      if (playCenter()) items.push(speedRow()); // shown nearest the pill (CSS order)
      for (const action of settings.pillMenu) {
        const text = actionLabel(action, current);
        if (!text) continue;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.setAttribute('role', 'menuitem');
        btn.dataset.action = action;
        btn.innerHTML = S.actionIcon(action);
        const span = document.createElement('span');
        span.textContent = text;
        const kbd = document.createElement('kbd');
        kbd.textContent = shortcuts[S.PILL_ACTION_COMMANDS[action]] || '';
        btn.append(span, kbd);
        items.push(btn);
      }
      menuBox.replaceChildren(...items);
      return items.length > 0;
    }
    /** The hold menu's top row with "Play and pause" in the middle of the pill: − speed +. */
    function speedRow() {
      const row = document.createElement('div');
      row.className = 'menu-speed';
      const button = (speed, text, name) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.speed = speed;
        b.textContent = text;
        b.setAttribute('aria-label', name);
        return b;
      };
      const rate = button('normal', '', tr('action_normal'));
      rate.className = 'menu-rate';
      rate.setAttribute('aria-live', 'polite');
      row.append(button('down', '−', tr('slower')), rate, button('up', '+', tr('faster')));
      updateSpeedRow(row);
      return row;
    }
    function updateSpeedRow(row = menuBox && menuBox.querySelector('.menu-speed')) {
      if (!row || !current) return;
      const rate = row.querySelector('.menu-rate');
      rate.textContent = S.formatSpeed(rateOf(current));
      const st = tracked.get(current);
      rate.classList.toggle('held', !!st && st.toggleFrom != null && Math.abs(rateOf(current) - 1) < EPS);
      // Held at 1x (live): nothing here can change it.
      const live = liveHeld(current);
      for (const b of row.querySelectorAll('button')) b.disabled = live;
    }
    function closeMenu() {
      if (!menu || !menu.classList.contains('open')) return;
      menu.classList.remove('open');
      if (!pill.matches(':hover')) {
        pill.classList.remove('expanded');
        overPill = false;
      }
    }


    let iconKey = '';
    function applyStyleSettings() {
      if (!host) return;
      host.style.setProperty('--qs-bg', String(settings.overlayOpacity / 100));
      pill.classList.toggle('fold', settings.pillFold);
      pill.classList.toggle('play-center', playCenter());
      const key = `${settings.skipBack}/${settings.skipAhead}`;
      if (key === iconKey) return;
      iconKey = key;
      backBtn.innerHTML = S.skipIcon(-1, settings.skipBack);
      aheadBtn.innerHTML = S.skipIcon(1, settings.skipAhead);

      aheadOff = false; // updateAhead() sets it again if it applies
      aheadBtn.classList.remove('off');
      backBtn.setAttribute('aria-label', tr('back_n_seconds', settings.skipBack));
      aheadBtn.setAttribute('aria-label', tr('ahead_n_seconds', settings.skipAhead));
    }

    /** Show the skip buttons only where skipping works and there's room for them. */
    let skipWhy = '';
    const NO_ROOM = 'no room beside the player’s controls';
    function skipHiddenWhy(width) {
      return !settings.skipButtons ? 'turned off in settings'
        : width < MIN_SKIP_W ? `player is ${Math.round(width)}px wide (under ${MIN_SKIP_W}px)`
        : !canSkip(current) ? 'this video can’t be skipped (not loaded, an ad, Netflix, or not seekable)'
        : '';
    }
    function setSkipVisible(width) {
      setSkipWhy(skipHiddenWhy(width));
    }
    function setSkipWhy(why) {
      pill.classList.toggle('noskip', !!why);
      if (why !== skipWhy) {
        skipWhy = why;
        debug(why ? `skip buttons hidden: ${why}` : 'skip buttons shown');
      }
    }

    function setLabel(media) {
      const play = playCenter();
      if (play) {
        const paused = media.paused || media.ended;
        const key = paused ? 'play' : 'pause';
        if (label.dataset.icon !== key) {
          label.dataset.icon = key;
          label.innerHTML = PLAY_ICONS[key];
        }
        label.setAttribute('role', 'button');
        label.setAttribute('aria-label', paused ? tr('pill_play') : tr('pill_pause'));
        updateSpeedRow();
      } else {
        delete label.dataset.icon;
        const stp = tracked.get(media);
        label.textContent = S.formatSpeed(stp && stp.pbPace != null && !stp.pbBoosted ? stp.pbPace : rateOf(media)); // paced: the talk's speed
        label.removeAttribute('role');
        label.removeAttribute('aria-label');
      }
      const live = liveHeld(media);
      label.classList.toggle('live', live);
      // Held at 1x: − and + can't change it, so they stay folded away (with "Fold away" off too).
      pill.classList.toggle('locked', live);
      const st = tracked.get(media);
      label.classList.toggle('held', !!st && st.toggleFrom != null && Math.abs(rateOf(media) - 1) < EPS);
      label.classList.toggle('boost', !!st && !!st.pbBoosted); // a pause playing faster
      label.classList.toggle('paced', !!st && !st.pbBoosted && st.pbPace != null); // talk at the matched pace
      // No tooltips anywhere on the pill (the viewer's choice): they sat over
      // the video where the pointer rests. Buttons keep their aria-labels.
    }

    const contains = (ancestor, node) => {
      for (let n = node; n; n = n.parentNode || n.host) if (n === ancestor) return true;
      return false;
    };

    /** The box the pill is placed in, and the top edge of the player's progress bar (if any). */
    function frameOf(video) {
      const now = performance.now();
      let c = barCache.get(video);
      if (!c || now - c.t > 1000) {
        c = { t: now, ...findPlayerParts(video) };
        barCache.set(video, c);
      }
      const box = c.box && c.box.isConnected ? c.box.getBoundingClientRect() : visibleBox(video);
      let barTop = null;
      if (c.bar && c.bar.isConnected) {
        const br = c.bar.getBoundingClientRect();
        if (br.width > 0 && br.height > 0) barTop = br.top;
      } else if (video.controls) {
        barTop = box.bottom - 48; // Chrome's built-in controls
      }
      return { box, barTop };
    }

    const clipCache = new WeakMap(); // video -> { t, clips }

    /**
     * The part of the video you can see. Players that crop the video
     * (Instagram, for one) make the <video> bigger than its frame.
     */
    function visibleBox(video) {
      const now = performance.now();
      let c = clipCache.get(video);
      if (!c || now - c.t > 1000) {
        c = { t: now, clips: clippingAncestors(video) };
        clipCache.set(video, c);
      }
      let box = video.getBoundingClientRect();
      for (const clip of c.clips) {
        if (!clip.isConnected) continue;
        const r = clip.getBoundingClientRect();
        const left = Math.max(box.left, r.left);
        const top = Math.max(box.top, r.top);
        const right = Math.min(box.right, r.right);
        const bottom = Math.min(box.bottom, r.bottom);
        if (right <= left || bottom <= top) continue; // ignore odd zero-size clippers
        box = { left, top, right, bottom, width: right - left, height: bottom - top };
      }
      return box;
    }

    /** Ancestors (up to a few levels) that crop what's inside them. */
    function clippingAncestors(video) {
      if (video.closest('.html5-video-player')) return []; // YouTube: the player box is the frame
      const out = [];
      let n = video.parentElement || video.getRootNode().host;
      for (let i = 0; n && n !== document.body && n !== document.documentElement && i < 25; i++) {
        const cs = getComputedStyle(n);
        if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') out.push(n);
        n = n.parentElement || (n.getRootNode && n.getRootNode().host) || null;
      }
      return out;
    }

    const BAR_TAG = /-(progress|slider|seek|scrub|timeline)/;
    const PROGRESS_SELECTOR = [
      '[role="slider"]', 'input[type="range"]', 'progress',
      '[class*="progress" i]', '[class*="scrubber" i]', '[class*="seek" i]', '[class*="timeline" i]',
      '[aria-label*="seek" i]', '[aria-label*="progress" i]', '[data-testid*="progress" i]',
    ].join(',');

    function findPlayerParts(video) {
      // YouTube (including embeds): the player box and its control bar.
      const yt = video.closest('.html5-video-player');
      if (yt) {
        const bar = yt.querySelector('.ytp-progress-bar-container') || yt.querySelector('.ytp-chrome-bottom');
        return { box: yt, bar };
      }
      // Anything else: climb to the player wrapper (an ancestor about the
      // video's size) and look inside for a wide bar in its lower half.
      const vr = video.getBoundingClientRect();
      const up = (n) => n.parentElement || (n.getRootNode && n.getRootNode().host) || null;
      let wrapper = null;
      for (let n = up(video), i = 0; n && i < 8; n = up(n), i++) {
        const r = n.getBoundingClientRect();
        if (r.width > vr.width + 80 || r.height > vr.height + 140) break;
        wrapper = n;
      }
      const scopes = [];
      if (wrapper) scopes.push(wrapper);
      const vroot = video.getRootNode();
      // The video's own shadow root, unless the wrapper is in that same tree:
      // a search from a wrapper outside it doesn't reach inside (KY3's player).
      if (vroot !== document && (!wrapper || wrapper.getRootNode() !== vroot)) scopes.push(vroot);
      if (wrapper) {
        const sr = shadowOf(wrapper);
        if (sr) scopes.push(sr);
      }
      // Players built from nested components keep their controls in shadow
      // roots further in (Reddit's: a <shreddit-media-ui> inside the player's
      // own shadow root): search those too, a few levels deep.
      for (let i = 0; i < scopes.length && scopes.length < 24; i++) {
        let els;
        try {
          els = scopes[i].querySelectorAll('*');
        } catch (_) {
          continue;
        }
        for (const el of els) {
          // Only custom elements have their own shadow roots here; not the pill's own.
          if (!el.localName.includes('-') || el.localName.startsWith('playnice-')) continue;
          const sr = shadowOf(el);
          if (sr && !scopes.includes(sr) && !contains(sr.host, video)) scopes.push(sr);
        }
      }
      let bar = null;
      let barTop = Infinity;
      for (const scope of scopes) {
        let candidates;
        try {
          candidates = scope.querySelectorAll(PROGRESS_SELECTOR);
        } catch (_) {
          continue;
        }
        for (const el of candidates) {
          if (el === video || contains(el, video)) continue;
          const r = el.getBoundingClientRect();
          if (r.width < vr.width * 0.4 || r.height <= 0 || r.height > 48) continue; // skip volume sliders
          if (r.right < vr.left || r.left > vr.right) continue;
          if (r.top < vr.top + vr.height * 0.5 || r.top > vr.bottom + 4) continue;
          if (r.top < barTop) {
            bar = el;
            barTop = r.top;
          }
        }
      }
      return { box: null, bar, scopes, wrapper };
    }

    // ------------------------------------------- docking in other players

    // "In the player's controls": find the row of buttons along the bottom of
    // a player (under or around its progress bar) and sit in it, right after
    // the time display (or just before it, when the time is on the right),
    // or else after the buttons on the left. No convincing row: float instead.
    const CONTROL_SELECTOR = 'button, [role="button"], [role="slider"], input[type="range"], a[href], [tabindex]';
    const TIME_TEXT = /^\s*-?\d{1,2}:\d{2}(:\d{2})?(\s*\/\s*-?\d{1,2}:\d{2}(:\d{2})?)?\s*$/;
    const dockCache = new WeakMap(); // video -> { t, controls, times }
    // Inside these, a time is a hover preview or tooltip, not the time display.
    const PREVIEW_SELECTOR = '[role="slider"], [class*="slider" i], [class*="progress" i], [class*="scrub" i], [class*="tooltip" i], [class*="preview" i], [class*="seek" i]';

    /** The box drawn around a time display (it and its parents up to the ones holding buttons). */
    function timeBubble(el, box) {
      let e = el;
      for (let i = 0; i < 3; i++) {
        const p = e.parentElement;
        if (!p) break;
        const r = p.getBoundingClientRect();
        if (r.height > 48 || r.width > box.width * 0.4) break;
        if (p.querySelector('button, [role="button"], [role="slider"], input')) break;
        e = p;
      }
      return e;
    }
    let lastSlot = null; // the last control-row spot found, for when the controls hide
    let dockRest = null; // { video, key, dy }: where the control row sits when it's showing (dy below the frame's top)
    let dockX = null; // { video, key, dx }: where the docked pill sits along the row (dx from the frame's left), held against small shifts
    const DOCK_SLACK = 6; // px of room kept beside a ticking time display, so its changing width doesn't nudge the pill
    const X_FLOOR = 78; // x.com: px from the frame's bottom to the bottom pill's underside (its progress bar sits ~72px up)
    let floorRest = null; // { video, key, off }: how far above the frame's bottom a bottom pill stays (clear of the controls)
    let lastDockWhy = '';
    const dockWhy = (why) => {
      if (why !== lastDockWhy) debug(`dock: ${(lastDockWhy = why)}`);
    };

    /** Elements of the player's own controls, and its time display, near the bottom of `video`'s frame. */
    function controlParts(video) {
      const now = performance.now();
      let c = dockCache.get(video);
      if (c && now - c.t < 1000) return c;
      const parts = barCache.get(video) || { ...findPlayerParts(video) };
      const controls = [];
      const times = [];
      const bars = []; // progress bars and sliders: taken space in the row, though not controls by their markup
      for (const scope of parts.scopes || []) {
        let found;
        try {
          found = scope.querySelectorAll(CONTROL_SELECTOR);
        } catch (_) {
          continue;
        }
        for (const el of found) if (el !== video && !contains(el, video) && el !== host) controls.push(el);
        for (const el of scope.querySelectorAll('*')) {
          // By their markup (role, class) or their component's name (Reddit's <shreddit-progress-bar>).
          if (el !== host && !contains(el, video) && (BAR_TAG.test(el.localName) || el.matches(PROGRESS_SELECTOR))) bars.push(el);
        }
        // Time displays are plain text ("0:57", "/", "2:32"): find them by what they say.
        const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
        for (let tn = walker.nextNode(), i = 0; tn && i < 400; tn = walker.nextNode(), i++) {
          if (TIME_TEXT.test(tn.data) && tn.parentElement) times.push(tn.parentElement);
        }
      }
      c = { t: now, controls, times, bars, bar: parts.bar, scopes: parts.scopes };
      dockCache.set(video, c);
      return c;
    }

    /** Where to dock in `video`'s control row: { left, right, cy, h, hidden } in viewport px, or null. */
    /**
     * The player's control row along the bottom: where the pill can dock
     * ({ left, right, side, cy, h, hidden, anchor, top }), or null. With
     * `rowOnly`, just where the row starts ({ top, hidden }), whether or not
     * there's a place to dock in it (for the bottom positions to stay above it).
     * With `align` ('l', 'c' or 'r', from a bottom pill position), every free
     * gap along the row instead ({ gaps, align, cy, h, hidden, anchor }), for
     * the pill to take the leftmost, middle or rightmost one it fits in.
     */
    function controlSlot(video, box, rowOnly = false, align = null) {
      const parts = controlParts(video);
      let top = box.bottom - Math.min(90, box.height * 0.25);
      if (parts.bar && parts.bar.isConnected) {
        const br = parts.bar.getBoundingClientRect();
        if (br.height > 0 && br.top > box.top + box.height * 0.5) top = Math.min(top, br.top - 4);
      }
      // Thin sliders count too (a volume bar that slides out beside its button).
      const inRow = (r, thin) => r && r.width > 0 && (r.height >= 10 || (thin && r.height >= 2)) && r.height <= 64 && r.width < box.width * 0.5 &&
        r.left >= box.left - 2 && r.right <= box.right + 2 &&
        r.top + r.height / 2 > top && r.top + r.height / 2 < box.bottom + 8;
      const row = [];
      for (const el of parts.controls) {
        const r = el.isConnected && el.getBoundingClientRect();
        if (inRow(r, el.matches('[role="slider"], input[type="range"]'))) row.push({ el, r });
      }
      const timeRects = [];
      const seen = new Set();
      for (const el of parts.times) {
        // Not the hover preview on a progress bar (Odysee's "0:33" above the bar).
        if (!el.isConnected || el.closest(PREVIEW_SELECTOR)) continue;
        // The time's own bubble, where it has one (a rounded box around "0:49 / 2:09").
        const bubble = timeBubble(el, box);
        if (seen.has(bubble)) continue;
        seen.add(bubble);
        const r = bubble.getBoundingClientRect();
        if (inRow(r)) timeRects.push({ el: bubble, r });
      }
      if (row.length + timeRects.length < 2) {
        if (rowOnly) return null;
        dockWhy(`no control row: ${row.length} controls and ${timeRects.length} time displays near the bottom (of ${parts.controls.length} and ${parts.times.length} in the player; searched ${(parts.scopes || []).map((sc) => sc.nodeName + (sc.className && typeof sc.className === 'string' ? '.' + sc.className.split(' ')[0] : '')).join(', ') || 'nothing'})`);
        return null;
      }
      // The row's middle line and button size: medians, so one odd element doesn't skew them.
      const all = [...row, ...timeRects];
      const mid = (xs) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
      const cy = mid(row.length ? row.map((o) => o.r.top + o.r.height / 2) : all.map((o) => o.r.top + o.r.height / 2));
      const h = Math.round(Math.min(40, Math.max(24, mid(row.length ? row.map((o) => o.r.height) : [28]))));
      const near = all.filter((o) => Math.abs(o.r.top + o.r.height / 2 - cy) < h);
      // Hidden along with the player's controls? Only when none of them shows.
      const shown = all.find((o) => isShown(o.el));
      const sample = (shown || timeRects[0] || row[0]).el;
      const hidden = !shown;
      if (rowOnly) return { top: Math.min(...near.map((o) => o.r.top)), hidden };
      const centerX = box.left + box.width / 2;
      // Everything taking up room in the row: its controls, time displays,
      // and progress bars and sliders (not controls by their markup).
      const taken = [...near];
      const bars = [];
      for (const el of parts.bars) {
        const r = el.isConnected && el.getBoundingClientRect();
        // In the row itself (a volume slider, or a progress bar between the
        // buttons), not just above it: Odysee's full-width progress bar sits
        // ~30px over the row's middle, and counting it would fill every gap.
        if (r && r.width > 0 && r.height > 0 && Math.abs(r.top + r.height / 2 - cy) < h * 0.6) bars.push({ el, r });
      }
      taken.push(...bars);
      if (align) {
        const spans = taken.map((o) => [o.r.left, o.r.right]).sort((a, b) => a[0] - b[0]);
        const gaps = [];
        let x = box.left + 8;
        for (const [l, r] of spans) {
          if (l > x) gaps.push({ left: x, right: Math.min(l, box.right - 8) });
          x = Math.max(x, r);
        }
        if (box.right - 8 > x) gaps.push({ left: x, right: box.right - 8 });
        return { gaps: gaps.filter((g) => g.right > g.left), align, cy, h, hidden, anchor: sample };
      }
      const times = timeRects.filter((o) => Math.abs(o.r.top + o.r.height / 2 - cy) < h);
      let side;
      let edge;
      if (times.length) {
        const leftTimes = times.filter((o) => o.r.left + o.r.width / 2 < centerX);
        if (leftTimes.length) {
          side = 'after';
          edge = Math.max(...leftTimes.map((o) => o.r.right));
        } else {
          side = 'before';
          edge = Math.min(...times.map((o) => o.r.left));
        }
      } else {
        // No time shown: after the group of buttons on the left.
        const sorted = near.filter((o) => o.r.left < centerX).sort((a, b) => a.r.left - b.r.left);
        if (!sorted.length || sorted[0].r.left > box.left + box.width * 0.25) {
          dockWhy('no time display and no buttons at the left');
          return null;
        }
        edge = sorted[0].r.right;
        for (const o of sorted.slice(1)) {
          if (o.r.left - edge > 40) break;
          edge = Math.max(edge, o.r.right);
        }
        side = 'after';
      }
      // The free space on that side, up to the next control or bar (or the frame's edge).
      const across = bars.some((o) => o.r.left < edge - 1 && o.r.right > edge + 1); // a bar running across the spot
      let limit;
      if (side === 'after') {
        limit = box.right - 8;
        for (const o of taken) if (o.r.left >= edge - 1 && o.r.left < limit) limit = o.r.left;
        if (across) limit = edge;
        return { left: edge, right: limit, side, cy, h, hidden, anchor: sample };
      }
      limit = box.left + 8;
      for (const o of taken) if (o.r.right <= edge + 1 && o.r.right > limit) limit = o.r.right;
      if (across) limit = edge;
      return { left: limit, right: edge, side, cy, h, hidden, anchor: sample };
    }

    /**
     * The pill's width with − and + out, whether they're folded away, opening
     * or out already: docked in a control row, the pill keeps that much room
     * and sits in the middle of it, so they open out evenly on both sides
     * rather than only to the right, over the next control.
     */
    function fullWidth(h) {
      // Added up from the parts that don't move, with − and + at their full
      // .78 × --qs-h, so it holds still while they open or fold (the pill's
      // own width, mid-animation, would drift a pixel either way frame to frame).
      const cs = getComputedStyle(pill);
      let w = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
      let shown = 0;
      for (const c of pill.children) {
        const ccs = getComputedStyle(c);
        if (ccs.display === 'none') continue;
        shown++;
        if (c === minusBtn || c === plusBtn) w += h * 0.78;
        else w += c.getBoundingClientRect().width + parseFloat(ccs.marginLeft) + parseFloat(ccs.marginRight);
      }
      w += (parseFloat(cs.columnGap) || 0) * Math.max(0, shown - 1);
      return Math.ceil(w);
    }

    /** Give the pill's element `full` px of room (the pill sits in its middle). */
    function setRoom(full) {
      host.style.setProperty('width', `${full}px`, 'important');
    }

    /** `slot` moved by (dx, dy), for a frame that has moved (scrolled) since it was found. */
    function shiftSlot(slot, dx, dy) {
      const out = { ...slot, cy: slot.cy + dy };
      if (slot.gaps) out.gaps = slot.gaps.map((g) => ({ left: g.left + dx, right: g.right + dx }));
      if (slot.left != null) out.left = slot.left + dx;
      if (slot.right != null) out.right = slot.right + dx;
      return out;
    }

    /** Sit in the player's control row; false when there isn't one (or no room), to float instead. */
    function placeInControls(fallbackParent) {
      const { box } = frameOf(current);
      if (box.width < MIN_OVERLAY_W || box.height < MIN_OVERLAY_H) return false;
      // A bottom pill position picks where along the row: left, middle or right.
      const align = pillPos !== 'dock' && pillPos[0] === 'b' ? pillPos[1] : null;
      let slot = controlSlot(current, box, false, align);
      if (slot && !slot.hidden) {
        // Where the controls sit when they're up. Players that slide their
        // controls away (down, out of the video) are hiding them: fade out
        // with them, right where they were, rather than riding along.
        // Kept relative to the frame (by its size, not where it is), so
        // scrolling the page (a feed) doesn't forget it.
        const key = `${Math.round(box.width)},${Math.round(box.height)}`;
        const dy = slot.cy - box.top;
        if (!dockRest || dockRest.video !== current || dockRest.key !== key) dockRest = { video: current, key, dy };
        if (dy < dockRest.dy) dockRest.dy = dy;
        if (dy > dockRest.dy + 2) slot = { ...slot, cy: box.top + dockRest.dy, hidden: true };
      }
      if (slot) lastSlot = { video: current, slot, box };
      else if (lastSlot && lastSlot.video === current && Math.abs(lastSlot.box.width - box.width) < 2 && Math.abs(lastSlot.box.height - box.height) < 2) {
        // The controls are gone (hidden with display: none, or slid away):
        // keep the spot, moved along with the frame (scrolled), faded out.
        // Floating instead, until they're back, would bounce between the two.
        slot = { ...shiftSlot(lastSlot.slot, box.left - lastSlot.box.left, box.top - lastSlot.box.top), hidden: true };
      } else return false;
      const gap = Math.round(slot.h * 0.3);
      // Where it can go: every free gap along the row (with a bottom position),
      // or the one beside the time display.
      const gaps = slot.gaps || [{ left: slot.left, right: slot.right }];
      const side = slot.align || (slot.side === 'after' ? 'l' : 'r');
      const cx = box.left + box.width / 2;
      // The gap for a pill `w` wide, and where in it: the leftmost or rightmost
      // one it fits in, or (middle) the one that gets it nearest the middle.
      const choose = (w) => {
        let best = null;
        for (const g of gaps) {
          const lo = g.left + gap;
          const hi = g.right - gap - w;
          if (hi < lo) continue;
          const x = side === 'l' ? lo : side === 'r' ? hi : Math.min(Math.max(cx - w / 2, lo), hi);
          const score = side === 'l' ? x : side === 'r' ? -x : Math.abs(x + w / 2 - cx);
          if (!best || score < best.score) best = { g, score };
        }
        return best && best.g;
      };
      // Will it fit? Worked out from the pill as it is now, scaled to the
      // row's size, without resizing it or showing or hiding its skip buttons
      // to measure: when it doesn't fit, it floats instead, and trying it
      // here every frame would restart − and + opening, so they shake.
      const curH = parseFloat(host.style.getPropertyValue('--qs-h')) || FLOAT_H;
      const scale = slot.h / curH;
      const now = fullWidth(curH);
      const skipPair = 2 * (curH * 0.78 + (parseFloat(getComputedStyle(pill).columnGap) || 0)); // both skip buttons and their gaps
      const skipsShown = !pill.classList.contains('noskip');
      const withSkips = (skipsShown ? now : now + skipPair) * scale;
      const withoutSkips = (skipsShown ? now - skipPair : now) * scale;
      let why = skipHiddenWhy(box.width);
      let spot = !why && choose(withSkips);
      if (!spot) {
        if (!why) why = NO_ROOM;
        spot = choose(withoutSkips);
      }
      if (!spot) {
        const widest = Math.max(0, ...gaps.map((g) => g.right - g.left - 2 * gap));
        dockWhy(`no room in the control row (${Math.round(widest)}px free at most, pill is ${Math.round(withoutSkips)}px with − and + out)`);
        return false;
      }
      host.style.setProperty('--qs-h', `${slot.h}px`);
      setSkipWhy(why);
      const full = fullWidth(slot.h);
      const ph = pill.offsetHeight;
      dockWhy(`docked ${slot.align ? `at the ${{ l: 'left', c: 'middle', r: 'right' }[slot.align]} of the row` : `${slot.side} ${slot.side === 'after' ? 'the time/buttons' : 'the time'}`}${slot.hidden ? ' (controls hidden)' : ''}`);
      // Inside the player itself (the part holding the video and its
      // controls), so pointing at the pill still counts as being over the
      // player: otherwise the player hides its controls as the pointer
      // reaches the pill, the pill goes with them, and the two bounce.
      const container = slot.anchor && slot.anchor.isConnected ? commonAncestor(current, slot.anchor) : null;
      moveHost(container && container !== document.documentElement ? container : host.parentNode || fallbackParent);
      // The room it takes with − and + out; the pill sits in the middle of it.
      const lo = spot.left + gap;
      const hi = Math.max(lo, spot.right - gap - full);
      let x = side === 'l' ? lo : side === 'r' ? hi : Math.min(Math.max(cx - full / 2, lo), hi);
      // Held still while a time display beside it ticks: its digits aren't
      // all the same width ("1" is narrower than "8"), so its edge moves a
      // pixel or two every second. Snug against something, keep a little
      // slack from it, and stay put while that slack still covers the change.
      if (hi > lo) {
        if (x <= lo) x = Math.min(lo + DOCK_SLACK, hi);
        else if (x >= hi) x = Math.max(hi - DOCK_SLACK, lo);
      }
      const key = `${Math.round(box.width)},${Math.round(box.height)}`;
      if (dockX && dockX.video === current && dockX.key === key) {
        const held = box.left + dockX.dx; // kept relative to the frame, so scrolling carries it along
        if (Math.abs(held - x) <= DOCK_SLACK * 2 && held >= lo && held <= hi) x = held;
      }
      dockX = { video: current, key, dx: x - box.left };
      setRoom(full);
      setBox(x, slot.cy - ph / 2, false);
      // Come and go with the player's controls, unless the pointer is on the pill.
      pill.classList.toggle('dim', slot.hidden && overlayMode !== 'always' && !overPill && performance.now() > flashUntil);
      pill.classList.remove('far');
      return true;
    }

    /** The YouTube player to dock into, when docking applies to this video. */
    function dockPlayer(video) {
      if (!dockHere && pillPos !== 'dock') return null;
      const player = video.closest('.html5-video-player');
      if (!player || !player.querySelector('.ytp-chrome-controls')) return null;
      const btn = player.querySelector('.ytp-play-button');
      if (!btn || btn.getBoundingClientRect().height <= 0) return null; // controls not laid out (e.g. Shorts)
      return player;
    }

    function parentFor(video) {
      const player = dockPlayer(video);
      if (player) return player; // inside the player, so hovering the pill keeps YouTube's controls up
      const fs = document.fullscreenElement;
      if (fs && fs !== video && contains(fs, video)) return fs;
      return document.documentElement;
    }

    function setBox(x, y, absolute) {
      host.style.setProperty('position', absolute ? 'absolute' : 'fixed', 'important');
      host.style.setProperty('transform', `translate(${Math.round(x - fixOff.x)}px, ${Math.round(y - fixOff.y)}px)`, 'important');
      if (absolute) return;
      // Inside a player, "fixed" can be relative to the player instead of the
      // window (a transform or filter on it): measure, and make up the difference.
      const r = host.getBoundingClientRect();
      const dx = r.left - x;
      const dy = r.top - y;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        fixOff.x += dx;
        fixOff.y += dy;
        host.style.setProperty('transform', `translate(${Math.round(x - fixOff.x)}px, ${Math.round(y - fixOff.y)}px)`, 'important');
      }
    }
    let fixOff = { x: 0, y: 0 };

    /** Put the pill's element in `parent` (if it isn't there already). */
    function moveHost(parent) {
      if (!parent || host.parentNode === parent) return;
      parent.appendChild(host);
      fixOff = { x: 0, y: 0 };
    }

    /**
     * The nearest element or shadow root holding both `a` and `b` (across
     * shadow roots), or null. A shadow root, not its host, when they meet
     * inside one: the host's own children don't show unless it slots them
     * (Reddit's player), so the pill goes in beside them.
     */
    function commonAncestor(a, b) {
      const up = (n) => n.parentNode || n.host || null;
      const seen = new Set();
      for (let n = a; n; n = up(n)) seen.add(n);
      for (let n = b; n; n = up(n)) if (seen.has(n) && (n.nodeType === 1 || n.nodeType === 11)) return n;
      return null;
    }

    const visibleRect = (el) => {
      const r = el && el.getBoundingClientRect();
      return r && r.width > 0 && r.height > 0 ? r : null;
    };

    /**
     * YouTube: sit in the control row under the progress bar, beside the time
     * display, as tall as the play button, and come and go with YouTube's own controls.
     */
    function placeDocked(player) {
      const pr = player.getBoundingClientRect();
      const btn = visibleRect(player.querySelector('.ytp-play-button'));
      const h = Math.round(Math.min(56, Math.max(26, btn.height)));
      host.style.setProperty('--qs-h', `${h}px`);
      const gap = Math.round(h * 0.25);
      // Just right of the time display (and the chapter title, when there is
      // one), so it slides along as the volume slider opens and closes.
      let right = btn.right;
      for (const el of player.querySelectorAll('.ytp-left-controls > *')) {
        const r = visibleRect(el);
        if (r && r.right > right && r.right < pr.left + pr.width * 0.6) right = r.right;
      }
      let rightEdge = pr.right;
      for (const el of player.querySelectorAll('.ytp-right-controls > *')) {
        const r = visibleRect(el);
        if (r && r.left < rightEdge) rightEdge = r.left;
      }
      const space = rightEdge - right - 2 * gap;
      // Fits in the row with its skip buttons, or without them; or else (a
      // narrow player) it sits just above the progress bar at the left, with
      // its skip buttons, rather than over the time or the buttons.
      // Settle the answer before applying it, so the buttons (and the debug
      // log) don't flip between shown and "no room" on every frame.
      let why = skipHiddenWhy(pr.width);
      pill.classList.toggle('noskip', !!why);
      let lift = false;
      if (fullWidth(h) > space) {
        if (why) lift = true;
        else {
          pill.classList.add('noskip'); // measure without them
          lift = fullWidth(h) > space;
          if (!lift) why = NO_ROOM; // fits without them: drop them
        }
      }
      setSkipWhy(why);
      const full = fullWidth(h);
      const ph = pill.offsetHeight;
      // The room it takes with − and + out; the pill sits in the middle of it, so they open out evenly.
      // Just after the time display, or with a bottom pill position, at the
      // left, middle or right of the free space between the two button groups.
      const lo = right + gap;
      const hi = Math.max(lo, rightEdge - gap - full);
      const align = pillPos !== 'dock' && pillPos[0] === 'b' ? pillPos[1] : 'l';
      const mid = pr.left + pr.width / 2 - full / 2;
      let x = (align === 'r' ? hi : align === 'c' ? Math.min(Math.max(mid, lo), hi) : lo) - pr.left;
      let y = btn.top + (btn.height - ph) / 2 - pr.top;
      if (lift) {
        const bar = visibleRect(player.querySelector('.ytp-progress-bar-container'));
        const barTop = bar ? bar.top : btn.top - gap;
        x = Math.max(0, Math.min(btn.left - pr.left, pr.width - full));
        y = barTop - gap - ph - pr.top;
      }
      setRoom(full);
      setBox(x, y, true);
      // Hide with the controls, unless the pointer is on the pill itself.
      const controlsHidden = player.classList.contains('ytp-autohide') && overlayMode !== 'always' && !overPill && performance.now() > flashUntil;
      pill.classList.toggle('dim', controlsHidden);
      pill.classList.remove('far'); // YouTube: always comes and goes with the player's controls
    }

    function placeFloating() {
      const { box, barTop } = frameOf(current);
      if (box.width < MIN_OVERLAY_W || box.height < MIN_OVERLAY_H) return false;
      host.style.setProperty('--qs-h', `${FLOAT_H}px`);
      pill.classList.remove('dim');
      setSkipVisible(box.width);
      const full = fullWidth(FLOAT_H);
      const ph = pill.offsetHeight;
      const m = 12;
      const [v, h] = pillPos;
      // Placed by its width with − and + out, then centred in that room, so
      // they open out evenly on both sides even in a left or right spot.
      let x;
      if (h === 'l') x = box.left + m;
      else if (h === 'r') x = box.right - full - m;
      else x = box.left + (box.width - full) / 2;
      let y;
      if (v === 't') y = box.top + m;
      else if (v === 'm') y = box.top + (box.height - ph) / 2;
      else {
        // Bottom: sit just above the progress bar when the player has one,
        // and above its row of controls while they show (Reddit's progress
        // bar is in that row, between the play button and the time).
        let floor = barTop != null && barTop > box.top + box.height * 0.4 ? Math.min(barTop, box.bottom) - 8 : box.bottom - m;
        // Measured whether the controls show or not (faded-out controls still
        // take up their room), and held at the highest it's been for this
        // video at this size: players that hide their controls (x.com's slide
        // away, or go with display: none) would otherwise have the pill drop
        // into their spot as they go, and rise as they come back, every time
        // the pointer moves, or sit over them as they come back.
        const row = controlSlot(current, box, true);
        if (row && row.top > box.top + box.height * 0.4 && row.top < box.bottom) floor = Math.min(floor, row.top - 8);
        const key = `${Math.round(box.width)},${Math.round(box.height)}`;
        const off = box.bottom - floor;
        if (!floorRest || floorRest.video !== current || floorRest.key !== key) floorRest = { video: current, key, off };
        if (off > floorRest.off) floorRest.off = Math.min(off, box.height * 0.5);
        // x.com: always just above its progress bar, from the start, whether
        // its controls show or not (what's measured there can land too high).
        if (onX) floorRest.off = Math.min(X_FLOOR, box.height * 0.4);
        floor = box.bottom - floorRest.off;
        y = floor - ph;
      }
      // Keep it on screen when the video is partly scrolled out of view.
      x = Math.min(Math.max(x, 4), window.innerWidth - full - 4);
      y = Math.min(Math.max(y, 4), window.innerHeight - ph - 4);
      setRoom(full);
      setBox(x, y, false);
      if (DEBUG) {
        if (lastPlaced.video === current && Math.abs(lastPlaced.y - y) > 20) {
          debug(`pill moved from y=${Math.round(lastPlaced.y)} to y=${Math.round(y)}; frame now`,
            `${Math.round(box.left)},${Math.round(box.top)} ${Math.round(box.width)}×${Math.round(box.height)}, progress bar top`, barTop);
        }
        lastPlaced = { video: current, y };
      }
      // "Near the pill": stay invisible until the pointer comes close to it.
      const near = !!pointer &&
        pointer.x >= x - NEAR_PX && pointer.x <= x + full + NEAR_PX &&
        pointer.y >= y - NEAR_PX && pointer.y <= y + ph + NEAR_PX;
      const now = performance.now();
      if (!near) nearSince = 0;
      else if (!nearSince) nearSince = now;
      const revealed = near && now - nearSince >= NEAR_DELAY_MS;
      // Once shown, it stays a moment after the pointer moves away.
      if (overlayMode === 'near' && (revealed || overPill)) lingerUntil = now + LINGER_MS;
      // Shown only because docking was wanted (and didn't work here): float by
      // the usual rules, so not without the pointer over the video.
      const pointerOff = !pointer || pointer.x < box.left || pointer.x > box.right || pointer.y < box.top || pointer.y > box.bottom;
      const unasked = overlayMode !== 'always' && pointerOff && !revealed && !overPill && now > flashUntil && now > lingerUntil;
      const far = unasked || (overlayMode === 'near' && !revealed && !overPill && now > flashUntil && now > lingerUntil);
      pill.classList.toggle('far', far);
      return true;
    }

    /** Grey out skip ahead on a live stream at its live edge (and say why). */
    let aheadOff = false;
    let behindNow = false;
    function updateAhead() {
      const behind = !!current && liveHeld(current) && liveLag(current) > LIVE_BEHIND_S;
      if (behind !== behindNow) {
        behindNow = behind;
        label.classList.toggle('behind', behind);
        setLabel(current);
      }
      const off = atLiveEdge(current, settings.skipAhead);
      if (off === aheadOff) return;
      aheadOff = off;
      aheadBtn.classList.toggle('off', off);
      aheadBtn.setAttribute('aria-disabled', String(off));
      aheadBtn.title = off ? tr('live_no_ahead', settings.skipAhead) : tr('ahead_n_seconds', settings.skipAhead);
    }

    function place() {
      raf = 0;
      if (!visible || !current) return;
      updateAhead();
      if (!current.isConnected || document.fullscreenElement === current) return hide(true);
      const parent = parentFor(current);
      if (parent.matches && parent.matches('.html5-video-player') && dockPlayer(current) === parent) {
        moveHost(parent);
        placeDocked(parent);
      } else if ((pillPos === 'dock' || dockHere) && placeInControls(parent)) {
        /* in the player's own control row */
      } else {
        moveHost(parent);
        if (!placeFloating()) return hide(true);
      }
      raf = requestAnimationFrame(place);
    }

    // Hover previews on video tiles (home page, search results, sidebars)
    // play in their own small player: no pill on those.
    const onYouTube = /(^|\.)youtube\.com$/.test(location.hostname);
    const HOVER_PREVIEW = onYouTube
      ? '#inline-preview-player, ytd-video-preview, #video-preview'
      : /(^|\.)odysee\.com$/.test(location.hostname)
        ? '.media__thumb-video-preview, .media__thumb-video-wrap'
        : null;

    /** Not a GIF held at 1x, not a hover preview on a video tile, and not hidden with "Hide on this video". */
    function wants(video) {
      if (HOVER_PREVIEW && video.closest(HOVER_PREVIEW)) return false;
      const st = tracked.get(video);
      return !(st && (st.noPill || (st.gif && settings.gifNormal)));
    }

    function show(video) {
      if (!enabledHere() || !(video instanceof HTMLVideoElement) || !wants(video)) return;
      if (!host) build();
      clearTimeout(hideTimer);
      if (current !== video) {
        current = video;
        setLabel(video);
        endNote(); // a notice belongs to the video it was about
        lingerUntil = 0;
      }
      if (!visible) {
        visible = true;
        if (!host.isConnected) parentFor(video).appendChild(host);
        place(); // position before fading in, so it never flies across the screen
        requestAnimationFrame(() => visible && pill.classList.add('show'));
      }
      if (!raf) raf = requestAnimationFrame(place);
    }

    function hide(now = false) {
      clearTimeout(hideTimer);
      const go = () => {
        if (hovered && hovered === current && !now) return;
        const until = Math.max(flashUntil, lingerUntil); // a flash, or a revealed pill lingering
        if (performance.now() < until && !now) {
          hideTimer = setTimeout(go, until - performance.now());
          return;
        }
        visible = false;
        overPill = false;
        nearSince = 0;
        if (pill) pill.classList.remove('show', 'expanded');
        if (menu) menu.classList.remove('open');
        cancelAnimationFrame(raf);
        raf = 0;
      };
      if (now) go();
      else hideTimer = setTimeout(go, HIDE_DELAY_MS);
    }

    /** Show `text` and an `actionText` button on the pill for a few seconds, over `media`. */
    function notify(media, text, actionText, action) {
      if (!(media instanceof HTMLVideoElement) || !enabledHere()) return;
      show(media);
      if (current !== media || !visible) return;
      noteText.textContent = text;
      noteBtn.textContent = actionText;
      noteAction = action;
      pill.classList.add('noting');
      clearTimeout(noteTimer);
      noteTimer = setTimeout(endNote, NOTE_MS);
      flashUntil = performance.now() + NOTE_MS;
      if (hovered !== media) hide();
    }

    function endNote() {
      clearTimeout(noteTimer);
      noteAction = null;
      if (pill) pill.classList.remove('noting');
    }

    // ------------------------------------------- progress after a skip

    const PROGRESS_SHOW_MS = 1000;
    let progHost = null;
    let progFill = null;
    let progPct = null;
    let progTime = null;
    let progTimer = 0;

    function buildProgress() {
      progHost = document.createElement('playnice-progress');
      progHost.style.cssText =
        'all:initial!important;position:fixed!important;top:0!important;left:0!important;' +
        'z-index:2147483647!important;display:block!important;pointer-events:none!important;';
      const root = progHost.attachShadow({ mode: 'closed' });
      root.innerHTML = `
        <style>
          .box {
            box-sizing: border-box; width: var(--w, 280px); padding: 12px 16px 10px; border-radius: 12px;
            background: rgba(0, 0, 0, .6); color: #fff; text-align: center;
            font: 600 15px/1.2 "YouTube Sans", Roboto, system-ui, -apple-system, "Segoe UI", sans-serif;
            text-shadow: 0 0 2px rgba(0, 0, 0, .6);
            opacity: 0; transition: opacity 250ms ease;
          }
          .box.show { opacity: 1; transition-duration: 80ms; }
          .track { height: 5px; border-radius: 3px; background: rgba(255, 255, 255, .3); overflow: hidden; }
          .fill { height: 100%; width: 0; border-radius: 3px; background: #fff; }
          .pct { margin-top: 8px; font-size: 18px; font-variant-numeric: tabular-nums; }
          .time { margin-top: 2px; font-size: 12px; font-weight: 500; opacity: .8; font-variant-numeric: tabular-nums; }
        </style>
        <div class="box" role="status"><div class="track"><div class="fill"></div></div><div class="pct"></div><div class="time"></div></div>`;
      progFill = root.querySelector('.fill');
      progPct = root.querySelector('.pct');
      progTime = root.querySelector('.time');
    }

    function showProgress(media, t) {
      const d = media.duration;
      if (!(media instanceof HTMLVideoElement) || !Number.isFinite(d) || d <= 0 || S.isLiveDuration(d)) return;
      if (!progHost) buildProgress();
      const yt = media.closest('.html5-video-player');
      const box = yt ? yt.getBoundingClientRect() : visibleBox(media);
      if (box.width < MIN_OVERLAY_W || box.height < MIN_OVERLAY_H) return;
      // Over everything (or inside the full-screen element, the only place that shows then).
      const fs = document.fullscreenElement;
      const parent = fs && fs !== media && contains(fs, media) ? fs : document.documentElement;
      if (progHost.parentNode !== parent) parent.appendChild(progHost);
      const frac = Math.min(1, Math.max(0, t / d));
      const w = Math.round(Math.min(360, Math.max(180, box.width * 0.4)));
      progFill.style.width = `${(frac * 100).toFixed(1)}%`;
      progPct.textContent = `${Math.round(frac * 100)}%`;
      progTime.textContent = `${S.formatTime(t)} / ${S.formatTime(d)}`;
      const el = progFill.parentNode.parentNode; // .box
      el.style.setProperty('--w', `${w}px`);
      const x = box.left + (box.width - w) / 2;
      const y = box.top + box.height / 2 - 36;
      progHost.style.setProperty('transform', `translate(${Math.round(x)}px, ${Math.round(y)}px)`, 'important');
      el.classList.add('show');
      clearTimeout(progTimer);
      progTimer = setTimeout(() => el.classList.remove('show'), PROGRESS_SHOW_MS);
    }

    // ------------------------------------- a message over the player

    let msgHost = null;
    let msgBox = null;
    let msgFor = null;
    let msgRaf = 0;

    function buildMessage() {
      msgHost = document.createElement('playnice-message');
      msgHost.style.cssText =
        'all:initial!important;position:fixed!important;top:0!important;left:0!important;' +
        'z-index:2147483647!important;display:block!important;pointer-events:none!important;';
      const root = msgHost.attachShadow({ mode: 'closed' });
      root.innerHTML = `
        <style>
          .box {
            box-sizing: border-box; max-width: 360px; padding: 10px 16px; border-radius: 12px;
            background: rgba(0, 0, 0, .65); color: #fff; text-align: center;
            font: 500 14px/1.35 "YouTube Sans", Roboto, system-ui, -apple-system, "Segoe UI", sans-serif;
            display: flex; align-items: center; gap: 10px;
            opacity: 0; transition: opacity 250ms ease;
          }
          .box.show { opacity: 1; }
          .spin {
            flex: none; width: 14px; height: 14px; border-radius: 50%;
            border: 2px solid rgba(255, 255, 255, .35); border-top-color: #fff;
            animation: spin 0.9s linear infinite;
          }
          @keyframes spin { to { transform: rotate(360deg); } }
        </style>
        <div class="box" role="status"><span class="spin"></span><span class="text"></span></div>`;
      msgBox = root.querySelector('.box');
    }

    function placeMessage() {
      msgRaf = 0;
      if (!msgFor || !msgFor.isConnected) return hideMessage();
      const yt = msgFor.closest('.html5-video-player');
      const box = yt ? yt.getBoundingClientRect() : visibleBox(msgFor);
      const r = msgBox.getBoundingClientRect();
      const x = box.left + (box.width - r.width) / 2;
      const y = box.top + (box.height - r.height) / 2;
      msgHost.style.setProperty('transform', `translate(${Math.round(x)}px, ${Math.round(y)}px)`, 'important');
      msgRaf = requestAnimationFrame(placeMessage); // follow the player (scrolling, theater view)
    }

    function showMessage(media, text) {
      if (!(media instanceof HTMLVideoElement)) return;
      if (!msgHost) buildMessage();
      const fs = document.fullscreenElement;
      const parent = fs && fs !== media && contains(fs, media) ? fs : document.documentElement;
      if (msgHost.parentNode !== parent) parent.appendChild(msgHost);
      msgBox.querySelector('.text').textContent = text;
      msgFor = media;
      if (!msgRaf) placeMessage();
      requestAnimationFrame(() => msgBox && msgFor && msgBox.classList.add('show'));
    }

    function hideMessage(media) {
      if (media && media !== msgFor) return;
      msgFor = null;
      cancelAnimationFrame(msgRaf);
      msgRaf = 0;
      if (msgBox) msgBox.classList.remove('show');
    }

    function enabledHere() {
      return ready && active && overlayMode !== 'off';
    }

    return {
      get host() {
        return host;
      },
      get hovered() {
        return hovered;
      },
      /** The visible box of a video's player, in viewport coordinates. */
      boxOf(video) {
        const yt = video.closest('.html5-video-player');
        return yt ? yt.getBoundingClientRect() : visibleBox(video);
      },
      hover(video) {
        if (video === hovered) return;
        hovered = video;
        if (video) show(video);
        else hide();
      },
      flash(media) {
        if (!(media instanceof HTMLVideoElement)) return;
        flashUntil = performance.now() + FLASH_MS;
        show(media);
        if (hovered !== media) hide();
      },
      notify,
      wants,
      /** Take the pill off `media` now, if it's on it. */
      drop(media) {
        if (media === current && visible) {
          endNote();
          flashUntil = 0;
          lingerUntil = 0;
          hide(true);
        }
      },
      /** The element of the pill an event from the page landed on, or null when it isn't on the pill. */
      targetOf(e) {
        if (!host || !pillRoot || !e.composedPath().includes(host)) return null;
        const p = e.changedTouches && e.changedTouches[0] ? e.changedTouches[0] : e;
        const el = pillRoot.elementFromPoint(p.clientX, p.clientY);
        return el && pillRoot.contains(el) ? el : pill;
      },
      refresh(media) {
        if (media === current && label) setLabel(media);
      },
      /** A short status message over the middle of the video (until hidden). */
      message(media, text) {
        showMessage(media, text);
      },
      hideMessage(media) {
        hideMessage(media);
      },
      /** After a skip: a progress line with the percentage, over the middle of the video, for a moment. */
      progress(media, t) {
        showProgress(media, t);
      },
      sync() {
        // Settings changed: restyle, and drop the pill if it's no longer wanted here.
        applyStyleSettings();
        if (!enabledHere() || (current && visible && !wants(current))) hide(true); // e.g. "Play GIFs at normal speed" turned on
        if (!enabledHere()) return;
        if (current && label) setLabel(current);
        if (hovered && hovered.isConnected && !visible) show(hovered); // turned back on under the pointer
      },
    };
  })();

  // Videos are usually covered by the player's own layers, so hover is worked
  // out from the pointer position rather than mouseenter on the <video>.
  let pointer = null;
  let hoverQueued = false;
  /** Not hidden with visibility or opacity (checked on the video and a few ancestors). */
  function isShown(el) {
    // A playing video that is itself see-through is still the one you're
    // watching: TikTok draws its picture on a layer of its own and makes the
    // <video> transparent. Paused see-through ones (preloaded copies) aren't.
    const drawnElsewhere = el instanceof HTMLVideoElement && !el.paused;
    // All the way up (across shadow roots): Twitch fades out a wrapper well
    // above its buttons. Opacities multiply, and one nearly gone (mid-fade) counts as gone.
    let n = el;
    let opacity = 1;
    for (let i = 0; n && n.nodeType === 1 && i < 40; i++) {
      const cs = getComputedStyle(n);
      if (cs.visibility === 'hidden') return false;
      if (!(i === 0 && drawnElsewhere)) opacity *= Number(cs.opacity);
      if (opacity < 0.05) return false;
      n = n.parentElement || (n.parentNode && n.parentNode.host) || null;
    }
    return true;
  }

  /**
   * Whether the pill stays on the main video without the pointer over it:
   * "Always shown", or docked in a player's controls (YouTube's, or others'
   * where docking is on), where it comes and goes with those controls.
   */
  function showsWithoutPointer() {
    return overlayMode === 'always' || pillPos === 'dock' || dockHere;
  }

  /** "Always": the video to show the pill on with no pointer over one, mostly on screen, playing first, then biggest. */
  function mainVideo() {
    let best = null;
    let bestRank = -1;
    for (const m of liveMedia()) {
      if (!(m instanceof HTMLVideoElement) || !overlay.wants(m) || onScreen(m) < 0.5 || !isShown(m)) continue;
      const r = overlay.boxOf(m);
      const rank = (m.paused ? 0 : 1e9) + r.width * r.height;
      if (rank > bestRank) {
        best = m;
        bestRank = rank;
      }
    }
    return best;
  }

  function checkHover() {
    hoverQueued = false;
    if (!pointer) return overlay.hover(showsWithoutPointer() ? mainVideo() : null);
    const { x, y } = pointer;
    // Of the videos under the pointer: a playing one before a paused one
    // (sites like Instagram stack a hidden or preloaded copy over the one
    // you see), then the smallest, e.g. picture-in-picture over a larger one.
    let hit = null;
    let hitRank = Infinity;
    let candidates = 0;
    for (const m of liveMedia()) {
      if (!(m instanceof HTMLVideoElement) || !overlay.wants(m)) continue;
      const r = overlay.boxOf(m);
      if (r.width < MIN_OVERLAY_W || r.height < MIN_OVERLAY_H) continue;
      // "Mouse near the pill": the pointer counts near a video too, not just
      // over it, since the pill sits by the video's edge and you may come at
      // it from outside. (Whether it's near enough to show is decided by where
      // the pill is; videos actually under the pointer still come first.)
      const pad = overlayMode === 'near' ? NEAR_PX : 0;
      if (x < r.left - pad || x > r.right + pad || y < r.top - pad || y > r.bottom + pad) continue;
      if (!isShown(m)) continue;
      candidates++;
      const over = x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
      const rank = (over ? 0 : 2e9) + (m.paused ? 1e9 : 0) + r.width * r.height;
      if (rank < hitRank) {
        hit = m;
        hitRank = rank;
      }
    }
    if (hit !== overlay.hovered && hit) {
      const r = overlay.boxOf(hit);
      const vr = hit.getBoundingClientRect();
      debug('hover:', hit.paused ? 'paused' : 'playing',
        `video (1 of ${candidates} under the pointer), visible box ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}×${Math.round(r.height)},`,
        `element box ${Math.round(vr.left)},${Math.round(vr.top)} ${Math.round(vr.width)}×${Math.round(vr.height)}`, hit);
    }
    overlay.hover(hit || (showsWithoutPointer() ? mainVideo() : null));
  }
  // "Always": keep up with videos starting, stopping and scrolling by.
  setInterval(() => {
    if (ready && showsWithoutPointer() && !document.hidden && !hoverQueued) checkHover();
  }, 500);
  window.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType === 'touch') return;
      pointer = { x: e.clientX, y: e.clientY };
      if (!hoverQueued) {
        hoverQueued = true;
        requestAnimationFrame(checkHover);
      }
    },
    { capture: true, passive: true }
  );
  // Left the window (or this frame).
  window.addEventListener(
    'mouseout',
    (e) => {
      if (!e.relatedTarget) {
        pointer = null;
        overlay.hover(showsWithoutPointer() ? mainVideo() : null);
      }
    },
    true
  );
  // Re-check after scrolling moves a video out from under a still pointer.
  window.addEventListener('scroll', () => (pointer || showsWithoutPointer()) && !hoverQueued && ((hoverQueued = true), requestAnimationFrame(checkHover)), {
    capture: true,
    passive: true,
  });

  // --------------------------------------------------- pill quick actions

  // What the pill's hold menu can do (chosen in settings: "Hold menu"), and
  // the keyboard shortcuts for the same. Each takes the video it's for.

  /** The menu wording for `action` on `video` now, or '' when it can't be done here. */
  function actionLabel(action, video) {
    const st = stateOf(video);
    switch (action) {
      case 'popout':
        return document.pictureInPictureEnabled ? (document.pictureInPictureElement === video ? tr('back_to_page') : tr('pop_out_player')) : '';
      case 'normal': {
        if (liveHeld(video)) return '';
        if (Math.abs(rateOf(video) - 1) > EPS) return tr('menu_play_at_1x');
        const back = st.toggleFrom || targetFor(st) || siteSpeed;
        return Math.abs(back - 1) > EPS ? tr('menu_back_to_speed', S.formatSpeed(back)) : '';
      }
      case 'default': {
        const want = targetFor(st) ?? siteSpeed;
        return !liveHeld(video) && Math.abs(rateOf(video) - want) > EPS ? tr('menu_site_speed', S.formatSpeed(want)) : '';
      }
      case 'mute':
        return video.muted ? tr('menu_unmute') : tr('menu_mute');
      case 'restart':
        return canSkip(video) && video.currentTime > 1 ? tr('menu_start_over') : '';
      case 'theater': {
        const on = theaterOn();
        return on == null ? '' : on ? tr('menu_default_view') : tr('menu_theater_view');
      }
      case 'dark':
        if (!siteSwitchHere()) return '';
        return pageDarkNow() ? tr('menu_dark_off') : tr('menu_dark_on');
      case 'autoplay':
        if (!siteSwitchHere()) return '';
        return S.siteListed(settings, 'blockAutoplaySites', pageHost) ? tr('menu_autoplay_on') : tr('menu_autoplay_off');
      case 'nonext':
        if (!siteSwitchHere()) return '';
        return S.siteListed(settings, 'noNextSites', pageHost) ? tr('menu_allow_next') : tr('menu_block_next');
      case 'replay':
        if (!siteSwitchHere()) return '';
        return S.noReplayOn(settings, pageHost) ? tr('menu_allow_loop') : tr('menu_block_loop');
      case 'recap':
        if (!siteSwitchHere() || /(^|\.)netflix\.com$/.test(pageHost)) return '';
        return S.recapOn(settings, pageHost) ? tr('menu_recap_off') : tr('menu_recap_on');
      case 'chat':
        if (!siteSwitchHere()) return '';
        return S.siteListed(settings, 'hideChatSites', pageHost) ? tr('menu_show_chat') : tr('hide_live_chat');
      case 'hide':
        return tr('hide_on_this_video');
    }
    return '';
  }

  function runAction(action, video) {
    debug(`quick action: ${action}`);
    switch (action) {
      case 'popout':
        if (document.pictureInPictureElement === video) {
          document.exitPictureInPicture().catch(() => {});
        } else {
          // From a click on the pill, or a shortcut: Chrome lets it open the window.
          video.disablePictureInPicture = false;
          video.requestPictureInPicture().catch((e) => debug('pop-out failed', e));
        }
        break;
      case 'normal':
        toggleNormal(video);
        break;
      case 'default':
        adjust('default', video);
        break;
      case 'mute':
        video.muted = !video.muted;
        if (!video.muted && video.volume === 0) video.volume = 1;
        overlay.flash(video);
        break;
      case 'restart':
        if (canSkip(video)) video.currentTime = 0;
        break;
      case 'theater': {
        const on = theaterOn();
        if (on == null) break;
        const flexy = document.querySelector('ytd-watch-flexy');
        if (flexy) {
          applyViewMode(!on);
          break;
        }
        const controls = pageControls().filter((c) => THEATER_LABEL.test(c.label));
        const c = controls.find((x) => THEATER_ON_LABEL.test(x.label)) || controls.find((x) => /\btoggle\b/i.test(x.label)) || controls[0];
        if (c) c.el.click();
        break;
      }
      case 'dark':
        switchSiteDark(!pageDarkNow());
        break;
      case 'autoplay':
        // On: "Force autoplay" for this site; off: "Block autoplay" (the popup's other two choices).
        flipSite((s) => {
          const blocked = !!S.matchRule(s.blockAutoplaySites, pageHost);
          setListed(s, 'blockAutoplaySites', !blocked);
          setListed(s, 'autoplaySites', blocked);
        });
        break;
      case 'nonext':
        flipSite((s) => flipList(s, 'noNextSites'));
        break;
      case 'replay':
        flipSite((s) => flipEverySite(s, 'noReplaySites', 'noReplayAll', !S.noReplayOn(s, pageHost)));
        break;
      case 'recap':
        flipSite((s) => flipEverySite(s, 'recapSites', 'recapAll', !S.recapOn(s, pageHost)));
        break;
      case 'chat':
        flipSite((s) => flipList(s, 'hideChatSites'));
        break;
      case 'hide':
        stateOf(video).noPill = true;
        pillWantChanged(video);
        break;
    }
  }

  // This site's switches (as in the popup), from the page itself: the top
  // frame's only, since the popup's are the tab's site's, not an embed's.
  const siteSwitchHere = () => window === window.top && !!pageHost;
  function flipSite(change) {
    if (!siteSwitchHere()) return;
    Store.update((stored) => {
      change(stored);
      return stored;
    }).catch(() => {});
  }
  /** Puts this site on a { host: true } list, or takes it off. */
  function setListed(stored, field, on) {
    const map = { ...(stored[field] || {}) };
    const key = S.matchRule(map, pageHost);
    if (key) delete map[key];
    if (on) map[S.siteKey(pageHost)] = true;
    stored[field] = map;
  }
  const flipList = (stored, field) => setListed(stored, field, !S.matchRule(stored[field], pageHost));
  /** A per-site exception to an every-site switch, kept only while it differs from that switch. */
  function flipEverySite(stored, field, allField, on) {
    const map = { ...(stored[field] || {}) };
    const key = S.matchRule(map, pageHost);
    if (key) delete map[key];
    if (on !== !!stored[allField]) map[S.siteKey(pageHost)] = on;
    stored[field] = map;
  }

  /** Theater view: true or false where the page shows which, false where it has a button but doesn't say, null with no button. */
  function theaterOn() {
    const flexy = document.querySelector('ytd-watch-flexy');
    if (flexy) return document.querySelector('.ytp-size-button') ? flexy.hasAttribute('theater') : null;
    const controls = pageControls().filter((c) => THEATER_LABEL.test(c.label));
    if (!controls.length) return null;
    return controls.some((c) => THEATER_ON_LABEL.test(c.label));
  }

  // ------------------------------------------------------ pop-out player

  // "Pop-out player" (popup button, keyboard shortcut): the video in Chrome's
  // own picture-in-picture window, which stays on top and can be resized.
  // Chrome only opens one straight after a click or key press, so popup.js
  // and background.js call this through scripting.executeScript, which
  // carries that press along; tabs.sendMessage doesn't. Every frame is asked.
  // on true: pop out a video worth popping out (one already out stays out);
  // false: bring back the one this frame popped out; left out (the shortcut):
  // whichever of those fits. Returns what it did, or null.
  function popOut(on) {
    if (document.pictureInPictureElement) {
      if (on === true) return 'out';
      document.exitPictureInPicture().catch(() => {});
      return 'back';
    }
    if (on === false || !document.pictureInPictureEnabled) return null;
    let video = mainVideo();
    if (!video) {
      // Not one the pill would show on (a site's GIF-style clip, say): the
      // biggest one on screen, playing first, all the same.
      let rank = -1;
      for (const m of liveMedia()) {
        if (!(m instanceof HTMLVideoElement) || m.readyState < 1 || onScreen(m) < 0.5 || !isShown(m)) continue;
        const r = m.getBoundingClientRect();
        const n = (m.paused ? 0 : 1e9) + r.width * r.height;
        if (n > rank) (video = m), (rank = n);
      }
    }
    if (!video) return null;
    if (window !== window.top && video.paused) {
      // A paused video in a frame is more often an ad than the one you mean.
      const r = video.getBoundingClientRect();
      if (r.width < 320 || r.height < 180) return null;
    }
    // Sites can say no to picture-in-picture; the viewer asked for it.
    video.disablePictureInPicture = false;
    video.requestPictureInPicture().catch((e) => DEBUG && console.log('[Play Nice] pop-out failed', e));
    return 'out';
  }
  Object.defineProperty(globalThis, '__playNicePopOut', { value: popOut, configurable: true });

  // -------------------------------------------------------------- messages

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'qs-status') {
      // Only the top frame answers, so the popup gets one reply per tab.
      if (window !== window.top) return;
      // YouTube: yt-codec.js answers at once (page events run straight through), updating ytCodecNow.
      if (onYouTubePlayer) {
        try {
          document.dispatchEvent(new CustomEvent('playnice:codec-ask', { bubbles: true }));
        } catch (_) { /* never break the page */ }
      }
      const media = liveMedia();
      const playing = media.find((m) => !m.paused) || media[0];
      sendResponse({
        host: pageHost,
        count: media.length,
        rate: playing ? rateOf(playing) : null,
        live: !!playing && liveHeld(playing),
        dark: pageDarkNow(), // the page's own theme too, not just Play Nice's setting
        // Play Nice darkens this site itself (no theme switch of its own): the popup offers a shade for it.
        flips: flipping || theme.known === 'flip',
        codec: ytCodecNow, // YouTube: the format playing now (yt-codec.js), '' if none yet
      });
    } else if (msg.type === 'qs-adjust') {
      const rate = adjust(msg.action);
      if (rate != null) sendResponse({ rate });
    } else if (msg.type === 'qs-dark') {
      switchSiteDark(!!msg.on);
    } else if (msg.type === 'qs-action') {
      // A quick action's keyboard shortcut: the frame with the main video does it
      // (the top frame, for the site's dark theme).
      if (['dark', 'autoplay', 'nonext', 'replay', 'recap', 'chat'].includes(msg.action)) {
        if (actionLabel(msg.action, null)) runAction(msg.action, null);
        return;
      }
      const video = mainVideo();
      if (video && actionLabel(msg.action, video)) runAction(msg.action, video);
    } else if (msg.type === 'qs-skip') {
      const t = skip(msg.dir < 0 ? -1 : 1);
      if (t != null) sendResponse({ time: t });
    }
  });

  // ------------------------------------------------------------- settings

  function update(stored) {
    if (saveTimer) return; // our own site-speed write is pending; it wins
    const prevTarget = target;
    const firstLoad = !ready;
    settings = S.normalizeSettings(stored);
    const site = S.siteState(settings, pageHost);
    active = site.active;
    siteSpeed = site.speed;
    target = site.enforce ? site.speed : null;
    overlayMode = S.overlayMode(settings, pageHost);
    pillPos = S.pillPosition(settings, pageHost);
    dockHere = S.dockOn(settings, pageHost);
    // x.com: its controls slide in and out under the pointer and docking in
    // them never sits right, so the pill floats at the bottom there instead.
    if (onX) {
      dockHere = false;
      if (pillPos === 'dock') pillPos = 'bc';
    }
    const wasUnmuting = unmuteHere;
    unmuteHere = active && S.unmuteOn(settings, pageHost);
    adSoundHere = active ? settings.ytAdSound : 'site';
    resumeHere = active && !incognito && settings.rememberPosition;
    recapHere = active && !skipBlocked && S.recapOn(settings, pageHost);
    const wasMuting = muteHere;
    muteHere = active && !unmuteHere && S.siteListed(settings, 'muteSites', pageHost);
    noReplayHere = active && S.noReplayOn(settings, pageHost);
    bgPauseHere = active && S.bgPauseOn(settings, pageHost);
    pbSetting(active && S.pauseBoostOn(settings, pageHost));
    autoplayHere = active && S.autoplayOn(settings, pageHost);
    noNextHere = active && S.siteListed(settings, 'noNextSites', pageHost);
    const wasBlocking = blockAutoplayHere;
    blockAutoplayHere = active && !autoplayHere && S.siteListed(settings, 'blockAutoplaySites', pageHost);
    const wasView = theaterHere ? 't' : standardHere ? 's' : '';
    theaterHere = active && S.siteListed(settings, 'theaterSites', pageHost);
    standardHere = active && !theaterHere && S.siteListed(settings, 'standardSites', pageHost);
    const nowView = theaterHere ? 't' : standardHere ? 's' : '';
    if (ready && nowView !== wasView) {
      // Viewing mode changed from the popup on this page: do it now, not on
      // the next page. Back to "Site default": undo what Play Nice switched
      // here, if it did (nothing to undo otherwise).
      tweaks.theater = false;
      tweaks.pressedAt = 0;
      tweaks.presses = 0;
      tweaks.since = performance.now();
      tweaks.undo = nowView ? null : tweaks.original;
    }
    hideChatHere = active && S.siteListed(settings, 'hideChatSites', pageHost);
    setDarkShade(S.siteDarkShade(settings, pageHost));
    setDark(active && window === window.top && S.siteListed(settings, 'darkSites', pageHost));
    // Tells shadow-hook.js (page world) whether to ignore the site's own re-mutes.
    if (unmuteHere !== wasUnmuting) {
      try {
        document.dispatchEvent(new CustomEvent('playnice:unmute', { detail: unmuteHere, bubbles: true }));
      } catch (_) { /* never break the page */ }
    }
    // Tells yt-quality.js (page world, YouTube only) which quality videos start at.
    const quality = active ? settings.ytQuality : 'auto';
    if (onYouTubePlayer && quality !== ytQuality) {
      ytQuality = quality;
      try {
        document.dispatchEvent(new CustomEvent('playnice:quality', { detail: quality, bubbles: true }));
      } catch (_) { /* never break the page */ }
    }
    // Tells yt-codec.js (page world, YouTube only) which video formats to avoid.
    const codec = active ? settings.ytCodec : 'site';
    if (onYouTubePlayer && codec !== ytCodec) {
      ytCodec = codec;
      try {
        document.dispatchEvent(new CustomEvent('playnice:codec-want', { detail: codec, bubbles: true }));
      } catch (_) { /* never break the page */ }
    }
    // YouTube Home and Subscriptions layout (yt-layout.js, youtube.com only).
    // YouTube hover previews: the "Open in new tab" button (yt-preview.js, youtube.com only).
    if (globalThis.PlayNiceYtPreview) PlayNiceYtPreview.apply(active && settings.ytPreviewTab, settings.ytPreviewTabSwitch);
    if (globalThis.PlayNiceYtLayout && PlayNiceYtLayout.apply) {
      PlayNiceYtLayout.apply(active ? {
        columns: settings.ytColumns,
        feed: settings.ytFeed,
        startSubs: settings.ytStartSubs,
        expandRelevant: settings.ytExpandRelevant,
        hideMembers: settings.ytHideMembers,
        dimAds: settings.ytAdDim,
      } : null);
    }
    ready = true;
    for (const media of allMedia()) {
      const st = stateOf(media);
      if (blockAutoplayHere && !wasBlocking && !media.paused) {
        // Started before the settings arrived: block it. Switched on from the
        // popup while watching: leave the viewer's video playing.
        if (firstLoad) blockAutoplay(media, st);
        else st.viewerPlayed = true;
      }
      if (muteHere && !wasMuting) forceMute(media, st); // switched on: mute what's playing now
      checkAdSound(media, st); // "Ad sound" changed mid-ad: turned down now, or put back
      if (resumeHere && st.posKey === undefined && media.readyState >= 1) {
        // Already loaded when the settings arrived (or switched on just now):
        // remember it from here on, and resume it if it's barely begun.
        tryResume(media, st);
      }
      if (prevTarget !== target) {
        // A new site speed (from the popup or settings) applies to every
        // video on the page, including ones given a speed in the player.
        st.fights = 0;
        st.userRate = null;
        if (target == null && prevTarget != null && Math.abs(rateOf(media) - prevTarget) < EPS) {
          setRate(media, 1);
        }
      }
      apply(media);
    }
    overlay.sync();
    if (unmuteHere && !wasUnmuting) unmutePlaying();
  }

  // Versions before 0.24.0 marked the page itself for shadow-hook.js; clear
  // that mark from tabs left open across the update.
  try {
    document.documentElement.removeAttribute('data-playnice-unmute');
  } catch (_) { /* no document element yet: nothing to clear */ }

  const reload = () => Store.load().then(update, () => {});
  reload();
  Store.onChange(reload);

  observe(document);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => scan(document), { once: true });
  }
})();
