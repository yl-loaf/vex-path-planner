// tm-control.js - runs the field: one clock, the robots, the sounds and every open window
//
// The rules that keep people safe are here:
//   - only one tab can run the clock and the controllers
//   - robots are told about a change before anything else happens
//   - a reload, a lost controller or a frozen computer never leads to robots starting by themselves
// The page itself (buttons, cards, settings) is in tm-field.js.
(function (global) {
  "use strict";

  const { PHASE, MatchClock, ClockFollower, FormatStore, cleanFormat, cleanSnapshot, cleanText } = global.TmMatch;
  const { FieldControllers, DebugLog } = global.TmControllers;
  const { MatchSounds, BrowserFiles } = global.TmSounds;
  const { cleanLook } = global.TmDisplay;

  const CHANNEL = "vex_tm_clock";
  const LOCK_CONTROL = "vex_tm_field_control";
  const LOCK_SOUND = "vex_tm_audience_sound";
  const KEY_CLOCK = "vex_tm_clock_v1";
  const KEY_LOOK = "vex_tm_look_v1";
  const KEY_KEYS = "vex_tm_shortcuts_v1";
  const KEY_BROWSER = "vex_tm_browser_id";
  const BEAT_MS = 500;
  const STALE_MS = 3000;
  const OLD_MATCH_MS = 10 * 60 * 1000;
  const ACTIVE = new Set(["COUNTDOWN", "AUTON", "AUTON_ENDED", "DRIVER", "PAUSED"]);

  const SHORTCUTS = [
    { id: "estop", label: "Emergency stop", key: "e" },
    { id: "start", label: "Start, resume or start driver control", key: "s" },
    { id: "pause", label: "Pause", key: "p" },
    { id: "abort", label: "Abort", key: "a" },
    { id: "reset", label: "Reset", key: "r" },
    { id: "mute", label: "Mute or unmute", key: "m" },
    { id: "fullscreen", label: "Full screen", key: "f" }
  ];
  const RESERVED_KEYS = new Set(["tab", "enter", "escape", "shift", "control", "alt", "meta", "capslock", "dead", "process", "unidentified"]);

  function cleanShortcuts(raw) {
    const out = Object.fromEntries(SHORTCUTS.map((s) => [s.id, s.key]));
    if (!raw || typeof raw !== "object") return out;
    const next = { ...out };
    for (const s of SHORTCUTS) {
      const k = raw[s.id];
      if (typeof k === "string" && k.length > 0 && k.length <= 12 && !RESERVED_KEYS.has(k.toLowerCase())) next[s.id] = k.toLowerCase();
    }
    // Two actions on one key would be dangerous, so such a set is not used at all
    return new Set(Object.values(next)).size === SHORTCUTS.length ? next : out;
  }

  let storage;
  try { storage = global.localStorage; storage.getItem("x"); } catch (_) { storage = { getItem: () => null, setItem() {}, removeItem() {} }; }
  const read = (key) => { try { return JSON.parse(storage.getItem(key)); } catch (_) { return null; } };
  const write = (key, value) => { try { storage.setItem(key, JSON.stringify(value)); } catch (_) {} };
  const shortId = () => Math.random().toString(36).slice(2, 12);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  function browserId() {
    let id = read(KEY_BROWSER);
    if (typeof id !== "string" || !/^[a-z0-9]{4,16}$/.test(id)) { id = shortId(); write(KEY_BROWSER, id); }
    return id;
  }

  // Timers in a background tab run as rarely as once a minute. A worker's timers don't slow down.
  class Ticker {
    constructor(fn) {
      this.fn = fn;
      this.ms = 0;
      try {
        const code = "let t;onmessage=(e)=>{clearInterval(t);t=setInterval(()=>postMessage(0),e.data)}";
        const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
        this.worker = new Worker(url);
        this.worker.onmessage = () => fn();
        this.worker.onerror = () => { this.worker = null; const ms = this.ms; this.ms = 0; this.every(ms); };
        URL.revokeObjectURL(url);
      } catch (_) {
        this.worker = null;
      }
    }
    every(ms) {
      if (ms === this.ms) return;
      this.ms = ms;
      if (this.worker) { this.worker.postMessage(ms); return; }
      clearInterval(this.timer);
      this.timer = setInterval(this.fn, ms);
    }
  }

  // Holds a lock until the returned function is called or the page closes. Null if it is taken.
  function tryLock(name) {
    return new Promise((resolve) => {
      global.navigator.locks.request(name, { ifAvailable: true }, (lock) => {
        if (!lock) { resolve(null); return undefined; }
        return new Promise((release) => resolve(release));
      }).catch(() => resolve(() => {}));
    });
  }

  class FieldControl {
    // host: { role, persist(), ask(options), onChange(), onAlerts(), onClock(event, snapshot) }
    constructor(host) {
      this.host = host;
      this.role = host.role;                  // "console", "audience" or "pit"
      this.id = browserId();
      this.tab = shortId();
      this.formats = new FormatStore(storage);
      this.clock = new MatchClock({ format: this.formats.active() });
      this.follower = new ClockFollower();
      this.remote = null;                     // the clock of another tab or computer
      this.owner = false;
      this.testing = null;
      this.alerts = new Map();
      this.look = cleanLook(read(KEY_LOOK));
      this.shortcuts = cleanShortcuts(read(KEY_KEYS));
      this.pictures = new BrowserFiles("vex_tm_pictures");
      this.log = new DebugLog();
      this.sounds = new MatchSounds({ role: this.role === "audience" ? "audience" : "operator", storage, onChange: () => host.onChange() });
      this.sounds.allowed = false;
      this.controllers = this.role !== "console" ? null : new FieldControllers({
        log: this.log,
        isActive: () => this.clock.active || Boolean(this.testing),
        onChange: () => { this._checkFailed(); host.onChange(); },
        onDrop: (e) => this._dropped(e),
        onReturn: (e) => this._returned(e),
        onFailed: (e) => this._failed(e)
      });
      this.clock.onChange((e) => this._clockChanged(e));
    }

    async start() {
      this._openChannel();
      // Settings changed in another tab
      global.addEventListener("storage", (e) => {
        if (e.key === this.sounds.key) { this.sounds.reload(); return; }
        if (e.key === this.formats.key) { this.formats.load(); this.applyFormat(); }
        else if (e.key === KEY_LOOK) this.look = cleanLook(read(KEY_LOOK));
        else if (e.key === KEY_KEYS) this.shortcuts = cleanShortcuts(read(KEY_KEYS));
        else return;
        this.host.onChange();
      });
      for (const type of ["pointerdown", "touchend", "click", "keydown"]) {
        global.addEventListener(type, () => { if (!this.sounds.unlocked) this.sounds.unlock(); }, { capture: true, passive: true });
      }
      this.sounds.loadFiles();
      this.ticker = new Ticker(() => this._tick());
      this.ticker.every(BEAT_MS);
      if (this.role === "audience") {
        this.sounds.allowed = !global.navigator.locks || Boolean(await tryLock(LOCK_SOUND));
        this.host.onChange();
        // Another audience window has the sound. Take over when that window closes.
        if (!this.sounds.allowed) global.navigator.locks.request(LOCK_SOUND, () => { this.sounds.allowed = true; this.host.onChange(); return new Promise(() => {}); }).catch(() => {});
        return;
      }
      if (this.role !== "console") return;
      this._guardClosing();
      const release = await this._claim();
      if (release) this._becomeOwner(release);
      this.host.onChange();
    }

    /* ---- one tab in control ---- */

    async _claim() {
      if (!global.navigator.locks) {
        // No locks without HTTPS, and no USB either. Listen for another tab instead.
        await wait(700);
        return this._ownerNearby() ? null : () => {};
      }
      // Right after a reload the old page may not have let go yet
      for (let i = 0; i < 8; i++) {
        const release = await tryLock(LOCK_CONTROL);
        if (release) return release;
        if (this._ownerNearby()) return null;
        await wait(150);
      }
      return null;
    }

    _ownerNearby() { return Boolean(this.remote && this.remote.source === "tab" && performance.now() - this.remote.at < 1500); }

    _becomeOwner(release) {
      const saved = read(KEY_CLOCK);
      this.release = release;
      this.owner = true;
      this.sounds.allowed = true;
      this.formats.load();
      this.clock.setFormat(this.formats.active(), true);
      const snap = saved && cleanSnapshot(saved.snap);
      if (snap && ACTIVE.has(snap.phase) && Date.now() - saved.savedAt < OLD_MATCH_MS) {
        const format = cleanFormat(saved.format);
        if (format) this.clock.setFormat(format, true);
        this.clock.interrupted(snap);
      }
      if (this.remote && (this.remote.source !== "server" || this.remote.id === this.id)) this.remote = null;
      this.controllers.refresh();
      this.log.add("info", "Field", "This tab is in control");
      this._send();
    }

    // Asks the tab in control to hand over. It refuses during a match.
    async takeControl() {
      if (this.owner) return;
      this.busy = false;
      let release = global.navigator.locks ? await tryLock(LOCK_CONTROL) : null;
      if (!release) {
        this._post({ type: "take_over", tab: this.tab });
        for (let i = 0; i < 25 && !release && !this.busy; i++) {
          await wait(120);
          release = global.navigator.locks ? await tryLock(LOCK_CONTROL) : this.handedOver ? () => {} : null;
        }
      }
      if (release) { this.clearAlert("busy"); this._becomeOwner(release); }
      else this.alert("busy", { level: "info", text: this.busy ? "The other tab is running a match. Stop the match there first." : "The other tab didn't answer. Close it and try again." });
      this.host.onChange();
    }

    async _handOver(to) {
      if (!this.owner) return;
      if (this.clock.active || this.testing) { this._post({ type: "busy", to }); return; }
      this.owner = false;
      this.sounds.allowed = false;
      await Promise.all(this.controllers.devices.map((d) => this.controllers.disconnect(d.id, true)));
      this.controllers.setEnabled(false);
      write(KEY_CLOCK, null);
      if (this.release) this.release();
      this._post({ type: "handed_over", to });
      this.log.add("info", "Field", "Control moved to another tab");
      this.host.onChange();
    }

    /* ---- the clock everyone sees ---- */

    _remoteActive() {
      if (!this.remote) return false;
      const s = this.follower.current();
      return ACTIVE.has(s.phase) && !this.offline;
    }

    // True when this window only shows a clock that runs somewhere else
    get following() {
      if (this.role !== "console" || !this.owner) return true;
      if (!this.remote || this.clock.active || this.offline) return false;
      const { phase, seq } = this.follower.snap;
      return this._remoteActive() || (phase !== PHASE.IDLE && seq > this.clock.seq);
    }

    // Stops showing another computer's finished match, so that this one's clock can be used
    _dismissRemote() {
      if (!this.owner || !this.following || this._remoteActive()) return;
      this.dismissed = { id: this.remote.id, seq: this.follower.snap.seq };
      this.remote = null;
      // Must be newer than the match that was dismissed, or the other computers would ignore it
      this.clock.announce();
    }

    get canControl() { return this.owner && !(this.following && this._remoteActive()); }

    // The clock that is being shown has stopped getting news from the tab that runs it
    get offline() {
      if (!this.remote || !this.follower.snap) return false;
      const s = this.follower.current();
      if (!ACTIVE.has(s.phase)) return false;
      if (this.remote.source === "tab") return performance.now() - this.remote.at > STALE_MS;
      if (this.remote.source === "saved") return true;
      if (s.running && s.remainingMs === 0) { this.zeroAt = this.zeroAt || performance.now(); return performance.now() - this.zeroAt > 2000; }
      this.zeroAt = null;
      return false;
    }

    snapshot() {
      if (!this.following) return this.clock.snapshot();
      return this.follower.current() || this.clock.snapshot();
    }

    get shownLook() { return this.following && this.role !== "console" && this.remote ? this.remote.look : this.look; }
    get shownRobots() { return this.following && this.remote ? this.remote.robots : this._robots(); }
    get shownFormat() { return this.following && this.remote ? this.remote.format : this.clock.format.name; }
    get isSkills() { const s = this.snapshot(); return s.autonSec === 0 || s.driverSec === 0; }
    get endgameSec() { return this.following && this.remote ? this.remote.endgameSec : this.sounds.settings.cues.endgame.seconds; }

    _robots() {
      if (!this.controllers || !this.controllers.enabled) return [];
      return this.controllers.slots.filter((s) => s.device).map((s) => ({ short: s.short, ok: this.controllers.isOpen(s.device) && !s.held && s.device.link.delivery !== "failed" }));
    }

    // What is saved with the tournament, so that windows on other computers can follow along
    stamp() {
      if (this.following) {
        if (!this.remote) return null;
        const { id, look, endgameSec, robots, format } = this.remote;
        return { controller: id, snap: this.follower.current(), look, endgameSec, robots, format };
      }
      return { controller: this.id, snap: this.clock.snapshot(), look: this.look, endgameSec: this.endgameSec, robots: this._robots(), format: this.clock.format.name };
    }

    // A clock from another window. source is "tab", "server" or "saved".
    receive(raw, source, ageMs = 0) {
      if (!raw || typeof raw !== "object") return;
      const snap = cleanSnapshot(raw.snap);
      const id = cleanText(raw.controller, 20, "");
      if (!snap || !id) return;
      if (this.owner && id === this.id) {
        // Someone saved an older copy of our own clock. Send the right one again.
        if (source === "server" && this.clock.active && snap.seq < this.clock.seq && performance.now() - (this.resentAt || 0) > 1000) {
          this.resentAt = performance.now();
          this.host.persist();
        }
        return;
      }
      if (this.dismissed && id === this.dismissed.id && snap.seq <= this.dismissed.seq) return;
      const now = performance.now();
      const old = this.remote;
      if (old && this.follower.snap) {
        const live = old.source === "tab" && now - old.at < STALE_MS;
        if (source !== "tab" && live) return;
        if (source !== "tab" && id === old.id && snap.seq < this.follower.snap.seq) return;
        if (source === "saved" && old.source !== "saved") return;
      }
      if (this.owner && this.clock.active && ACTIVE.has(snap.phase)) {
        this.alert("two", { level: "warn", text: "Another computer is running a match for this event at the same time. The displays can only show one of them." });
      }
      // Delays on the way only ever make a copy look late. So of two copies of the same moment, the
      // one with less time left is the right one.
      const known = old && id === old.id && snap.seq === this.follower.snap.seq ? this.follower.current() : null;
      const left = (s, age) => (s.running ? s.remainingMs : s.autoStartMs ?? 0) - age;
      if (source === "tab" || !known || left(snap, ageMs) < left(known, 0)) this.follower.set(snap, Math.min(ageMs, 60 * 60 * 1000));
      const seconds = Number(raw.endgameSec);
      this.remote = {
        id, source, at: now,
        look: cleanLook(raw.look),
        endgameSec: Number.isFinite(seconds) ? Math.min(600, Math.max(0, seconds)) : 10,
        format: cleanText(raw.format, 40, "Match"),
        robots: (Array.isArray(raw.robots) ? raw.robots : []).slice(0, 4).filter((r) => r && typeof r === "object").map((r) => ({ short: cleanText(r.short, 3, "?"), ok: r.ok === true }))
      };
      if (this.role === "audience") this.sounds.update(this.follower.current());
      // Another computer cleared the field. After an emergency stop or a reload, only the operator here can.
      const done = this.clock.phase === PHASE.ENDED || (this.clock.phase === PHASE.ABORTED && this.clock.reason === "operator");
      if (this.owner && done && snap.phase === PHASE.IDLE && snap.seq > this.clock.seq) this.clock.reset();
      this.host.onChange();
    }

    _openChannel() {
      if (typeof BroadcastChannel === "undefined") return;
      this.channel = new BroadcastChannel(CHANNEL);
      this.channel.onmessage = ({ data }) => {
        if (!data || typeof data !== "object") return;
        if (data.type === "clock") this.receive(data.clock, "tab", Math.max(0, Math.min(2000, Date.now() - data.sentAt)) || 0);
        else if (data.type === "hello" && this.owner) this._send();
        else if (data.type === "estop" && this.owner) this.emergencyStop();
        else if (data.type === "take_over") this._handOver(data.tab);
        else if (data.type === "busy" && data.to === this.tab) this.busy = true;
        else if (data.type === "handed_over" && data.to === this.tab) this.handedOver = true;
        else if (data.type === "files") { this.sounds.loadFiles(); this.host.onPictures(); }
      };
      this._post({ type: "hello" });
    }
    _post(message) { if (this.channel) { try { this.channel.postMessage(message); } catch (_) {} } }
    _send() {
      const clock = this.owner ? this.stamp() : null;
      if (clock) this._post({ type: "clock", clock, sentAt: Date.now() });
    }
    // Sounds or pictures were added or removed
    filesChanged() { this._post({ type: "files" }); this.host.onPictures(); }

    _tick() {
      if (this.owner) this.clock.tick();
      const now = performance.now();
      if (now - (this.beatAt || 0) < BEAT_MS - 30) return;
      this.beatAt = now;
      if (this.owner) {
        this._send();
        if (!this.following) this.sounds.update(this.clock.snapshot());
        if (this.clock.active) this._save();
      }
      this.host.onBeat();
    }

    _save() { write(KEY_CLOCK, { snap: this.clock.snapshot(), savedAt: Date.now(), format: this.clock.format }); }

    _clockChanged(event) {
      if (!this.owner) return;
      const snap = this.clock.snapshot();
      const enabling = event.mode !== "disabled";
      this.controllers.setMode(event.mode, enabling ? Math.ceil(snap.remainingMs / 1000) : 0);
      this.log.add("info", "Clock", `${event.from} to ${event.to}${event.reason ? ` (${event.reason})` : ""}, ${(snap.remainingMs / 1000).toFixed(2)} s left${event.late > 60 ? `, noticed ${Math.round(event.late)} ms late` : ""}`);
      this.sounds.update(snap);
      this._send();
      this._save();
      this.ticker?.every(this.clock.running ? 20 : BEAT_MS);
      this._keepAwake(this.clock.active);
      if (event.to === PHASE.IDLE) for (const key of [...this.alerts.keys()]) if (/^(drop|note|two)/.test(key)) this.clearAlert(key);
      this.host.onClock(event, snap);
    }

    /* ---- what the operator can do ---- */

    // Start, resume or start driver control, whichever comes next
    async go() {
      if (!this.canControl || this.following || this.asking || this.testing) return false;
      const { phase, seq } = this.clock;
      const action = { [PHASE.IDLE]: "start", [PHASE.PAUSED]: "resume", [PHASE.AUTON_ENDED]: "startDriver" }[phase];
      if (!action) return false;
      if (this.controllers.enabled) {
        // Controllers that were told Disabled a moment ago may still be answering
        this.asking = true;
        await this.controllers.settled(600);
        this.asking = false;
        if (this.clock.seq !== seq) return false;
      }
      const problems = this.controllers.enabled ? this.controllers.readiness().filter((r) => !r.ok) : [];
      if (problems.length) {
        this.asking = true;
        const ok = await this.host.ask({
          title: "Not everything is ready",
          lines: problems.map((p) => p.text),
          check: "Every robot has a person ready to stop it",
          ok: action === "resume" ? "Resume anyway" : "Start anyway",
          valid: () => this.clock.seq === seq
        });
        this.asking = false;
        if (!ok || this.clock.seq !== seq) return false;
        this.log.add("info", "Field", `Started with problems: ${problems.map((p) => p.text).join("; ")}`);
      }
      this.sounds.unlock();
      return this.clock[action]();
    }

    pause() { return this.canControl && this.clock.pause("operator"); }
    abort() { return this.canControl && this.clock.abort("operator"); }

    // Works in every state, and from a tab that isn't in control
    emergencyStop() {
      this.testing = null;
      if (this.owner) {
        this.log.add("info", "Field", "EMERGENCY STOP");
        this.clock.abort("estop", true);
      } else {
        this._post({ type: "estop" });
      }
      this.host.closeAsk();
    }

    async reset() {
      if (!this.canControl || this.asking) return false;
      if (this.clock.active) {
        this.asking = true;
        const ok = await this.host.ask({ title: "Reset this match?", lines: ["The clock goes back to the start and every robot is disabled."], ok: "Reset match", danger: true, valid: () => this.clock.active });
        this.asking = false;
        if (!ok) return false;
      }
      this._dismissRemote();
      this.clock.reset();
      this.applyFormat();
      return true;
    }

    restore() { return this.canControl && this.clock.restore(); }

    // Uses the chosen format. A match that has started keeps the times it started with.
    applyFormat() {
      if (!this.owner || this.clock.phase !== PHASE.IDLE) return false;
      const next = cleanFormat(this.formats.active());
      if (JSON.stringify(next) !== JSON.stringify(this.clock.format)) this.clock.setFormat(next);
      return true;
    }
    selectFormat(id) {
      if (!this.canControl || this.clock.active) return false;
      this._dismissRemote();
      this.formats.select(id);
      this.clock.setFormat(this.formats.active());
      return true;
    }

    setRobotControl(on) {
      if (!this.canControl || this.clock.active || this.testing) return;
      this.controllers.setEnabled(on);
      this.controllers.disableAll();
    }

    // Runs the robots for as long as a button is held down. Only while nothing else is happening.
    startTest(mode) {
      if (!this.canControl || this.testing || this.clock.phase !== PHASE.IDLE || !this.controllers.enabled) return false;
      if (!this.controllers.readiness().every((r) => r.ok)) return false;
      this.testing = mode;
      this.controllers.setMode(mode, 0);
      this.host.onChange();
      return true;
    }
    stopTest() {
      if (!this.testing) return;
      this.testing = null;
      this.controllers.disableAll();
      this.host.onChange();
    }

    /* ---- when a controller has a problem ---- */

    alert(key, { level = "warn", text, action = null }) {
      this.alerts.set(key, { key, level, text, action });
      this.host.onAlerts();
    }
    clearAlert(key) { if (this.alerts.delete(key)) this.host.onAlerts(); }

    _dropped({ slot, wasHeld }) {
      const running = this.clock.active || this.testing;
      this.log.add("error", "Field", `${slot.label} lost its controller`);
      this.clearAlert(`back:${slot.id}`);
      if (!running || !this.controllers.enabled) {
        this.alert(`drop:${slot.id}`, { level: "warn", text: `${slot.label}: the controller was unplugged.` });
        return;
      }
      const testing = Boolean(this.testing);
      this.stopTest();
      this.sounds.play("lost");
      const choice = this.clock.format.onDisconnect;
      let what = "The match is still running.";
      if (testing) what = "The test was stopped.";
      else if (!wasHeld && choice === "abort" && this.clock.abort("controller")) what = "The match was stopped.";
      else if (!wasHeld && choice === "pause" && (this.clock.pause("controller") || this.clock.cancelAutoStart("controller"))) what = this.clock.phase === PHASE.PAUSED ? "The match was paused." : "Driver control won't start by itself.";
      else if (this.clock.phase === PHASE.PAUSED) what = "The match is paused.";
      this.alert(`drop:${slot.id}`, { level: "danger", text: `${slot.label} lost its controller. ${what} That robot may still be moving, so stop it by hand.` });
    }

    _returned({ slot }) {
      this.clearAlert(`drop:${slot.id}`);
      this.alert(`back:${slot.id}`, {
        level: "warn",
        text: `${slot.label}: a controller is plugged in again and was told Disabled. Check that it is the right one.`,
        action: { label: `Rejoin ${slot.label}`, run: () => this.rejoin(slot.id) }
      });
    }
    rejoin(slotId) {
      if (!this.controllers.rejoin(slotId)) return;
      this.clearAlert(`back:${slotId}`);
      this.clearAlert(`drop:${slotId}`);
    }

    _failed({ device, slot, mode }) {
      const name = slot ? slot.label : device.name;
      const word = global.TmControllers.MODE_WORDS[mode];
      this.alert(`fail:${device.id}`, {
        level: "danger",
        text: `${name} did not confirm ${word}. ${mode === "disabled" ? "Stop that robot by hand." : "That robot may not be running."}`,
        action: { label: "Try again", run: () => this._again(device) }
      });
      if (mode === "disabled" && this.clock.active) this.sounds.play("lost");
    }
    _again(device) {
      if (!this.controllers.isOpen(device)) return;
      this.clearAlert(`fail:${device.id}`);
      this.controllers._send(device, this.controllers.slotOf(device));
    }
    // An alert goes away by itself once its controller has confirmed something newer
    _checkFailed() {
      for (const key of [...this.alerts.keys()]) {
        if (!key.startsWith("fail:")) continue;
        const d = this.controllers.devices.find((x) => `fail:${x.id}` === key);
        if (!d || d.link.delivery === "confirmed" || d.link.state === "lost") this.clearAlert(key);
      }
      for (const s of this.controllers.slots) if (!s.device || !s.held) this.clearAlert(`back:${s.id}`);
      for (const s of this.controllers.slots) if (!s.device) this.clearAlert(`drop:${s.id}`);
    }

    /* ---- closing, sleeping ---- */

    _guardClosing() {
      global.addEventListener("beforeunload", (e) => {
        if (!this.owner || !(this.clock.active || this.testing)) return;
        // Everything on this page stands still while the browser asks its question, so stop first
        this.stopTest();
        if (!this.clock.pause("closing")) this.clock.cancelAutoStart("closing");
        this.controllers.disableNow();
        e.preventDefault();
        e.returnValue = "";
      });
      global.addEventListener("pagehide", () => {
        if (!this.owner) return;
        this.controllers.disableNow();
        if (this.clock.active) this._save(); else write(KEY_CLOCK, null);
      });
      global.addEventListener("blur", () => this.stopTest());
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) this.stopTest();
        else this._keepAwake(this.clock.active);
      });
    }

    async _keepAwake(on) {
      try {
        if (on && !this.awake && global.navigator.wakeLock && !document.hidden) {
          this.awake = await global.navigator.wakeLock.request("screen");
          this.awake.addEventListener("release", () => { this.awake = null; });
          if (!this.clock.active) this._keepAwake(false);
        } else if (!on && this.awake) {
          await this.awake.release();
        }
      } catch (_) {}
    }

    /* ---- settings ---- */

    setLook(changes) {
      this.look = cleanLook({ ...this.look, ...changes });
      write(KEY_LOOK, this.look);
      this._send();
      this.host.onChange();
    }

    // Returns an error message, or null when the key was changed.
    setShortcut(id, key) {
      const k = String(key).toLowerCase();
      if (RESERVED_KEYS.has(k)) return "That key can't be used.";
      const other = SHORTCUTS.find((s) => s.id !== id && this.shortcuts[s.id] === k);
      if (other) return `That key is already used for “${other.label}”.`;
      this.shortcuts = cleanShortcuts({ ...this.shortcuts, [id]: k });
      write(KEY_KEYS, this.shortcuts);
      return null;
    }
    resetShortcuts() { this.shortcuts = cleanShortcuts(null); write(KEY_KEYS, this.shortcuts); }

    exportSettings() {
      return { kind: "vex-timer-settings", version: 1, formats: this.formats.items, look: this.look, sounds: this.sounds.settings, shortcuts: this.shortcuts };
    }

    // Adds the formats from a file. Returns { error } or { added, skipped, hasExtras }.
    importFormats(raw) {
      if (!raw || typeof raw !== "object" || raw.kind !== "vex-timer-settings" || !Array.isArray(raw.formats)) return { error: "That file doesn't contain timer settings." };
      const same = (a, b) => JSON.stringify({ ...cleanFormat(a) }) === JSON.stringify({ ...cleanFormat(b) });
      let added = 0;
      let skipped = 0;
      for (const f of raw.formats.slice(0, 60)) {
        const clean = cleanFormat(f);
        if (!clean || this.formats.items.some((x) => same(x, clean)) || !this.formats.add(clean)) skipped++;
        else added++;
      }
      return { added, skipped, hasExtras: Boolean(raw.look || raw.sounds || raw.shortcuts) };
    }
    importExtras(raw) {
      if (raw.look) this.setLook(raw.look);
      if (raw.sounds) this.sounds.save(global.TmSounds.cleanSettings(raw.sounds));
      if (raw.shortcuts) { this.shortcuts = cleanShortcuts(raw.shortcuts); write(KEY_KEYS, this.shortcuts); }
    }
  }

  global.TmControl = { FieldControl, SHORTCUTS, RESERVED_KEYS, cleanShortcuts };
})(typeof window !== "undefined" ? window : globalThis);
