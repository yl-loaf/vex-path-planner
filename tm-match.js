// tm-match.js - the match clock and its formats (V5RC, VEX U, skills, custom)
//
// One state machine decides everything: the display, the sounds and what robots are told to do.
// It has no page or serial code, so tests/match-clock.test.mjs can run it with a fake clock.
(function (global) {
  "use strict";

  const PHASE = {
    IDLE: "IDLE",
    COUNTDOWN: "COUNTDOWN",
    AUTON: "AUTON",
    AUTON_ENDED: "AUTON_ENDED",
    DRIVER: "DRIVER",
    ENDED: "ENDED",
    PAUSED: "PAUSED",
    ABORTED: "ABORTED"
  };

  // What every robot is told in each phase. Anything not listed is disabled.
  const MODE_FOR_PHASE = { AUTON: "autonomous", DRIVER: "driver" };
  const modeForPhase = (phase) => MODE_FOR_PHASE[phase] || "disabled";

  const ACTIVE = new Set(["COUNTDOWN", "AUTON", "AUTON_ENDED", "DRIVER", "PAUSED"]);
  const PAUSABLE = new Set(["COUNTDOWN", "AUTON", "DRIVER"]);

  // A phase that enables robots never starts by itself if the computer was this late to notice.
  const MAX_LATE_START_MS = 1000;
  // The wall clock running this far ahead of the match clock means the computer was asleep.
  const SLEEP_GAP_MS = 2000;

  /* ------------------------------------------------------------------------
     Formats (presets)
     ------------------------------------------------------------------------ */
  const DISCONNECT_CHOICES = ["pause", "continue", "abort"];

  const BASE_FORMAT = {
    autonSec: 15,
    driverSec: 105,
    countdownSec: 0,
    countdownBeforeDriver: false,
    autoStartDriver: false,
    autoStartDelaySec: 5,
    onDisconnect: "pause"
  };

  const BUILT_IN_FORMATS = [
    { id: "v5rc", name: "V5RC match", autonSec: 15, driverSec: 105 },
    { id: "vexu", name: "VEX U match", autonSec: 30, driverSec: 90 },
    { id: "driver_skills", name: "Driver Skills", autonSec: 0, driverSec: 60 },
    { id: "auton_skills", name: "Autonomous Skills", autonSec: 60, driverSec: 0 },
    { id: "custom", name: "Custom", autonSec: 15, driverSec: 60 }
  ].map((f) => Object.freeze({ ...BASE_FORMAT, ...f, builtIn: true }));

  const builtInFormat = (id) => {
    const f = BUILT_IN_FORMATS.find((x) => x.id === id);
    return f ? { ...f } : null;
  };

  function wholeNumber(value, min, max, fallback) {
    if (value === "" || value === null || typeof value === "boolean" || Array.isArray(value)) return fallback;
    const n = Math.round(Number(value));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  }

  function cleanText(value, max, fallback) {
    if (typeof value !== "string" && typeof value !== "number") return fallback;
    // Control characters can't be typed, so they only come from a damaged or hostile file
    const text = String(value).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
    return text || fallback;
  }

  // Returns a format with every value checked, or null when there is nothing usable in it.
  function cleanFormat(raw, fallback = BASE_FORMAT) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const f = {
      name: cleanText(raw.name, 40, fallback.name || "Custom"),
      autonSec: wholeNumber(raw.autonSec, 0, 600, fallback.autonSec),
      driverSec: wholeNumber(raw.driverSec, 0, 3600, fallback.driverSec),
      countdownSec: wholeNumber(raw.countdownSec, 0, 10, fallback.countdownSec),
      countdownBeforeDriver: raw.countdownBeforeDriver === true,
      autoStartDriver: raw.autoStartDriver === true,
      autoStartDelaySec: wholeNumber(raw.autoStartDelaySec, 0, 300, fallback.autoStartDelaySec),
      onDisconnect: DISCONNECT_CHOICES.includes(raw.onDisconnect) ? raw.onDisconnect : "pause"
    };
    return f.autonSec + f.driverSec > 0 ? f : null;
  }

  // The list of formats the user can pick, saved in this browser.
  class FormatStore {
    constructor(storage, key = "vex_tm_formats_v1") {
      this.storage = storage;
      this.key = key;
      this.items = BUILT_IN_FORMATS.map((f) => ({ ...f }));
      this.activeId = "v5rc";
      this.isNew = true;
      this.load();
    }

    load() {
      let raw = null;
      try { raw = JSON.parse(this.storage.getItem(this.key)); } catch (_) {}
      if (!raw || typeof raw !== "object" || !Array.isArray(raw.items)) return;
      this.isNew = false;
      const seen = new Set();
      const items = [];
      for (const entry of raw.items.slice(0, 60)) {
        const id = cleanText(entry && entry.id, 40, "");
        const def = builtInFormat(id);
        const f = cleanFormat(entry, def || BASE_FORMAT);
        if (!id || !f || seen.has(id)) continue;
        seen.add(id);
        items.push({ ...f, id, builtIn: Boolean(def) });
      }
      // The built-in formats are always there
      const missing = BUILT_IN_FORMATS.filter((f) => !seen.has(f.id)).map((f) => ({ ...f }));
      this.items = [...items.filter((f) => f.builtIn), ...missing, ...items.filter((f) => !f.builtIn)];
      const order = BUILT_IN_FORMATS.map((f) => f.id);
      this.items.sort((a, b) => (a.builtIn && b.builtIn ? order.indexOf(a.id) - order.indexOf(b.id) : 0));
      this.activeId = this.get(raw.activeId) ? raw.activeId : "v5rc";
    }

    save() {
      this.isNew = false;
      try {
        this.storage.setItem(this.key, JSON.stringify({ version: 1, activeId: this.activeId, items: this.items }));
        return true;
      } catch (_) {
        return false;
      }
    }

    get(id) { return this.items.find((f) => f.id === id) || null; }
    active() { return this.get(this.activeId) || this.items[0]; }

    select(id) {
      if (!this.get(id)) return false;
      this.activeId = id;
      this.save();
      return true;
    }

    update(id, changes) {
      const f = this.get(id);
      if (!f) return null;
      const next = cleanFormat({ ...f, ...changes }, f);
      if (!next) return null;
      Object.assign(f, next);
      this.save();
      return f;
    }

    uniqueName(name) {
      const base = cleanText(name, 40, "Custom");
      const taken = new Set(this.items.map((f) => f.name.toLowerCase()));
      if (!taken.has(base.toLowerCase())) return base;
      for (let n = 2; ; n++) {
        const next = `${base.slice(0, 40 - String(n).length - 1)} ${n}`;
        if (!taken.has(next.toLowerCase())) return next;
      }
    }

    add(raw, name) {
      const f = cleanFormat(raw);
      if (!f || this.items.length >= 60) return null;
      let id;
      do { id = "f_" + Math.random().toString(36).slice(2, 10); } while (this.get(id));
      const item = { ...f, name: this.uniqueName(name || f.name), id, builtIn: false };
      this.items.push(item);
      this.save();
      return item;
    }

    duplicate(id) {
      const f = this.get(id);
      return f ? this.add(f, `${f.name.slice(0, 35)} copy`) : null;
    }

    rename(id, name) {
      const f = this.get(id);
      const next = cleanText(name, 40, "");
      if (!f || !next) return null;
      if (next.toLowerCase() !== f.name.toLowerCase()) f.name = this.uniqueName(next);
      else f.name = next;
      this.save();
      return f;
    }

    // Built-in formats go back to their official values. Your own copies are kept.
    reset(id) {
      const def = builtInFormat(id);
      const f = this.get(id);
      if (!def || !f) return null;
      Object.assign(f, def);
      this.save();
      return f;
    }

    remove(id) {
      const f = this.get(id);
      if (!f || f.builtIn) return false;
      this.items = this.items.filter((x) => x !== f);
      if (this.activeId === id) this.activeId = "v5rc";
      this.save();
      return true;
    }
  }

  /* ------------------------------------------------------------------------
     The clock
     ------------------------------------------------------------------------ */
  class MatchClock {
    constructor(options = {}) {
      this.now = options.now || (() => performance.now());
      this.wall = options.wall || (() => Date.now());
      this.listeners = [];
      this.format = cleanFormat(options.format || builtInFormat("v5rc"));
      this.seq = 0;
      this.from = null;
      this.lastTick = null;
      this._rest(PHASE.IDLE);
    }

    onChange(fn) { this.listeners.push(fn); }

    get active() { return ACTIVE.has(this.phase); }
    get running() { return this.deadline !== null; }
    get mode() { return modeForPhase(this.phase); }

    firstPeriod() { return this.format.autonSec > 0 ? PHASE.AUTON : PHASE.DRIVER; }
    lengthOf(phase) {
      if (phase === PHASE.AUTON) return this.format.autonSec * 1000;
      if (phase === PHASE.DRIVER) return this.format.driverSec * 1000;
      if (phase === PHASE.COUNTDOWN) return this.format.countdownSec * 1000;
      return 0;
    }

    _rest(phase) {
      this.phase = phase;
      this.deadline = null;
      this.next = null;
      this.pausedFrom = null;
      this.reason = null;
      this.recoverable = null;
      this.heldMs = phase === PHASE.IDLE ? this.lengthOf(this.firstPeriod()) : 0;
      this.totalMs = this.heldMs;
    }

    _emit(from, extra = {}) {
      // The time of the change, so that changes made on different computers can be put in order
      this.seq = Math.max(this.seq + 1, Math.round(this.wall()));
      this.from = from;
      const event = { from, to: this.phase, mode: this.mode, reason: this.reason, late: 0, ...extra };
      for (const fn of this.listeners) fn(event);
    }

    _run(phase, at, lengthMs, totalMs = lengthMs) {
      this.phase = phase;
      this.deadline = at + lengthMs;
      this.totalMs = totalMs;
      this.heldMs = 0;
      this.pausedFrom = null;
      this.reason = null;
      this.recoverable = null;
      this.lastTick = null;
    }

    // Time left in the current phase. Waiting for driver control, it is the driver period to come.
    remainingMs(at = this.now()) {
      if (this.phase === PHASE.AUTON_ENDED) return this.lengthOf(PHASE.DRIVER);
      return this.deadline === null ? this.heldMs : Math.max(0, this.deadline - at);
    }

    autoStartMs(at = this.now()) {
      return this.phase === PHASE.AUTON_ENDED && this.deadline !== null ? Math.max(0, this.deadline - at) : null;
    }

    setFormat(format, quiet = false) {
      const next = cleanFormat(format);
      if (!next || this.active) return false;
      this.format = next;
      const from = this.phase;
      this._rest(PHASE.IDLE);
      if (!quiet) this._emit(from);
      return true;
    }

    // Starts the match. Does nothing unless the field is ready, so a double click can't start twice.
    start() {
      if (this.phase !== PHASE.IDLE) return false;
      return this._begin(this.firstPeriod(), this.now(), this.format.countdownSec > 0);
    }

    startDriver() {
      if (this.phase !== PHASE.AUTON_ENDED) return false;
      return this._begin(PHASE.DRIVER, this.now(), this.format.countdownBeforeDriver && this.format.countdownSec > 0);
    }

    _begin(phase, at, countdown, extra) {
      const from = this.phase;
      if (countdown) {
        this._run(PHASE.COUNTDOWN, at, this.lengthOf(PHASE.COUNTDOWN));
        this.next = phase;
      } else {
        this._run(phase, at, this.lengthOf(phase));
        this.next = null;
      }
      this._emit(from, extra);
      return true;
    }

    pause(reason = null) {
      this.tick();
      return this._pause(reason);
    }

    _pause(reason) {
      if (!PAUSABLE.has(this.phase)) return false;
      const from = this.phase;
      const left = this.remainingMs();
      this.phase = PHASE.PAUSED;
      this.pausedFrom = from;
      // A countdown starts again from the top, so nobody is surprised by a robot that moves early
      this.heldMs = from === PHASE.COUNTDOWN ? this.totalMs : left;
      this.deadline = null;
      this.reason = reason;
      this._emit(from);
      return true;
    }

    resume() {
      if (this.phase !== PHASE.PAUSED) return false;
      const to = this.pausedFrom;
      const next = this.next;
      this._run(to, this.now(), this.heldMs, this.totalMs);
      this.next = to === PHASE.COUNTDOWN ? next : null;
      this._emit(PHASE.PAUSED);
      return true;
    }

    // Stops driver control from starting by itself. The operator can still start it.
    cancelAutoStart(reason = null) {
      if (this.phase !== PHASE.AUTON_ENDED || this.deadline === null) return false;
      this.deadline = null;
      this.reason = reason;
      this._emit(this.phase);
      return true;
    }

    // Stops the match from any phase. An emergency stop also works before a match has started.
    abort(reason = null, force = false) {
      if (!this.active && !force) return false;
      const from = this.phase;
      const left = from === PHASE.AUTON_ENDED ? 0 : this.remainingMs();
      const total = this.totalMs;
      this._rest(PHASE.ABORTED);
      this.heldMs = left;
      this.totalMs = total;
      this.reason = reason;
      this._emit(from);
      return true;
    }

    // Tells everyone where this clock stands as of now, even if nothing about it changed
    announce() { this._emit(this.phase); }

    reset() {
      if (this.phase === PHASE.IDLE) return false;
      const from = this.phase;
      this._rest(PHASE.IDLE);
      this._emit(from);
      return true;
    }

    // The page was closed or refreshed during a match. It never carries on by itself.
    interrupted(saved) {
      if (!saved || !ACTIVE.has(saved.phase)) return false;
      const at = saved.phase === PHASE.PAUSED ? saved.pausedFrom : saved.phase;
      const playing = at === PHASE.AUTON || at === PHASE.DRIVER;
      const total = this.lengthOf(at);
      const left = playing ? wholeNumber(saved.remainingMs, 0, total, 0) : 0;
      const from = this.phase;
      this._rest(PHASE.ABORTED);
      this.heldMs = left;
      this.totalMs = total;
      this.reason = "reload";
      if (at === PHASE.AUTON_ENDED) this.recoverable = { phase: at, remainingMs: 0 };
      else if (playing && left > 0) this.recoverable = { phase: at, remainingMs: left };
      this._emit(from);
      return true;
    }

    // Puts an interrupted match back, still stopped. The operator then has to press Resume.
    restore() {
      const saved = this.phase === PHASE.ABORTED && this.recoverable;
      if (!saved) return false;
      if (saved.phase === PHASE.AUTON_ENDED) {
        this._rest(PHASE.AUTON_ENDED);
      } else {
        const total = this.lengthOf(saved.phase);
        this._rest(PHASE.PAUSED);
        this.pausedFrom = saved.phase;
        this.heldMs = saved.remainingMs;
        this.totalMs = total;
      }
      this._emit(PHASE.ABORTED);
      return true;
    }

    // Call this often. How often doesn't matter for accuracy: every change is worked out from
    // the deadline, and one period starts exactly where the last one ended.
    tick() {
      const now = this.now();
      const wall = this.wall();
      const last = this.lastTick;
      this.lastTick = { now, wall };
      if (this.deadline === null) return;
      if (last && (wall - last.wall) - (now - last.now) > SLEEP_GAP_MS && now < this.deadline) {
        if (this._pause("sleep")) return;
      }
      for (let i = 0; i < 4 && this.deadline !== null && now >= this.deadline; i++) {
        this._advance(this.deadline, now - this.deadline);
      }
    }

    _advance(at, late) {
      const from = this.phase;
      const extra = { late };
      if (from === PHASE.COUNTDOWN) {
        if (late <= MAX_LATE_START_MS) { this._begin(this.next, at, false, extra); return; }
        const back = this.next === PHASE.DRIVER && this.format.autonSec > 0 ? PHASE.AUTON_ENDED : PHASE.IDLE;
        this._rest(back);
        this.reason = "late";
        this._emit(from, extra);
      } else if (from === PHASE.AUTON && this.format.driverSec > 0) {
        this._rest(PHASE.AUTON_ENDED);
        if (this.format.autoStartDriver) {
          this.totalMs = this.format.autoStartDelaySec * 1000;
          this.deadline = at + this.totalMs;
        }
        this._emit(from, extra);
      } else if (from === PHASE.AUTON_ENDED) {
        if (late <= MAX_LATE_START_MS) {
          this._begin(PHASE.DRIVER, at, this.format.countdownBeforeDriver && this.format.countdownSec > 0, extra);
          return;
        }
        this.deadline = null;
        this.reason = "late";
        this._emit(from, extra);
      } else {
        const total = this.totalMs;
        this._rest(PHASE.ENDED);
        this.totalMs = total;
        this._emit(from, extra);
      }
    }

    // Everything another window needs to show the same clock and play the same sounds.
    snapshot(at = this.now()) {
      const showing = this.phase === PHASE.PAUSED ? this.pausedFrom : this.phase;
      return {
        seq: this.seq,
        phase: this.phase,
        from: this.from,
        pausedFrom: this.pausedFrom,
        next: this.next,
        running: this.deadline !== null && this.phase !== PHASE.AUTON_ENDED,
        remainingMs: Math.round(this.remainingMs(at)),
        totalMs: this.phase === PHASE.AUTON_ENDED ? this.lengthOf(PHASE.DRIVER) : this.totalMs,
        autoStartMs: this.autoStartMs(at) === null ? null : Math.round(this.autoStartMs(at)),
        // Warnings only sound in the last period of the match
        lastPeriod: showing === PHASE.DRIVER || (showing === PHASE.AUTON && this.format.driverSec === 0),
        nextLastPeriod: this.format.driverSec > 0 ? this.format.autonSec === 0 : true,
        countdownNext: this.format.countdownBeforeDriver && this.format.countdownSec > 0,
        reason: this.reason,
        autonSec: this.format.autonSec,
        driverSec: this.format.driverSec
      };
    }
  }

  // Follows a clock that runs in another window. It only ever reads.
  class ClockFollower {
    constructor(now = () => performance.now()) {
      this.now = now;
      this.snap = null;
      this.at = 0;
    }
    set(snapshot, ageMs = 0) {
      this.snap = snapshot;
      this.at = this.now() - Math.max(0, ageMs);
    }
    current() {
      const s = this.snap;
      if (!s) return null;
      const passed = this.now() - this.at;
      return {
        ...s,
        remainingMs: s.running ? Math.max(0, s.remainingMs - passed) : s.remainingMs,
        autoStartMs: s.autoStartMs === null || s.autoStartMs === undefined ? null : Math.max(0, s.autoStartMs - passed)
      };
    }
  }

  // Checks a clock that came from another window, a saved file or the server.
  function cleanSnapshot(raw) {
    if (!raw || typeof raw !== "object" || !PHASE[raw.phase]) return null;
    const max = 3600 * 1000;
    const maybe = (p) => (PHASE[p] ? p : null);
    return {
      seq: wholeNumber(raw.seq, 0, Number.MAX_SAFE_INTEGER, 0),
      phase: raw.phase,
      from: maybe(raw.from),
      pausedFrom: maybe(raw.pausedFrom),
      next: maybe(raw.next),
      running: raw.running === true,
      remainingMs: wholeNumber(raw.remainingMs, 0, max, 0),
      totalMs: wholeNumber(raw.totalMs, 0, max, 0),
      autoStartMs: raw.autoStartMs === null || raw.autoStartMs === undefined ? null : wholeNumber(raw.autoStartMs, 0, max, 0),
      lastPeriod: raw.lastPeriod === true,
      nextLastPeriod: raw.nextLastPeriod === true,
      countdownNext: raw.countdownNext === true,
      reason: cleanText(raw.reason, 80, null),
      autonSec: wholeNumber(raw.autonSec, 0, 600, 0),
      driverSec: wholeNumber(raw.driverSec, 0, 3600, 0)
    };
  }

  function formatClock(ms, tenths = false) {
    const left = Math.max(0, Number(ms) || 0);
    if (tenths) {
      const t = Math.ceil(left / 100);
      return `${Math.floor(t / 600)}:${String(Math.floor((t % 600) / 10)).padStart(2, "0")}.${t % 10}`;
    }
    const s = Math.ceil(left / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }

  global.TmMatch = {
    PHASE, modeForPhase, MatchClock, ClockFollower, FormatStore,
    BUILT_IN_FORMATS, DISCONNECT_CHOICES, builtInFormat, cleanFormat, cleanSnapshot, cleanText, wholeNumber, formatClock
  };
})(typeof window !== "undefined" ? window : globalThis);
