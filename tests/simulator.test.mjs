// The planner's motion simulator (simulator.js): where each LemLib motion ends up, how long it takes,
// and that it respects the robot's speed limit and the action's timeout.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const context = { console };
context.window = context;
for (const file of ["simulator.js", "cpp-parser.js"]) vm.runInNewContext(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), context);

const bot = { trackWidth: 12, wheelDiam: 3.25, driveRpm: 450, robotW: 14, robotL: 14 };
const sim = context.Simulator.create({ getBot: () => bot });
const START = { x: -60, y: 40, theta: 90 };
const run = (action, from = START) => sim.simulateAction(action, from, bot);
const angleOff = (a, b) => Math.abs(context.Simulator.angleError(a, b));

test("moveToPoint drives to the point well inside its timeout, under the drivetrain's top speed", () => {
  const r = run({ type: "moveToPoint", x: -24, y: 40, timeout: 2000 });
  assert.ok(Math.hypot(r.endPose.x + 24, r.endPose.y - 40) < 1, JSON.stringify(r.endPose));
  assert.ok(r.duration < 2);
  const vMax = sim.getMaxLinearSpeed(bot);
  assert.ok(r.path.every((p) => Math.abs(p.vLin) <= vMax + 1e-9));
});

test("the path's timestamps only move forward and the last one is the duration", () => {
  const r = run({ type: "moveToPoint", x: -24, y: 40, timeout: 2000 });
  for (let i = 1; i < r.path.length; i++) assert.ok(r.path[i].t > r.path[i - 1].t);
  assert.ok(Math.abs(r.path.at(-1).t - r.duration) < 0.02);
});

test("a timeout stops the motion where the robot is", () => {
  const r = run({ type: "moveToPoint", x: -24, y: 40, timeout: 300 });
  assert.ok(r.duration <= 0.31);
  assert.ok(r.endPose.x < -50, "should still be near the start after 0.3 s");
});

test("turnToHeading turns in place to the heading", () => {
  const r = run({ type: "turnToHeading", theta: 180, timeout: 1500 });
  assert.ok(angleOff(r.endPose.theta, 180) < 1);
  assert.equal(r.endPose.x, START.x);
  assert.equal(r.endPose.y, START.y);
});

test("turnToPoint faces the point", () => {
  const r = run({ type: "turnToPoint", x: 0, y: 0, timeout: 1500 });
  assert.ok(angleOff(r.endPose.theta, context.Simulator.angleToPoint(START.x, START.y, 0, 0)) < 1.5);
});

test("moveToPose ends at the pose and stops, even when the heading changes on the way", () => {
  // This used to drive straight past the target and off the field until the timeout ran out.
  for (const timeout of [3000, 6000]) {
    const r = run({ type: "moveToPose", x: -24, y: 0, theta: 180, timeout });
    assert.ok(Math.hypot(r.endPose.x + 24, r.endPose.y) < 3, JSON.stringify(r.endPose));
    assert.ok(angleOff(r.endPose.theta, 180) < 2);
    assert.ok(r.path.every((p) => Math.abs(p.x) <= 72 && Math.abs(p.y) <= 72), "left the field");
  }
  const straight = run({ type: "moveToPose", x: -24, y: 40, theta: 90, timeout: 3000 });
  assert.ok(Math.hypot(straight.endPose.x + 24, straight.endPose.y - 40) < 0.5);
});

test("swingToHeading pivots on the locked side's wheels", () => {
  const r = run({ type: "swingToHeading", theta: 0, timeout: 1800, lockedSide: "LEFT" });
  assert.ok(angleOff(r.endPose.theta, 0) < 1.5);
  // The left wheels sit half a track width to the robot's left
  const leftWheel = (p) => {
    const rad = (p.theta * Math.PI) / 180;
    return { x: p.x - (bot.trackWidth / 2) * Math.cos(rad), y: p.y + (bot.trackWidth / 2) * Math.sin(rad) };
  };
  const a = leftWheel(START), b = leftWheel(r.endPose);
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 0.5, `left wheels moved from ${JSON.stringify(a)} to ${JSON.stringify(b)}`);
});

test("a timed wait takes its delay and does not move the robot", () => {
  const r = run({ type: "wait", waitType: "time", delayMs: 400 });
  assert.ok(Math.abs(r.duration - 0.4) < 1e-9);
  assert.deepEqual({ ...r.endPose }, START);
});

test("custom code that calls a chassis motion is simulated as that motion", () => {
  const direct = run({ type: "moveToPoint", x: -24, y: 40, timeout: 2000 });
  const custom = run({ type: "custom", customCode: "chassis.moveToPoint(-24, 40, 2000);" });
  assert.ok(Math.hypot(direct.endPose.x - custom.endPose.x, direct.endPose.y - custom.endPose.y) < 1e-6);
});

test("a heavier robot accelerates more slowly", () => {
  const light = sim.getRobotPhysicsProps({ ...bot, robotWeightLbs: 12 });
  const heavy = sim.getRobotPhysicsProps({ ...bot, robotWeightLbs: 20 });
  assert.ok(heavy.maxLinearAccelInSec2 <= light.maxLinearAccelInSec2);
});
