// Field collision checks (field-collision.js) and the start positions the planner offers.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// The site loads these files as plain scripts that set a global, so the tests run them the same way.
const context = { console };
context.window = context;
vm.runInNewContext(readFileSync(new URL("../field-collision.js", import.meta.url), "utf8"), context);
const { create, START_PRESETS } = context.FieldCollision;

const config = () => ({
  enabled: true, checkWalls: true, checkLoaders: true, checkGoals: true, checkLadder: true,
  disabledObstacleIds: {}, clampedObstacleIds: {},
});
const fieldFor = (robotW, robotL) => create({ getBot: () => ({ robotW, robotL }), getConfig: config });

test("every start preset is clear of walls, loaders and goals, up to an 18 inch robot with a 1 inch buffer", () => {
  for (const size of [14, 15, 18]) {
    const field = fieldFor(size, size);
    for (const [name, p] of Object.entries(START_PRESETS)) {
      for (const buffer of [0, 0.5, 1]) {
        const res = field.checkRobotCollisionAtPose(p.x, p.y, p.theta, buffer);
        assert.equal(res.hit, false, `${name} with a ${size}" robot and ${buffer}" buffer hits ${res.obstacles.map((o) => o.name).join(", ")}`);
      }
    }
  }
});

test("red starts on the west wall and blue on the east, facing into the field", () => {
  for (const [name, p] of Object.entries(START_PRESETS)) {
    const red = name.startsWith("red");
    assert.equal(Math.sign(p.x), red ? -1 : 1, name);
    assert.equal(p.theta, red ? 90 : 270, name);
  }
  // Each driver's left is the other alliance's right, so the presets mirror through the field centre.
  assert.deepEqual({ x: -START_PRESETS.redL.x, y: -START_PRESETS.redL.y }, { x: START_PRESETS.blueL.x, y: START_PRESETS.blueL.y });
  assert.deepEqual({ x: -START_PRESETS.redR.x, y: -START_PRESETS.redR.y }, { x: START_PRESETS.blueR.x, y: START_PRESETS.blueR.y });
});

test("the old default start at (-60, -60) overlaps the red loader", () => {
  const res = fieldFor(14, 14).checkRobotCollisionAtPose(-60, -60, 0, 0);
  assert.ok(res.obstacles.some((o) => o.id === "loader_red_bl"));
});

test("goals, walls and loaders are each detected", () => {
  const field = fieldFor(14, 14);
  assert.ok(field.checkRobotCollisionAtPose(0, 0, 0).obstacles.some((o) => o.id === "goal_center"));
  assert.ok(field.checkRobotCollisionAtPose(-66, 0, 0).obstacles.some((o) => o.type === "wall"));
  assert.ok(field.checkRobotCollisionAtPose(66, -58, 0).obstacles.some((o) => o.id === "loader_blue_br"));
  assert.equal(field.checkRobotCollisionAtPose(-12, 12, 45).hit, false);
});

test("disabled checks and carried goals are ignored", () => {
  const cfg = config();
  const field = create({ getBot: () => ({ robotW: 14, robotL: 14 }), getConfig: () => cfg });
  cfg.clampedObstacleIds.goal_center = true;
  assert.equal(field.checkRobotCollisionAtPose(0, 0, 0).hit, false);
  cfg.enabled = false;
  assert.equal(field.checkRobotCollisionAtPose(-66, 0, 0).hit, false);
});

test("corners follow the heading: 0 degrees points +Y, 90 degrees points +X", () => {
  const field = fieldFor(10, 20);
  const [frontRight] = field.getRobotCorners(0, 0, 0);
  assert.deepEqual({ x: Math.round(frontRight.x), y: Math.round(frontRight.y) }, { x: 5, y: 10 });
  const [fr90] = field.getRobotCorners(0, 0, 90);
  assert.deepEqual({ x: Math.round(fr90.x), y: Math.round(fr90.y) }, { x: 10, y: -5 });
});
