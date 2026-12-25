// tm-field.js - the Field Control and Timer Settings parts of the Competition page
//
// Everything the operator sees and presses. What it does is decided in tm-control.js.
(function (global) {
  "use strict";

  const { PHASE, FormatStore, cleanText, formatClock } = global.TmMatch;
  const { FieldControl, SHORTCUTS, RESERVED_KEYS } = global.TmControl;
  const { SLOTS, MODE_WORDS } = global.TmControllers;
  const { CUES, guessCue } = global.TmSounds;
  const { MatchScreen, PHASE_COLORS, FONTS, SHOW, matchTitle, readPicture, cleanLook, DEFAULT_LOOK } = global.TmDisplay;

  const $ = (id) => document.getElementById(id);
  const on = (id, type, fn) => $(id)?.addEventListener(type, fn);
  const setText = (node, value) => { if (node && node.textContent !== value) node.textContent = value; };
  const setHidden = (node, hidden) => { if (node && node.hidden !== hidden) node.hidden = hidden; };
  const setDisabled = (node, off) => { if (node && node.disabled !== off) node.disabled = off; };
  // An input the user is typing in is left alone
  const setValue = (node, value) => { if (node && document.activeElement !== node && node.value !== String(value)) node.value = String(value); };

  // Builds an element. Text always goes in as text, never as HTML.
  function h(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "class") node.className = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else if (k === "data") Object.assign(node.dataset, v);
      else if (k in node && k !== "list") node[k] = v;
      else node.setAttribute(k, v);
    }
    node.append(...children.filter((c) => c !== null && c !== undefined));
    return node;
  }

  const REASONS = {
    sleep: "Paused because the computer went to sleep.",
    late: "Nothing was started because this page was frozen for a moment. Start it when everyone is ready.",
    controller: "Stopped because a controller was lost.",
    closing: "Paused because this page was about to close.",
    reload: "This page was closed or reloaded during a match, so the match was stopped and robots stay disabled.",
    estop: "Emergency stop. Check every robot before you reset."
  };
  const keyLabel = (k) => (k === " " ? "Space" : k.length === 1 ? k.toUpperCase() : k[0].toUpperCase() + k.slice(1));

  function create(page) {
    // page: { role, state(), findMatch(id), persist(), onClock(event, snapshot), showView(name) }
    const screens = [];
    let pictures = { logo: null, background: null };
    let askDone = null;
    let binding = null;
    let frame = 0;
    let started = false;

    const control = new FieldControl({
      role: page.role,
      persist: () => page.persist(),
      ask,
      closeAsk: () => finishAsk(false),
      onChange: () => render(),
      onAlerts: renderAlerts,
      onPictures: loadPictures,
      onClock: (event, snap) => { page.onClock(event, snap); render(); },
      onBeat: () => { if (!document.hidden) { renderClock(); renderReason(); } }
    });
    const { formats, sounds, controllers } = control;

    /* ------------------------------------------------------------------------
       The match screen
       ------------------------------------------------------------------------ */
    function teams() {
      const lt = page.state().liveTimer;
      const match = control.isSkills ? null : page.findMatch(lt.matchId);
      const typed = lt.teams && typeof lt.teams === "object" ? lt.teams : {};
      const names = new Map(page.state().teams.map((t) => [t.number, t.name]));
      const out = {};
      for (const s of SLOTS) {
        const listed = match ? (match[s.alliance] || [])[s.index] : "";
        const number = cleanText(typed[s.id], 12, "") || cleanText(listed, 12, "");
        out[s.id] = { number: number === "TBD" ? "" : number, name: cleanText(names.get(number), 40, "") };
      }
      return out;
    }

    function view(forOperator) {
      const lt = page.state().liveTimer;
      const match = control.isSkills ? null : page.findMatch(lt.matchId);
      const t = teams();
      const official = match && match.state === "SUBMITTED";
      return {
        snap: control.snapshot(),
        look: control.shownLook,
        endgameSec: control.endgameSec,
        eventName: cleanText(page.state().event.name, 80, ""),
        title: matchTitle(match) || control.shownFormat.toUpperCase(),
        red: [t.red1, t.red2],
        blue: [t.blue1, t.blue2],
        result: official && !forOperator ? { red: match.redScore || 0, blue: match.blueScore || 0 } : null,
        robots: control.shownRobots,
        offline: control.offline && page.role !== "pit"
      };
    }

    function showMatch(host, forOperator = false) {
      let entry = screens.find((s) => s.host === host);
      if (!entry) {
        host.textContent = "";
        entry = { host, forOperator, screen: new MatchScreen(host) };
        entry.screen.setPictures(pictures);
        screens.push(entry);
      }
      renderClock();
      return entry.screen;
    }
    function hideMatch(host) {
      const i = screens.findIndex((s) => s.host === host);
      if (i >= 0) screens.splice(i, 1);
      host.textContent = "";
    }

    function renderClock() {
      if (!screens.length) return;
      const views = {};
      for (const s of screens) {
        if (!s.host.getClientRects().length) continue;     // not on screen
        s.screen.render(views[s.forOperator] || (views[s.forOperator] = view(s.forOperator)));
      }
      const snap = control.snapshot();
      if ((snap.running || snap.autoStartMs !== null) && !document.hidden && !frame) {
        frame = requestAnimationFrame(() => { frame = 0; renderClock(); });
      }
    }

    async function loadPictures() {
      let files = [];
      try { files = await control.pictures.all(); } catch (_) {}
      for (const url of Object.values(pictures)) if (url) URL.revokeObjectURL(url);
      pictures = { logo: null, background: null };
      for (const f of files) if (f.id in pictures && f.blob instanceof Blob) pictures[f.id] = URL.createObjectURL(f.blob);
      for (const s of screens) s.screen.setPictures(pictures);
      lookPreview?.setPictures(pictures);
      render();
    }

    /* ------------------------------------------------------------------------
       Questions, alerts and notes. The browser's own confirm() would freeze the match clock.
       ------------------------------------------------------------------------ */
    function ask({ title, lines = [], check = null, ok = "OK", danger = false, valid = null }) {
      finishAsk(false);
      return new Promise((resolve) => {
        const box = $("tmFcDialog");
        const before = document.activeElement;
        setText($("tmFcDialogTitle"), title);
        $("tmFcDialogBody").replaceChildren(lines.length > 1 ? h("ul", {}, ...lines.map((l) => h("li", {}, l))) : h("p", {}, lines[0] || ""));
        const tick = $("tmFcDialogCheck");
        tick.checked = false;
        setHidden(tick.closest("label"), !check);
        setText($("tmFcDialogCheckText"), check || "");
        const okBtn = $("tmFcDialogOk");
        setText(okBtn, ok);
        okBtn.className = danger || check ? "tm-btn-danger" : "tm-btn-primary";
        okBtn.disabled = Boolean(check);
        box.hidden = false;
        (check ? tick : $("tmFcDialogCancel")).focus();
        const timer = valid ? setInterval(() => { if (!valid()) finishAsk(false); }, 100) : 0;
        askDone = (answer) => {
          clearInterval(timer);
          askDone = null;
          box.hidden = true;
          if (before && before.isConnected) before.focus();
          resolve(answer);
        };
      });
    }
    function finishAsk(answer) { if (askDone) askDone(answer); }

    function renderAlerts() {
      const box = $("tmFcAlerts");
      if (!box) return;
      box.replaceChildren(...[...control.alerts.values()].map((a) => h("div", { class: `tm-alert ${a.level}`, role: a.level === "danger" ? "alert" : "status" },
        h("span", {}, a.text),
        a.action ? h("button", { type: "button", class: "tm-alert-btn", onclick: a.action.run }, a.action.label) : null,
        h("button", { type: "button", class: "tm-alert-btn", onclick: () => control.clearAlert(a.key) }, "Dismiss")
      )));
    }
    function note(text, level = "info") { control.alert("note", { level, text }); }

    /* ------------------------------------------------------------------------
       Clock buttons
       ------------------------------------------------------------------------ */
    function renderFormats() {
      for (const id of ["tmFormatSelect", "tmFmtPick"]) {
        const select = $(id);
        if (!select) continue;
        const sig = JSON.stringify(formats.items.map((f) => [f.id, f.name]));
        if (select.dataset.sig !== sig) {
          select.dataset.sig = sig;
          select.replaceChildren(...formats.items.map((f) => h("option", { value: f.id }, f.name)));
        }
        select.value = formats.active().id;
        setDisabled(select, control.clock.active || !control.canControl);
      }
    }

    function renderReason() {
      const el = $("tmFcReason");
      if (!el) return;
      const snap = control.snapshot();
      let words = REASONS[snap.reason] || "";
      if (snap.reason === "controller" && snap.phase === PHASE.PAUSED) words = "Paused because a controller was lost.";
      if (snap.reason === "controller" && snap.phase === PHASE.AUTON_ENDED) words = "Driver control won't start by itself because a controller was lost.";
      setText($("tmFcReasonText"), words);
      setHidden($("btnTmRestore"), !(control.canControl && !control.following && control.clock.recoverable));
      setHidden(el, !words);
      const viewing = control.following;
      setHidden($("tmFcViewOnly"), !viewing || page.role !== "console");
      if (viewing) {
        const elsewhere = control.owner;
        setText($("tmFcViewOnlyText"), elsewhere
          ? (control.canControl ? "This match was run on another computer. Press Reset to run the next one here." : "Another computer is running this event's clock. This page only shows it.")
          : "Field control is open in another tab. This tab only shows it. Emergency stop still works here.");
        setHidden($("btnTmTakeControl"), elsewhere);
      }
    }

    function renderTransport() {
      const start = $("btnTmStartMatch");
      if (!start) return;
      const { phase } = control.snapshot();
      const can = control.canControl;
      const testing = Boolean(control.testing);
      setHidden(start, phase === PHASE.AUTON_ENDED);
      setText(start, phase === PHASE.PAUSED ? "Resume" : "Start match");
      setDisabled(start, !can || testing || (phase !== PHASE.IDLE && phase !== PHASE.PAUSED));
      const driver = $("btnTmResumeDriver");
      setHidden(driver, phase !== PHASE.AUTON_ENDED);
      setText(driver, `Start driver control (${formatClock(control.snapshot().driverSec * 1000)})`);
      setDisabled(driver, !can);
      setDisabled($("btnTmPauseMatch"), !can || !["COUNTDOWN", "AUTON", "DRIVER"].includes(phase));
      setDisabled($("btnTmAbortMatch"), !can || !control.clock.active);
      setDisabled($("btnTmResetField"), !can || testing);
      const words = { IDLE: "Ready", COUNTDOWN: "Starting", AUTON: "Auton", AUTON_ENDED: "Auton over", DRIVER: "Driver", PAUSED: "Paused", ENDED: "Ended", ABORTED: "Stopped" };
      setText($("tmSidePhase"), words[phase]);
      for (const [id, action] of [["btnTmStartMatch", "start"], ["btnTmResumeDriver", "start"], ["btnTmPauseMatch", "pause"], ["btnTmAbortMatch", "abort"], ["btnTmResetField", "reset"], ["btnTmEstop", "estop"], ["btnTmBigClock", "fullscreen"], ["btnTmMuteAudio", "mute"]]) {
        const b = $(id);
        if (b) b.title = `Shortcut: ${keyLabel(control.shortcuts[action])}`;
      }
      setText($("tmEstopKey"), keyLabel(control.shortcuts.estop));
    }

    /* ------------------------------------------------------------------------
       Controllers
       ------------------------------------------------------------------------ */
    const cards = {};

    function buildCards() {
      const box = $("tmCtlCards");
      if (!box) return;
      for (const s of SLOTS) {
        const c = { root: h("div", { class: `tm-ctl-card ${s.alliance}` }) };
        c.team = h("input", { type: "text", class: "tm-ctl-team font-mono", maxLength: 12, placeholder: "Team", "aria-label": `${s.label} team number`, onchange: (e) => setTeam(s.id, e.target.value) });
        c.state = h("div", { class: "tm-ctl-state" });
        c.mode = h("div", { class: "tm-ctl-mode" });
        c.extra = h("div", { class: "tm-ctl-extra" });
        c.rejoin = h("button", { type: "button", class: "tm-btn-accent", onclick: () => control.rejoin(s.id) }, "Rejoin");
        c.move = h("select", { class: "tm-select-compact", "aria-label": `Move the ${s.label} controller`, onchange: (e) => move(controllers.slot(s.id).device, e.target) });
        c.identify = h("button", { type: "button", class: "suite-btn-xs", onclick: () => identify(controllers.slot(s.id).device) }, "Identify");
        c.remove = h("button", { type: "button", class: "suite-btn-xs", onclick: () => remove(controllers.slot(s.id).device) }, "Disconnect");
        c.actions = h("div", { class: "tm-ctl-actions" }, c.rejoin, c.move, c.identify, c.remove);
        c.root.append(h("div", { class: "tm-ctl-head" }, h("strong", {}, s.label), c.team), c.state, c.mode, c.extra, c.actions);
        box.append(c.root);
        cards[s.id] = c;
      }
    }

    function setTeam(slotId, value) {
      const lt = page.state().liveTimer;
      lt.teams = { ...(lt.teams || {}), [slotId]: cleanText(value, 12, "").toUpperCase() };
      page.persist();
      render();
    }

    function positionOptions(select, current) {
      const sig = `${current}`;
      if (select.dataset.sig === sig) { select.value = current; return; }
      select.dataset.sig = sig;
      select.replaceChildren(...SLOTS.map((s) => h("option", { value: s.id }, s.id === current ? `Position: ${s.label}` : `Move to ${s.label}`)), h("option", { value: "" }, current ? "No position" : "Choose a position"));
      select.value = current;
    }
    function move(device, select) {
      if (!device) return;
      const problem = controllers.assign(device.id, select.value || null);
      if (problem) note(problem, "warn");
      render();
    }
    async function identify(device) {
      const seconds = device && await controllers.identify(device.id);
      if (seconds) note(`Look for the time 0:${seconds} on one controller's screen in the next few seconds. If none shows it, unplug the controller and see which card changes.`);
    }
    async function remove(device) {
      const problem = device && await controllers.disconnect(device.id);
      if (problem) note(problem, "warn");
    }
    async function connect(run) {
      if (!control.canControl) return;
      const result = await run();
      if (result && result.ok === false) note(result.message, "warn");
      else {
        control.clearAlert("note");
        if (controllers.openDevices().length && !controllers.enabled && !control.clock.active) control.setRobotControl(true);
      }
      render();
    }

    // What was sent, and only then whether the controller confirmed it
    function deliveryWords(link) {
      if (!link || !link.mode) return ["", ""];
      const mode = MODE_WORDS[link.mode];
      return {
        sending: [`${mode}: sending`, "busy"],
        sent: [`${mode}: sent, not confirmed yet`, "busy"],
        confirmed: [`${mode}: confirmed`, "ok"],
        failed: [`${mode}: failed`, "bad"]
      }[link.delivery] || ["", ""];
    }
    function extraWords(link) {
      const parts = [];
      if (link.version) parts.push({ radio: "Robot linked by radio", cable: "Robot linked by cable", none: "No robot linked" }[link.version.robotLink]);
      if (link.status && link.status.robotBattery) parts.push(`robot battery ${link.status.robotBattery}%`);
      if (link.status && link.status.controllerBattery) parts.push(`controller battery ${link.status.controllerBattery}%`);
      return parts.join(", ");
    }

    function renderControllers() {
      if (!controllers || !$("tmCtlCards")) return;
      const active = control.clock.active || Boolean(control.testing);
      const t = teams();
      const typed = page.state().liveTimer.teams || {};
      for (const s of controllers.slots) {
        const c = cards[s.id];
        const link = s.device && s.device.link;
        const open = controllers.isOpen(s.device);
        setValue(c.team, typed[s.id] || t[s.id].number);
        let state = "No controller";
        if (s.device) state = !open ? "Unplugged" : s.held ? "Back, waiting for Rejoin" : "Connected";
        if (s.device && s.device.simulated) state += " (simulated)";
        setText(c.state, state);
        const [words, tone] = open ? deliveryWords(link) : s.device ? ["Can't be reached", "bad"] : ["", ""];
        setText(c.mode, words);
        c.mode.dataset.tone = tone;
        setText(c.extra, open ? extraWords(link) : "");
        c.root.classList.toggle("empty", !s.device);
        c.root.classList.toggle("lost", Boolean(s.device) && !open);
        setHidden(c.actions, !s.device);
        setHidden(c.rejoin, !(open && s.held));
        setDisabled(c.move, active);
        setDisabled(c.identify, active || !open);
        setDisabled(c.remove, active && open);
        positionOptions(c.move, s.id);
      }

      // Controllers without a position
      const spare = controllers.openDevices().filter((d) => !controllers.slotOf(d));
      const box = $("tmCtlSpare");
      const sig = JSON.stringify([active, spare.map((d) => [d.id, d.link.mode, d.link.delivery])]);
      if (box.dataset.sig !== sig) {
        box.dataset.sig = sig;
        box.replaceChildren(...spare.map((d) => {
          const select = h("select", { class: "tm-select-compact", disabled: active, "aria-label": `Position of ${d.name}`, onchange: (e) => move(d, e.target) });
          positionOptions(select, "");
          return h("div", { class: "tm-ctl-spare" }, h("strong", {}, d.name), h("span", {}, deliveryWords(d.link)[0]), select,
            h("button", { type: "button", class: "suite-btn-xs", disabled: active, onclick: () => identify(d) }, "Identify"),
            h("button", { type: "button", class: "suite-btn-xs", disabled: active, onclick: () => remove(d) }, "Disconnect"));
        }));
      }

      const ready = controllers.readiness();
      const allReady = ready.every((r) => r.ok);
      document.querySelectorAll("[data-ctl-mode]").forEach((b) => {
        const chosen = (b.dataset.ctlMode === "robots") === controllers.enabled;
        b.classList.toggle("active", chosen);
        b.setAttribute("aria-pressed", String(chosen));
        setDisabled(b, active || !control.canControl);
      });
      const list = $("tmCtlChecklist");
      const listSig = JSON.stringify([controllers.enabled, ready]);
      if (list.dataset.sig !== listSig) {
        list.dataset.sig = listSig;
        list.replaceChildren(...(controllers.enabled
          ? [h("strong", {}, allReady ? "Ready to start" : "Before you start"), h("ul", {}, ...ready.map((r) => h("li", { class: r.ok ? "ok" : "bad" }, `${r.ok ? "OK" : "Check"}: ${r.text}`)))]
          : [h("p", { class: "tm-helper-copy" }, controllers.openDevices().length ? "Timer only: connected controllers are kept Disabled." : "Timer only: the clock and sounds run without robots.")]));
      }
      const canTest = controllers.enabled && allReady && control.canControl && control.clock.phase === PHASE.IDLE;
      setHidden($("tmCtlTest"), !controllers.enabled);
      document.querySelectorAll("[data-test-mode]").forEach((b) => {
        setDisabled(b, !canTest);
        b.classList.toggle("running", control.testing === b.dataset.testMode);
      });

      const known = controllers.known.length;
      setHidden($("btnTmConnectKnown"), !known || active);
      setText($("btnTmConnectKnown"), known === 1 ? "Connect the controller found" : `Connect ${known} controllers found`);
      setDisabled($("btnTmConnectController"), !controllers.supported || !control.canControl);
      setHidden($("tmCtlSupport"), controllers.supported);

      // Summary in the toolbar, visible from every section
      const openCount = controllers.openDevices().length;
      const summary = $("tmCtlSummary");
      const lost = controllers.slots.filter((s) => s.device && !controllers.isOpen(s.device)).length;
      const using = controllers.openDevices().filter((d) => controllers.slotOf(d));
      let words = "Controllers: none";
      if (lost) words = `Controllers: ${lost} unplugged`;
      else if (openCount && !controllers.enabled) words = `Timer only, ${openCount} connected`;
      else if (openCount) {
        const modes = new Set(using.map((d) => d.link.mode));
        const sure = using.length && using.every((d) => d.link.delivery === "confirmed");
        const failed = using.some((d) => d.link.delivery === "failed");
        words = `${openCount} connected`;
        if (failed) words += ", not confirmed";
        else if (modes.size === 1) words += `, ${MODE_WORDS[[...modes][0]]}${sure ? " confirmed" : " sent"}`;
      }
      setText(summary, words);
      const dot = $("tmCtlDot");
      if (dot) dot.className = `status-indicator${lost ? " bad" : openCount ? " online" : ""}`;
      renderSimulated(active);
    }

    function renderSimulated() {
      const box = $("tmSimList");
      if (!box) return;
      const sims = controllers.devices.filter((d) => d.simulated);
      const sig = JSON.stringify(sims.map((d) => [d.id, controllers.nameOf(d), controllers.isOpen(d), d.port.connected, d.port.answers, d.port.robotMode]));
      setDisabled($("btnTmSimAdd"), !control.canControl || controllers.openDevices().length >= 4);
      if (box.dataset.sig === sig) return;
      box.dataset.sig = sig;
      box.replaceChildren(...sims.map((d) => h("div", { class: "tm-ctl-spare" },
        h("strong", {}, controllers.nameOf(d)),
        h("span", {}, `Robot is ${MODE_WORDS[d.port.robotMode].toLowerCase()}`),
        d.port.connected
          ? h("button", { type: "button", class: "suite-btn-xs", onclick: () => controllers.unplugSimulated(d.id) }, "Unplug")
          : h("button", { type: "button", class: "suite-btn-xs", onclick: () => controllers.plugInSimulated(d.id) }, "Plug back in"),
        h("button", { type: "button", class: "suite-btn-xs", onclick: () => { d.port.answers = !d.port.answers; render(); } }, d.port.answers ? "Stop answering" : "Answer again")
      )));
    }

    function bindControllers() {
      on("btnTmConnectController", "click", () => connect(() => controllers.choose()));
      on("btnTmConnectKnown", "click", () => connect(() => controllers.connectKnown()));
      on("btnTmSimAdd", "click", () => connect(async () => { const r = await controllers.addSimulated(); if (r.port) r.port.onRobot = () => render(); return r; }));
      on("btnTmControllers", "click", () => { page.showView("field"); $("tmCtlPanel")?.scrollIntoView({ block: "start" }); });
      document.querySelectorAll("[data-ctl-mode]").forEach((b) => b.addEventListener("click", () => { control.setRobotControl(b.dataset.ctlMode === "robots"); render(); }));
      on("btnTmDisableAll", "click", () => { if (control.clock.active) control.pause(); else { control.stopTest(); controllers.disableAll(); } });
      // Test buttons work only while they are held down
      document.querySelectorAll("[data-test-mode]").forEach((b) => {
        const stop = () => control.stopTest();
        b.addEventListener("pointerdown", (e) => {
          if (e.button !== 0 || !control.startTest(b.dataset.testMode)) return;
          try { b.setPointerCapture(e.pointerId); } catch (_) {}
        });
        for (const type of ["pointerup", "pointercancel", "lostpointercapture", "blur"]) b.addEventListener(type, stop);
        b.addEventListener("contextmenu", (e) => e.preventDefault());
        b.addEventListener("keydown", (e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); control.startTest(b.dataset.testMode); } });
        b.addEventListener("keyup", (e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); stop(); } });
      });
    }

    /* ------------------------------------------------------------------------
       Timer settings: format
       ------------------------------------------------------------------------ */
    const FORMAT_FIELDS = { tmFmtAuton: "autonSec", tmFmtDriver: "driverSec", tmFmtCountdown: "countdownSec", tmFmtDelay: "autoStartDelaySec" };
    const FORMAT_CHECKS = { tmFmtCountdownDriver: "countdownBeforeDriver", tmFmtAuto: "autoStartDriver" };

    function renderFormatForm() {
      if (!$("tmFmtName")) return;
      const f = formats.active();
      setValue($("tmFmtName"), f.name);
      for (const [id, key] of Object.entries(FORMAT_FIELDS)) setValue($(id), f[key]);
      for (const [id, key] of Object.entries(FORMAT_CHECKS)) $(id).checked = f[key];
      setValue($("tmFmtDrop"), f.onDisconnect);
      setText($("btnTmFmtReset"), f.builtIn ? "Reset to official times" : "Delete");
      setText($("tmFmtNote"), control.clock.active ? "A match is running. Changes are used from the next one." : "Changes are saved as you make them.");
      setHidden($("tmFmtAutoRow"), !f.autoStartDriver);
    }

    function changeFormat(changes) {
      const f = formats.active();
      if (!formats.update(f.id, changes)) note("Give at least one period a length above zero.", "warn");
      control.applyFormat();
      page.formatsChanged();
      render();
      renderFormatForm();
    }

    function bindFormats() {
      for (const id of ["tmFormatSelect", "tmFmtPick"]) {
        on(id, "change", (e) => { if (!control.selectFormat(e.target.value)) note("Stop the match before changing the format.", "warn"); page.formatsChanged(); render(); renderFormatForm(); });
      }
      on("tmFmtName", "change", (e) => { formats.rename(formats.active().id, e.target.value); e.target.value = formats.active().name; control.applyFormat(); render(); });
      for (const [id, key] of Object.entries(FORMAT_FIELDS)) on(id, "change", (e) => { changeFormat({ [key]: e.target.value }); e.target.value = formats.active()[key]; });
      for (const [id, key] of Object.entries(FORMAT_CHECKS)) on(id, "change", (e) => changeFormat({ [key]: e.target.checked }));
      on("tmFmtDrop", "change", (e) => changeFormat({ onDisconnect: e.target.value }));
      on("btnTmFmtCopy", "click", () => {
        const made = formats.duplicate(formats.active().id);
        if (!made) { note("There are too many formats. Delete one first.", "warn"); return; }
        if (!control.clock.active) control.selectFormat(made.id);
        render();
        renderFormatForm();
        $("tmFmtName").select();
        $("tmFmtName").focus();
      });
      on("btnTmFmtReset", "click", async () => {
        const f = formats.active();
        if (!f.builtIn) {
          if (control.clock.active) { note("Stop the match before deleting its format.", "warn"); return; }
          if (!(await ask({ title: `Delete “${f.name}”?`, lines: ["This format is removed from this browser."], ok: "Delete", danger: true }))) return;
          formats.remove(f.id);
        } else {
          formats.reset(f.id);
        }
        control.applyFormat();
        page.formatsChanged();
        render();
        renderFormatForm();
      });
      on("btnTmFmtExport", "click", () => page.download("vex_timer_settings.json", JSON.stringify(control.exportSettings(), null, 2), "application/json"));
      on("btnTmFmtImport", "click", () => $("tmFmtFile").click());
      on("tmFmtFile", "change", async (e) => {
        const file = e.target.files[0];
        e.target.value = "";
        if (!file) return;
        let raw = null;
        try { if (file.size < 1024 * 1024) raw = JSON.parse(await file.text()); } catch (_) {}
        const result = control.importFormats(raw);
        if (result.error) { note(result.error, "warn"); return; }
        let words = `${result.added} format${result.added === 1 ? "" : "s"} added.${result.skipped ? ` ${result.skipped} already here or not usable.` : ""}`;
        if (result.hasExtras && await ask({ title: "Use the other settings too?", lines: ["The file also has display, sound and shortcut settings. They replace the ones in this browser."], ok: "Use them" })) {
          control.importExtras(raw);
          words += " Display, sound and shortcut settings were replaced.";
        }
        note(words);
        renderSettings();
      });
    }

    /* ------------------------------------------------------------------------
       Timer settings: sounds
       ------------------------------------------------------------------------ */
    const cueRows = {};

    function buildSounds() {
      const box = $("tmSndCues");
      if (!box) return;
      for (const c of CUES) {
        const r = {};
        r.on = h("input", { type: "checkbox", "aria-label": `Play ${c.label}`, onchange: (e) => sounds.saveCue(c.id, { on: e.target.checked }) });
        r.volume = h("input", { type: "range", min: 0, max: 100, "aria-label": `${c.label} volume`, oninput: (e) => sounds.saveCue(c.id, { volume: Number(e.target.value) / 100 }) });
        r.seconds = c.timing === "now" ? null : h("input", { type: "number", min: c.timing === "left" ? 1 : 0, max: c.timing === "left" ? 600 : 30, step: "any", class: "tm-input-xs font-mono", "aria-label": c.timing === "left" ? `${c.label}: seconds left` : `${c.label}: seconds early`, onchange: (e) => { sounds.saveCue(c.id, { seconds: e.target.value }); e.target.value = sounds.settings.cues[c.id].seconds; render(); } });
        r.file = h("span", { class: "tm-cue-file" });
        r.pick = h("input", { type: "file", accept: "audio/*,.wav,.mp3,.ogg,.m4a", hidden: true, onchange: async (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) await useSound(c.id, f); } });
        r.root = h("div", { class: "tm-cue-row" },
          h("label", { class: "tm-check" }, r.on, h("span", {}, h("strong", {}, c.label), h("small", {}, c.about))),
          h("span", { class: "tm-cue-when" }, ...(r.seconds ? [r.seconds, h("span", {}, c.timing === "left" ? "s left" : "s early")] : [h("span", {}, "At once")])),
          r.volume, r.file,
          h("span", { class: "tm-inline-actions" },
            h("button", { type: "button", class: "suite-btn-xs", onclick: () => sounds.preview(c.id) }, "Play"),
            h("button", { type: "button", class: "suite-btn-xs", onclick: () => r.pick.click() }, "Replace"),
            h("button", { type: "button", class: "suite-btn-xs", onclick: async () => { await sounds.resetCue(c.id); control.filesChanged(); renderSounds(); } }, "Reset"), r.pick));
        box.append(r.root);
        cueRows[c.id] = r;
      }
    }

    async function useSound(cue, file) {
      const problem = await sounds.setFile(cue, file);
      if (problem) note(problem, "warn");
      else control.filesChanged();
      renderSounds();
      return problem;
    }

    function renderSounds() {
      const mute = $("btnTmMuteAudio");
      const s = sounds.settings;
      let words = "Sound: on";
      if (s.muted) words = "Sound: muted";
      else if (s.output === "audience") words = "Sound: audience window";
      else if (!sounds.unlocked) words = "Sound: click to turn on";
      setText(mute, words);
      mute?.setAttribute("aria-pressed", String(s.muted));
      if (!$("tmSndMaster")) return;
      setValue($("tmSndMaster"), Math.round(s.master * 100));
      $("tmSndMute").checked = s.muted;
      setValue($("tmSndOutput"), s.output);
      for (const c of CUES) {
        const r = cueRows[c.id];
        const cue = s.cues[c.id];
        r.on.checked = cue.on;
        setValue(r.volume, Math.round(cue.volume * 100));
        if (r.seconds) setValue(r.seconds, cue.seconds);
        setText(r.file, sounds.fileNames[c.id] || "Built-in sound");
      }
    }
    function toggleMute() { sounds.save({ muted: !sounds.settings.muted }); renderSounds(); }

    function showPack(files) {
      const box = $("tmSndPack");
      const rows = files.slice(0, 30).map((file) => {
        const select = h("select", { class: "tm-select-compact", "aria-label": `Sound for ${file.name}` }, h("option", { value: "" }, "Don't use"), ...CUES.map((c) => h("option", { value: c.id }, c.label)));
        select.value = guessCue(file.name);
        return { file, select, root: h("div", { class: "tm-ctl-spare" }, h("span", { class: "tm-cue-file" }, file.name), select) };
      });
      // Two files can't be the same sound, so only the first guess is kept
      const used = new Set();
      for (const r of rows) { if (used.has(r.select.value)) r.select.value = ""; else if (r.select.value) used.add(r.select.value); }
      const close = () => { box.replaceChildren(); box.hidden = true; };
      box.replaceChildren(h("strong", {}, "Choose what each file is for"), ...rows.map((r) => r.root), h("div", { class: "tm-inline-actions" },
        h("button", {
          type: "button", class: "tm-btn-primary", onclick: async () => {
            let count = 0;
            const problems = [];
            for (const r of rows) {
              if (!r.select.value) continue;
              const problem = await sounds.setFile(r.select.value, r.file);
              if (problem) problems.push(problem); else count++;
            }
            control.filesChanged();
            close();
            renderSounds();
            note([`${count} sound${count === 1 ? "" : "s"} added. They stay in this browser.`, ...problems].join(" "), problems.length ? "warn" : "info");
          }
        }, "Add sounds"),
        h("button", { type: "button", class: "suite-btn-subtle", onclick: close }, "Cancel")));
      box.hidden = false;
    }

    function bindSounds() {
      on("btnTmMuteAudio", "click", () => { if (!sounds.unlocked && !sounds.settings.muted && sounds.speaks) sounds.unlock(); else toggleMute(); });
      on("tmSndMaster", "input", (e) => sounds.save({ master: Number(e.target.value) / 100 }));
      on("tmSndMute", "change", (e) => sounds.save({ muted: e.target.checked }));
      on("tmSndOutput", "change", (e) => sounds.save({ output: e.target.value }));
      on("btnTmSndPack", "click", () => $("tmSndPackFiles").click());
      on("tmSndPackFiles", "change", (e) => { const files = [...e.target.files]; e.target.value = ""; if (files.length) showPack(files); });
    }

    /* ------------------------------------------------------------------------
       Timer settings: display, shortcuts, log
       ------------------------------------------------------------------------ */
    let lookPreview = null;

    function buildLook() {
      const colors = $("tmLookColors");
      if (!colors) return;
      for (const c of PHASE_COLORS) {
        colors.append(h("label", {}, h("input", { type: "color", data: { color: c.id }, oninput: (e) => control.setLook({ colors: { ...control.look.colors, [c.id]: e.target.value } }) }), h("span", {}, c.label)));
      }
      for (const s of SHOW) {
        $("tmLookShow").append(h("label", { class: "tm-check" }, h("input", { type: "checkbox", data: { show: s.id }, onchange: (e) => control.setLook({ show: { ...control.look.show, [s.id]: e.target.checked } }) }), h("span", {}, s.label)));
      }
      $("tmLookFont").append(...Object.entries(FONTS).map(([id, f]) => h("option", { value: id }, f.label)));
      lookPreview = new MatchScreen($("tmLookPreview"));
      lookPreview.setPictures(pictures);

      on("tmLookSize", "input", (e) => control.setLook({ size: Number(e.target.value) }));
      on("tmLookFont", "change", (e) => control.setLook({ font: e.target.value }));
      on("tmLookBack", "change", (e) => {
        if (e.target.value === "picture" && !pictures.background) $("tmLookBackFile").click();
        control.setLook({ background: e.target.value });
      });
      on("tmLookBackColor", "input", (e) => control.setLook({ backgroundColor: e.target.value }));
      on("btnTmLookBackPick", "click", () => $("tmLookBackFile").click());
      on("btnTmLookLogoPick", "click", () => $("tmLookLogoFile").click());
      on("tmLookBackFile", "change", (e) => usePicture(e.target, "background", 1920, 1200, { background: "picture" }));
      on("tmLookLogoFile", "change", (e) => usePicture(e.target, "logo", 900, 500, { logo: true }));
      on("btnTmLookLogoRemove", "click", async () => { await control.pictures.remove("logo").catch(() => {}); control.setLook({ logo: false }); control.filesChanged(); });
      on("btnTmLookReset", "click", () => control.setLook({ ...DEFAULT_LOOK, logo: control.look.logo }));
    }

    async function usePicture(input, id, w, hgt, changes) {
      const file = input.files[0];
      input.value = "";
      if (!file) return;
      const { blob, name, error } = await readPicture(file, w, hgt);
      if (error) { note(error, "warn"); return; }
      try { await control.pictures.put({ id, name, blob }); } catch (_) { note("The picture couldn't be saved in this browser.", "warn"); return; }
      control.setLook(changes);
      control.filesChanged();
    }

    function renderLook() {
      if (!lookPreview) return;
      const look = control.look;
      setValue($("tmLookSize"), look.size);
      setText($("tmLookSizeText"), `${look.size}%`);
      setValue($("tmLookFont"), look.font);
      setValue($("tmLookBack"), look.background);
      setValue($("tmLookBackColor"), look.backgroundColor);
      setHidden($("tmLookBackColor"), look.background !== "color");
      setHidden($("btnTmLookBackPick"), look.background !== "picture");
      setHidden($("btnTmLookLogoRemove"), !look.logo);
      document.querySelectorAll("[data-color]").forEach((i) => setValue(i, look.colors[i.dataset.color]));
      document.querySelectorAll("[data-show]").forEach((i) => { i.checked = look.show[i.dataset.show]; });
      const v = view(true);
      const sample = v.red.concat(v.blue).some((t) => t.number) ? v : { ...v, red: [{ number: "1234A", name: "Red one" }, { number: "5678B", name: "Red two" }], blue: [{ number: "2468C", name: "Blue one" }, { number: "1357D", name: "Blue two" }] };
      lookPreview.render({ ...sample, look, result: null, offline: false, snap: { ...v.snap, phase: "DRIVER", running: false, lastPeriod: true, remainingMs: 60000, totalMs: 105000 }, robots: v.robots.length ? v.robots : SLOTS.map((s) => ({ short: s.short, ok: true })) });
    }

    function renderShortcuts() {
      const box = $("tmKeyList");
      if (!box) return;
      box.replaceChildren(...SHORTCUTS.map((s) => h("div", { class: "tm-key-row" }, h("span", {}, s.label),
        h("button", { type: "button", class: "suite-btn-subtle font-mono", data: { bind: s.id }, "aria-label": `Change the key for ${s.label}`, onclick: () => { binding = binding === s.id ? null : s.id; renderShortcuts(); box.querySelector(`[data-bind="${s.id}"]`)?.focus(); } },
          binding === s.id ? "Press a key" : keyLabel(control.shortcuts[s.id])))));
    }

    const typing = (el) => Boolean(el && (el.isContentEditable || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || (el.tagName === "INPUT" && !["checkbox", "radio", "button", "submit", "range", "color", "file"].includes(el.type))));

    function bindShortcuts() {
      on("btnTmKeysReset", "click", () => { binding = null; control.resetShortcuts(); renderShortcuts(); renderTransport(); });
      document.addEventListener("keydown", (e) => {
        if (binding) {
          if (["Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
          e.preventDefault();
          e.stopPropagation();
          const id = binding;
          binding = null;
          if (e.key !== "Escape") {
            const problem = control.setShortcut(id, e.key);
            if (problem) note(problem, "warn"); else control.clearAlert("note");
          }
          renderShortcuts();
          renderTransport();
          document.querySelector(`[data-bind="${id}"]`)?.focus();
          return;
        }
        if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || typing(e.target)) {
          if (e.key === "Escape" && askDone) finishAsk(false);
          return;
        }
        if (e.key === "Escape") { finishAsk(false); return; }
        const key = e.key.toLowerCase();
        const action = Object.keys(control.shortcuts).find((id) => control.shortcuts[id] === key);
        if (!action || RESERVED_KEYS.has(key)) return;
        if (action !== "estop" && document.querySelector(".modal-overlay:not([hidden])")) return;
        e.preventDefault();
        run(action);
      }, true);
    }
    function run(action) {
      if (action === "estop") control.emergencyStop();
      else if (action === "start") control.go();
      else if (action === "pause") control.pause();
      else if (action === "abort") control.abort();
      else if (action === "reset") control.reset();
      else if (action === "mute") toggleMute();
      else if (action === "fullscreen") toggleFullscreen();
    }

    function toggleFullscreen(force) {
      const big = force !== undefined ? force : !document.body.classList.contains("tm-big-clock");
      if (page.role === "console") {
        document.body.classList.toggle("tm-big-clock", big);
        if (big) page.showView("field");
        setText($("btnTmBigClock"), big ? "Leave full screen" : "Full screen");
      }
      const want = page.role === "console" ? big : !document.fullscreenElement;
      try {
        if (want && !document.fullscreenElement) document.documentElement.requestFullscreen?.()?.catch?.(() => {});
        else if (!want && document.fullscreenElement) document.exitFullscreen().catch(() => {});
      } catch (_) {}
      renderClock();
    }

    let logTimer = 0;
    function renderLog() {
      const el = $("tmLogText");
      if (!el || el.offsetParent === null || logTimer) return;
      logTimer = setTimeout(() => {
        logTimer = 0;
        const last = control.log.entries.slice(-150);
        const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 30;
        setText(el, last.length ? last.map((e) => control.log.line(e)).join("\n") : "Nothing yet.");
        if (atEnd) el.scrollTop = el.scrollHeight;
        setText($("tmLogCount"), `${control.log.total} entries`);
      }, 200);
    }
    function exportLog() {
      const f = control.clock.format;
      const head = [
        "Field control debug log",
        `Saved: ${new Date().toISOString()}`,
        `App version: ${global.APP_BUILD || global.APP_VERSION || "unknown"}`,
        `Browser: ${navigator.userAgent}`,
        `Web Serial: ${controllers.supported ? "yes" : "no"}`,
        `Format: ${f.name}, auton ${f.autonSec} s, driver ${f.driverSec} s, countdown ${f.countdownSec} s, lost controller: ${f.onDisconnect}`,
        `Controllers: ${controllers.slots.filter((s) => s.device).map((s) => `${s.label} = ${s.device.name} ${s.device.ids}${s.device.simulated ? " simulated" : ""}${s.device.link.version ? ` VEXos ${s.device.link.version.version}` : ""}`).join("; ") || "none"}`,
        "tx = sent to a controller, rx = received from it. Times are UTC. Bytes are in brackets.",
        ""
      ];
      page.download("field_control_log.txt", head.concat(control.log.toText()).join("\n"), "text/plain");
    }

    function renderSettings() { renderFormatForm(); renderSounds(); renderLook(); renderShortcuts(); renderLog(); }

    /* ------------------------------------------------------------------------ */
    function render() {
      if (!started) return;
      renderClock();
      if (page.role !== "console") { renderAudience(); return; }
      renderFormats();
      renderReason();
      renderTransport();
      renderControllers();
      renderSounds();
      if ($("tmViewTimer")?.classList.contains("active")) { renderLook(); renderLog(); }
    }

    // The audience window only shows things. Its own buttons are for sound and full screen.
    function renderAudience() {
      const b = $("btnTmDispSound");
      if (!b) return;
      const wanted = page.role === "audience" && sounds.settings.output === "audience" && sounds.allowed;
      setHidden(b, !wanted || (sounds.unlocked && !sounds.settings.muted));
      setText(b, sounds.settings.muted ? "Sound is muted in Timer Settings" : "Turn on sound");
      document.body.classList.toggle("tm-disp-needs-sound", wanted && !sounds.unlocked && !sounds.settings.muted);
    }

    function start() {
      if (page.role === "pit") return;     // the pit screen has no clock
      if (page.role !== "console") {
        on("btnTmDispSound", "click", () => sounds.unlock());
        on("btnTmDispFull", "click", () => toggleFullscreen());
        document.addEventListener("keydown", (e) => { if (e.key.toLowerCase() === "f" && !e.ctrlKey && !e.metaKey && !e.altKey) toggleFullscreen(); });
        let hide = 0;
        const wake = () => { document.body.classList.add("tm-disp-awake"); clearTimeout(hide); hide = setTimeout(() => document.body.classList.remove("tm-disp-awake"), 2500); };
        for (const type of ["pointermove", "pointerdown", "keydown"]) document.addEventListener(type, wake);
      } else {
        // The times saved with older events become the times of the built-in formats
        const firstVisit = formats.isNew;
        showMatch($("tmFcStage"), true).clock.id = "tmFcTimerDisplay";
        buildCards();
        buildSounds();
        buildLook();
        bindControllers();
        bindFormats();
        bindSounds();
        bindShortcuts();
        on("btnTmStartMatch", "click", () => control.go());
        on("btnTmResumeDriver", "click", () => control.go());
        on("btnTmPauseMatch", "click", () => control.pause());
        on("btnTmAbortMatch", "click", () => control.abort());
        on("btnTmResetField", "click", () => control.reset());
        on("btnTmEstop", "click", () => control.emergencyStop());
        on("btnTmRestore", "click", () => control.restore());
        on("btnTmTakeControl", "click", () => control.takeControl());
        on("btnTmEditFormat", "click", () => page.showView("timer"));
        on("btnTmBigClock", "click", () => toggleFullscreen());
        document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && document.body.classList.contains("tm-big-clock")) toggleFullscreen(false); });
        on("tmFcDialogOk", "click", () => finishAsk(true));
        on("tmFcDialogCancel", "click", () => finishAsk(false));
        on("tmFcDialogCheck", "change", (e) => { $("tmFcDialogOk").disabled = !e.target.checked; });
        on("btnTmLogExport", "click", exportLog);
        on("btnTmLogClear", "click", () => { control.log.clear(); renderLog(); });
        control.log.onAdd = renderLog;
        if (firstVisit) importEventTimes();
        renderSettings();
      }
      started = true;
      loadPictures();
      document.addEventListener("visibilitychange", () => { if (!document.hidden) render(); });
      control.start();
      render();
    }

    // Keeps the seconds in Event Setup and the built-in formats the same
    function importEventTimes(changed = ["autonSeconds", "driverSeconds", "skillsSeconds"]) {
      const e = page.state().event;
      const times = {};
      if (changed.includes("autonSeconds") || changed.includes("driverSeconds")) times.v5rc = { autonSec: e.autonSeconds, driverSec: e.driverSeconds };
      if (changed.includes("skillsSeconds")) { times.driver_skills = { driverSec: e.skillsSeconds }; times.auton_skills = { autonSec: e.skillsSeconds }; }
      let ok = true;
      for (const [id, t] of Object.entries(times)) ok = Boolean(formats.update(id, t)) && ok;
      if (!ok) note("Those times weren't used. A match needs at least one period longer than zero.", "warn");
      page.formatsChanged();
      control.applyFormat();
      if (page.role === "console" && $("tmFmtName")) { renderFormatForm(); render(); }
    }

    return {
      control, start, render, note, ask, showMatch, hideMatch, importEventTimes,
      viewShown: (name) => { if (name === "timer") renderSettings(); renderClock(); },
      // Loading another match or replacing the event has to wait until robots have stopped
      busy: (what) => {
        if (!control.clock.active && !control.testing && !(control.following && control._remoteActive())) return false;
        note(`Stop the match before you ${what}.`, "warn");
        return true;
      }
    };
  }

  global.TmField = { create, FormatStore, cleanLook };
})(typeof window !== "undefined" ? window : globalThis);
