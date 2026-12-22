// codegen.js - Turns planner routines into C++ for LemLib, EZ-Template, RW-Template and JAR-Template.
// Used by the planner, the IDE and the team page, so every export produces the same code.
//
// Library behaviour this file relies on (checked against LemLib 0.5.6, EZ-Template 3.2.2,
// RW-Template 4.1 and JAR-Template 1.2):
//   LemLib  motions return immediately unless the last argument is false; a second motion waits for the first.
//   EZ      every pid_*_set returns immediately and replaces the running motion, so each needs a pid_wait*.
//   RW      motions block. runAsync() runs one in the background; the next motion waits for it.
//   JAR     motions block and there is no async call, so background motions run in a vex::thread.
(function (global) {
  "use strict";

  const MOTION_TYPES = ["moveToPoint", "moveToPose", "bezierCurve", "turnToPoint", "turnToHeading", "swingToPoint", "swingToHeading"];
  const DEFAULT_TIMEOUT = { moveToPoint: 2000, moveToPose: 2500, bezierCurve: 2500, turnToPoint: 1500, turnToHeading: 1500, swingToPoint: 1800, swingToHeading: 1800 };
  const CPP_RESERVED = new Set(("alignas alignof and asm auto bool break case catch char class const constexpr continue decltype default delete do double else enum " +
    "explicit export extern false float for friend goto if inline int long mutable namespace new noexcept not operator or private protected public register return " +
    "short signed sizeof static struct switch template this throw true try typedef typeid typename union unsigned using virtual void volatile while xor " +
    "main initialize disabled autonomous opcontrol competition_initialize usercontrol pre_auton chassis intake lift swing strafe boomerang wait clamp").split(" "));

  const isMotion = (a) => !!a && MOTION_TYPES.includes(a.type);
  const isTurn = (a) => /^(turn|swing)/.test(a.type);
  const isLiveWait = (a) => !!a && a.type === "wait" && a.waitType !== "time";
  const n = (v, fallback) => (v == null || v === "" || isNaN(Number(v)) ? fallback : Number(v));
  const deg180 = (d) => ((((d + 180) % 360) + 360) % 360) - 180;
  const headingTo = (p, x, y) => (Math.atan2(x - p.x, y - p.y) * 180) / Math.PI;
  const defaultRound = (v) => Number(Number(n(v, 0)).toFixed(2));
  const volts = (speed) => Number(Math.max(1, Math.min(12, (speed / 127) * 12)).toFixed(1));

  // -- Names --------------------------------------------------------
  function toIdentifier(name, fallback = "routine") {
    let s = String(name || "").trim().replace(/[^a-zA-Z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
    if (!s) s = fallback;
    if (/^[0-9]/.test(s)) s = "r_" + s;
    if (CPP_RESERVED.has(s)) s += "_auton";
    return s;
  }

  // One valid, unique C++ function name per routine
  function routineNames(paths, { prefix = "", lower = false } = {}) {
    const used = new Set();
    return (paths || []).map((p, i) => {
      let base = toIdentifier(p.name, `auton_${i + 1}`);
      if (lower) base = toIdentifier(base.toLowerCase());
      base = prefix + base;
      let name = base;
      for (let k = 2; used.has(name); k++) name = `${base}_${k}`;
      used.add(name);
      return name;
    });
  }

  // -- Mechanism code -----------------------------------------------
  // Rewrites the common motor, piston and delay calls when a routine moves between PROS and VEXcode.
  function convertMechanismCode(code, lib) {
    let s = String(code || "");
    const vex = lib === "rw_template" || lib === "jar_template";
    if (vex) {
      s = s.replace(/\bpros::(?:c::)?delay\s*\(\s*([^()]+?)\s*\)/g, "wait($1, msec)")
        .replace(/\b([A-Za-z_]\w*)\.move\s*\(\s*(-?\d+(?:\.\d+)?)\s*\)/g, (_, m, v) =>
          Number(v) === 0 ? `${m}.stop()` : `${m}.spin(fwd, ${Number(((Number(v) / 127) * 12).toFixed(1))}, volt)`)
        .replace(/\b([A-Za-z_]\w*)\.move_velocity\s*\(\s*(-?\d+(?:\.\d+)?)\s*\)/g, "$1.spin(fwd, $2, rpm)")
        .replace(/\.set_value\s*\(/g, ".set(")
        .replace(/\.get_value\s*\(\s*\)/g, ".pressing()");
    } else {
      s = s.replace(/(^|[^\w.:>])(?:vex::)?(?:wait|task::sleep)\s*\(\s*([^(),]+?)\s*(?:,\s*(?:vex::)?(?:msec|timeUnits::msec)\s*)?\)/g, "$1pros::delay($2)")
        .replace(/\b([A-Za-z_]\w*)\.spin\s*\(\s*(?:vex::)?(?:directionType::)?(fwd|forward|rev|reverse)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(?:vex::)?(?:voltageUnits::|velocityUnits::|percentUnits::)?(volt|percent|pct)\s*\)/g,
          (_, m, dir, v, unit) => `${m}.move(${Math.round(Number(v) * (unit === "volt" ? 127 / 12 : 1.27)) * (dir[0] === "r" ? -1 : 1)})`)
        .replace(/\b([A-Za-z_]\w*)\.stop\s*\(\s*\)/g, "$1.move(0)")
        .replace(/\.pressing\s*\(\s*\)/g, ".get_value()");
      if (lib === "lemlib") s = s.replace(/\.set\s*\(\s*(true|false)\s*\)/g, ".set_value($1)");
    }
    // EZ-Template and JAR-Template define their own clamp(), so a device can't have that name there
    if (lib === "ez_template" || lib === "jar_template") s = s.replace(/\bclamp(\s*\.\s*set)/g, "clamp_piston$1");
    return s;
  }

  function negate(cond) {
    if (cond === "true") return "false";
    if (cond === "false") return "true";
    if (/^!\s*[\w.:]+(?:\(\s*\))?$/.test(cond)) return cond.replace(/^!\s*/, "");
    if (/^!\(/.test(cond)) {
      let depth = 0;
      for (let i = 1; i < cond.length; i++) {
        if (cond[i] === "(") depth++;
        else if (cond[i] === ")" && --depth === 0) return i === cond.length - 1 ? cond.slice(2, -1).trim() : `!(${cond})`;
      }
    }
    return `!(${cond})`;
  }

  // -- Planned pose after an action ---------------------------------
  function advance(p, a, trackWidth) {
    const x = n(a.x, 0) + n(a.offsetX, 0), y = n(a.y, 0) + n(a.offsetY, 0), theta = n(a.theta, 0) + n(a.offsetTheta, 0);
    const flip = a.forwards === false ? 180 : 0;
    switch (a.type) {
      case "moveToPoint": return { x, y, theta: x === p.x && y === p.y ? p.theta : headingTo(p, x, y) + flip };
      case "moveToPose":
      case "bezierCurve": return { x, y, theta };
      case "turnToHeading": return { ...p, theta };
      case "turnToPoint": return { ...p, theta: headingTo(p, x, y) + flip };
      case "swingToHeading":
      case "swingToPoint": {
        const target = a.type === "swingToHeading" ? theta : headingTo(p, x, y) + flip;
        const h = (trackWidth / 2) * (a.lockedSide === "RIGHT" ? 1 : -1);
        const r0 = (p.theta * Math.PI) / 180, r1 = (target * Math.PI) / 180;
        return { x: p.x + h * (Math.cos(r0) - Math.cos(r1)), y: p.y - h * (Math.sin(r0) - Math.sin(r1)), theta: target };
      }
      default: return p;
    }
  }

  // -- One routine --------------------------------------------------
  function emitRoutineBody(pose0, acts, opts = {}) {
    const lib = opts.lib || "lemlib";
    const unit = opts.indent != null ? opts.indent : "  ";
    const step = unit || "  ";
    const above = opts.commentStyle === "above";
    const num = opts.round || defaultRound;
    const bot = opts.bot || {};
    const trackWidth = n(bot.trackWidth, 12);
    const vex = lib === "rw_template" || lib === "jar_template";
    const st = { pose: { x: n(pose0 && pose0.x, 0), y: n(pose0 && pose0.y, 0), theta: n(pose0 && pose0.theta, 0) }, pending: null, threads: 0 };
    let out = "";

    const comment = (a) => String(a.label || "").replace(/^\s*\/\/\s*/, "").replace(/\s*\n\s*/g, " ").replace(/\\+$/, "").trim();
    const line = (ind, code, note) => { out += `${ind}${code}${note ? ` // ${note}` : ""}\n`; };
    const block = (ind, code) => String(code).split("\n").forEach((l) => { out += l.trim() ? `${ind}${l}\n` : "\n"; });
    // Puts the action's comment above and returns "", or returns it for the end of the line
    const note = (ind, a) => { const c = comment(a); if (c && above) { line(ind, `// ${c}`); return ""; } return c; };

    // Finish the motion that is still running
    const finish = (ind) => {
      if (!st.pending) return;
      if (lib === "ez_template") line(ind, "chassis.pid_wait();");
      else if (lib === "rw_template") line(ind, "waitForMotion();");
      else if (lib === "jar_template") line(ind, `${st.pending.name}.join();`);
      st.pending = null;
    };

    function emitWait(a, ind) {
      const kind = a.waitType === "time" ? "time" : a.waitType === "done" ? "done" : "distance";
      const c = note(ind, a);
      if (kind === "time") {
        const ms = Math.max(0, Math.round(n(a.delayMs, 250)));
        line(ind, vex ? `wait(${ms}, msec);` : `pros::delay(${ms});`, c);
      } else if (kind === "done") {
        if (lib === "lemlib") line(ind, "chassis.waitUntilDone();", c);
        else if (lib === "ez_template") line(ind, "chassis.pid_wait();", c);
        else if (lib === "rw_template") line(ind, "waitForMotion();", c);
        else if (st.pending) line(ind, `${st.pending.name}.join();`, c);
        st.pending = null;
      } else {
        const d = num(n(a.distance, 12));
        const m = st.pending;
        if (lib === "lemlib") line(ind, `chassis.waitUntil(${d});`, c);
        else if (!m) line(ind, `// NOTE: no motion is running here, so there is no ${d} in mark to wait for`);
        else if (lib === "ez_template") line(ind, `chassis.pid_wait_until(${d}_${m.turn ? "deg" : "in"});`, c);
        else if (lib === "rw_template") line(ind, `${m.turn ? "waitUntilTurned" : "waitUntilTraveled"}(${d});`, c);
        else {
          const done = m.turn
            ? `fabs(reduce_negative_180_to_180(chassis.get_absolute_heading() - ${num(m.from.theta)}))`
            : `hypot(chassis.get_X_position() - ${num(m.from.x)}, chassis.get_Y_position() - ${num(m.from.y)})`;
          line(ind, `waitUntil(!${m.name}.joinable() || ${done} >= ${d});`.replace(/- -/g, "+ "), c);
        }
      }
      if (a.customCode && a.customCode.trim()) block(ind, convertMechanismCode(a.customCode.trim(), lib));
    }

    function emitMotion(a, ind, next, nextIsMotion) {
      const c = note(ind, a);
      const x = num(n(a.x, 0) + n(a.offsetX, 0)), y = num(n(a.y, 0) + n(a.offsetY, 0)), th = num(n(a.theta, 0) + n(a.offsetTheta, 0));
      const rev = a.forwards === false;
      const max = Math.max(1, Math.min(127, Math.round(n(a.maxSpeed, 127))));
      const min = Math.max(0, Math.min(127, Math.round(n(a.minSpeed, 0))));
      const exit = Math.max(0, num(n(a.earlyExitRange, 0)));
      const timeout = Math.max(1, Math.round(n(a.timeout, 0)) || DEFAULT_TIMEOUT[a.type]);
      const lead = num(n(a.lead, 0.6));
      const lockRight = a.lockedSide === "RIGHT";
      const from = st.pose;
      const after = advance(from, a, trackWidth);
      // Runs alongside what follows, because a trigger waits on it or because it is marked async and
      // something other than a motion comes next (the next motion waits for this one either way)
      const waitsForDone = isLiveWait(next) && next.waitType === "done";
      const background = isLiveWait(next) ? !waitsForDone : !!a.async && !!next && next.type !== "end" && !nextIsMotion;

      if (lib === "lemlib") {
        const params = [];
        const p = (key, v) => params.push(`.${key} = ${v}`);
        const pose = a.type === "moveToPose" || a.type === "bezierCurve";
        // Designated initializers must follow the order the fields are declared in
        if (rev && !/Heading$/.test(a.type)) p("forwards", false);
        if (pose && n(a.driftScaler, 1) !== 1) p("horizontalDrift", num(2 * n(a.driftScaler, 1)));
        if (a.type === "moveToPose" && lead !== 0.6) p("lead", lead);
        if (max !== 127) p("maxSpeed", max);
        if (min) p("minSpeed", min);
        if (exit) p("earlyExitRange", exit);
        // Motions return immediately, so ask LemLib to block when the next line isn't a motion or a chassis wait
        const flag = a.async ? "true" : nextIsMotion || isLiveWait(next) || !next ? "" : "false";
        const tail = (params.length ? `, {${params.join(", ")}}` : flag ? ", {}" : "") + (flag ? `, ${flag}` : "");
        const side = `lemlib::DriveSide::${lockRight ? "RIGHT" : "LEFT"}`;
        const args = {
          moveToPoint: `${x}, ${y}, ${timeout}`, moveToPose: `${x}, ${y}, ${th}, ${timeout}`, bezierCurve: `${x}, ${y}, ${th}, ${timeout}`,
          turnToPoint: `${x}, ${y}, ${timeout}`, turnToHeading: `${th}, ${timeout}`,
          swingToPoint: `${x}, ${y}, ${side}, ${timeout}`, swingToHeading: `${th}, ${side}, ${timeout}`,
        }[a.type];
        line(ind, `chassis.${a.type === "bezierCurve" ? "moveToPose" : a.type}(${args}${tail});`, c);
        st.pending = null;
      } else if (lib === "ez_template") {
        finish(ind);
        const dir = rev ? "ez::rev" : "ez::fwd";
        const speed = Math.max(1, Math.min(127, Math.round(n(a.maxSpeed, isTurn(a) ? 90 : 110))));
        // EZ names the side that drives; the planner stores the side that is locked
        const side = lockRight ? "ez::LEFT_SWING" : "ez::RIGHT_SWING";
        if (a.type === "moveToPoint") line(ind, `chassis.pid_odom_set({{${x}_in, ${y}_in}, ${dir}, ${speed}});`, c);
        else if (a.type === "turnToPoint") line(ind, `chassis.pid_turn_set({${x}_in, ${y}_in}, ${dir}, ${speed});`, c);
        else if (a.type === "turnToHeading") line(ind, `chassis.pid_turn_set(${th}_deg, ${speed});`, c);
        else if (/^swing/.test(a.type)) line(ind, `chassis.pid_swing_set(${side}, ${num(after.theta)}_deg, ${speed});`, c);
        else line(ind, `chassis.pid_odom_set({{${x}_in, ${y}_in, ${th}_deg}, ${dir}, ${speed}});`, c);
        if (background) st.pending = { turn: isTurn(a), from };
        else if (!isLiveWait(next)) line(ind, `chassis.${exit ? (nextIsMotion ? "pid_wait_quick_chain" : "pid_wait_quick") : "pid_wait"}();`);
      } else if (lib === "rw_template") {
        const dir = rev ? -1 : 1;
        // exit = false carries speed into the next motion, so only use it when there is one
        const chain = exit > 0 && nextIsMotion && !background;
        const opt = max < 127 ? `, ${!chain}, ${volts(max)}` : chain ? ", false" : "";
        // swing() takes the drive direction, which decides the locked side together with the turn direction
        const turnsLeft = deg180(after.theta - from.theta) < 0;
        const swingDir = turnsLeft === !lockRight ? 1 : -1;
        let call;
        if (a.type === "moveToPoint") call = `moveToPoint(${x}, ${y}, ${dir}, ${timeout}${opt})`;
        else if (a.type === "turnToPoint") call = `turnToPoint(${x}, ${y}, ${dir}, ${timeout})`;
        else if (a.type === "turnToHeading") call = `turnToAngle(${th}, ${timeout}${opt})`;
        else if (/^swing/.test(a.type)) call = `swing(${num(after.theta)}, ${swingDir}, ${timeout}${opt})`;
        else call = `boomerang(${x}, ${y}, ${dir}, ${th}, ${lead}, ${timeout}${opt})`;
        line(ind, background ? `runAsync([]{ ${call}; });` : `${call};`, c);
        st.pending = background ? { turn: isTurn(a), from } : null;
      } else {
        finish(ind);
        const custom = n(a.timeout, 0) && timeout !== DEFAULT_TIMEOUT[a.type] && timeout !== 2000;
        const minV = min ? volts(min) : "chassis.drive_min_voltage";
        const maxV = (field) => (max < 127 ? volts(max) : `chassis.${field}_max_voltage`);
        const settle = (kind) => `${exit || `chassis.${kind}_settle_error`}, ${exit ? 0 : `chassis.${kind}_settle_time`}, ${custom ? timeout : `chassis.${kind}_timeout`}`;
        const drive = custom || exit ? `, ${minV}, ${maxV("drive")}, chassis.heading_max_voltage, ${settle("drive")}` : max < 127 || min ? `, ${minV}, ${maxV("drive")}, chassis.heading_max_voltage` : "";
        const turn = custom || exit ? `, ${maxV("turn")}, ${settle("turn")}` : "";
        const turnToPoint = (extra, full) => `chassis.turn_to_point(${x}, ${y}${extra || full ? `, ${extra}` : ""}${full})`;
        // drive_to_point picks its own direction from where the robot is facing, so face the right way first
        const wrongWay = Math.abs(deg180(headingTo(from, x, y) - from.theta)) > 90 !== rev;
        const driveToPoint = [...(wrongWay ? [turnToPoint(rev ? 180 : 0, "")] : []), `chassis.drive_to_point(${x}, ${y}${drive})`];
        let calls;
        if (a.type === "moveToPoint") calls = driveToPoint;
        else if (a.type === "turnToPoint") calls = [turnToPoint(rev ? 180 : 0, turn || (max < 127 ? `, ${maxV("turn")}, ${settle("turn")}` : ""))];
        else if (a.type === "turnToHeading") calls = [`chassis.turn_to_angle(${th}${turn || (max < 127 ? `, ${maxV("turn")}` : "")})`];
        // JAR names the side that drives; the planner stores the side that is locked
        else if (/^swing/.test(a.type)) calls = [`chassis.${lockRight ? "left" : "right"}_swing_to_angle(${num(after.theta)})`];
        else if (rev) {
          line(ind, "// NOTE: drive_to_pose can only drive in forwards, so back up to the point and then turn");
          calls = [...driveToPoint, `chassis.turn_to_angle(${th})`];
        } else calls = [`chassis.drive_to_pose(${x}, ${y}, ${th}${drive || lead !== 0.6 ? `, ${lead}, chassis.boomerang_setback${drive || ", chassis.drive_min_voltage"}` : ""})`];
        if (background) {
          const name = `motion${++st.threads}`;
          line(ind, `vex::thread ${name}([]{ ${calls.join("; ")}; });`, c);
          st.pending = { turn: isTurn(a), from, name };
        } else calls.forEach((call, i) => line(ind, `${call};`, i ? "" : c));
      }
      st.pose = after;
    }

    function emitList(list, ind, tailNext) {
      list = (list || []).filter(Boolean);
      for (let i = 0; i < list.length; i++) emitAction(list[i], ind, i + 1 < list.length ? list[i + 1] : tailNext);
    }

    // Blocks hold child actions; older saved routines only have the code text
    function emitBlock(children, code, ind, tailNext) {
      const before = st.pending;
      if (Array.isArray(children) && (children.length || !(code && code.trim()))) emitList(children, ind, tailNext);
      else if (code && code.trim()) block(ind, convertMechanismCode(code.trim(), lib));
      if (st.pending && st.pending !== before) finish(ind);
    }

    function emitAction(a, ind, next) {
      if (isMotion(a)) return emitMotion(a, ind, next, isMotion(next));
      if (a.type === "wait") return emitWait(a, ind);
      if (a.type === "custom") {
        const c = comment(a);
        const code = convertMechanismCode(a.customCode || "", lib);
        // Palette labels such as "intake.move" only repeat the call, so leave them out
        if (c && !code.startsWith(c) && !String(a.customCode).startsWith(c)) line(ind, `// ${c}`);
        return block(ind, code);
      }
      if (a.type === "ifElse") {
        const c = note(ind, a);
        const start = st.pose, running = st.pending;
        line(ind, `if (${convertMechanismCode((a.condition || "true").trim(), lib)}) {`, c);
        emitBlock(a.thenChildren, a.thenCode, ind + step, { type: "end" });
        const thenPose = st.pose, thenPending = st.pending;
        st.pose = start; st.pending = running;
        const at = out.length;
        emitBlock(a.elseChildren, a.elseCode, ind + step, { type: "end" });
        const body = out.slice(at);
        out = out.slice(0, at) + (body.trim() ? `${ind}} else {\n${body}` : "") + `${ind}}\n`;
        if (a.activeSimBranch !== "else") st.pose = thenPose;
        st.pending = thenPending && st.pending;
        return;
      }
      if (a.type === "loop") {
        const c = note(ind, a);
        const cond = convertMechanismCode((a.condition || "limit_switch.get_value()").trim(), lib);
        const mode = a.loopMode || "until";
        if (mode === "for") line(ind, `for (int i = 0; i < ${Math.max(0, Math.round(n(a.times, 5)))}; i++) {`, c);
        else line(ind, mode === "until" ? `while (${negate(cond)}) {` : "while (true) {", c);
        const at = out.length;
        emitBlock(a.children, a.loopCode, ind + step, { type: "end" });
        const body = out.slice(at);
        // A loop that never sleeps starves every other task on the Brain
        if (mode !== "for" && !/\b(?:delay|wait|sleep|moveTo\w+|turnTo\w+|swing\w*|boomerang|driveTo|pid_wait\w*|drive_to_\w+|turn_to_\w+|\w+_swing_to_angle|drive_distance)\s*\(/.test(body)) {
          line(ind + step, vex ? "wait(10, msec);" : "pros::delay(10);");
        }
        line(ind, "}");
        return;
      }
      line(ind, `// NOTE: unknown action ${a.type}`);
    }

    const px = num(st.pose.x), py = num(st.pose.y), pt = num(st.pose.theta);
    if (lib === "ez_template") line(unit, `chassis.odom_xyt_set(${px}_in, ${py}_in, ${pt}_deg);`);
    else if (lib === "rw_template") line(unit, `setPose(${px}, ${py}, ${pt});`);
    else if (lib === "jar_template") line(unit, `chassis.set_coordinates(${px}, ${py}, ${pt});`);
    else line(unit, `chassis.setPose(${px}, ${py}, ${pt});`);
    emitList(acts, unit, null);
    finish(unit);
    return out;
  }

  // Flags used in if and loop conditions, as declarations
  function emitConditionFlags(conditions, code) {
    return (conditions || []).filter((c) => /^[A-Za-z_]\w*$/.test(c.name) && new RegExp(`\\b${c.name}\\b`).test(code) && !new RegExp(`\\bbool\\s+${c.name}\\b`).test(code))
      .map((c) => `static bool ${c.name} = ${c.value ? "true" : "false"};${c.description ? ` // ${c.description}` : ""}\n`).join("");
  }

  const api = { emitRoutineBody, emitConditionFlags, convertMechanismCode, routineNames, toIdentifier, MOTION_TYPES };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.AutonCodegen = api;
})(typeof window !== "undefined" ? window : globalThis);
