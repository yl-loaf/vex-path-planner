// tm-sounds.js - match sounds
//
// Sounds are scheduled ahead on the audio clock from the match clock's deadlines, so they stay on
// time even when the page is in the background. The built-in sounds are made here from scratch.
// Sound files that the user adds are kept in this browser (IndexedDB) and never leave it.
(function (global) {
  "use strict";

  const RATE = 44100;
  const MAX_FILE_BYTES = 15 * 1024 * 1024;
  const MAX_FILE_SECONDS = 60;

  // timing: "left" plays with this many seconds left, "early" this long before its moment,
  // "now" straight away.
  const CUES = [
    { id: "countdown", label: "Countdown", timing: "now", about: "Each second of the 3-2-1 countdown" },
    { id: "auton_start", label: "Autonomous start", timing: "early", about: "Autonomous begins" },
    { id: "auton_end", label: "Autonomous end", timing: "early", about: "Autonomous ends and driver control is next" },
    { id: "driver_start", label: "Driver control start", timing: "early", about: "Driver control begins" },
    { id: "warning", label: "Warning", timing: "left", about: "Time warning in the last period" },
    { id: "endgame", label: "Endgame", timing: "left", about: "Override endgame" },
    { id: "match_end", label: "Match end", timing: "early", about: "The last period ends" },
    { id: "pause", label: "Pause", timing: "now", about: "The match is paused" },
    { id: "abort", label: "Abort", timing: "now", about: "The match is stopped early" },
    { id: "lost", label: "Controller lost", timing: "now", about: "A controller is unplugged during a match" }
  ];
  const CUE_IDS = CUES.map((c) => c.id);

  const DEFAULTS = {
    master: 0.8,
    muted: false,
    output: "operator",       // the one window that makes sound: "operator" or "audience"
    cues: Object.fromEntries(CUES.map((c) => [c.id, {
      on: c.id !== "warning",
      volume: 1,
      seconds: c.id === "warning" ? 30 : c.id === "endgame" ? 10 : 0
    }]))
  };
  const copy = (x) => JSON.parse(JSON.stringify(x));

  function numberIn(value, min, max, fallback) {
    const n = typeof value === "number" || (typeof value === "string" && value.trim() !== "") ? Number(value) : NaN;
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  }

  function cleanSettings(raw) {
    const out = copy(DEFAULTS);
    if (!raw || typeof raw !== "object") return out;
    out.master = numberIn(raw.master, 0, 1, out.master);
    out.muted = raw.muted === true;
    out.output = raw.output === "audience" ? "audience" : "operator";
    for (const c of CUES) {
      const from = raw.cues && typeof raw.cues === "object" ? raw.cues[c.id] : null;
      if (!from || typeof from !== "object") continue;
      const to = out.cues[c.id];
      if (typeof from.on === "boolean") to.on = from.on;
      to.volume = numberIn(from.volume, 0, 1, to.volume);
      if (c.timing === "left") to.seconds = numberIn(from.seconds, 1, 600, to.seconds);
      if (c.timing === "early") to.seconds = numberIn(from.seconds, 0, 30, to.seconds);
    }
    return out;
  }

  /* ------------------------------------------------------------------------
     When each sound plays

     Returns [{ cue, inMs }] for a clock that has just changed (see MatchClock.snapshot).
     ------------------------------------------------------------------------ */
  function planCues(snap, settings) {
    const plan = [];
    const s = settings.cues;
    const add = (cue, inMs) => { if (s[cue].on) plan.push({ cue, inMs: Math.max(0, Math.round(inMs)) }); };
    const startCue = (phase) => (phase === "AUTON" ? "auton_start" : "driver_start");
    const early = (cue) => s[cue].seconds * 1000;
    const left = snap.remainingMs;

    if (snap.phase === "COUNTDOWN") {
      for (let n = Math.floor(left / 1000); n >= 1; n--) add("countdown", left - n * 1000);
      add(startCue(snap.next), left - early(startCue(snap.next)));
    } else if (snap.phase === "AUTON" || snap.phase === "DRIVER") {
      if (snap.from !== snap.phase) add(startCue(snap.phase), 0);
      if (snap.lastPeriod) {
        for (const cue of ["warning", "endgame"]) if (left >= early(cue) && early(cue) < snap.totalMs) add(cue, left - early(cue));
      }
      const end = snap.lastPeriod ? "match_end" : "auton_end";
      add(end, left - early(end));
    } else if (snap.phase === "AUTON_ENDED") {
      if (snap.from === "AUTON") add("auton_end", 0);
      if (snap.autoStartMs !== null && !snap.countdownNext) add("driver_start", snap.autoStartMs - early("driver_start"));
    } else if (snap.phase === "ENDED") {
      if (snap.from === "AUTON" || snap.from === "DRIVER") add("match_end", 0);
    } else if (snap.phase === "PAUSED") {
      if (snap.from !== "ABORTED") add("pause", 0);
    } else if (snap.phase === "ABORTED") {
      if (snap.reason !== "reload") add("abort", 0);
    }
    return plan.sort((a, b) => a.inMs - b.inMs);
  }

  /* ------------------------------------------------------------------------
     Built-in sounds, worked out sample by sample
     ------------------------------------------------------------------------ */
  // Adds up the parts of a sound, [starts at, length, voice]. Stops often, so inSlices can take a break.
  function* render(seconds, parts) {
    const out = new Float32Array(Math.ceil(seconds * RATE));
    for (const [at, length, voice] of parts) {
      const from = Math.floor(at * RATE);
      const to = Math.min(out.length, from + Math.ceil(length * RATE));
      for (let i = from; i < to; i++) {
        out[i] += voice((i - from) / RATE);
        if (i % 512 === 0) yield;
      }
    }
    let peak = 0;
    for (const v of out) peak = Math.max(peak, Math.abs(v));
    // Fade the very ends so a sound never starts or stops with a click
    const edge = Math.floor(0.004 * RATE);
    for (let i = 0; i < out.length; i++) out[i] *= (0.9 / (peak || 1)) * Math.min(1, i / edge, (out.length - 1 - i) / edge);
    return out;
  }

  function inOneGo(steps) {
    let step;
    do step = steps.next(); while (!step.done);
    return step.value;
  }

  // The same, a few milliseconds at a time, so the page keeps responding. Messages aren't slowed down
  // in background tabs, as timers are.
  async function inSlices(steps) {
    for (;;) {
      const until = performance.now() + 8;
      let step;
      do step = steps.next(); while (!step.done && performance.now() < until);
      if (step.done) return step.value;
      await new Promise((resolve) => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => { port1.close(); resolve(); };
        port2.postMessage(0);
      });
    }
  }
  const TAU = Math.PI * 2;

  // A bright trumpet-like note
  const BRASS = [0.5, 1, 0.6, 0.42, 0.34, 0.3, 0.22, 0.15, 0.1, 0.06];
  const brass = (hz, length, wobble = 0) => (t) => {
    const attack = Math.min(1, t / 0.018);
    const release = Math.min(1, Math.max(0, (length - t) / 0.05));
    const swell = 0.55 + 0.45 * Math.min(1, t / 0.07);
    const bend = wobble && t > 0.25 ? Math.sin(TAU * 5.4 * t) * wobble : 0;
    let v = 0;
    for (let h = 0; h < BRASS.length; h++) {
      const f = hz * (h + 1);
      v += BRASS[h] * swell ** (h * 0.6) * (Math.sin(TAU * f * t + bend * (h + 1)) + 0.6 * Math.sin(TAU * f * 1.0035 * t + h));
    }
    return v * attack * release;
  };

  // A struck metal bell
  const bell = (hz, decay) => (t) => {
    let v = 0;
    for (const [ratio, level, fade] of [[1, 1, 1], [1.5, 0.55, 0.8], [1.86, 0.4, 0.6], [2.56, 0.3, 0.45], [3.7, 0.16, 0.3]]) {
      v += level * Math.sin(TAU * hz * ratio * t) * Math.exp(-t / (decay * fade));
    }
    return v * Math.min(1, t / 0.003);
  };

  // An arena buzzer: a low rough chord with a sharp edge on top
  const buzzer = (hz, length) => {
    const levels = Array.from({ length: 28 }, (_, i) => {
      const h = i + 1;
      return (h === 2 ? 1 : h === 3 || h === 5 ? 0.55 : 0.8 / h) + 0.42 * Math.exp(-(((hz * h - 2450) / 260) ** 2));
    });
    return (t) => {
      let v = 0;
      for (let h = 1; h <= 28; h++) {
        const f = hz * h;
        v += levels[h - 1] * (Math.sin(TAU * f * t + h * 1.7) + 0.7 * Math.sin(TAU * f * 1.0061 * t + h));
      }
      return Math.tanh(v * 0.55) * Math.min(1, t / 0.02) * Math.min(1, Math.max(0, (length - t) / 0.14));
    };
  };

  const beep = (hz, length, edge = 0.25) => (t) =>
    (Math.sin(TAU * hz * t) + edge * Math.sin(TAU * hz * 3 * t)) * Math.min(1, t / 0.006) * Math.min(1, Math.max(0, (length - t) / 0.03));

  // Our own rising call: F F A C, then a held high F
  const fanfare = () => [1.5, [
    [0, 0.11, brass(349.23, 0.11)],
    [0.13, 0.11, brass(349.23, 0.11)],
    [0.26, 0.13, brass(440, 0.13)],
    [0.41, 0.17, brass(523.25, 0.17)],
    [0.62, 0.86, brass(698.46, 0.86, 0.1)]
  ]];

  // What render needs for each sound: its length in seconds and its parts
  const RECIPES = {
    countdown: () => [0.18, [[0, 0.18, beep(740, 0.17)]]],
    auton_start: fanfare,
    driver_start: fanfare,
    auton_end: () => [1.9, [0, 0.22, 0.44, 0.66, 0.88].map((at) => [at, 1.9 - at, bell(1320, 0.42)])],
    match_end: () => [2.05, [[0, 2.05, buzzer(122, 2.03)]]],
    warning: () => [0.9, [[0, 0.45, bell(1046.5, 0.22)], [0.2, 0.7, bell(1046.5, 0.25)]]],
    endgame: () => [1.05, [
      ...[784, 988, 1175].map((hz, i) => [i * 0.16, 0.14, beep(hz, 0.13, 0.35)]),
      [0.48, 0.55, bell(1568, 0.28)]
    ]],
    pause: () => [0.5, [[0, 0.2, beep(587, 0.19)], [0.22, 0.28, beep(440, 0.27)]]],
    abort: () => [1.1, [0, 0.38, 0.76].map((at) => [at, 0.3, buzzer(98, 0.29)])],
    lost: () => [1.75, [0, 1, 2, 3].flatMap((i) => [[i * 0.44, 0.2, beep(1245, 0.2, 0.6)], [i * 0.44 + 0.21, 0.2, beep(831, 0.2, 0.6)]])]
  };
  const BUILT_IN = Object.fromEntries(CUE_IDS.map((id) => [id, () => inOneGo(render(...RECIPES[id]()))]));

  // Best guess at which sound a file is meant for, from its name
  function guessCue(name) {
    const n = String(name || "").toLowerCase().replace(/\.[a-z0-9]+$/, "").replace(/[_\-.]+/g, " ");
    const has = (...words) => words.some((w) => n.includes(w));
    if (has("abort", "estop", "e stop", "cancel")) return "abort";
    if (has("lost", "disconnect", "unplug")) return "lost";
    if (has("pause", "interlude")) return has("driver") ? "driver_start" : "pause";
    if (has("countdown", "count down", "321", "3 2 1", "tick")) return "countdown";
    if (has("endgame", "end game", "10 sec", "10s", "ten")) return "endgame";
    if (has("warn", "30 sec", "30s", "thirty")) return "warning";
    const end = has("end", "stop", "finish", "over");
    if (has("auto")) return end ? "auton_end" : "auton_start";
    if (has("driver", "teleop")) return end ? "match_end" : "driver_start";
    if (end || has("buzzer")) return "match_end";
    if (has("start", "begin", "charge", "go")) return "auton_start";
    return "";
  }

  /* ------------------------------------------------------------------------
     Files the user added (sounds here, pictures in tm-display.js)
     ------------------------------------------------------------------------ */
  class BrowserFiles {
    constructor(name, idb = global.indexedDB) {
      this.idb = idb;
      this.name = name;
    }
    _db() {
      if (!this.idb) return Promise.reject(new Error("This browser can't store files."));
      if (!this.opening) {
        this.opening = new Promise((resolve, reject) => {
          const req = this.idb.open(this.name, 1);
          req.onupgradeneeded = () => req.result.createObjectStore("files", { keyPath: "id" });
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        this.opening.catch(() => { this.opening = null; });
      }
      return this.opening;
    }
    async _do(mode, fn) {
      const db = await this._db();
      return new Promise((resolve, reject) => {
        const tx = db.transaction("files", mode);
        const req = fn(tx.objectStore("files"));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = tx.onabort = () => reject(tx.error || new Error("The file couldn't be saved."));
      });
    }
    all() { return this._do("readonly", (s) => s.getAll()); }
    put(entry) { return this._do("readwrite", (s) => s.put(entry)); }
    remove(id) { return this._do("readwrite", (s) => s.delete(id)); }
  }

  /* ------------------------------------------------------------------------
     The player
     ------------------------------------------------------------------------ */
  class MatchSounds {
    // role is the window this runs in: "operator" or "audience"
    constructor(options = {}) {
      this.role = options.role || "operator";
      this.key = options.key || "vex_tm_sounds_v1";
      this.storage = options.storage || global.localStorage;
      this.files = options.files || new BrowserFiles("vex_tm_sounds");
      this.onChange = options.onChange || (() => {});
      this.now = options.now || (() => performance.now());
      this.settings = this._read();
      this.fileNames = {};
      this.buffers = {};         // the user's files
      this.builtIn = {};
      this.ctx = null;
      this.scheduled = [];
      this.lastSeq = null;
      this.snap = null;
      this.missedAt = null;
      this.allowed = true;       // set to false when another audience window already has the sound
    }

    _read() {
      try { return cleanSettings(JSON.parse(this.storage.getItem(this.key))); } catch (_) { return cleanSettings(null); }
    }
    reload() { this.settings = this._read(); this._volume(); this._replan(); this.onChange(); return this.loadFiles(); }

    save(changes) {
      this.settings = cleanSettings({ ...this.settings, ...changes });
      try { this.storage.setItem(this.key, JSON.stringify(this.settings)); } catch (_) {}
      this._volume();
      this._replan();
      this.onChange();
    }
    saveCue(id, changes) {
      this.save({ cues: { ...this.settings.cues, [id]: { ...this.settings.cues[id], ...changes } } });
    }

    get speaks() { return this.settings.output === this.role && this.allowed; }
    get unlocked() { return Boolean(this.ctx && this.ctx.state === "running"); }

    // Browsers only allow sound after a click or key press on the page.
    async unlock() {
      const Ctx = global.AudioContext || global.webkitAudioContext;
      if (!Ctx) return false;
      if (!this.ctx) {
        this.ctx = new Ctx();
        this.out = this.ctx.createGain();
        this.out.connect(this.ctx.destination);
        this._volume();
        this.ctx.onstatechange = () => { this._replan(); this.onChange(); };
      }
      if (this.ctx.state !== "running") { try { await this.ctx.resume(); } catch (_) {} }
      this.onChange();
      return this.unlocked;
    }

    _volume() {
      if (this.ctx) this.out.gain.setValueAtTime(this.settings.muted ? 0 : this.settings.master, this.ctx.currentTime);
    }

    _buffer(id) {
      return this.buffers[id] || (this.builtIn[id] ||= this._toBuffer(BUILT_IN[id]()));
    }
    _toBuffer(samples) {
      const b = this._offline(1).createBuffer(1, samples.length, RATE);
      b.copyToChannel(samples, 0);
      return b;
    }
    _offline(length) { return new (global.OfflineAudioContext || global.webkitOfflineAudioContext)(1, length, RATE); }

    // Gets every sound ready before it is needed.
    async loadFiles() {
      let entries = [];
      try { entries = await this.files.all(); } catch (_) {}
      this.fileNames = {};
      const buffers = {};
      for (const e of entries) {
        if (!CUE_IDS.includes(e.id)) continue;
        try {
          buffers[e.id] = await this._decode(e.data);
          this.fileNames[e.id] = e.name;
        } catch (_) {}
      }
      this.buffers = buffers;
      this._replan();
      this.onChange();
      this.preparing ||= this._prepare().catch(() => {}).finally(() => { this.preparing = null; });
      return this.preparing;
    }

    // A sound that is needed before its turn here is worked out straight away, by _buffer.
    async _prepare() {
      for (const id of CUE_IDS) {
        if (this.buffers[id] || this.builtIn[id]) continue;
        const twin = CUE_IDS.find((other) => RECIPES[other] === RECIPES[id] && this.builtIn[other]);
        const buffer = twin ? this.builtIn[twin] : this._toBuffer(await inSlices(render(...RECIPES[id]())));
        this.builtIn[id] ||= buffer;
      }
    }

    _decode(data) {
      const ctx = this._offline(1);
      return new Promise((resolve, reject) => {
        const p = ctx.decodeAudioData(data.slice(0), resolve, () => reject(new Error("not audio")));
        if (p && p.catch) p.catch(() => reject(new Error("not audio")));
      });
    }

    // Checks one of the user's files and uses it for a cue. Resolves with an error message or null.
    async setFile(id, file) {
      if (!CUE_IDS.includes(id)) return "Choose which sound this file is for.";
      const name = String(file.name || "sound").slice(0, 120);
      if (file.size > MAX_FILE_BYTES) return `${name} is larger than 15 MB.`;
      let data, buffer;
      try {
        data = await file.arrayBuffer();
        buffer = await this._decode(data);
      } catch (_) {
        return `${name} isn't a sound file this browser can play. Try WAV or MP3.`;
      }
      if (buffer.duration > MAX_FILE_SECONDS) return `${name} is longer than a minute.`;
      try { await this.files.put({ id, name, data }); } catch (_) { return `${name} couldn't be saved. This browser's storage may be full or turned off.`; }
      this.buffers[id] = buffer;
      this.fileNames[id] = name;
      this._replan();
      this.onChange();
      return null;
    }

    async resetCue(id) {
      try { await this.files.remove(id); } catch (_) {}
      delete this.buffers[id];
      delete this.fileNames[id];
      this.saveCue(id, copy(DEFAULTS.cues[id]));
    }

    _start(id, when, preview) {
      const node = this.ctx.createBufferSource();
      const gain = this.ctx.createGain();
      node.buffer = this._buffer(id);
      gain.gain.value = this.settings.cues[id].volume;
      node.connect(gain);
      gain.connect(this.out);
      node.start(when);
      const entry = { cue: id, when, node, end: when + node.buffer.duration, preview };
      this.scheduled = this.scheduled.filter((e) => e.end > this.ctx.currentTime - 2);
      this.scheduled.push(entry);
      return entry;
    }

    // Plays a sound now, for testing it.
    async preview(id) {
      if (!(await this.unlock())) return false;
      for (const e of this.scheduled) if (e.preview) { try { e.node.stop(); } catch (_) {} }
      this._start(id, this.ctx.currentTime, true);
      return true;
    }

    // Plays a sound that doesn't come from the clock, such as a lost controller.
    play(id) {
      if (this.speaks && this.unlocked && this.settings.cues[id].on) this._start(id, this.ctx.currentTime);
    }

    // Call with the clock's snapshot whenever it changes. Repeated snapshots are ignored.
    update(snap) {
      const joined = !this.snap;     // a window opened mid-match must not play the start sound late
      const isNew = joined || snap.seq !== this.lastSeq || this.snap.phase !== snap.phase;
      this.snap = snap;
      this.snapAt = this.now();
      if (!isNew) {
        // The audio clock can stop for a moment, for example when a laptop changes speakers
        if (this.unlocked && this.offset !== undefined && Math.abs(this._offset() - this.offset) > 0.06) this._replan();
        return;
      }
      this.lastSeq = snap.seq;
      this.missedAt = null;
      this._schedule(!joined);
    }

    _offset() { return this.ctx.currentTime - this.now() / 1000; }

    // Plans what is still to come again, without repeating what has already played
    _replan() {
      if (!this.snap) return;
      // The key press that starts a match can also be the one that turns the sound on, which takes
      // a moment. The start sound still plays then.
      const justMissed = this.missedAt !== null && this.now() - this.missedAt < 700;
      if (this.unlocked) this.missedAt = null;
      this._schedule(justMissed && this.unlocked);
    }

    _schedule(changed) {
      if (changed && !this.unlocked) this.missedAt = this.now();
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      const stopNow = changed && (this.snap.phase === "PAUSED" || this.snap.phase === "ABORTED" || this.snap.phase === "IDLE");
      for (const e of this.scheduled) {
        if (e.preview || (e.when <= t + 0.03 && !stopNow)) continue;
        e.cancelled = true;
        try { e.node.stop(); } catch (_) {}
      }
      this.scheduled = this.scheduled.filter((e) => !e.cancelled && e.end > t - 2);
      if (!this.speaks || !this.unlocked) return;
      this.offset = this._offset();
      const age = this.now() - this.snapAt;
      const { remainingMs, autoStartMs } = this.snap;
      const snap = {
        ...this.snap,
        remainingMs: this.snap.running ? Math.max(0, remainingMs - age) : remainingMs,
        autoStartMs: autoStartMs === null ? null : Math.max(0, autoStartMs - age)
      };
      for (const { cue, inMs } of planCues(snap, this.settings)) {
        if (!changed && inMs === 0) continue;
        const when = t + inMs / 1000;
        // A sound planned for the end of the last phase is the same one as the start of this phase
        if (this.scheduled.some((e) => !e.preview && e.cue === cue && (inMs === 0 ? e.when > t - 1.5 - this.settings.cues[cue].seconds : Math.abs(e.when - when) < 0.2))) continue;
        this._start(cue, when);
      }
    }
  }

  global.TmSounds = { CUES, DEFAULTS, BUILT_IN, RATE, MatchSounds, BrowserFiles, planCues, cleanSettings, guessCue };
})(typeof window !== "undefined" ? window : globalThis);
