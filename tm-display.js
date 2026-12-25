// tm-display.js - the big match screen
//
// Laid out like the screen at official competitions: teams in the top corners, the match name in
// the middle, one very large clock, and the period in words on a bar at the bottom. The console,
// the preview and the audience window all use this one component.
(function (global) {
  "use strict";

  const { cleanText, formatClock } = global.TmMatch;

  const PHASE_COLORS = [
    { id: "ready", label: "Ready", color: "#4a5158" },
    { id: "countdown", label: "Countdown", color: "#8a5200" },
    { id: "auton", label: "Autonomous", color: "#0776bd" },
    { id: "driver", label: "Driver control", color: "#0776bd" },
    { id: "endgame", label: "Last seconds", color: "#b8232b" },
    { id: "paused", label: "Paused", color: "#8a5200" },
    { id: "ended", label: "Ended or stopped", color: "#b8232b" }
  ];
  const FONTS = {
    official: { label: "Competition (Noto Sans)", css: "'Noto Sans', 'Open Sans', system-ui, sans-serif" },
    site: { label: "IBM Plex Sans", css: "var(--font-sans)" },
    mono: { label: "IBM Plex Mono", css: "var(--font-mono)" },
    system: { label: "This device's font", css: "system-ui, -apple-system, 'Segoe UI', sans-serif" }
  };
  const SHOW = [
    { id: "eventName", label: "Event name", on: true },
    { id: "alliances", label: "Alliances", on: true },
    { id: "teamNames", label: "Team names", on: false },
    { id: "progress", label: "Progress bar", on: false },
    { id: "tenths", label: "Tenths of a second", on: false },
    { id: "controllers", label: "Controller status", on: false }
  ];
  const DEFAULT_LOOK = {
    size: 100,
    font: "official",
    background: "official",          // official, color or picture
    backgroundColor: "#0b2a4a",
    logo: false,                     // the picture itself is kept in this browser
    colors: Object.fromEntries(PHASE_COLORS.map((c) => [c.id, c.color])),
    show: Object.fromEntries(SHOW.map((s) => [s.id, s.on]))
  };
  const isColor = (c) => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c);

  function cleanLook(raw) {
    const out = JSON.parse(JSON.stringify(DEFAULT_LOOK));
    if (!raw || typeof raw !== "object") return out;
    const size = Math.round(Number(raw.size));
    if (Number.isFinite(size) && raw.size !== null) out.size = Math.min(130, Math.max(50, size));
    if (typeof raw.font === "string" && Object.keys(FONTS).includes(raw.font)) out.font = raw.font;
    if (["official", "color", "picture"].includes(raw.background)) out.background = raw.background;
    if (isColor(raw.backgroundColor)) out.backgroundColor = raw.backgroundColor;
    out.logo = raw.logo === true;
    for (const c of PHASE_COLORS) if (raw.colors && isColor(raw.colors[c.id])) out.colors[c.id] = raw.colors[c.id];
    for (const s of SHOW) if (raw.show && typeof raw.show[s.id] === "boolean") out.show[s.id] = raw.show[s.id];
    return out;
  }

  // Black or white, whichever is easier to read on a colour
  function textOn(hex) {
    const part = (i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    const light = 0.2126 * part(1) + 0.7152 * part(3) + 0.0722 * part(5);
    return light > 0.24 ? "#000000" : "#ffffff";
  }

  /* The period in words, so nobody has to know what a colour means */
  function phaseWords(snap) {
    switch (snap.phase) {
      case "COUNTDOWN": return "STARTING";
      case "AUTON": return "AUTONOMOUS";
      case "AUTON_ENDED": return "AUTONOMOUS ENDED";
      case "DRIVER": return "DRIVER CONTROL";
      case "PAUSED": return "PAUSED";
      case "ENDED": return "MATCH ENDED";
      case "ABORTED": return "MATCH STOPPED";
      default: return "READY";
    }
  }
  function phaseColorId(snap, endgameSec) {
    if ((snap.phase === "AUTON" || snap.phase === "DRIVER") && snap.lastPeriod && snap.remainingMs <= endgameSec * 1000) return "endgame";
    return { COUNTDOWN: "countdown", AUTON: "auton", DRIVER: "driver", PAUSED: "paused", ENDED: "ended", ABORTED: "ended" }[snap.phase] || "ready";
  }
  function phaseNote(snap) {
    if (snap.phase === "AUTON_ENDED") {
      return snap.autoStartMs !== null ? `Driver control starts in ${Math.ceil(snap.autoStartMs / 1000)}` : "Driver control is next";
    }
    if (snap.phase === "COUNTDOWN") return snap.next === "AUTON" ? "Autonomous" : "Driver control";
    if (snap.phase === "PAUSED") return { AUTON: "Autonomous", DRIVER: "Driver control", COUNTDOWN: "Countdown" }[snap.pausedFrom] || "";
    return "";
  }

  const ROUND_WORDS = { QUAL: "QUALIFICATION", QF: "QUARTERFINAL", SF: "SEMIFINAL", F: "FINAL" };
  function matchTitle(match) {
    if (!match) return "";
    const word = ROUND_WORDS[match.round];
    const number = (String(match.label || match.id || "").match(/\d+/) || [""])[0];
    return word ? `${word}${number && match.round !== "F" ? ` ${number}` : ""}` : String(match.label || "").toUpperCase();
  }

  const el = (tag, cls, parent) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (parent) parent.appendChild(n);
    return n;
  };
  // Only touches the page when something changed, because this runs on every frame
  const text = (node, value) => { if (node.textContent !== value) node.textContent = value; };
  const show = (node, on) => { if (node.hidden === on) node.hidden = !on; };

  class MatchScreen {
    constructor(host) {
      this.root = el("div", "tm-stage", host);
      this.picture = el("div", "tm-stage-picture", this.root);
      const top = el("div", "tm-stage-top", this.root);
      this.red = el("div", "tm-stage-teams red", top);
      const head = el("div", "tm-stage-head", top);
      this.eventName = el("div", "tm-stage-event", head);
      this.title = el("div", "tm-stage-title", head);
      this.blue = el("div", "tm-stage-teams blue", top);
      const mid = el("div", "tm-stage-mid", this.root);
      this.clock = el("div", "tm-stage-clock", mid);
      this.clock.setAttribute("role", "timer");
      this.score = el("div", "tm-stage-score", mid);
      this.redScore = el("span", "red", this.score);
      this.blueScore = el("span", "blue", this.score);
      this.note = el("div", "tm-stage-note", mid);
      this.track = el("div", "tm-stage-progress", this.root);
      this.fill = el("i", "", this.track);
      const foot = el("div", "tm-stage-foot", this.root);
      this.robots = el("div", "tm-stage-robots", foot);
      this.phase = el("div", "tm-stage-phase", foot);
      this.logo = el("img", "tm-stage-logo", foot);
      this.logo.alt = "";
      this.offline = el("div", "tm-stage-offline", this.root);
      this.offline.textContent = "Not connected to field control";
      this.offline.hidden = true;
      this.sig = {};
    }

    _teams(box, list, names) {
      const sig = JSON.stringify([list, names]);
      if (this.sig[box.className] === sig) return;
      this.sig[box.className] = sig;
      box.textContent = "";
      list.forEach((team, i) => {
        if (!team.number) return;
        const row = el("div", "tm-stage-team", box);
        el("b", "", row).textContent = String(i + 1);
        el("span", "", row).textContent = team.number;
        if (names && team.name) el("small", "", row).textContent = team.name;
      });
    }

    setPictures({ logo, background }) {
      if (logo) this.logo.src = logo; else this.logo.removeAttribute("src");
      this.hasLogo = Boolean(logo);
      this.picture.style.backgroundImage = background ? `url("${background}")` : "";
      this.hasBackground = Boolean(background);
    }

    // view: { snap, look, title, eventName, red, blue, result, robots, endgameSec, offline }
    render(view) {
      const { snap, look } = view;
      const words = phaseWords(snap);
      const style = this.root.style;
      const colorId = phaseColorId(snap, view.endgameSec);
      const sig = JSON.stringify([look, colorId]);
      if (this.sig.look !== sig) {
        this.sig.look = sig;
        style.setProperty("--stage-font", FONTS[look.font].css);
        style.setProperty("--stage-size", String(look.size / 100));
        style.setProperty("--stage-phase", look.colors[colorId]);
        style.setProperty("--stage-phase-text", textOn(look.colors[colorId]));
        style.setProperty("--stage-back", look.backgroundColor);
        this.root.dataset.back = look.background;
      }
      show(this.picture, look.background === "picture" && Boolean(this.hasBackground));
      if (this.root.dataset.phase !== snap.phase) this.root.dataset.phase = snap.phase;

      // A finished match shows its score once it has been entered
      const showScore = Boolean(view.result) && (snap.phase === "IDLE" || snap.phase === "ENDED");
      show(this.score, showScore);
      show(this.clock, !showScore);
      if (showScore) {
        text(this.redScore, String(view.result.red));
        text(this.blueScore, String(view.result.blue));
      } else {
        const time = snap.phase === "COUNTDOWN" ? String(Math.max(1, Math.ceil(snap.remainingMs / 1000))) : formatClock(snap.remainingMs, look.show.tenths);
        text(this.clock, time);
        const long = String(Math.max(0, time.length - 4));
        if (this.clock.dataset.extra !== long) this.clock.dataset.extra = long;
      }
      text(this.phase, showScore ? "FINAL SCORE" : words);
      text(this.note, showScore ? "" : phaseNote(snap));
      show(this.eventName, look.show.eventName && Boolean(view.eventName));
      text(this.eventName, view.eventName || "");
      text(this.title, view.title || "");
      show(this.red, look.show.alliances);
      show(this.blue, look.show.alliances);
      this._teams(this.red, view.red, look.show.teamNames);
      this._teams(this.blue, view.blue, look.show.teamNames);
      const playing = !["IDLE", "AUTON_ENDED", "ENDED"].includes(snap.phase);
      show(this.track, look.show.progress && !showScore);
      const part = playing && snap.totalMs > 0 ? Math.max(0, Math.min(1, snap.remainingMs / snap.totalMs)) : snap.phase === "ENDED" ? 0 : 1;
      this.fill.style.transform = `scaleX(${part.toFixed(4)})`;
      show(this.logo, look.logo && Boolean(this.hasLogo));
      const robots = look.show.controllers ? view.robots || [] : [];
      show(this.robots, robots.length > 0);
      const robotSig = JSON.stringify(robots);
      if (this.sig.robots !== robotSig) {
        this.sig.robots = robotSig;
        this.robots.textContent = "";
        for (const r of robots) {
          const n = el("span", r.ok ? "" : "bad", this.robots);
          n.textContent = `${r.short} ${r.ok ? "connected" : "lost"}`;
        }
      }
      show(this.offline, Boolean(view.offline));
    }
  }

  // Shrinks a picture and returns it as a file that is safe to keep. Resolves with { blob } or { error }.
  async function readPicture(file, maxWidth, maxHeight) {
    const name = cleanText(file.name, 80, "That file");
    if (file.size > 20 * 1024 * 1024) return { error: `${name} is larger than 20 MB.` };
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const w = img.naturalWidth || maxWidth;
      const h = img.naturalHeight || maxHeight;
      const scale = Math.min(1, maxWidth / w, maxHeight / h);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      return blob ? { blob, name } : { error: `${name} couldn't be read.` };
    } catch (_) {
      return { error: `${name} isn't a picture this browser can open. Try PNG or JPG.` };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  global.TmDisplay = { MatchScreen, PHASE_COLORS, FONTS, SHOW, DEFAULT_LOOK, cleanLook, phaseWords, matchTitle, textOn, readPicture };
})(typeof window !== "undefined" ? window : globalThis);
