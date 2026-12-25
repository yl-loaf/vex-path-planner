// tm-controllers.js - up to four V5 Controllers for field control
//
// Looks after which controller belongs to which robot, and what each one has really confirmed.
// The packets and the USB port code are in v5-brain-serial.js.
(function (global) {
  "use strict";

  const SLOTS = [
    { id: "red1", alliance: "red", index: 0, label: "Red 1", short: "R1", identifySec: 11 },
    { id: "red2", alliance: "red", index: 1, label: "Red 2", short: "R2", identifySec: 22 },
    { id: "blue1", alliance: "blue", index: 0, label: "Blue 1", short: "B1", identifySec: 33 },
    { id: "blue2", alliance: "blue", index: 1, label: "Blue 2", short: "B2", identifySec: 44 }
  ];
  const IDENTIFY_MS = 5000;
  const MODE_WORDS = { disabled: "Disabled", autonomous: "Autonomous", driver: "Driver" };

  // Everything that happened, for working out problems later. Kept in memory only.
  class DebugLog {
    constructor(limit = 5000) {
      this.limit = limit;
      this.entries = [];
      this.total = 0;
      this.onAdd = null;
    }
    add(type, from, text, bytes) {
      const entry = { n: ++this.total, time: new Date().toISOString(), type, from, text };
      if (bytes) entry.bytes = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(" ");
      this.entries.push(entry);
      if (this.entries.length > this.limit) this.entries.splice(0, this.entries.length - this.limit);
      if (this.onAdd) this.onAdd(entry);
      return entry;
    }
    clear() { this.entries = []; }
    line(e) { return `${e.time}  ${e.type.padEnd(5)}  ${e.from}: ${e.text}${e.bytes ? `  [${e.bytes}]` : ""}`; }
    toText() { return this.entries.map((e) => this.line(e)).join("\n"); }
  }

  class FieldControllers {
    constructor(options = {}) {
      this.hw = options.hw || global.V5FieldLink;
      this.serial = options.serial !== undefined ? options.serial : (global.navigator && global.navigator.serial) || null;
      this.log = options.log || new DebugLog();
      this.timing = options.timing || {};
      this.isActive = options.isActive || (() => false);
      this.onChange = options.onChange || (() => {});
      this.onDrop = options.onDrop || (() => {});
      this.onReturn = options.onReturn || (() => {});
      this.onFailed = options.onFailed || (() => {});
      this.slots = SLOTS.map((s) => ({ ...s, device: null, held: false }));
      this.devices = [];
      this.known = [];         // approved and plugged in, but not opened by this page
      this.enabled = false;    // false is "timer only": every controller is kept Disabled
      this.want = { mode: "disabled", seconds: 0 };
      this.used = false;
      this.count = 0;
      if (this.serial && this.serial.addEventListener) {
        this.serial.addEventListener("connect", (e) => this._plugged(e.target));
        this.serial.addEventListener("disconnect", (e) => this._unplugged(e.target));
      }
    }

    get supported() { return Boolean(this.serial); }
    slot(id) { return this.slots.find((s) => s.id === id) || null; }
    slotOf(device) { return this.slots.find((s) => s.device === device) || null; }
    nameOf(device) { const s = this.slotOf(device); return s ? `${s.label} (${device.name})` : device.name; }
    isOpen(device) { return Boolean(device && device.link && device.link.state === "open"); }
    openDevices() { return this.devices.filter((d) => this.isOpen(d)); }

    /* ---- finding controllers ---- */

    // Controllers the user has already allowed. This never opens a port by itself.
    async refresh() {
      if (!this.serial) return;
      let ports = [];
      try { ports = await this.serial.getPorts(); } catch (err) { this.log.add("error", "Browser", `getPorts failed: ${err.message}`); }
      this.known = ports.filter((p) => this.hw.usbKind(p.getInfo()) === "controller" && !this.devices.some((d) => d.port === p && d.link.state !== "lost"));
      this.onChange();
    }

    async connectKnown() {
      const ports = this.known;
      this.known = [];
      const results = [];
      for (const port of ports) results.push(await this.openPort(port));
      return results.find((r) => !r.ok) || { ok: true };
    }

    // Asks the browser for a controller. It only works straight from a click.
    async choose() {
      if (!this.serial) return { ok: false, message: "This browser can't talk to USB controllers. Use Chrome or Edge on a computer." };
      let port;
      try {
        port = await this.serial.requestPort({ filters: [{ usbVendorId: this.hw.VEX_USB.vendor }] });
      } catch (err) {
        this.log.add("error", "Browser", `Controller not chosen: ${err.name}: ${err.message}`);
        return { ok: false, message: this.hw.explainSerialError(err, "choose") };
      }
      return this.openPort(port);
    }

    async openPort(port) {
      const info = port.getInfo();
      const kind = this.hw.usbKind(info);
      const ids = `USB ${(info.usbVendorId || 0).toString(16).padStart(4, "0")}:${(info.usbProductId || 0).toString(16).padStart(4, "0")}`;
      if (kind !== "controller") {
        this.log.add("error", "Browser", `Not a V5 Controller (${ids}, ${kind})`);
        return {
          ok: false,
          message: kind === "brain"
            ? "That is a V5 Brain. Field control goes through the controller, so plug the USB cable into the controller instead."
            : "That isn't a V5 Controller. Check which cable you chose."
        };
      }
      let device = this.devices.find((d) => d.port === port);
      if (this.isOpen(device)) return { ok: false, message: `${this.nameOf(device)} is already connected.` };
      if (!device) {
        if (this.openDevices().length >= 4) return { ok: false, message: "Four controllers are already connected." };
        this.count++;
        device = { id: `c${this.count}`, name: `Controller ${this.count}`, port, simulated: Boolean(port.simulated), ids, message: null };
        this.devices.push(device);
      }
      return this._open(device);
    }

    async _open(device) {
      const wasLost = Boolean(device.link && device.link.state === "lost");
      const link = new this.hw.V5ControllerLink(device.port, {
        timing: this.timing,
        log: (type, text, bytes) => this.log.add(type, this.nameOf(device), text, bytes),
        onUpdate: () => this.onChange(),
        onLost: (why) => this._lost(device, link, why)
      });
      const before = device.link;
      device.link = link;
      device.message = null;
      try {
        await link.open();
      } catch (err) {
        device.link = before || link;
        device.message = this.hw.explainSerialError(err, "open");
        if (!this.slotOf(device)) this.devices = this.devices.filter((d) => d !== device);
        this.onChange();
        return { ok: false, message: device.message };
      }
      this.used = true;
      this.known = this.known.filter((p) => p !== device.port);
      this._place(device, wasLost);
      this.onChange();

      const result = await link.firstDisable;
      if (link.state !== "open") return { ok: false, message: `${this.nameOf(device)} was unplugged.` };
      const version = link.version || await link.checkVersion();
      if (version && !version.isController) {
        await this.disconnect(device.id, true);
        return { ok: false, message: "That USB device says it isn't a V5 Controller, so it was disconnected." };
      }
      if (result === "failed") {
        this.onFailed({ device, slot: this.slotOf(device), mode: "disabled" });
        return { ok: false, message: `${this.nameOf(device)} is connected, but it isn't answering. Unplug it, turn the controller off and on, and try again.` };
      }
      return { ok: true, device };
    }

    // Gives a newly opened controller a robot position.
    _place(device, wasLost) {
      let slot = this.slotOf(device);
      if (slot) {
        if (wasLost) { slot.held = true; this.onReturn({ slot, device }); }
        return;
      }
      // Browsers can't tell two controllers apart, so a new one can only be taken for a lost one
      // when a single position is waiting. The operator still has to confirm it.
      const waiting = this.slots.filter((s) => s.device && !this.isOpen(s.device) && s.device.simulated === device.simulated);
      if (waiting.length === 1) {
        slot = waiting[0];
        this.devices = this.devices.filter((d) => d !== slot.device);
        slot.device = device;
        slot.held = true;
        this.onReturn({ slot, device });
        return;
      }
      slot = waiting.length ? null : this.slots.find((s) => !s.device);
      if (slot) { slot.device = device; slot.held = this.isActive(); }
    }

    _plugged(port) {
      if (this.hw.usbKind(port.getInfo()) !== "controller") return;
      this.log.add("info", "Browser", "A controller was plugged in");
      const mine = this.devices.find((d) => d.port === port);
      // Reopen it only if this page was already using controllers. Otherwise just offer it.
      if (mine || this.used) this.openPort(port).catch(() => {});
      else this.refresh();
    }

    _unplugged(port) {
      const device = this.devices.find((d) => d.port === port);
      if (device && device.link) device.link.lost("unplugged");
      this.known = this.known.filter((p) => p !== port);
      this.onChange();
    }

    _lost(device, link, why) {
      if (device.link !== link) return;
      const slot = this.slotOf(device);
      if (slot) {
        const wasHeld = slot.held;
        slot.held = true;
        this.onDrop({ slot, device, why, wasHeld });
      } else {
        this.devices = this.devices.filter((d) => d !== device);
      }
      this.onChange();
    }

    /* ---- positions ---- */

    // Moves a controller to a position, or to none. Returns an error message or null.
    assign(deviceId, slotId) {
      const device = this.devices.find((d) => d.id === deviceId);
      const to = slotId ? this.slot(slotId) : null;
      if (!device || (slotId && !to)) return "That controller is no longer connected.";
      if (this.isActive()) return "Positions can't change during a match.";
      const from = this.slotOf(device);
      if (from === to) return null;
      const other = to ? to.device : null;
      if (to) { to.device = device; to.held = false; }
      if (from) { from.device = other; from.held = other ? !this.isOpen(other) : false; }
      this.log.add("info", device.name, to ? `Now ${to.label}` : "No position");
      this.onChange();
      return null;
    }

    // The operator says a controller that came back is the right one and may be enabled again.
    rejoin(slotId) {
      const slot = this.slot(slotId);
      if (!slot || !slot.held || !this.isOpen(slot.device)) return false;
      slot.held = false;
      this.log.add("info", this.nameOf(slot.device), "Rejoined by the operator");
      this._send(slot.device, slot);
      this.onChange();
      return true;
    }

    async disconnect(deviceId, force = false) {
      const device = this.devices.find((d) => d.id === deviceId);
      if (!device) return null;
      if (!force && this.isActive() && this.isOpen(device)) return "Stop the match before disconnecting a controller.";
      if (device.link) await device.link.close();
      const slot = this.slotOf(device);
      if (slot) { slot.device = null; slot.held = false; }
      this.devices = this.devices.filter((d) => d !== device);
      if (device.simulated) this.onChange();
      else await this.refresh();
      return null;
    }

    // Shows a different time on each controller's screen. The robot stays disabled throughout.
    async identify(deviceId) {
      const device = this.devices.find((d) => d.id === deviceId);
      if (!this.isOpen(device) || this.isActive()) return null;
      const slot = this.slotOf(device);
      const seconds = slot ? slot.identifySec : 55;
      await device.link.setMode("disabled", seconds);
      clearTimeout(device.identifyTimer);
      device.identifyTimer = setTimeout(() => {
        if (this.isOpen(device) && device.link.mode === "disabled" && !this.isActive()) device.link.setMode("disabled");
      }, IDENTIFY_MS);
      return seconds;
    }

    /* ---- modes ---- */

    // Tells every robot what to do, all at the same time.
    setMode(mode, seconds = 0) {
      this.want = { mode, seconds };
      this.log.add("info", "Field", `${MODE_WORDS[mode]}${this.enabled ? "" : " (timer only, robots stay Disabled)"}`);
      const sent = this.openDevices().map((d) => this._send(d, this.slotOf(d)));
      this.onChange();
      return Promise.all(sent);
    }

    disableAll() { return this.setMode("disabled"); }

    _send(device, slot) {
      const allowed = this.enabled && slot && !slot.held;
      const mode = allowed ? this.want.mode : "disabled";
      return device.link.setMode(mode, mode === "disabled" ? 0 : this.want.seconds).then((result) => {
        if (result === "failed") this.onFailed({ device, slot, mode });
        return { device, slot, mode, result };
      });
    }

    setEnabled(on) {
      this.enabled = Boolean(on);
      this.onChange();
    }

    // For a page that is closing. The browser may not wait for it to arrive.
    disableNow() { for (const d of this.openDevices()) d.link.disableNow(); }

    // Waits until no controller is still being told something, but not longer than maxMs
    async settled(maxMs) {
      const busy = () => this.openDevices().some((d) => d.link.delivery === "sending" || d.link.delivery === "sent");
      for (const until = Date.now() + maxMs; busy() && Date.now() < until;) await new Promise((r) => setTimeout(r, 10));
    }

    // What has to be right before a match. Each entry is { ok, text }.
    readiness() {
      const list = [];
      const used = this.slots.filter((s) => s.device);
      if (!used.length) list.push({ ok: false, text: "No controller has a robot position" });
      for (const s of used) {
        const link = s.device.link;
        if (!this.isOpen(s.device)) list.push({ ok: false, text: `${s.label}: controller is disconnected` });
        else if (s.held) list.push({ ok: false, text: `${s.label}: controller came back and needs Rejoin` });
        else if (link.mode !== "disabled" || link.delivery !== "confirmed") list.push({ ok: false, text: `${s.label}: Disabled is not confirmed` });
        else list.push({ ok: true, text: `${s.label}: connected and confirmed Disabled` });
      }
      for (const d of this.openDevices()) if (!this.slotOf(d)) list.push({ ok: false, text: `${d.name} has no robot position` });
      return list;
    }

    /* ---- practice without hardware ---- */

    async addSimulated(options) {
      const port = new this.hw.SimulatedControllerPort(options);
      const result = await this.openPort(port);
      return result.device || result;
    }
    unplugSimulated(deviceId) {
      const d = this.devices.find((x) => x.id === deviceId && x.simulated);
      if (!d) return;
      d.port.unplug();
      this._unplugged(d.port);
    }
    plugInSimulated(deviceId) {
      const d = this.devices.find((x) => x.id === deviceId && x.simulated);
      if (!d) return;
      d.port.plugIn();
      this._plugged(d.port);
    }
  }

  global.TmControllers = { SLOTS, MODE_WORDS, DebugLog, FieldControllers };
})(typeof window !== "undefined" ? window : globalThis);
