// Up to four simulated controllers, running the same port and packet code as real ones.
import test from "node:test";
import assert from "node:assert/strict";
import "../v5-brain-serial.js";
import "../tm-controllers.js";

const { FieldControllers, DebugLog } = globalThis.TmControllers;
const { V5ControllerLink, SimulatedControllerPort } = globalThis.V5FieldLink;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fast = { replyMs: 30, writeMs: 40, tries: 3, disableTries: 5, statusMs: 100000 };
const modes = (port) => port.received.filter((b) => b[4] === 0x58 && b[5] === 0xc1).map((b) => ({ 8: "driver", 10: "autonomous", 11: "disabled" })[b[7]]);

function field(options = {}) {
  const events = [];
  const state = { active: false };
  const f = new FieldControllers({
    serial: null, timing: fast, isActive: () => state.active,
    onDrop: (e) => events.push(`drop ${e.slot.id}`), onReturn: (e) => events.push(`return ${e.slot.id}`), onFailed: (e) => events.push(`failed ${e.device.name} ${e.mode}`),
    ...options
  });
  f.setEnabled(true);
  return { f, events, state };
}
const close = async (f) => { for (const d of [...f.devices]) await f.disconnect(d.id, true); };

test("a new controller is told Disabled first and confirms it", async () => {
  const { f } = field();
  const d = await f.addSimulated();
  assert.deepEqual(modes(d.port), ["disabled"]);
  assert.deepEqual([d.link.mode, d.link.delivery, f.slotOf(d).id], ["disabled", "confirmed", "red1"]);
  assert.ok(f.readiness().every((r) => r.ok));
  await close(f);
});

test("one to four controllers all get every mode at the same time", async () => {
  for (let n = 1; n <= 4; n++) {
    const { f } = field();
    const all = []; for (let i = 0; i < n; i++) all.push(await f.addSimulated({ pieces: i + 1 }));
    assert.deepEqual(f.slots.filter((s) => s.device).map((s) => s.id), ["red1", "red2", "blue1", "blue2"].slice(0, n));
    for (const mode of ["autonomous", "disabled", "driver", "disabled"]) {
      const r = await f.setMode(mode, 15);
      assert.ok(r.every((x) => x.result === "confirmed"), mode);
      assert.ok(all.every((d) => d.port.robotMode === mode), mode);
    }
    if (n === 4) assert.match((await f.addSimulated()).message, /Four controllers/);
    await close(f);
  }
});

test("a slow controller doesn't hold up the others", async () => {
  const { f } = field();
  const a = await f.addSimulated(), b = await f.addSimulated();
  a.port.answers = false;
  const sent = f.setMode("driver", 105);
  await sleep(15);
  assert.equal(b.link.delivery, "confirmed"); assert.equal(a.link.delivery, "sent");
  assert.deepEqual((await sent).map((r) => r.result), ["failed", "confirmed"]);
  a.port.answers = true; await close(f);
});

test("sent, confirmed and failed are never mixed up", async () => {
  const { f, events } = field();
  const d = await f.addSimulated();
  d.port.answers = false;
  const seen = []; f.onChange = () => { if (seen.at(-1) !== d.link.delivery) seen.push(d.link.delivery); };
  assert.equal((await f.setMode("autonomous", 15))[0].result, "failed");
  assert.deepEqual(seen, ["sending", "sent", "failed"]);
  assert.equal(modes(d.port).length, 1 + 3, "limited retries");
  assert.deepEqual(events, ["failed Controller 1 autonomous"]);
  d.port.answers = true; await close(f);
});

test("Disabled goes ahead of everything else, at once", async () => {
  const { f } = field();
  const d = await f.addSimulated();
  d.port.answers = false;
  const link = d.link;
  link.checkVersion(); link.checkVersion();
  const driver = link.setMode("driver", 105);
  const auton = link.setMode("autonomous", 15);
  await sleep(5);
  const before = modes(d.port).length, t = performance.now();
  d.port.answers = true;
  const disabled = link.setMode("disabled");
  await sleep(0);
  assert.equal(modes(d.port)[before], "disabled", "the very next packet");
  assert.equal(await disabled, "confirmed"); assert.ok(performance.now() - t < 150);
  assert.deepEqual([await driver, await auton], ["replaced", "replaced"]);
  await sleep(120);
  assert.equal(modes(d.port).at(-1), "disabled"); assert.equal(d.port.robotMode, "disabled");
  await close(f);
});

test("a late reply to Driver never confirms Disabled", async () => {
  const port = new SimulatedControllerPort({ replyDelayMs: 1 });
  const link = new V5ControllerLink(port, { timing: fast });
  await link.open(); await link.firstDisable; await link.checkVersion();
  // From here the controller only answers Driver, and late
  const real = port._receive.bind(port);
  port.replyDelayMs = 12;
  port._receive = (c) => { const mode = c[7]; port.answers = !(c[5] === 0xc1 && mode === 11); real(c); };
  link.setMode("driver", 5); await sleep(2);
  const r = link.setMode("disabled");
  await sleep(20);
  assert.equal(link.delivery, "sent", "the reply that came in was for Driver");
  assert.equal(await r, "failed");
  port._receive = real; port.answers = true; await link.close();
});

test("one lost reply only costs a retry", async () => {
  const { f } = field(); const d = await f.addSimulated();
  d.port.answers = false; const r = f.setMode("disabled"); await sleep(10); d.port.answers = true;
  assert.equal((await r)[0].result, "confirmed"); assert.ok(d.link.tries >= 2);
  await close(f);
});

test("timer only keeps every robot disabled", async () => {
  const { f } = field(); const d = await f.addSimulated();
  f.setEnabled(false);
  await f.setMode("autonomous", 15); await f.setMode("driver", 105);
  assert.deepEqual([...new Set(modes(d.port))], ["disabled"]);
  await close(f);
});

test("a controller without a position is never enabled", async () => {
  const { f } = field(); const a = await f.addSimulated(), b = await f.addSimulated();
  assert.equal(f.assign(b.id, null), null);
  assert.ok(f.readiness().some((r) => !r.ok && /no robot position/.test(r.text)));
  await f.setMode("driver", 5);
  assert.deepEqual([a.port.robotMode, b.port.robotMode], ["driver", "disabled"]);
  await close(f);
});

test("positions can be swapped, but not during a match", async () => {
  const { f, state } = field(); const a = await f.addSimulated(), b = await f.addSimulated();
  assert.equal(f.assign(a.id, "red2"), null);
  assert.deepEqual([f.slotOf(a).id, f.slotOf(b).id], ["red2", "red1"]);
  assert.equal(f.assign(a.id, "blue2"), null); assert.equal(f.slotOf(a).id, "blue2");
  state.active = true;
  assert.match(f.assign(a.id, "red1"), /during a match/); assert.match(await f.disconnect(a.id), /Stop the match/);
  state.active = false; await close(f); assert.equal(f.devices.length, 0);
});

test("unplugged mid-match, then back: Disabled first, enabled only after Rejoin", async () => {
  const { f, events, state } = field(); const a = await f.addSimulated(), b = await f.addSimulated();
  await f.setMode("driver", 105); state.active = true;
  f.unplugSimulated(a.id);
  assert.deepEqual(events, ["drop red1"]); assert.equal(a.link.state, "lost");
  assert.ok(f.readiness().some((r) => /Red 1: controller is disconnected/.test(r.text)));
  await f.setMode("driver", 100); assert.equal(b.port.robotMode, "driver");
  const before = modes(a.port).length;
  f.plugInSimulated(a.id); await sleep(40);
  assert.deepEqual(events, ["drop red1", "return red1"]);
  assert.deepEqual(modes(a.port).slice(before), ["disabled"]); assert.equal(a.port.robotMode, "disabled");
  await f.setMode("driver", 90); assert.equal(a.port.robotMode, "disabled", "still held");
  assert.ok(f.rejoin("red1")); await sleep(20); assert.equal(a.port.robotMode, "driver"); assert.equal(f.rejoin("red1"), false);
  state.active = false; await close(f);
});

test("a different USB port can take over the one missing position", async () => {
  const { f, state } = field(); const a = await f.addSimulated(); await f.addSimulated();
  state.active = true; f.unplugSimulated(a.id);
  const c = await f.addSimulated();
  assert.equal(f.slotOf(c).id, "red1"); assert.ok(f.slot("red1").held); assert.equal(f.devices.length, 2);
  state.active = false; await close(f);
});

test("identify changes the time shown, never the mode", async () => {
  const { f, state } = field(); const a = await f.addSimulated(), b = await f.addSimulated();
  assert.equal(await f.identify(b.id), 22);
  const last = b.port.received.at(-1); assert.deepEqual(last.slice(7, 12), [11, 22, 0, 0, 0]);
  state.active = true; assert.equal(await f.identify(a.id), null);
  state.active = false; clearTimeout(b.identifyTimer); await close(f);
});

test("ports that can't be used are explained", async () => {
  const { f } = field();
  assert.match((await f.addSimulated({ openError: "NetworkError" })).message, /in use by another program/);
  assert.match((await f.addSimulated({ brain: true })).message, /V5 Brain/);
  assert.equal(f.devices.length, 0);
  assert.match((await f.choose()).message, /Chrome or Edge/); assert.equal(f.supported, false);
});

test("a silent controller is reported, not trusted", async () => {
  const { f, events } = field();
  const port = new SimulatedControllerPort(); port.answers = false;
  const r = await f.openPort(port);
  assert.equal(r.ok, false); assert.match(r.message, /isn't answering/); assert.deepEqual(events, ["failed Controller 1 disabled"]);
  assert.ok(f.readiness().some((x) => /not confirmed/.test(x.text)));
  await close(f);
});

test("Web Serial: approved ports are offered, and plug events are followed", async () => {
  const listeners = {}; const ports = [new SimulatedControllerPort(), new SimulatedControllerPort({ brain: true })];
  const serial = { getPorts: async () => ports, addEventListener: (n, fn) => { listeners[n] = fn; }, requestPort: async (o) => { serial.asked = o; return ports[serial.pick]; } };
  const { f } = field({ serial });
  await f.refresh();
  assert.equal(f.known.length, 1); assert.equal(f.devices.length, 0); assert.equal(ports[0].received.length, 0, "nothing is opened by itself");
  listeners.connect({ target: ports[0] }); await sleep(10); assert.equal(f.devices.length, 0);
  assert.equal((await f.connectKnown()).ok, true); assert.equal(f.openDevices().length, 1);
  serial.pick = 1; assert.match((await f.choose()).message, /V5 Brain/); assert.deepEqual(serial.asked, { filters: [{ usbVendorId: 0x2888 }] });
  serial.pick = 0; assert.match((await f.choose()).message, /already connected/);
  ports[0].unplug(); listeners.disconnect({ target: ports[0] }); assert.equal(f.openDevices().length, 0);
  ports[0].plugIn(); listeners.connect({ target: ports[0] }); await sleep(30); assert.equal(f.openDevices().length, 1); assert.ok(f.slot("red1").held);
  serial.requestPort = async () => { throw Object.assign(new Error("no"), { name: "NotFoundError" }); };
  assert.match((await f.choose()).message, /only charge/);
  await close(f);
});

test("closing the page still tries to send Disabled", async () => {
  const { f } = field(); const d = await f.addSimulated(); await f.setMode("driver", 9);
  f.disableNow(); await sleep(5); assert.equal(d.port.robotMode, "disabled");
  await close(f);
});

test("the debug log keeps packets, replies and errors", async () => {
  const log = new DebugLog(); const { f } = field({ log }); const d = await f.addSimulated();
  await f.setMode("driver", 105); d.port.answers = false; await f.setMode("autonomous", 1); d.port.answers = true;
  const text = log.toText();
  assert.match(text, /tx .*Red 1 \(Controller 1\): driver {2}\[c9 36 b8 47 58 c1 05 08 69 00 00 00 [0-9a-f ]{5}\]/); assert.match(text, /rx .*reply: OK/); assert.match(text, /error .*No reply to autonomous/);
  const small = new DebugLog(3); for (let i = 0; i < 9; i++) small.add("info", "x", String(i)); assert.deepEqual(small.entries.map((e) => e.text), ["6", "7", "8"]);
  await close(f);
});
