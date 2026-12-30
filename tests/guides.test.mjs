// The guide pages: their calculator and diagrams (guides.js), and the numbers written on the pages.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const context = {};
context.globalThis = context;
vm.runInNewContext(read("guides.js"), context);
const { drivetrainSpeed, carrotPoint, boomerangPath, odometryStep, angleError } = context.Guides;
const near = (a, b, within, what) => assert.ok(Math.abs(a - b) <= within, `${what}: ${a}, expected ${b}`);

test("drivetrain speed matches the example worked out on the page", () => {
  const s = drivetrainSpeed({ motorRpm: 600, motorTeeth: 36, wheelTeeth: 60, wheelDiameter: 3.25 });
  near(s.wheelRpm, 360, 1e-9, "RPM");
  assert.equal(s.inches.toFixed(1), "61.3");
  assert.equal(s.feet.toFixed(1), "5.1");
  assert.equal(s.meters.toFixed(2), "1.56");
  assert.equal(s.fieldSeconds.toFixed(1), "2.4");
  const page = read("vex-drivetrain-speed-calculator.html");
  for (const text of ["61.3 in/s", "5.1 ft/s", "1.56 m/s", "360 RPM", "2.4 s"]) assert.ok(page.includes(`>${text}<`), text);
});

test("every row of the table of common drivetrains is right", () => {
  const body = read("vex-drivetrain-speed-calculator.html").match(/<tbody>([\s\S]*?)<\/tbody>/)[1];
  const rows = [...body.matchAll(/<tr>(.*?)<\/tr>/g)].map((m) => [...m[1].matchAll(/<td>(.*?)<\/td>/g)].map((c) => c[1]));
  assert.ok(rows.length >= 8);
  for (const [wheel, motor, gears, rpm, inches, feet] of rows) {
    const [motorTeeth, wheelTeeth] = gears === "Direct" ? [1, 1] : gears.match(/\d+/g).map(Number);
    const s = drivetrainSpeed({ motorRpm: { Blue: 600, Green: 200, Red: 100 }[motor], motorTeeth, wheelTeeth, wheelDiameter: parseFloat(wheel) });
    assert.deepEqual([rpm, inches, feet], [s.wheelRpm.toFixed(0), s.inches.toFixed(1), s.feet.toFixed(1)], `${wheel} ${gears}`);
  }
});

test("the carrot is where the boomerang page says", () => {
  const target = { x: 36, y: 36, heading: 90 };
  const far = carrotPoint({ x: 0, y: 0 }, target, 0.6);
  near(far.x, 5.5, 0.05, "x"); near(far.y, 36, 1e-9, "y");
  near(carrotPoint({ x: 16, y: 36 }, target, 0.6).x, 24, 1e-9, "x from 20 inches away");
  assert.equal(carrotPoint({ x: 30, y: 36 }, target, 0.6).x, 36); // settling: the target itself
  assert.equal(carrotPoint({ x: 0, y: 0 }, target, 0).x, 36);
});

test("the robot in the diagram arrives, facing the right way, wherever the sliders are", () => {
  for (let heading = 0; heading <= 150; heading += 5) {
    for (let lead = 0; lead <= 0.8; lead += 0.05) {
      const path = boomerangPath({ x: 0, y: 0, heading: 0 }, { x: 36, y: 36, heading }, lead);
      const end = path.at(-1);
      const what = `heading ${heading}, lead ${lead.toFixed(2)}`;
      near(Math.hypot(end.x - 36, end.y - 36), 0, 4, what);
      near(angleError(end.heading, heading), 0, 2, what);
      for (const p of [...path, ...path.map((q) => q.carrot)]) assert.ok(p.x > -14 && p.x < 62 && p.y > -12 && p.y < 78, `${what} leaves the drawing`);
    }
  }
});

test("more lead makes a longer way around", () => {
  const length = (lead) => boomerangPath({ x: 0, y: 0, heading: 0 }, { x: 36, y: 36, heading: 90 }, lead)
    .reduce((sum, p, i, path) => sum + (i ? Math.hypot(p.x - path[i - 1].x, p.y - path[i - 1].y) : 0), 0);
  assert.ok(length(0.3) < length(0.6) && length(0.6) < length(0.8));
});

test("odometry ends where the page's example says", () => {
  const up = odometryStep({ x: 0, y: 0, heading: 0 }, 24);
  const end = odometryStep({ ...up, heading: 90 }, 24);
  near(end.x, 24, 1e-9, "x"); near(end.y, 24, 1e-9, "y");
});
