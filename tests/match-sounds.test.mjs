// When sounds play, and that the built-in ones are clean.
import test from "node:test";
import assert from "node:assert/strict";
import "../tm-match.js";
import "../tm-sounds.js";

const { MatchClock, builtInFormat } = globalThis.TmMatch;
const { planCues, cleanSettings, BUILT_IN, CUES, RATE, guessCue, MatchSounds } = globalThis.TmSounds;
const defaults = cleanSettings(null);

// Runs a match with a fake clock and a fake audio output, and notes when each sound is heard
function listen(format, settings, script) {
  const time = { now: 1000 };
  const clock = new MatchClock({ now: () => time.now, wall: () => time.now, format: { ...builtInFormat("v5rc"), ...format } });
  const heard = [];
  const sounds = new MatchSounds({ storage: { getItem: () => JSON.stringify(settings), setItem() {} }, files: { all: async () => [] }, now: () => time.now });
  sounds.ctx = { get currentTime() { return time.now / 1000; }, state: "running" }; sounds.out = { gain: { setValueAtTime() {} } };
  sounds._start = (cue, when) => { const e = { cue, when, end: when + 1.5, node: { stop() { e.stopped = time.now / 1000; } } }; sounds.scheduled.push(e); heard.push(e); return e; };
  sounds.update(clock.snapshot());
  clock.onChange(() => sounds.update(clock.snapshot()));
  const run = (ms) => { for (let i = 0; i < ms; i += 20) { time.now += 20; clock.tick(); if (i % 500 === 0) sounds.update(clock.snapshot()); } };
  script({ clock, run, sounds });
  return heard.filter((e) => e.stopped === undefined || e.stopped > e.when).map((e) => `${e.cue}@${(e.when - 1).toFixed(1)}`);
}

test("a match plays each sound once, on the clock", () => {
  const got = listen({}, null, ({ clock, run }) => { clock.start(); run(20000); clock.startDriver(); run(110000); });
  assert.deepEqual(got, ["auton_start@0.0", "auton_end@15.0", "driver_start@20.0", "endgame@115.0", "match_end@125.0"]);
});

test("countdown, 30 second warning and automatic start", () => {
  const s = cleanSettings({ cues: { warning: { on: true } } });
  const got = listen({ countdownSec: 3, autoStartDriver: true, autoStartDelaySec: 5 }, s, ({ clock, run }) => { clock.start(); run(140000); });
  assert.deepEqual(got.sort((a, b) => a.split("@")[1] - b.split("@")[1]), ["countdown@0.0", "countdown@1.0", "countdown@2.0", "auton_start@3.0", "auton_end@18.0", "driver_start@23.0", "warning@98.0", "endgame@118.0", "match_end@128.0"]);
});

test("pausing cancels what was planned, resuming plans it again", () => {
  const got = listen(builtInFormat("driver_skills"), null, ({ clock, run }) => { clock.start(); run(45000); clock.pause(); run(30000); clock.resume(); run(20000); });
  assert.deepEqual(got, ["driver_start@0.0", "pause@45.0", "driver_start@75.0", "endgame@80.0", "match_end@90.0"]);
});

test("resuming after the warning doesn't repeat it, and abort is quiet afterwards", () => {
  const got = listen(builtInFormat("driver_skills"), null, ({ clock, run }) => { clock.start(); run(52000); clock.pause(); clock.resume(); run(2000); clock.abort("operator"); run(60000); });
  assert.deepEqual(got, ["driver_start@0.0", "endgame@50.0", "pause@52.0", "driver_start@52.0", "abort@54.0"]);
});

test("a sound can start early so that it finishes on time", () => {
  const s = cleanSettings({ cues: { match_end: { seconds: 3 }, auton_start: { seconds: 2 } } });
  const got = listen({ ...builtInFormat("auton_skills"), countdownSec: 3 }, s, ({ clock, run }) => { clock.start(); run(70000); });
  assert.deepEqual(got.filter((x) => /auton_start|match_end/.test(x)), ["auton_start@1.0", "match_end@60.0"]);
});

test("no warnings in a 15 second autonomous before driver control", () => {
  const clock = new MatchClock({ now: () => 0, wall: () => 0, format: builtInFormat("v5rc") }); clock.start();
  assert.deepEqual(planCues(clock.snapshot(), defaults).map((p) => p.cue), ["auton_start", "auton_end"]);
});

test("a refresh makes no abort sound, and only one window speaks", () => {
  assert.deepEqual(planCues({ phase: "ABORTED", reason: "reload", from: "IDLE" }, defaults), []);
  const m = (role, output) => new MatchSounds({ role, storage: { getItem: () => JSON.stringify({ output }) }, files: {} }).speaks;
  assert.deepEqual([m("operator", "operator"), m("audience", "operator"), m("operator", "audience"), m("audience", "audience")], [true, false, false, true]);
});

test("sound that turns on with the start key still plays the start, but a late window doesn't", () => {
  const time = { now: 0 }; const played = [];
  const make = () => { const s = new MatchSounds({ storage: { getItem: () => null, setItem() {} }, files: {}, now: () => time.now }); s.ctx = { get currentTime() { return time.now / 1000; }, state: "suspended" }; s._start = (cue, when) => { played.push(cue); s.scheduled.push({ cue, when, end: when + 1, node: { stop() {} } }); }; return s; };
  const clock = new MatchClock({ now: () => time.now, wall: () => time.now, format: builtInFormat("driver_skills") });
  const s = make(); s.update(clock.snapshot()); clock.start(); s.update(clock.snapshot()); assert.deepEqual(played, []);
  time.now = 60; s.ctx.state = "running"; s._replan(); assert.deepEqual(played, ["driver_start", "endgame", "match_end"]);
  played.length = 0; time.now = 5000; const late = make(); late.ctx.state = "running"; late.update(clock.snapshot()); assert.deepEqual(played, ["endgame", "match_end"]);
});

test("built-in sounds exist for every cue and don't clip or click", () => {
  for (const c of CUES) {
    const s = BUILT_IN[c.id]();
    let peak = 0, sum = 0; for (const v of s) { peak = Math.max(peak, Math.abs(v)); sum += v * v; }
    assert.ok(peak > 0.7 && peak <= 0.95, `${c.id} peak ${peak}`); assert.ok(Math.sqrt(sum / s.length) > 0.03, `${c.id} is audible`);
    assert.ok(Math.abs(s[0]) < 0.01 && Math.abs(s[s.length - 1]) < 0.01, `${c.id} ends`); assert.ok(s.length / RATE <= 2.2, c.id);
  }
});

test("settings from a file are checked", () => {
  const s = cleanSettings({ master: 9, muted: "yes", output: "x", cues: { warning: { seconds: "45", on: 1, volume: -1 }, endgame: null, hack: { on: true }, countdown: { seconds: 9 } } });
  assert.deepEqual([s.master, s.muted, s.output, s.cues.warning.seconds, s.cues.warning.on, s.cues.warning.volume, s.cues.endgame.seconds, s.cues.hack, s.cues.countdown.seconds], [1, false, "operator", 45, false, 0, 10, undefined, 0]);
  assert.deepEqual(cleanSettings("x"), defaults);
});

test("file names are matched to sounds", () => {
  const want = { "Match Start.wav": "auton_start", "auton_end.mp3": "auton_end", "driver-start.wav": "driver_start", "Match_Pause.wav": "pause", "abort.wav": "abort", "Endgame 10s.wav": "endgame", "30 second warning.wav": "warning", "match end.wav": "match_end", "noise.wav": "" };
  for (const [name, cue] of Object.entries(want)) assert.equal(guessCue(name), cue, name);
});
