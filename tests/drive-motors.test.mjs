// The drivetrain choices must follow V5RC rule R11 (55 W in 2026-27). VEX U and VEX AI have no such limit, so
// bigger drives stay, but say who they are for. The value counts 11 W motors: 5 is 55 W.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const options = (html, id) => {
  const select = html.match(new RegExp(`<select id="${id}"[^>]*>([\\s\\S]*?)</select>`))[1];
  return [...select.matchAll(/<option value="([\d.]+)"( selected)?>([^<]+)</g)].map((m) => ({
    value: Number(m[1]), selected: !!m[2], label: m[3],
  }));
};

for (const [file, id] of [["tools.html", "dynoMotors"], ["index.html", "botMotorCount"], ["index.html", "physMotorCount"]]) {
  test(`${file} #${id} marks drivetrains over 55 W as VEX U or AI only`, () => {
    const list = options(read(file), id);
    assert.deepEqual(list.map((o) => o.value), [4, 5, 6, 8]); // 6 and 8 stay, so saved robots still show theirs
    for (const o of list) {
      assert.match(o.label, new RegExp(`\\b${o.value * 11}W`));
      assert.equal(/VEX U or AI only/.test(o.label), o.value * 11 > 55, o.label);
    }
  });
}

test("the Tools page starts from a drivetrain that R11 allows", () => {
  assert.equal(options(read("tools.html"), "dynoMotors").find((o) => o.selected).value, 5);
});

test("each drive physics preset exists and says its watts", () => {
  const buttons = [...read("index.html").matchAll(/data-preset="(\w+)">(\d+)W ([^<]+)</g)];
  const app = read("app.js");
  assert.equal(buttons.length, 4);
  for (const [, name, watts, rest] of buttons) {
    const count = Number(app.match(new RegExp(`"${name}": \\{ motorCount: (\\d+),`))[1]);
    assert.equal(count * 11, Number(watts));
    assert.equal(/VEX U or AI only/.test(rest), count * 11 > 55);
  }
});
