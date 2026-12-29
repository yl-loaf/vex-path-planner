// The example routines must do what the homepage says: stay clear of every obstacle, finish in time,
// score what they claim, and stay on the red side during autonomous.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const context = { console, localStorage: { getItem: () => null, setItem() {} } };
context.window = context;
for (const file of ["override-points.js", "scoring-engine.js", "simulator.js", "field-collision.js", "example-routines.js", "codegen.js"]) vm.runInNewContext(read(file), context);

const bot = { trackWidth: 12, wheelDiam: 3.25, driveRpm: 600, robotW: 14, robotL: 14, motorCount: 6, robotWeightLbs: 15, wheelTraction: 0.85, batteryVolts: 12.8 };
const sim = context.Simulator.create({ getBot: () => bot });
const field = context.FieldCollision.create({
  getBot: () => bot,
  getConfig: () => ({ enabled: true, checkWalls: true, checkLoaders: true, checkGoals: true, checkLadder: true, disabledObstacleIds: {} }),
});
const EXPECTED = {
  goals: { name: "Two red goals", seconds: 15, points: 10 },
  toggle: { name: "Preload and toggle", seconds: 15, points: 15 },
  skills: { name: "Skills lap", seconds: 60, points: 28 },
};

test("the homepage has a button for each example", () => {
  const home = read("index.html");
  assert.deepEqual([...context.ExampleRoutines.keys], Object.keys(EXPECTED));
  for (const [key, { name }] of Object.entries(EXPECTED)) assert.ok(home.includes(`data-example="${key}">${name}</button>`), key);
});

for (const [key, expected] of Object.entries(EXPECTED)) {
  test(`${expected.name}: clear, under ${expected.seconds} s, ${expected.points} points`, () => {
    const { name, pose, actions } = context.ExampleRoutines.routine(key, "t");
    assert.equal(name, expected.name);
    let at = { ...pose }, seconds = 0;
    const poses = [at];
    for (const action of actions) {
      const run = sim.simulateAction(action, at, bot);
      seconds += run.duration;
      for (const p of run.path) {
        const hit = field.checkRobotCollisionAtPose(p.x, p.y, p.theta, 0);
        assert.equal(hit.hit, false, `${action.type} to ${action.x}, ${action.y} hits ${hit.obstacles?.map((o) => o.name)}`);
        if (expected.seconds === 15) assert.ok(field.getRobotCorners(p.x, p.y, p.theta).every((c) => c.x + c.y < 0), "crossed the Autonomous Line");
      }
      at = run.endPose;
      poses.push(at);
    }
    assert.ok(seconds < expected.seconds, `takes ${seconds.toFixed(1)} s`);
    context.ScoringEngine.setGameMode(expected.seconds === 60 ? "skills60" : "match15");
    assert.equal(context.ScoringEngine.evaluateFullRoutine(actions, poses, bot).totalScore, expected.points);
  });
}

test("each call gives a separate copy", () => {
  const a = context.ExampleRoutines.routine("goals", "a"), b = context.ExampleRoutines.routine("goals", "a");
  a.actions[0].x = 99;
  a.pose.x = 99;
  assert.notEqual(b.actions[0].x, 99);
  assert.notEqual(b.pose.x, 99);
});
