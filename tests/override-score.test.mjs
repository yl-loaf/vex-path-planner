// Override scoring against game manual 2.0 (3 September 2026): <SC3> to <SC8> for matches, <RSC3> and
// <RSC4> for skills. If VEX changes the points, edit override-points.js and the numbers here together.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function load() {
  const context = { localStorage: { getItem: () => null, setItem() {} } };
  context.window = context;
  for (const file of ["override-points.js", "scoring-engine.js"]) vm.runInNewContext(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), context);
  context.ScoringEngine.init();
  return { game: context.OverrideGame, engine: context.ScoringEngine };
}
const block = (label) => ({ type: "custom", label });
// Each step is a comment and where the robot is when it runs
const play = (engine, steps) => engine.evaluateFullRoutine(steps.map(([label]) => block(label)), [{ x: -60, y: 40, theta: 90 }, ...steps.map(([, pose]) => pose)], { robotW: 14, robotL: 14 });
const at = (x, y, theta = 0) => ({ x, y, theta });

test("the manual's scoring table", () => {
  const { game } = load();
  assert.deepEqual({ ...game.POINTS }, { pin: 5, yellowPin: 10, midfield: 8, autonBonus: 12, autonTie: 6 });
  assert.equal(game.allianceScore({}), 0);
  assert.equal(game.allianceScore({ pins: 4, yellow: 2, robots: 1, auton: "won" }), 60);
  assert.equal(game.allianceScore({ auton: "tie" }), 6);
});

test("the manual's worked example: three red halves, one blue, three yellow", () => {
  const { game } = load();
  const score = (toggle) => [
    game.allianceScore({ pins: 3, yellow: toggle === "red" ? 3 : 0 }),
    game.allianceScore({ pins: 1, yellow: toggle === "blue" ? 3 : 0 }),
  ];
  assert.deepEqual(score("yellow"), [15, 5]);
  assert.deepEqual(score("blue"), [15, 35]);
  assert.deepEqual(score("red"), [45, 5]);
});

test("a match starts with 37 pins on the field, five of them in the neutral goals", () => {
  const { engine } = load();
  const pins = engine.getPins();
  const count = (color) => pins.filter((p) => p.color === color).length;
  assert.equal(pins.length, 32);
  // 8 red/yellow and 2 red/blue pins count as red, the same for blue, and 12 are all yellow
  assert.deepEqual([count("red"), count("blue"), count("yellow")], [10, 10, 12]);
  assert.equal(engine.getGoals().filter((g) => g.yellowCount === 1).length, 5);
  assert.equal(engine.calculateScore().redScore, 0, "pins nobody owns score nothing");
  engine.setGameMode("skills60");
  engine.resetFieldElements();
  assert.ok(engine.getGoals().every((g) => g.totalCount === 0), "every goal is empty in skills");
});

test("a toggle scores nothing itself, but gives its alliance the yellow pins in that quadrant", () => {
  const { engine } = load();
  assert.equal(play(engine, [["turn toggle CW", at(-62, 0)]]).redScore, 10, "the yellow pin in the west neutral goal");
  const blue = play(engine, [["turn toggle CCW", at(-62, 0)]]);
  assert.deepEqual([blue.redScore, blue.blueScore], [0, 10]);
  engine.setGameMode("skills60");
  assert.equal(play(engine, [["turn toggle CW", at(-62, 0)]]).totalScore, 0, "no pins to own");
});

test("the first pin placed is the preload, in the alliance's color", () => {
  const { engine } = load();
  const red = play(engine, [["pin deposited", at(-52, -10)]]);
  assert.deepEqual([red.redScore, red.blueScore, red.totalPinsStacked], [5, 0, 1]);
  engine.setAllianceColor("blue");
  assert.equal(play(engine, [["pin deposited", at(52, 10)]]).totalScore, 5);
});

test("only one pin is held at a time", () => {
  const { engine } = load();
  const res = play(engine, [["pin collected", at(-35, 0)], ["pin collected", at(-10, -20)], ["pin deposited", at(-52, -10)]]);
  assert.equal(res.totalPinsStacked, 1);
  assert.equal(res.carriedPin, null);
});

test("in skills a color only counts in its own quadrants, and the Midfield counts at the end", () => {
  const { engine } = load();
  engine.setGameMode("skills60");
  assert.equal(play(engine, [["pin deposited", at(-52, -10)]]).totalScore, 5, "red pin, red quadrant");
  assert.equal(play(engine, [["pin deposited", at(52, 10)]]).totalScore, 0, "red pin, blue quadrant");
  assert.equal(play(engine, [["pin collected", at(35, -30)], ["pin deposited", at(35, -30)]]).totalScore, 5, "blue pin, blue quadrant");
  assert.equal(play(engine, [["", at(13, 13)]]).totalScore, 8, "partly inside the Midfield");
  assert.equal(play(engine, [["", at(30, 30)]]).totalScore, 0, "outside it");
  // A toggle has to match its quadrant's color
  const yellowWest = ["pin collected", at(-30, -30)];
  assert.equal(play(engine, [yellowWest, ["pin deposited", at(-52, -10)], ["turn toggle CW", at(-62, 0)]]).totalScore, 10);
  assert.equal(play(engine, [yellowWest, ["pin deposited", at(-52, -10)], ["turn toggle CCW", at(-62, 0)]]).totalScore, 0);
});

test("the Midfield isn't counted in the 15 s autonomous period", () => {
  const { engine } = load();
  assert.equal(play(engine, [["", at(13, 13)]]).totalScore, 0);
});

test("a comment on a block without its own position uses where the robot is", () => {
  const { engine } = load();
  const actions = [{ type: "moveToPoint", x: -52, y: -10 }, { type: "custom", x: 0, y: 0, label: "pin deposited" }];
  const res = engine.evaluateFullRoutine(actions, [at(-60, 40), at(-52, -10), at(-52, -10)], {});
  assert.equal(res.goals.find((g) => g.id === "goal_red_1").redCount, 1);
});
