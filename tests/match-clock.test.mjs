// The match clock, run with a fake clock so every test is exact and instant.
import test from "node:test";
import assert from "node:assert/strict";
import "../tm-match.js";

const { MatchClock, FormatStore, ClockFollower, builtInFormat, cleanFormat, cleanSnapshot, formatClock, modeForPhase } = globalThis.TmMatch;

function rig(format = {}) {
  const time = { now: 5000, wall: 1e12 };
  const clock = new MatchClock({ now: () => time.now, wall: () => time.wall, format: { ...builtInFormat("v5rc"), ...format } });
  const log = [];
  clock.onChange((e) => log.push(`${e.from}>${e.to}:${e.mode}`));
  // Moves time on in steps, like a page that is ticking normally
  const run = (ms, step = 25) => { for (let left = ms; left > 0; left -= step) { const d = Math.min(step, left); time.now += d; time.wall += d; clock.tick(); } };
  const jump = (ms, wallMs = ms) => { time.now += ms; time.wall += wallMs; clock.tick(); };
  return { time, clock, log, run, jump };
}

test("a full match sends the right mode at every step", () => {
  const { clock, log, run } = rig();
  assert.equal(clock.phase, "IDLE");
  assert.equal(clock.mode, "disabled");
  assert.ok(clock.start());
  run(14975);
  assert.equal(clock.phase, "AUTON");
  run(25);
  assert.equal(clock.phase, "AUTON_ENDED");
  assert.equal(clock.mode, "disabled");
  run(60000);
  assert.equal(clock.phase, "AUTON_ENDED", "waits for the operator");
  assert.equal(formatClock(clock.remainingMs()), "1:45");
  assert.ok(clock.startDriver());
  run(105000);
  assert.equal(clock.phase, "ENDED");
  assert.deepEqual(log, ["IDLE>AUTON:autonomous", "AUTON>AUTON_ENDED:disabled", "AUTON_ENDED>DRIVER:driver", "DRIVER>ENDED:disabled"]);
});

test("only autonomous and driver control enable a robot", () => {
  for (const p of ["IDLE", "COUNTDOWN", "AUTON_ENDED", "PAUSED", "ENDED", "ABORTED", "nonsense"]) assert.equal(modeForPhase(p), "disabled");
  assert.equal(modeForPhase("AUTON"), "autonomous");
  assert.equal(modeForPhase("DRIVER"), "driver");
});

test("built-in formats have the official lengths", () => {
  const len = (id) => { const f = builtInFormat(id); return [f.autonSec, f.driverSec]; };
  assert.deepEqual(len("v5rc"), [15, 105]);
  assert.deepEqual(len("vexu"), [30, 90]);
  assert.deepEqual(len("driver_skills"), [0, 60]);
  assert.deepEqual(len("auton_skills"), [60, 0]);
});

test("skills runs have one period", () => {
  const d = rig(builtInFormat("driver_skills"));
  d.clock.start(); assert.equal(d.clock.phase, "DRIVER"); d.run(60000); assert.equal(d.clock.phase, "ENDED");
  const a = rig(builtInFormat("auton_skills"));
  a.clock.start(); assert.equal(a.clock.phase, "AUTON"); assert.ok(a.clock.snapshot().lastPeriod); a.run(60000); assert.equal(a.clock.phase, "ENDED");
});

test("starting twice does nothing the second time", () => {
  const { clock, log, run } = rig();
  assert.ok(clock.start());
  assert.equal(clock.start(), false);
  run(5000);
  assert.equal(clock.start(), false);
  assert.equal(clock.startDriver(), false);
  assert.equal(formatClock(clock.remainingMs()), "0:10");
  assert.equal(log.length, 1);
});

test("robots stay disabled during the countdown", () => {
  const { clock, log, run } = rig({ countdownSec: 3 });
  clock.start();
  assert.equal(clock.phase, "COUNTDOWN");
  assert.equal(clock.mode, "disabled");
  run(2975);
  assert.equal(clock.mode, "disabled");
  run(25);
  assert.equal(clock.phase, "AUTON");
  run(15000);
  clock.startDriver();
  assert.equal(clock.phase, "DRIVER", "no countdown before driver control unless it is turned on");
  assert.equal(log[0], "IDLE>COUNTDOWN:disabled");
  const b = rig({ countdownSec: 3, countdownBeforeDriver: true });
  b.clock.start(); b.run(18000); b.clock.startDriver();
  assert.equal(b.clock.phase, "COUNTDOWN"); b.run(3000); assert.equal(b.clock.phase, "DRIVER");
});

test("driver control can start by itself after a delay", () => {
  const { clock, run } = rig({ autoStartDriver: true, autoStartDelaySec: 5 });
  clock.start(); run(15000);
  assert.equal(clock.phase, "AUTON_ENDED");
  run(4975); assert.equal(clock.phase, "AUTON_ENDED"); assert.equal(clock.autoStartMs(), 25);
  run(25); assert.equal(clock.phase, "DRIVER");
  // The operator can still go early
  const b = rig({ autoStartDriver: true, autoStartDelaySec: 30 });
  b.clock.start(); b.run(16000); assert.ok(b.clock.startDriver()); assert.equal(b.clock.remainingMs(), 105000);
});

test("pause keeps the time and resume carries on", () => {
  const { clock, run } = rig();
  clock.start(); run(4000);
  assert.ok(clock.pause());
  assert.equal(clock.phase, "PAUSED"); assert.equal(clock.mode, "disabled");
  run(90000);
  assert.equal(clock.remainingMs(), 11000);
  assert.equal(clock.pause(), false);
  assert.ok(clock.resume()); assert.equal(clock.phase, "AUTON");
  run(10975); assert.equal(clock.phase, "AUTON"); run(25); assert.equal(clock.phase, "AUTON_ENDED");
});

test("pausing a countdown starts it again from the top", () => {
  const { clock, run } = rig({ countdownSec: 3 });
  clock.start(); run(2000); clock.pause(); clock.resume();
  assert.equal(clock.phase, "COUNTDOWN"); assert.equal(clock.remainingMs(), 3000);
  run(3000); assert.equal(clock.phase, "AUTON");
});

test("abort works in every active phase and nothing restarts until reset", () => {
  const reach = {
    COUNTDOWN: (r) => r.clock.start(),
    AUTON: (r) => { r.clock.start(); r.run(3000); },
    AUTON_ENDED: (r) => { r.clock.start(); r.run(18000); },
    DRIVER: (r) => { r.clock.start(); r.run(18000); r.clock.startDriver(); },
    PAUSED: (r) => { r.clock.start(); r.run(4000); r.clock.pause(); }
  };
  for (const [phase, go] of Object.entries(reach)) {
    const r = rig({ countdownSec: 3 }); go(r);
    assert.equal(r.clock.phase, phase);
    assert.ok(r.clock.abort("operator"), phase);
    assert.equal(r.clock.phase, "ABORTED"); assert.equal(r.clock.mode, "disabled");
    r.run(200000);
    assert.equal(r.clock.phase, "ABORTED");
    assert.equal(r.clock.start(), false); assert.equal(r.clock.resume(), false); assert.equal(r.clock.startDriver(), false);
    assert.ok(r.clock.reset()); assert.equal(r.clock.phase, "IDLE");
  }
});

test("abort needs a match, but an emergency stop works at any time", () => {
  const { clock } = rig();
  assert.equal(clock.abort(), false);
  assert.ok(clock.abort("estop", true));
  assert.equal(clock.phase, "ABORTED");
});

test("aborting at the end of auton never starts driver control first", () => {
  const { clock, log, time } = rig({ autoStartDriver: true, autoStartDelaySec: 0 });
  clock.start();
  time.now += 15010; time.wall += 15010; // the deadline has passed, but no tick has run yet
  clock.abort("estop", true);
  assert.deepEqual(log, ["IDLE>AUTON:autonomous", "AUTON>ABORTED:disabled"]);
});

test("a slow background tab stays accurate", () => {
  // One tick a second, 400 ms off the beat
  const { clock, time, run } = rig({ autoStartDriver: true, autoStartDelaySec: 2 });
  clock.start();
  const start = time.now;
  run(400, 400);
  for (let i = 0; i < 400 && clock.phase !== "ENDED"; i++) run(1000, 1000);
  assert.equal(clock.phase, "ENDED");
  assert.ok(time.now - start - 122000 < 1000, "ends within one tick of 15 + 2 + 105 seconds");
});

test("late ticks don't add up", () => {
  const { clock, jump } = rig({ autoStartDriver: true, autoStartDelaySec: 5 });
  clock.start();
  jump(15600);                     // auton noticed 600 ms late
  assert.equal(clock.phase, "AUTON_ENDED"); assert.equal(clock.autoStartMs(), 4400);
  jump(4900);                      // driver start noticed 500 ms late
  assert.equal(clock.phase, "DRIVER"); assert.equal(clock.remainingMs(), 104500);
});

test("a computer that was frozen never enables robots late", () => {
  const a = rig({ autoStartDriver: true, autoStartDelaySec: 5 });
  a.clock.start(); a.run(14000); a.jump(60000);
  assert.equal(a.clock.phase, "AUTON_ENDED"); assert.equal(a.clock.reason, "late"); assert.equal(a.clock.mode, "disabled");
  a.run(60000); assert.equal(a.clock.phase, "AUTON_ENDED", "waits for the operator now");
  const b = rig({ countdownSec: 3 });
  b.clock.start(); b.jump(20000);
  assert.equal(b.clock.phase, "IDLE"); assert.ok(!b.log.some((l) => /autonomous|driver/.test(l)));
});

test("sleep that also stopped the match clock pauses the match", () => {
  const { clock, run, jump } = rig();
  clock.start(); run(5000);
  jump(50, 30000);                 // 30 seconds went by, but the match clock only saw 50 ms
  assert.equal(clock.phase, "PAUSED"); assert.equal(clock.reason, "sleep");
});

test("a refresh never carries on by itself", () => {
  const { clock, run } = rig();
  clock.start(); run(18000); clock.startDriver(); run(33000);
  const saved = JSON.parse(JSON.stringify(clock.snapshot()));
  const b = rig();
  assert.ok(b.clock.interrupted(saved));
  assert.equal(b.clock.phase, "ABORTED"); assert.equal(b.clock.reason, "reload"); assert.equal(b.clock.mode, "disabled");
  b.run(10000); assert.equal(b.clock.phase, "ABORTED");
  assert.ok(b.clock.restore());
  assert.equal(b.clock.phase, "PAUSED"); assert.equal(b.clock.mode, "disabled"); assert.equal(b.clock.remainingMs(), 72000);
  assert.ok(b.clock.resume()); assert.equal(b.clock.phase, "DRIVER");
  // Finished and idle matches are simply idle
  for (const phase of ["IDLE", "ENDED", "ABORTED"]) assert.equal(rig().clock.interrupted({ phase }), false);
  // Stopped between periods: driver control can still be started
  const c = rig(); c.clock.interrupted({ phase: "AUTON_ENDED" }); c.clock.restore(); assert.equal(c.clock.phase, "AUTON_ENDED"); assert.equal(c.clock.running, false);
});

test("the format can't change during a match", () => {
  const { clock } = rig();
  clock.start();
  assert.equal(clock.setFormat(builtInFormat("vexu")), false);
  clock.abort(); assert.ok(clock.setFormat(builtInFormat("vexu"))); assert.equal(formatClock(clock.remainingMs()), "0:30");
});

test("another window shows the same clock", () => {
  const { clock, run, time } = rig();
  clock.start(); run(3000);
  const other = { now: 77 };
  const f = new ClockFollower(() => other.now);
  f.set(cleanSnapshot(JSON.parse(JSON.stringify(clock.snapshot()))));
  other.now += 2500; time.now += 2500;
  assert.equal(f.current().remainingMs, clock.remainingMs());
  f.set(cleanSnapshot(clock.snapshot()), 1000); assert.equal(f.current().remainingMs, 8500);
  assert.equal(cleanSnapshot({ phase: "HACK" }), null); assert.equal(cleanSnapshot(null), null);
});

test("clock text", () => {
  assert.equal(formatClock(105000), "1:45"); assert.equal(formatClock(104001), "1:45"); assert.equal(formatClock(104000), "1:44");
  assert.equal(formatClock(1), "0:01"); assert.equal(formatClock(0), "0:00"); assert.equal(formatClock(-5), "0:00");
  assert.equal(formatClock(9940, true), "0:10.0"); assert.equal(formatClock(61234, true), "1:01.3");
});

const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test("formats: save, rename, duplicate, reset, delete", () => {
  const storage = memory();
  const s = new FormatStore(storage);
  assert.equal(s.items.length, 5);
  s.update("v5rc", { driverSec: 90 });
  const copy = s.duplicate("v5rc");
  assert.equal(copy.name, "V5RC match copy"); assert.equal(copy.driverSec, 90);
  assert.equal(s.duplicate("v5rc").name, "V5RC match copy 2");
  s.rename(copy.id, "Lunch scrimmage"); s.select(copy.id);
  const again = new FormatStore(storage);
  assert.equal(again.active().name, "Lunch scrimmage"); assert.equal(again.get("v5rc").driverSec, 90);
  again.reset("v5rc"); assert.equal(again.get("v5rc").driverSec, 105);
  assert.equal(again.remove("v5rc"), false); assert.ok(again.remove(copy.id)); assert.equal(again.activeId, "v5rc");
});

test("formats: bad files are cleaned or refused", () => {
  for (const bad of [null, 5, "x", [], { autonSec: 0, driverSec: 0 }]) assert.equal(cleanFormat(bad), null);
  const f = cleanFormat({ name: "A\u0000<b>\n" + "x".repeat(80), autonSec: "1e9", driverSec: -4, countdownSec: 99, autoStartDriver: "yes", onDisconnect: "explode" });
  assert.equal(f.autonSec, 600); assert.equal(f.driverSec, 0); assert.equal(f.countdownSec, 10);
  assert.equal(f.autoStartDriver, false); assert.equal(f.onDisconnect, "pause"); assert.equal(f.name.length, 40); assert.ok(!/[\u0000\n]/.test(f.name));
  const storage = memory(); storage.setItem("vex_tm_formats_v1", '{"items":[null,{"id":"x"},{"id":"v5rc","autonSec":{},"driverSec":[3]},{"id":"v5rc","autonSec":1}],"activeId":"nope"}');
  const s = new FormatStore(storage);
  assert.equal(s.activeId, "v5rc"); assert.deepEqual([s.get("v5rc").autonSec, s.get("v5rc").driverSec], [15, 105]); assert.equal(s.items.filter((x) => x.id === "v5rc").length, 1);
  storage.setItem("vex_tm_formats_v1", "{broken"); assert.equal(new FormatStore(storage).items.length, 5);
});

test("changes are ordered by time, so the newest one wins on every computer", () => {
  const a = rig(), b = rig();
  a.clock.start();
  a.time.wall += 4000; a.clock.abort();
  b.time.wall += 9000;
  // b never left Ready, but clearing the field there still has to count as the latest word
  assert.equal(b.clock.reset(), false);
  b.clock.announce();
  assert.equal(b.clock.phase, "IDLE");
  assert.ok(b.clock.snapshot().seq > a.clock.snapshot().seq);
  // Two changes in the same millisecond, or a computer clock that is set back, never repeat a number
  const before = b.clock.snapshot().seq;
  b.time.wall -= 60000; b.clock.start();
  assert.ok(b.clock.snapshot().seq > before);
});
