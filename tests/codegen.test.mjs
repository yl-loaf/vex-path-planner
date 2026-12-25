// C++ export (codegen.js) for each library, and reading that C++ back in with the importer
// (cpp-parser.js), which should give back the routine that was exported.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const context = { console };
context.window = context;
for (const file of ["codegen.js", "cpp-parser.js"]) vm.runInNewContext(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), context);
const { AutonCodegen: gen, CppTranslator: parser } = context;

const LIBS = ["lemlib", "ez_template", "rw_template", "jar_template"];
const START = { x: -60, y: 40, theta: 90 };
const ROUTINE = [
  { type: "moveToPoint", x: -24, y: 40, timeout: 1500, maxSpeed: 100 },
  { type: "turnToHeading", theta: 180, timeout: 1000 },
  { type: "moveToPose", x: -24, y: 0, theta: 180, timeout: 2000, lead: 0.4 },
  { type: "moveToPoint", x: -36, y: 12, forwards: false, timeout: 1200 },
  { type: "turnToPoint", x: 0, y: 0, timeout: 900 },
  { type: "wait", waitType: "time", delayMs: 300 },
];
const emit = (acts, lib, opts = {}) => gen.emitRoutineBody(START, acts, { lib, ...opts });

test("LemLib export matches LemLib's API", () => {
  assert.equal(emit(ROUTINE, "lemlib"), [
    "  chassis.setPose(-60, 40, 90);",
    "  chassis.moveToPoint(-24, 40, 1500, {.maxSpeed = 100});",
    "  chassis.turnToHeading(180, 1000);",
    "  chassis.moveToPose(-24, 0, 180, 2000, {.lead = 0.4});",
    "  chassis.moveToPoint(-36, 12, 1200, {.forwards = false});",
    // The next line isn't a motion, so this one has to block
    "  chassis.turnToPoint(0, 0, 900, {}, false);",
    "  pros::delay(300);",
    "",
  ].join("\n"));
});

test("LemLib parameters follow the order they are declared in, as designated initializers require", () => {
  const out = emit([{ type: "moveToPose", x: 1, y: 2, theta: 3, timeout: 1000, forwards: false, driftScaler: 2, lead: 0.3, maxSpeed: 90, minSpeed: 20, earlyExitRange: 4 }], "lemlib");
  assert.match(out, /\{\.forwards = false, \.horizontalDrift = 4, \.lead = 0\.3, \.maxSpeed = 90, \.minSpeed = 20, \.earlyExitRange = 4\}/);
});

test("an async LemLib motion followed by mechanism code runs in the background", () => {
  const out = emit([{ type: "moveToPoint", x: 0, y: 0, timeout: 1000, async: true }, { type: "custom", customCode: "intake.move(127);" }], "lemlib");
  assert.match(out, /chassis\.moveToPoint\(0, 0, 1000, \{\}, true\);\n  intake\.move\(127\);/);
});

test("EZ-Template waits after every motion, since each one replaces the last", () => {
  const out = emit(ROUTINE, "ez_template");
  const motions = (out.match(/chassis\.pid_(?:odom|turn|swing)_set/g) || []).length;
  assert.equal(motions, 5);
  assert.equal((out.match(/chassis\.pid_wait\(\);/g) || []).length, motions);
  assert.match(out, /chassis\.odom_xyt_set\(-60_in, 40_in, 90_deg\);/);
  assert.match(out, /pid_odom_set\(\{\{-36_in, 12_in\}, ez::rev, 110\}\)/);
});

test("JAR-Template runs a background motion in a thread and joins it", () => {
  const out = emit([{ type: "moveToPoint", x: -24, y: 40, timeout: 1500, async: true }, { type: "custom", customCode: "intake.move(127);" }, { type: "wait", waitType: "done" }], "jar_template");
  assert.match(out, /vex::thread motion1\(\[\]\{ chassis\.drive_to_point\(-24, 40[^;]*; \}\);/);
  assert.match(out, /intake\.spin\(fwd, 12, volt\);/);
  assert.match(out, /motion1\.join\(\);/);
});

test("RW-Template uses runAsync for a background motion", () => {
  const out = emit([{ type: "moveToPoint", x: -24, y: 40, timeout: 1500, async: true }, { type: "custom", customCode: "intake.move(127);" }], "rw_template");
  assert.match(out, /runAsync\(\[\]\{ moveToPoint\(-24, 40, 1, 1500\); \}\);/);
});

test("loops that never wait get a short delay so they don't starve the Brain", () => {
  const out = emit([{ type: "loop", loopMode: "until", condition: "limit.get_value()", children: [{ type: "custom", customCode: "intake.move(127);" }] }], "lemlib");
  assert.match(out, /while \(!\(limit\.get_value\(\)\)\) \{\n    intake\.move\(127\);\n    pros::delay\(10\);\n  \}/);
});

test("routine names become unique, valid C++ identifiers", () => {
  const names = gen.routineNames([{ name: "Red Left" }, { name: "Red Left" }, { name: "2 ring" }, { name: "auto" }, { name: "" }]);
  assert.deepEqual([...names], ["Red_Left", "Red_Left_2", "r_2_ring", "auto_auton", "auton_5"]);
});

test("mechanism code converts between PROS and VEXcode", () => {
  assert.equal(gen.convertMechanismCode("intake.move(127); pros::delay(200); clamp.set_value(true);", "rw_template"),
    "intake.spin(fwd, 12, volt); wait(200, msec); clamp.set(true);");
  assert.equal(gen.convertMechanismCode("intake.spin(fwd, 12, volt); wait(200, msec); intake.stop();", "lemlib"),
    "intake.move(127); pros::delay(200); intake.move(0);");
});

for (const lib of LIBS) {
  test(`${lib}: importing the exported C++ gives back the same routine`, () => {
    const code = `void auton() {\n${emit(ROUTINE, lib)}}\n`;
    const result = parser.parseCppAuton(code, { library: lib });
    assert.ok(result.success);
    assert.deepEqual({ ...result.startPose }, START);
    assert.deepEqual([...result.actions.map((a) => a.type)], ROUTINE.map((a) => a.type));
    ROUTINE.forEach((want, i) => {
      const got = result.actions[i];
      for (const key of ["x", "y", "theta", "delayMs"]) {
        if (want[key] != null) assert.equal(got[key], want[key], `step ${i + 1} ${want.type} ${key}`);
      }
      assert.equal(got.forwards !== false, want.forwards !== false, `step ${i + 1} direction`);
    });
    // Speed limits survive (as volts in the VEXcode libraries, so allow rounding)
    assert.ok(Math.abs(result.actions[0].maxSpeed - 100) <= 1);
  });
}

test("the importer detects each library from its own code", () => {
  for (const lib of LIBS) assert.equal(parser.detectLibraryFromCode(`void auton() {\n${emit(ROUTINE, lib)}}\n`), lib);
});
