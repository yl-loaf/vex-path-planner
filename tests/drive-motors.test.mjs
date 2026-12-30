// New robots start at 55 W, the V5RC drivetrain limit in 2026-27 (rule R11). Bigger drives stay for
// VEX U, showcases and saved robots, and say they are over it. The value counts 11 W motors: 5 is 55 W.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const app = read("app.js");
const home = read("index.html");
const select = (html, id) => html.match(new RegExp(`<select id="${id}"[^>]*>([\\s\\S]*?)</select>`))[1];
const options = (html, id) => [...select(html, id).matchAll(/<option value="([\d.]+)"( selected)?>([^<]+)</g)]
  .map((m) => ({ value: m[1], selected: !!m[2], label: m[3] }));

for (const [file, id] of [["tools.html", "dynoMotors"], ["index.html", "botMotorCount"], ["index.html", "physMotorCount"]]) {
  test(`${file} #${id} starts at 55 W and marks bigger drivetrains`, () => {
    const list = options(read(file), id);
    assert.deepEqual(list.map((o) => o.value), ["4", "5", "6", "8"]);
    assert.equal(list.find((o) => o.selected).value, "5");
    for (const o of list) {
      assert.match(o.label, new RegExp(`\\b${o.value * 11}W`));
      assert.equal(/over the V5RC limit/.test(o.label), o.value * 11 > 55, o.label);
    }
  });
}

test("each drive physics preset exists and says its watts", () => {
  const buttons = [...home.matchAll(/data-preset="(\w+)">(\d+)W ([^<]+)</g)];
  assert.equal(buttons.length, 4);
  for (const [, name, watts, rest] of buttons) {
    const count = Number(app.match(new RegExp(`"${name}": \\{ motorCount: (\\d+),`))[1]);
    assert.equal(count * 11, Number(watts));
    assert.equal(/over the V5RC limit/.test(rest), count * 11 > 55);
  }
});

test("a new robot has 55 W, and a saved one keeps its motors", () => {
  assert.equal(app.match(/let bot = \{[\s\S]*?motorCount: (\d+)/)[1], "5");
  const savedBot = vm.runInNewContext(`(${app.match(/function savedBot\(saved\) \{[\s\S]*?\n {2}\}/)[0]})`);
  const load = (saved) => ({ motorCount: 5, ...savedBot(saved) }).motorCount;
  for (const n of [4, 5, 6, 8]) assert.equal(load({ lateralKp: 8, motorCount: n }), n);
  assert.equal(load({ robotW: 14, lateralKp: 8 }), 6, "saved before the planner asked for motors");
  assert.equal(load({ wheelDiam: 3.25, driveRpm: 360 }), 5, "only wheels and speed, from the Tools page");
  assert.equal((app.match(/\.\.\.data\.bot/g) || []).length, 0, "every way of opening a robot goes through savedBot");
});

test("the Team page simulates with the planner's motors", () => {
  const fn = read("team.js").match(/function savedMotorCount\(\) \{[\s\S]*?\n {2}\}/)[0];
  const count = (stored) => vm.runInNewContext(`(${fn})()`, { localStorage: { getItem: () => stored } });
  assert.equal(count(null), 5);
  assert.equal(count("broken"), 5);
  assert.equal(count(JSON.stringify({ bot: { lateralKp: 8, motorCount: 8 } })), 8);
  assert.equal(count(JSON.stringify({ bot: { lateralKp: 8 } })), 6);
});

test("the robot tab's weight and grip settings are connected, and match Drive physics", () => {
  const shown = app.match(/function syncBotInputs\(\) \{[\s\S]*?\n {2}\}/)[0];
  for (const [key, id] of [["motorCount", "botMotorCount"], ["robotWeightLbs", "botRobotWeight"], ["wheelTraction", "botWheelTraction"], ["batteryVolts", "botBatteryVolts"]]) {
    assert.ok(home.includes(`id="${id}"`), id);
    assert.ok(app.includes(`${key}: "${id}"`), `${id} saves`);
    assert.ok(shown.includes(`el("${id}").value`), `${id} shows the saved value`);
  }
  const values = (id) => options(home, id).map((o) => o.value);
  for (const [tab, physics] of [["botMotorCount", "physMotorCount"], ["botWheelTraction", "physTractionSelect"], ["botBatteryVolts", "physBatterySelect"]]) {
    assert.deepEqual(values(tab), values(physics));
    for (const v of values(tab)) assert.equal(v, String(Number(v)), "a select only shows a saved number written the same way");
  }
});
