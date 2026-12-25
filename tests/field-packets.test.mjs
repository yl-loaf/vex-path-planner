// Compares our packets with the output of the reference crate, vex-cdc 0.1.1.
// tests/reference holds the small program that made packets.json.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "../v5-brain-serial.js";

const { VEX_USB, V5ReplyReader, competitionPacket, systemVersionPacket, parseSystemVersion, parseControllerStatus, usbKind, explainSerialError } = globalThis.V5FieldLink;
const ref = JSON.parse(readFileSync(new URL("./reference/packets.json", import.meta.url)));
const hex = (b) => Buffer.from(b).toString("hex");
const bytes = (h) => Uint8Array.from(Buffer.from(h, "hex"));

test("every mode packet matches vex-cdc byte for byte", () => {
  assert.equal(ref.competitionControl.length, 48);
  for (const c of ref.competitionControl) assert.equal(hex(competitionPacket(c.mode, c.seconds)), c.bytes, `${c.mode} ${c.seconds}`);
});

test("the version question matches vex-cdc", () => assert.equal(hex(systemVersionPacket()), ref.systemVersion));

test("odd match times are made safe and odd modes are refused", () => {
  assert.equal(hex(competitionPacket("driver", 60.9)), hex(competitionPacket("driver", 60)));
  for (const t of [-5, NaN, undefined, "x"]) assert.equal(hex(competitionPacket("disabled", t)), hex(competitionPacket("disabled", 0)));
  for (const m of ["", "Driver", "toString", null, 8]) assert.throws(() => competitionPacket(m, 0));
});

test("replies are read and their checksum is checked", () => {
  const read = (h) => new V5ReplyReader().push(bytes(h));
  const [ok] = read(ref.replies.ack);
  assert.deepEqual([ok.ok, ok.cmd, ok.ecmd, ok.ack, ok.data.length], [true, 0x58, 0xc1, 0x76, 0]);
  assert.equal(read(ref.replies.nack)[0].ack, 0xff);
  assert.equal(read(ref.replies.badChecksum)[0].ok, false);
});

test("replies survive being split, joined and mixed with noise", () => {
  const ack = [...bytes(ref.replies.ack)], ver = [...bytes(ref.controllerVersion.bytes)];
  const stream = [1, 2, 0xaa, ...ack, 0x55, ...ver, 0xaa, 0xaa, ...ack, 9];
  for (let size = 1; size <= stream.length; size++) {
    const r = new V5ReplyReader(); const got = [];
    for (let i = 0; i < stream.length; i += size) got.push(...r.push(stream.slice(i, i + size)));
    assert.deepEqual(got.map((p) => [p.ok, p.cmd]), [[true, 0x58], [true, 0xa4], [true, 0x58]], `pieces of ${size}`);
  }
});

test("a damaged length can't block later replies for ever", () => {
  const r = new V5ReplyReader();
  assert.equal(r.push([0xaa, 0x55, 0x58, 0x8f, 0xff, 1]).length, 0);
  assert.equal(r.push(bytes(ref.replies.ack)).length, 0);
  assert.equal(r.skip().filter((p) => p.ok).length, 1);
});

test("the product and robot link come from the version reply", () => {
  const [p] = new V5ReplyReader().push(bytes(ref.controllerVersion.bytes));
  assert.deepEqual(parseSystemVersion(p.data), { version: "1.1.5", product: 0x11, isController: true, robotLink: "radio" });
  assert.equal(parseSystemVersion([1, 2]), null);
});

test("batteries are only shown when the numbers make sense", () => {
  const d = new Array(30).fill(0); d[7] = 91; d[8] = 200;
  assert.deepEqual(parseControllerStatus(d), { robotBattery: 91, controllerBattery: null });
  assert.equal(parseControllerStatus([1]), null);
});

test("controllers and Brains are told apart by USB ID", () => {
  assert.deepEqual([VEX_USB.vendor, VEX_USB.controller, VEX_USB.brain], [0x2888, 0x0503, 0x0501]);
  const kind = (v, p) => usbKind({ usbVendorId: v, usbProductId: p });
  assert.deepEqual([kind(0x2888, 0x503), kind(0x2888, 0x501), kind(0x2888, 0x600), kind(0x2888, 9), kind(0x0403, 0x503), usbKind()], ["controller", "brain", "brain", "unknown", "other", "other"]);
});

test("browser errors are explained", () => {
  const e = (name) => ({ name, message: "m" });
  assert.match(explainSerialError(e("NotFoundError"), "choose"), /only charge/);
  assert.match(explainSerialError(e("SecurityError"), "choose"), /blocked/);
  assert.match(explainSerialError(e("NetworkError"), "open"), /VEXcode, PROS/);
  assert.match(explainSerialError(e("InvalidStateError"), "open"), /already open/);
});
