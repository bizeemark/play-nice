// Play Nice: "Speed through pauses" on the audio thread. Loaded into the
// page's AudioContext by content.js (an AudioWorklet) and placed in the
// video's sound path, it does two things:
//
// Listens. It hears the sound 128 samples at a time (under 3 ms) and tells
// content.js only when a pause begins (quiet for PAUSE_S) and the moment
// sound returns, much sooner than looking every 25 ms from the page.
//
// Hides the click. Changing the speed restarts Chrome's pitch-keeping
// stretcher, which can leave a break in the waveform: a click. When it
// happens depends on Chrome's playback, not on when the change was asked
// for, so instead of fading on a schedule the worklet waits for the break
// itself. The sound passes through DELAY samples late (about 5 ms, too little
// to notice against the picture), so when a break arrives the volume can be
// taken down just before it reaches the speakers and brought back after:
// about 14 ms, only when there is a break, and never on a word's start (a
// word starts with many strong samples; a break is one or two, alone).
//
// Kept light: per sample, a copy through the delay and a few subtractions;
// per block, a sum of squares; once a second, a sort of the last ten
// seconds' levels (1,000 numbers) for the speech level.
'use strict';

const WINDOW_BLOCKS = 4; // the level is over the last 4 blocks (~10 ms): long enough for a low voice's cycle
const PAUSE_S = 0.25; // quiet this long is a pause
const BELOW_DB = 15; // quiet: this far below the speech level
const FLOOR_DB = -70; // always quiet below this
const HISTORY = 1000; // ten seconds of 10 ms levels
const WARMUP = 200; // two seconds of sound before the first pause
const DEAF_S = 8; // not a sound since the start, for this long: nothing reaches here (see content.js)

const DELAY = 256; // samples the sound runs late, so a break is seen before it's heard
const WATCH_S = 0.2; // after a speed change, look for its break this long
const SPIKE = 8; // a break: this many times sharper than the samples around it
const SPIKE_MIN = 0.01; // ...and not a quiet ripple
const CTX = 4; // samples looked at either side of a break
const DUCK_PRE_S = 0.002; // volume down over this, ending at the break
const DUCK_HOLD_S = 0.004; // held down this long after it
const DUCK_RISE_S = 0.008; // and back up over this

class PauseListener extends AudioWorkletProcessor {
  constructor() {
    super();
    this.blockS = 128 / sampleRate;
    this.rings = []; // per channel: the delayed sound
    this.ringI = 0;
    this.n = 0; // samples so far (in and out)
    this.duck = null; // { from, low, until, end } in samples, on the output's clock
    // Sharpness (second difference) of the last few samples, for breaks.
    this.p1 = 0;
    this.p2 = 0;
    this.sharp = new Float32Array(2 * CTX + 1);
    this.sharpI = 0;
    this.watch = 0; // samples left to look for a break
    this.watchFrom = 0;
    this.best = 0; // the sharpest spike while looking (for the debug log)
    this.reset();
    this.port.onmessage = (e) => {
      if (e.data === 'reset') this.reset();
      else if (e.data && e.data.change) {
        this.watch = Math.round(WATCH_S * sampleRate);
        this.watchFrom = this.n;
        this.best = 0;
      }
    };
  }

  reset() {
    this.win = new Float64Array(WINDOW_BLOCKS);
    this.winI = 0;
    this.hist = new Float32Array(HISTORY);
    this.histN = 0;
    this.histI = 0;
    this.sinceHist = 0;
    this.speech = null;
    this.sinceSpeech = 0;
    this.quietFor = 0;
    this.quiet = false;
    this.heard = false;
    this.silentFor = 0;
    this.deaf = false;
  }

  /** The volume at output sample `k`: 1, but for a duck around a break. */
  gainAt(k) {
    const d = this.duck;
    if (!d || k < d.from) return 1;
    if (k >= d.end) {
      this.duck = null;
      return 1;
    }
    if (k < d.low) return 1 - (k - d.from) / (d.low - d.from);
    if (k < d.until) return 0;
    return (k - d.until) / (d.end - d.until);
  }

  /** A break at input sample `at`: duck the output around it (it's heard DELAY samples later). */
  duckAt(at) {
    const heard = at + DELAY;
    const low = heard - 1;
    const from = Math.max(this.n + 1, low - Math.round(DUCK_PRE_S * sampleRate));
    const until = heard + Math.round(DUCK_HOLD_S * sampleRate);
    this.duck = { from, low, until, end: until + Math.round(DUCK_RISE_S * sampleRate) };
  }

  process(inputs, outputs) {
    const channels = inputs[0] || [];
    const out = outputs[0] || [];
    const len = (out[0] && out[0].length) || 128;
    while (this.rings.length < out.length) this.rings.push(new Float32Array(DELAY));
    const span = this.sharp.length;

    for (let i = 0; i < len; i++) {
      // The sound, DELAY samples late, through the duck.
      const g = this.gainAt(this.n);
      for (let c = 0; c < out.length; c++) {
        const ring = this.rings[c];
        const input = channels[c] || channels[0];
        out[c][i] = ring[this.ringI] * g;
        ring[this.ringI] = input ? input[i] : 0;
      }
      this.ringI = (this.ringI + 1) % DELAY;

      // Sharpness of each sample (kept always, so a watch starts with real neighbors).
      if (channels.length) {
        let x = 0;
        for (const ch of channels) x += ch[i];
        x /= channels.length;
        this.sharp[this.sharpI] = Math.abs(x - 2 * this.p1 + this.p2);
        this.sharpI = (this.sharpI + 1) % span;
        this.p2 = this.p1;
        this.p1 = x;
      }
      // Looking for the speed change's break.
      if (this.watch > 0 && channels.length) {
        // The sample CTX back is the candidate: alone among those either side?
        const mid = this.sharp[(this.sharpI + CTX) % span];
        let around = 0;
        for (let j = 0; j < span; j++) {
          // Its neighbor just after is part of the same break (a step gives two spikes).
          if (j === CTX || j === CTX + 1) continue;
          around = Math.max(around, this.sharp[(this.sharpI + j) % span]);
        }
        const ratio = mid / (around + 1e-6);
        if (mid > SPIKE_MIN && ratio > this.best) this.best = ratio;
        if (mid > SPIKE_MIN && ratio > SPIKE) {
          const at = this.n - CTX;
          this.duckAt(at);
          this.port.postMessage({ click: { ms: Math.round(((at - this.watchFrom) / sampleRate) * 1000), ratio: Math.round(ratio) } });
          this.watch = 0;
        } else if (--this.watch === 0) {
          this.port.postMessage({ noClick: { best: Math.round(this.best * 10) / 10 } });
        }
      }
      this.n++;
    }

    if (!channels.length || this.deaf) return true;
    this.listen(channels);
    return true;
  }

  /** Pauses: from the level of this block of sound. */
  listen(channels) {
    let sum = 0;
    let n = 0;
    for (const c of channels) {
      for (let i = 0; i < c.length; i++) sum += c[i] * c[i];
      n += c.length;
    }
    const energy = n ? sum / n : 0;
    this.win[this.winI] = energy;
    this.winI = (this.winI + 1) % WINDOW_BLOCKS;
    let e = 0;
    for (const x of this.win) e += x;
    const db = e > 0 ? 10 * Math.log10(e / WINDOW_BLOCKS) : -140;

    if (energy > 1e-12) {
      if (!this.heard) {
        this.heard = true;
        this.port.postMessage({ heard: true });
      }
    } else if (!this.heard) {
      this.silentFor += this.blockS;
      if (this.silentFor > DEAF_S) {
        this.deaf = true;
        this.port.postMessage({ deaf: true });
      }
      return;
    }

    // The levels for the speech level: every ~10 ms, not counting digital
    // silence (a paused video sends nothing but zeros).
    if (++this.sinceHist >= WINDOW_BLOCKS) {
      this.sinceHist = 0;
      if (db > -139) {
        this.hist[this.histI] = db;
        this.histI = (this.histI + 1) % HISTORY;
        if (this.histN < HISTORY) this.histN++;
      }
    }
    this.sinceSpeech += this.blockS;
    if (this.histN >= WARMUP && (this.speech == null || this.sinceSpeech >= 1)) {
      this.sinceSpeech = 0;
      const sorted = this.hist.slice(0, this.histN).sort();
      this.speech = sorted[Math.floor(this.histN * 0.8)];
    }
    if (this.speech == null) return;

    const quiet = db < FLOOR_DB || db < this.speech - BELOW_DB;
    if (quiet) {
      this.quietFor += this.blockS;
      if (!this.quiet && this.quietFor >= PAUSE_S) {
        this.quiet = true;
        this.port.postMessage({ quiet: true });
      }
    } else {
      this.quietFor = 0;
      if (this.quiet) {
        this.quiet = false;
        this.port.postMessage({ quiet: false });
      }
    }
  }
}

registerProcessor('playnice-pauses', PauseListener);
