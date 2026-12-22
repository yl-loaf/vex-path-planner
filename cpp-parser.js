// C++ LemLib Autonomous to Blocks Translation Engine
// Shared across Planner and Standalone Translator Page

(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.CppTranslator = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : (typeof self !== "undefined" ? self : this), function () {
  "use strict";

  // Safe comma splitter that preserves braces {}, parens (), brackets [], and string literals
  function splitCppArgsSafe(str) {
    if (!str) return [];
    const args = [];
    let cur = "";
    let braceDepth = 0;
    let parenDepth = 0;
    let inString = false;
    let stringChar = "";

    for (let i = 0; i < str.length; i++) {
      const c = str[i];
      if (inString) {
        cur += c;
        if (c === stringChar && str[i - 1] !== "\\") inString = false;
        continue;
      }
      if (c === '"' || c === "'") {
        inString = true;
        stringChar = c;
        cur += c;
      } else if (c === "{" || c === "<") {
        braceDepth++;
        cur += c;
      } else if (c === "}" || c === ">") {
        if (braceDepth > 0) braceDepth--;
        cur += c;
      } else if (c === "(") {
        parenDepth++;
        cur += c;
      } else if (c === ")") {
        if (parenDepth > 0) parenDepth--;
        cur += c;
      } else if (c === "," && braceDepth === 0 && parenDepth === 0) {
        args.push(cur.trim());
        cur = "";
      } else {
        cur += c;
      }
    }
    if (cur.trim().length > 0) {
      args.push(cur.trim());
    }
    return args;
  }

  // =========================================================================
  // Shared Multi-Library Registry (Single Source of Truth)
  // =========================================================================
  const LIBRARIES = {
    lemlib: {
      id: "lemlib",
      name: "LemLib (v0.5+)",
      shortName: "LemLib",
      framework: "PROS 4",
      speedUnit: "voltage_127",
      defaultMaxSpeed: 127,
      includes: '#include "main.h"\n#include "lemlib/api.hpp"',
      configFile: "src/robot-config.cpp",
      description: "PROS v4/v3 chassis controller with Boomerang moveToPose, Pure Pursuit follow, and async motion queuing.",
    },
    ez_template: {
      id: "ez_template",
      name: "EZ-Template (v3+)",
      shortName: "EZ-Template",
      framework: "PROS 4",
      speedUnit: "voltage_127",
      defaultMaxSpeed: 110,
      includes: '#include "main.h"\n#include "EZ-Template/api.hpp"',
      configFile: "src/main.cpp",
      description: "PROS chassis PID & odometry library with _in/_deg literals, pid_odom_set, pid_drive_set, and pid_wait_quick_chain.",
    },
    rw_template: {
      id: "rw_template",
      name: "RW-Template (VEXcode)",
      shortName: "RW-Template",
      framework: "VEXcode V5",
      speedUnit: "voltage_12",
      defaultMaxSpeed: 127,
      includes: '#include "vex.h"\n#include "autons.h"',
      configFile: "src/robot-config.cpp",
      description: "Richard Wang VEXcode V5 template featuring setOdom, moveToPoint, driveTo, turnToAngle, turnToPoint, and swing.",
    },
    jar_template: {
      id: "jar_template",
      name: "JAR-Template (VEXcode)",
      shortName: "JAR-Template",
      framework: "VEXcode V5",
      speedUnit: "voltage_12",
      defaultMaxSpeed: 127,
      includes: '#include "vex.h"\n#include "JAR-Template/drive.h"',
      configFile: "src/robot-config.cpp",
      description: "VEXcode V5 odometry & PID template featuring set_coordinates, drive_to_point, drive_to_pose, drive_distance, and swing_to_angle.",
    },
  };

  function normalizeLibraryId(lib) {
    if (!lib || typeof lib !== "string") return "lemlib";
    const s = lib.trim().toLowerCase().replace(/[-\s]+/g, "_");
    if (s === "ez" || s === "ez_template" || s === "eztemplate") return "ez_template";
    if (s === "rw" || s === "rw_template" || s === "rwtemplate") return "rw_template";
    if (s === "jar" || s === "jar_template" || s === "jartemplate") return "jar_template";
    if (s === "auto") return "auto";
    return "lemlib";
  }

  function detectLibraryFromCode(rawCode) {
    if (!rawCode || typeof rawCode !== "string") return "lemlib";
    // EZ-Template signatures
    if (/\b(?:pid_odom_set|pid_drive_set|pid_turn_set|pid_swing_set|pid_wait_quick_chain|pid_wait_quick|pid_wait_until|pid_wait|odom_xyt_set|drive_angle_set)\s*\(/i.test(rawCode) ||
        /\bez::(?:fwd|rev|LEFT_SWING|RIGHT_SWING|Drive)\b/.test(rawCode) ||
        /\bEZ-Template\b/i.test(rawCode)) {
      return "ez_template";
    }
    // JAR-Template signatures
    if (/\b(?:drive_to_point|drive_to_pose|drive_distance|turn_to_angle|turn_to_point|left_swing_to_angle|right_swing_to_angle|set_coordinates|set_heading)\s*\(/i.test(rawCode) ||
        /\bJAR-Template\b/i.test(rawCode)) {
      return "jar_template";
    }
    // RW-Template signatures
    if (/\b(?:setOdom|turnToAngle|driveChassis|stopChassis|runAsync|waitForMotion|waitUntilTraveled|waitUntilTurned)\s*\(/i.test(rawCode) ||
        /\bboomerang\s*\([^)]*,\s*[-+]?1\s*,/i.test(rawCode) ||
        /(?:^|[;{}\n])\s*setPose\s*\(/.test(rawCode) ||
        (/\b(?:driveTo|swing)\s*\(/i.test(rawCode) && !/chassis\.swingTo/i.test(rawCode)) ||
        (/moveToPoint\s*\([^)]*,\s*[-+]?1\s*,/i.test(rawCode) && /\b(?:wait|vex::wait|task::sleep)\s*\(/i.test(rawCode)) ||
        /\bRW[- ]?Template\b/i.test(rawCode)) {
      return "rw_template";
    }
    return "lemlib";
  }

  // Compute next target (x, y) from relative linear drive distance using VEX clockwise heading (0 deg = +Y North)
  function computeRelativeDriveTarget(simPose, distIn) {
    const sx = Number(simPose?.x || 0);
    const sy = Number(simPose?.y || 0);
    const thDeg = Number(simPose?.theta || 0);
    const rad = (thDeg * Math.PI) / 180;
    const nx = Number((sx + distIn * Math.sin(rad)).toFixed(2));
    const ny = Number((sy + distIn * Math.cos(rad)).toFixed(2));
    return { x: nx, y: ny };
  }

  function advanceSimPose(simPose, act, trackWidth = 12) {
    if (!simPose || !act) return simPose;
    const from = simPose.theta;
    if (act.type === "moveToPoint") {
      const dx = Number(act.x) - simPose.x;
      const dy = Number(act.y) - simPose.y;
      if (Math.hypot(dx, dy) > 0.25 && act.inferredDriveDist == null) {
        let deg = (Math.atan2(dx, dy) * 180) / Math.PI;
        if (act.forwards === false) deg += 180;
        simPose.theta = ((deg % 360) + 360) % 360;
      }
      simPose.x = Number(act.x);
      simPose.y = Number(act.y);
    } else if (act.type === "moveToPose" || act.type === "bezierCurve") {
      simPose.x = Number(act.x);
      simPose.y = Number(act.y);
      simPose.theta = Number(act.theta);
    } else if (act.type === "turnToHeading" || act.type === "swingToHeading") {
      simPose.theta = Number(act.theta);
    } else if (act.type === "turnToPoint" || act.type === "swingToPoint") {
      const dx = Number(act.x) - simPose.x;
      const dy = Number(act.y) - simPose.y;
      if (Math.hypot(dx, dy) > 0.1) {
        let deg = (Math.atan2(dx, dy) * 180) / Math.PI;
        if (act.forwards === false) deg += 180;
        simPose.theta = ((deg % 360) + 360) % 360;
      }
    }
    if (/^swing/.test(act.type)) {
      // The robot pivots around its locked side
      const h = (trackWidth / 2) * (act.lockedSide === "RIGHT" ? 1 : -1);
      const r0 = (from * Math.PI) / 180, r1 = (simPose.theta * Math.PI) / 180;
      simPose.x += h * (Math.cos(r0) - Math.cos(r1));
      simPose.y -= h * (Math.sin(r0) - Math.sin(r1));
    }
    return simPose;
  }

  // Parse LemLib struct parameters like {.forwards = false, .maxSpeed = 100, .earlyExitRange = 2, .async = true}
  function parseLemlibStructParams(rawParamsStr) {
    const res = {
      forwards: true,
      maxSpeed: null,
      minSpeed: null,
      earlyExitRange: 0,
      lead: 0.6,
      async: false,
    };
    if (!rawParamsStr) return res;

    const fMatch = rawParamsStr.match(/\.forwards\s*=\s*(true|false)/i);
    if (fMatch) res.forwards = fMatch[1].toLowerCase() === "true";

    const maxM = rawParamsStr.match(/\.maxSpeed\s*=\s*([-\d.]+)/i);
    if (maxM) res.maxSpeed = parseFloat(maxM[1]);

    const minM = rawParamsStr.match(/\.minSpeed\s*=\s*([-\d.]+)/i);
    if (minM) res.minSpeed = parseFloat(minM[1]);

    const eerM = rawParamsStr.match(/\.earlyExitRange\s*=\s*([-\d.]+)/i);
    if (eerM) res.earlyExitRange = parseFloat(eerM[1]);

    const leadM = rawParamsStr.match(/\.lead\s*=\s*([-\d.]+)/i);
    if (leadM) res.lead = parseFloat(leadM[1]);

    const driftM = rawParamsStr.match(/\.(?:horizontalDrift|driftScaler|drift)\s*=\s*([-\d.]+)/i);
    if (driftM) res.driftScaler = parseFloat(driftM[1]);

    const asyncM = rawParamsStr.match(/\.async\s*=\s*(true|false)/i);
    if (asyncM) res.async = asyncM[1].toLowerCase() === "true";

    return res;
  }

  // Parse DriveSide enum (e.g. DriveSide::LEFT, ez::LEFT_SWING, lemlib::DriveSide::RIGHT, "LEFT", "RIGHT")
  function parseDriveSideEnum(sideStr) {
    if (!sideStr) return "LEFT";
    const s = sideStr.toUpperCase();
    if (s.includes("RIGHT")) return "RIGHT";
    return "LEFT";
  }

  function cleanCommentText(label) {
    if (!label) return "";
    let clean = String(label).trim();
    if (clean.startsWith("//")) clean = clean.replace(/^\/\/\s*/, "");
    return clean;
  }

  function uid() {
    return "a" + Math.random().toString(36).slice(2, 9);
  }

  // Detect and extract C++ ternary expressions: condition ? expr_if_true : expr_if_false;
  function tryParseTernary(line) {
    if (!line || !line.includes("?") || !line.includes(":")) return null;
    let parenDepth = 0;
    let braceDepth = 0;
    let inString = false;
    let stringChar = "";
    let questionIndex = -1;
    let colonIndex = -1;

    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (inString) {
        if (c === stringChar && line[i - 1] !== "\\") inString = false;
        continue;
      }
      if (c === '"' || c === "'") {
        inString = true;
        stringChar = c;
      } else if (c === "(") {
        parenDepth++;
      } else if (c === ")") {
        if (parenDepth > 0) parenDepth--;
      } else if (c === "{" || c === "<") {
        braceDepth++;
      } else if (c === "}" || c === ">") {
        if (braceDepth > 0) braceDepth--;
      } else if (c === "?" && parenDepth === 0 && braceDepth === 0 && questionIndex === -1) {
        questionIndex = i;
      } else if (c === ":" && parenDepth === 0 && braceDepth === 0 && questionIndex !== -1) {
        // Guard against C++ namespace '::'
        if (line[i - 1] === ":" || line[i + 1] === ":") {
          continue;
        }
        colonIndex = i;
        break;
      }
    }

    if (questionIndex !== -1 && colonIndex !== -1 && colonIndex > questionIndex) {
      const condition = line.slice(0, questionIndex).trim().replace(/^\(/, "").replace(/\)$/, "").trim();
      const thenExpr = line.slice(questionIndex + 1, colonIndex).trim().replace(/;$/, "").trim();
      const elseExpr = line.slice(colonIndex + 1).trim().replace(/;$/, "").trim();
      if (condition && thenExpr && elseExpr) {
        return { condition, thenExpr, elseExpr };
      }
    }
    return null;
  }

  // =========================================================================
  // Statements
  // =========================================================================
  // Index just past the bracket that closes the one at `open`, ignoring strings and comments.
  function skipBalanced(code, open) {
    const closeOf = { "(": ")", "{": "}", "[": "]" };
    const stack = [];
    for (let i = open; i < code.length; i++) {
      const c = code[i];
      if (c === '"' || c === "'") {
        for (i++; i < code.length && code[i] !== c; i++) if (code[i] === "\\") i++;
      } else if (c === "/" && code[i + 1] === "/") {
        while (i < code.length && code[i] !== "\n") i++;
      } else if (c === "/" && code[i + 1] === "*") {
        const end = code.indexOf("*/", i + 2);
        i = end < 0 ? code.length : end + 1;
      } else if (closeOf[c]) stack.push(closeOf[c]);
      else if (c === stack[stack.length - 1]) {
        stack.pop();
        if (!stack.length) return i + 1;
      }
    }
    return code.length;
  }

  function dedent(code) {
    const lines = String(code || "").replace(/\t/g, "    ").replace(/^\s*\n|\s+$/g, "").split("\n");
    const pad = Math.min(...lines.filter((l) => l.trim()).map((l) => /^ */.exec(l)[0].length));
    return lines.map((l) => l.slice(isFinite(pad) ? pad : 0)).join("\n").trim();
  }

  // Splits a function body into nodes: comments, plain statements, and if/while/for blocks.
  function splitStatements(code) {
    const src = String(code || "").replace(/\r\n?/g, "\n");
    const nodes = [];
    let i = 0;

    const skipSpace = () => { while (i < src.length && /\s/.test(src[i])) i++; };
    // A comment on the same line, right after a statement
    const inlineComment = () => {
      const m = /^[ \t]*(?:\/\/([^\n]*)|\/\*([\s\S]*?)\*\/[ \t]*(?=\n|$))/.exec(src.slice(i));
      if (!m) return "";
      i += m[0].length;
      return cleanCommentText(m[1] != null ? m[1] : m[2]);
    };
    // A braced block, or the single statement that stands in for one
    const readBody = () => {
      skipSpace();
      let comment = "";
      while (src.startsWith("//", i)) { comment = inlineComment(); skipSpace(); }
      if (src[i] === "{") {
        const end = skipBalanced(src, i);
        const inner = src.slice(i + 1, src[end - 1] === "}" ? end - 1 : end);
        i = end;
        // "{ // why" belongs to the block itself
        const m = /^[ \t]*\/\/([^\n]*)\n/.exec(inner);
        return { code: m ? inner.slice(m[0].length) : inner, comment: comment || (m ? cleanCommentText(m[1]) : "") };
      }
      const from = i;
      readStatement();
      nodes.pop();
      return { code: src.slice(from, i), comment };
    };

    function readStatement() {
      const start = i;
      const kw = /^(if|while|for)\b\s*(?:constexpr\s*)?(?=\()/.exec(src.slice(i));
      if (kw) {
        i += kw[0].length;
        const end = skipBalanced(src, i);
        const head = src.slice(i + 1, end - 1).trim();
        i = end;
        const body = readBody();
        const node = { kind: kw[1], head, code: body.code, comment: body.comment, elseCode: null };
        if (kw[1] === "if") {
          const save = i;
          skipSpace();
          if (/^else\b/.test(src.slice(i))) {
            i += 4;
            const other = readBody();
            node.elseCode = other.code;
          } else i = save;
        }
        node.comment = node.comment || inlineComment();
        node.raw = src.slice(start, i).trim();
        nodes.push(node);
        return;
      }
      // Anything else ends at a semicolon, or at the brace that closes a block such as switch or do
      const block = /^(?:switch|do|try|\{|(?:void|int|bool|double|float|auto|struct|class|namespace)\b[^;{=]*\{)/.test(src.slice(i));
      while (i < src.length) {
        const c = src[i];
        if (c === '"' || c === "'") {
          for (i++; i < src.length && src[i] !== c; i++) if (src[i] === "\\") i++;
          i++;
        } else if (c === "/" && (src[i + 1] === "/" || src[i + 1] === "*")) {
          const end = src[i + 1] === "/" ? src.indexOf("\n", i) : src.indexOf("*/", i + 2) + 2;
          i = end < i ? src.length : end;
        } else if (c === "(" || c === "{" || c === "[") {
          i = skipBalanced(src, i);
          if (c === "{" && block && !/^\s*(?:while|catch)\b/.test(src.slice(i))) break;
        } else {
          i++;
          if (c === ";") break;
        }
      }
      const raw = src.slice(start, i).trim();
      nodes.push({ kind: "stmt", raw, text: raw, comment: inlineComment() });
    }

    while (skipSpace(), i < src.length) {
      if (src.startsWith("//", i)) {
        const end = src.indexOf("\n", i);
        nodes.push({ kind: "comment", text: cleanCommentText(src.slice(i, end < 0 ? src.length : end)) });
        i = end < 0 ? src.length : end;
      } else if (src.startsWith("/*", i)) {
        const end = src.indexOf("*/", i);
        nodes.push({ kind: "comment", text: src.slice(i + 2, end < 0 ? src.length : end).replace(/^\s*\*+/gm, "").replace(/\s+/g, " ").trim() });
        i = end < 0 ? src.length : end + 2;
      } else if (src[i] === "#") {
        const end = src.indexOf("\n", i);
        i = end < 0 ? src.length : end;
      } else if (src[i] === ";" || src[i] === "}") i++;
      else readStatement();
    }
    return nodes;
  }

  function negateCondition(cond) {
    const c = String(cond || "").trim();
    if (/^!\s*[\w.:]+(?:\(\s*\))?$/.test(c)) return c.replace(/^!\s*/, "");
    if (/^!\s*\(/.test(c)) {
      const open = c.indexOf("(");
      if (skipBalanced(c, open) === c.length) return c.slice(open + 1, -1).trim();
    }
    return `!(${c})`;
  }

  // =========================================================================
  // One motion call -> action(s)
  // =========================================================================
  // Swing sides: a block stores the side that is LOCKED. LemLib names the locked side too, but
  // EZ-Template and JAR-Template name the side that drives, and RW-Template takes a drive direction.
  const LIB_BY_CALL = {
    pid_odom_set: "ez_template", pid_drive_set: "ez_template", pid_turn_set: "ez_template", pid_swing_set: "ez_template",
    drive_to_point: "jar_template", drive_to_pose: "jar_template", drive_distance: "jar_template", turn_to_angle: "jar_template",
    turn_to_point: "jar_template", left_swing_to_angle: "jar_template", right_swing_to_angle: "jar_template",
    boomerang: "rw_template", turnToAngle: "rw_template", driveTo: "rw_template", swing: "rw_template",
    moveToPoint: "lemlib", moveToPose: "lemlib", turnToPoint: "lemlib", turnToHeading: "lemlib", swingToPoint: "lemlib", swingToHeading: "lemlib",
    followCurve: "lemlib", followSpline: "lemlib",
  };

  function angleDiff(a, b) {
    return ((((a - b + 180) % 360) + 360) % 360) - 180;
  }

  // Returns { acts, lib, asyncArg } or null when the statement isn't a chassis motion.
  function parseMotionCall(stmt, ctx) {
    const m = /^(?:([a-zA-Z_]\w*)\s*(?:\.|->)\s*)?([a-zA-Z_]\w*)\s*\(([\s\S]*)\)\s*;?$/.exec(stmt);
    if (!m || !Object.prototype.hasOwnProperty.call(LIB_BY_CALL, m[2]) || !isValidChassisReceiver(m[1], m[2], ctx.fns)) return null;
    const call = m[2];
    const args = splitCppArgsSafe(m[3].replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, " "));
    const num = (i, fallback = 0) => {
      const v = args[i] == null ? NaN : evaluateNumericArg(args[i], ctx.env);
      return isNaN(v) ? fallback : v;
    };
    const ms = (i, fallback) => Math.round(num(i, 0)) || fallback;
    const make = (type, fields) => Object.assign(createDefaultAction(type, ctx.maxSpeed, ctx.minSpeed), fields);
    const volts = (i) => {
      const v = Math.abs(num(i, NaN));
      return !(v > 0) || (v >= 12 && v <= 12.5) ? ctx.maxSpeed : Math.min(127, Math.round(v <= 12.5 ? (v / 12) * 127 : v));
    };
    const done = (acts, lib, asyncArg = null) => ({ acts: [].concat(acts), lib, asyncArg });
    let lib = LIB_BY_CALL[call];

    // RW-Template's moveToPoint and turnToPoint share LemLib's names but take a direction third
    if ((call === "moveToPoint" || call === "turnToPoint") && !m[1] && args.length >= 4 &&
        (ctx.library === "rw_template" || (/^(?:-?1|fwd|rev)$/i.test(args[2]) && num(3) >= 50)) && !args.some((a) => a.startsWith("{"))) {
      lib = "rw_template";
      const act = make(call, { x: num(0), y: num(1), forwards: num(2, 1) >= 0, timeout: ms(3, 2000) });
      if (call === "moveToPoint") {
        act.maxSpeed = volts(5);
        if (args[4] === "false") act.earlyExitRange = 2;
      }
      return done(act, lib);
    }

    if (lib === "lemlib") {
      if (/^follow/.test(call)) {
        if (args.length < 3 || isNaN(evaluateNumericArg(args[0], ctx.env))) return null;
        return done(make("bezierCurve", { x: num(0), y: num(1), theta: num(2), timeout: ms(3, 2500) }), lib);
      }
      let act;
      if (call === "moveToPoint") act = buildMoveToPointOrThetaAction(m[3], !!m[1], ctx.maxSpeed, ctx.minSpeed, ctx.fns, ctx.env);
      else {
        const shape = {
          moveToPose: () => ({ x: num(0), y: num(1), theta: num(2), timeout: ms(3, 2500) }),
          turnToPoint: () => ({ x: num(0), y: num(1), timeout: ms(2, 1500) }),
          turnToHeading: () => ({ theta: num(0), timeout: ms(1, 1500) }),
          swingToPoint: () => ({ x: num(0), y: num(1), lockedSide: parseDriveSideEnum(args[2]), timeout: ms(3, 2000) }),
          swingToHeading: () => ({ theta: num(0), lockedSide: parseDriveSideEnum(args[1]), timeout: ms(2, 2000) }),
        }[call];
        act = make(call, shape());
      }
      const struct = args.find((a) => a.startsWith("{") && a.endsWith("}"));
      if (struct) {
        const p = parseLemlibStructParams(struct);
        act.forwards = p.forwards;
        if (/\.lead\s*=/.test(struct)) act.lead = p.lead;
        if (p.driftScaler != null && !isNaN(p.driftScaler)) act.driftScaler = Number((p.driftScaler / 2).toFixed(3)); // LemLib's default drift is 2
        if (p.maxSpeed != null) act.maxSpeed = Math.abs(p.maxSpeed);
        if (p.minSpeed != null) act.minSpeed = Math.abs(p.minSpeed);
        if (p.earlyExitRange) act.earlyExitRange = p.earlyExitRange;
      }
      const last = args[args.length - 1];
      const flag = last === "true" || (struct && /\.async\s*=\s*true/.test(struct)) ? true : last === "false" ? false : null;
      act.async = flag === true;
      act._lemAsync = flag;
      return done(act, lib, flag);
    }

    const relative = (dist) => make("moveToPoint", { ...computeRelativeDriveTarget(ctx.pose, dist), forwards: dist >= 0, inferredDriveDist: dist, label: `Drive ${dist >= 0 ? "+" : ""}${dist}"` });

    if (lib === "ez_template") {
      const vec = (s) => splitCppArgsSafe(String(s || "").trim().replace(/^\{|\}$/g, "")).map((p) => evaluateNumericArg(p, ctx.env));
      const speed = (s, fallback) => {
        if (!s || /SPEED/i.test(s)) {
          const known = s && evaluateNumericArg(s, ctx.env);
          return known > 0 ? known : fallback;
        }
        const v = evaluateNumericArg(s, ctx.env);
        return isNaN(v) ? fallback : Math.min(127, Math.max(1, Math.abs(v)));
      };
      const rev = (s) => /\brev\b/i.test(s || "");
      if (call === "pid_odom_set") {
        const point = (text) => {
          const p = splitCppArgsSafe(text.trim().replace(/^\{|\}$/g, ""));
          const v = vec(p[0]);
          const posed = v.length >= 3 && !isNaN(v[2]);
          return make(posed ? "moveToPose" : "moveToPoint", { x: v[0] || 0, y: v[1] || 0, ...(posed ? { theta: v[2] } : {}), forwards: !rev(p[1]), maxSpeed: speed(p[2], 110) });
        };
        // Either a drive distance, one point, or a list of points
        if (!args[0] || !args[0].startsWith("{")) return done(Object.assign(relative(num(0)), { maxSpeed: speed(args[1], 110) }), lib);
        const inner = splitCppArgsSafe(args[0].slice(1, -1));
        return done(inner[0] && /^\{\s*\{/.test(inner[0]) ? inner.map(point) : point(args[0]), lib);
      }
      if (call === "pid_drive_set") return done(Object.assign(relative(num(0)), { maxSpeed: speed(args[1], 110) }), lib);
      if (call === "pid_turn_set") {
        if (args[0] && args[0].startsWith("{")) {
          const v = vec(args[0]);
          return done(make("turnToPoint", { x: v[0] || 0, y: v[1] || 0, forwards: !rev(args[1]), maxSpeed: speed(args[2], 90) }), lib);
        }
        return done(make("turnToHeading", { theta: num(0), maxSpeed: speed(args[1], 90) }), lib);
      }
      return done(make("swingToHeading", { lockedSide: /LEFT/.test(args[0]) ? "RIGHT" : "LEFT", theta: num(1), maxSpeed: speed(args[2], 110) }), lib);
    }

    if (lib === "rw_template") {
      const tail = (act, i) => {
        if (args[i] === "false") act.earlyExitRange = 2;
        act.maxSpeed = volts(i + 1);
        return done(act, lib);
      };
      if (call === "boomerang") {
        return tail(make("moveToPose", { x: num(0), y: num(1), forwards: num(2, 1) >= 0, theta: num(3), lead: num(4, 0.6), timeout: ms(5, 2500) }), 6);
      }
      if (call === "driveTo") return tail(Object.assign(relative(num(0)), { timeout: ms(1, 2000) }), 2);
      if (call === "turnToAngle") {
        const skip = isNaN(num(1, NaN)) && args.length > 2 ? 1 : 0; // turnToAngle(angle, direction, time)
        return tail(make("turnToHeading", { theta: num(0), timeout: ms(1 + skip, 1500) }), 2 + skip);
      }
      const theta = num(0);
      const turnsLeft = angleDiff(theta, ctx.pose.theta) < 0;
      const lockRight = num(1, 1) >= 0 ? !turnsLeft : turnsLeft;
      return tail(make("swingToHeading", { theta, lockedSide: lockRight ? "RIGHT" : "LEFT", timeout: ms(2, 1800) }), 3);
    }

    // JAR-Template. Settle distance 0.x and settle time 0 mean "carry on through".
    const drive = (act, minAt) => {
      const min = num(minAt, 0);
      if (min > 0) act.minSpeed = Math.round((min / 12) * 127);
      act.maxSpeed = volts(minAt + 1);
      if (args[minAt + 3] != null && num(minAt + 4, NaN) === 0) act.earlyExitRange = num(minAt + 3);
      act.timeout = ms(minAt + 5, act.timeout);
      return done(act, lib);
    };
    const turn = (act, maxAt) => {
      act.maxSpeed = volts(maxAt);
      if (args[maxAt + 1] != null && num(maxAt + 2, NaN) === 0) act.earlyExitRange = num(maxAt + 1);
      act.timeout = ms(maxAt + 3, act.timeout);
      return done(act, lib);
    };
    if (call === "drive_to_point") {
      // This drives backwards by itself when the point is behind the robot
      const x = num(0), y = num(1);
      const behind = Math.abs(angleDiff((Math.atan2(x - ctx.pose.x, y - ctx.pose.y) * 180) / Math.PI, ctx.pose.theta)) > 90;
      return drive(make("moveToPoint", { x, y, forwards: !behind }), 2);
    }
    if (call === "drive_to_pose") return drive(make("moveToPose", { x: num(0), y: num(1), theta: num(2), lead: Math.abs(num(3, 0.6)), timeout: 2500 }), 5);
    if (call === "drive_distance") {
      const act = relative(num(0));
      act.maxSpeed = volts(2);
      act.timeout = ms(6, act.timeout);
      return done(act, lib);
    }
    if (call === "turn_to_angle") return turn(make("turnToHeading", { theta: num(0), timeout: 1500 }), 1);
    if (call === "turn_to_point") return turn(make("turnToPoint", { x: num(0), y: num(1), forwards: Math.abs(angleDiff(num(2), 0)) < 90, timeout: 1500 }), 3);
    return turn(make("swingToHeading", { theta: num(0), lockedSide: /^left/.test(call) ? "RIGHT" : "LEFT", timeout: 1800 }), 1);
  }

  // =========================================================================
  // Statements -> actions
  // =========================================================================
  function makeParseContext(defaultMaxSpeed, defaultMinSpeed, depth, visitedFns, fns, extra = {}) {
    return {
      maxSpeed: defaultMaxSpeed, minSpeed: defaultMinSpeed, depth, visitedFns, fns, env: null, library: "auto",
      pose: { x: 0, y: 0, theta: 0 }, start: null, trackWidth: 12, log: [], threads: new Map(), ...extra,
    };
  }

  function parseBody(code, ctx) {
    const actions = [];
    const nodes = splitStatements(code);
    let comments = [];
    let custom = []; // consecutive lines of other code become one block
    let running = null; // the motion a wait or trigger refers to
    let backUpNote = false;

    const takeLabel = (inline) => {
      const label = inline || comments.join(" · ").trim();
      comments = [];
      return label;
    };
    const setLabel = (act, inline) => {
      const label = takeLabel(inline);
      if (label) act.label = label;
      return act;
    };
    const child = (body) => {
      const inner = { ...ctx, depth: ctx.depth + 1, pose: { ...ctx.pose } };
      return ctx.depth < 6 ? { acts: parseBody(body, inner), pose: inner.pose } : { acts: [], pose: ctx.pose };
    };
    const asCode = (body) => {
      const c = dedent(body);
      return c && !/[;}]$/.test(c.replace(/\/\/[^\n]*$/, "").trim()) && !/\/\/[^\n]*$/.test(c) ? `${c};` : c;
    };

    const flushCustom = () => {
      const code = custom.map((c) => c.raw + (c.comment ? ` // ${c.comment}` : "")).join("\n").trim();
      const inline = (custom.find((c) => c.comment) || {}).comment || "";
      const label = custom.label || inline;
      custom = [];
      if (!code) return;
      const act = createDefaultAction("custom", ctx.maxSpeed, ctx.minSpeed);
      act.customCode = code;
      if (label) act.label = label;
      let ms = 0;
      for (const d of code.matchAll(/\b(?:delay|sleep|sleep_for)\s*\(\s*([\d.]+)\s*\)/g)) ms += parseFloat(d[1]);
      for (const w of code.matchAll(/\bwait\s*\(\s*([\d.]+)\s*,\s*(?:vex::)?(?:timeUnits::)?(msec|sec|seconds)\s*\)/gi)) ms += parseFloat(w[1]) * (/^s/i.test(w[2]) ? 1000 : 1);
      act.customDuration = Number((ms / 1000).toFixed(2));
      const isTask = /\b(?:pros::Task|pros::task::create|vex::task|vex::thread)\b/i.test(code);
      const isMechanism = /(?:intake|conveyor|flywheel|piston|clamp|doinker)\w*\.(?:move|spin|set_value|set|open|close)/i.test(code) && ms === 0;
      if (isTask || isMechanism) {
        act.async = true;
        act.showFlowchart = true;
      }
      actions.push(act);
    };
    const pushMotions = (list, inline) => {
      flushCustom();
      list.forEach((act, i) => {
        if (i === 0) setLabel(act, inline);
        if (act.async) act.showFlowchart = true;
        advanceSimPose(ctx.pose, act, ctx.trackWidth);
        actions.push(act);
      });
      return list[list.length - 1];
    };
    const pushWait = (fields, inline, fallbackLabel) => {
      flushCustom();
      const act = Object.assign(createDefaultAction("wait", ctx.maxSpeed, ctx.minSpeed), fields, { showFlowchart: true });
      const label = takeLabel(inline);
      act.label = label || fallbackLabel || "";
      actions.push(act);
      return act;
    };
    const settle = (inline, exitRange = 0) => {
      // Blocking right after the motion is what a plain motion block already means
      const last = actions[actions.length - 1];
      if (running && !custom.length && last === running.act) {
        if (exitRange) last.earlyExitRange = Math.max(last.earlyExitRange || 0, exitRange);
        last.async = false;
        if (inline && !last.label) last.label = inline;
        running = null;
        return;
      }
      if (running && running.act && !running.triggered) running.act.async = running.act.showFlowchart = true;
      pushWait({ waitType: "done", async: false, implied: true }, inline, "Wait until chassis settles");
      running = null;
    };

    nodes.forEach((node, idx) => {
      if (node.kind === "comment") {
        if (/^NOTE:/.test(node.text)) {
          if (/back up to the point and then turn/.test(node.text)) backUpNote = true;
          return;
        }
        // A new comment starts a new step
        if (custom.length) flushCustom();
        if (node.text) comments.push(node.text);
        return;
      }

      if (node.kind !== "stmt") {
        const asRaw = () => {
          if (!custom.length) custom.label = takeLabel("");
          custom.push({ raw: dedent(node.raw), comment: "" });
        };
        if (node.kind === "if") {
          flushCustom();
          const act = createDefaultAction("ifElse", ctx.maxSpeed, ctx.minSpeed);
          const yes = child(node.code), no = child(node.elseCode || "");
          Object.assign(act, {
            condition: node.head || "true", isTernary: false,
            thenCode: asCode(node.code), elseCode: asCode(node.elseCode || ""),
            thenChildren: yes.acts, elseChildren: no.acts, thenAction: yes.acts[0] || null, elseAction: no.acts[0] || null,
          });
          act.thenLabel = act.thenAction ? getActionHumanLabel(act.thenAction, act.thenCode) : "No Action";
          act.elseLabel = act.elseAction ? getActionHumanLabel(act.elseAction, act.elseCode) : "No Action";
          setLabel(act, node.comment);
          actions.push(act);
          Object.assign(ctx.pose, yes.pose);
          ctx.log.push(`Parsed if (${act.condition}): ${yes.acts.length} step(s), else ${no.acts.length}`);
          running = null;
          return;
        }
        const count = node.kind === "for" ? /^[^;]*=\s*0\s*;\s*\w+\s*(<=?|!=)\s*(\d+)\s*;\s*(?:\w+\s*\+\+|\+\+\s*\w+|\w+\s*\+=\s*1)\s*$/.exec(node.head) : null;
        const forever = node.kind === "for" ? /^\s*;\s*;\s*$/.test(node.head) : /^(?:true|1)$/.test(node.head);
        if (node.kind === "for" && !count && !forever) return asRaw(); // not a simple count, so keep the code as it is
        flushCustom();
        const act = createDefaultAction("loop", ctx.maxSpeed, ctx.minSpeed);
        const body = child(node.code);
        // A short sleep at the end only keeps the loop from hogging the Brain
        const tail = body.acts[body.acts.length - 1];
        if (!count && tail && tail.type === "wait" && tail.waitType === "time" && tail.delayMs <= 20 && !tail.label) body.acts.pop();
        Object.assign(act, {
          loopMode: count ? "for" : forever ? "forever" : "until",
          condition: count ? "limit_switch.get_value()" : forever ? "true" : negateCondition(node.head),
          times: count ? parseInt(count[2], 10) + (count[1] === "<=" ? 1 : 0) : 5,
          loopCode: asCode(node.code), children: body.acts, loopAction: body.acts[0] || null,
        });
        act.loopLabel = act.loopAction ? getActionHumanLabel(act.loopAction, act.loopCode) : "No Action";
        setLabel(act, node.comment);
        actions.push(act);
        Object.assign(ctx.pose, body.pose);
        ctx.log.push(`Parsed loop: ${count ? `${act.times} times` : act.loopMode === "until" ? `until ${act.condition}` : "forever"}`);
        running = null;
        return;
      }

      const text = node.text.replace(/\s*;$/, "").trim();
      if (!text || /^(?:extern|using|return)\b/.test(text)) return;
      let m;

      // Start position and heading
      m = /^(?:\w+\s*(?:\.|->)\s*)?(setPose|odom_xyt_set|odom_pose_set|set_coordinates|setOdom)\s*\(\s*(?:(?:lemlib::)?Pose\s*[({]|\{)?([\s\S]*?)[)}]*$/.exec(text);
      if (m) {
        const v = splitCppArgsSafe(m[2]).map((a) => evaluateNumericArg(a, ctx.env));
        if (v.length >= 3) {
          flushCustom();
          const pose = { x: isNaN(v[0]) ? -60 : v[0], y: isNaN(v[1]) ? -60 : v[1], theta: isNaN(v[2]) ? 0 : v[2] };
          if (ctx.depth === 0 && !actions.length) ctx.start = pose;
          else if (ctx.depth === 0 && !ctx.start) ctx.start = pose;
          Object.assign(ctx.pose, pose);
          ctx.log.push(`Found start pose: ${m[1]}(${pose.x}, ${pose.y}, ${pose.theta}°)`);
          comments = [];
          return;
        }
      }
      m = /^(?:\w+\s*(?:\.|->)\s*)?(?:drive_angle_set|set_heading)\s*\(([\s\S]*)\)$/.exec(text);
      if (m) {
        const theta = evaluateNumericArg(m[1], ctx.env);
        if (!isNaN(theta)) {
          ctx.pose.theta = theta;
          if (!ctx.start && ctx.depth === 0) ctx.start = { ...ctx.pose };
        }
        comments = [];
        return;
      }

      const ternary = tryParseTernary(text);
      if (ternary) {
        flushCustom();
        const act = createDefaultAction("ifElse", ctx.maxSpeed, ctx.minSpeed);
        const yes = child(`${ternary.thenExpr};`), no = child(`${ternary.elseExpr};`);
        Object.assign(act, {
          condition: ternary.condition, isTernary: true, thenCode: `${ternary.thenExpr};`, elseCode: `${ternary.elseExpr};`,
          thenChildren: yes.acts, elseChildren: no.acts, thenAction: yes.acts[0] || null, elseAction: no.acts[0] || null,
        });
        act.thenLabel = getActionHumanLabel(act.thenAction, act.thenCode);
        act.elseLabel = getActionHumanLabel(act.elseAction, act.elseCode);
        setLabel(act, node.comment);
        actions.push(act);
        ctx.log.push(`Parsed ternary: ${ternary.condition}`);
        return;
      }

      // Background motions: runAsync([]{ ... }) and vex::thread name([]{ ... })
      m = /^(?:runAsync\s*\(|(?:vex::)?(?:thread|task)\s+(\w+)\s*(?:\(|=\s*(?:vex::)?(?:thread|task)\s*\())\s*\[[^\]]*\]\s*(?:\(\s*(?:void)?\s*\))?\s*(?:->\s*\w+\s*)?\{([\s\S]*)\}\s*\)$/.exec(text);
      if (m) {
        const before = { ...ctx.pose };
        const inner = { ...ctx, depth: ctx.depth + 1, pose: { ...ctx.pose } };
        const list = parseBody((backUpNote ? "// NOTE: back up to the point and then turn\n" : "") + m[2], inner).filter((a) => !(a.type === "custom" && /^return\b/.test(a.customCode)));
        backUpNote = false;
        if (list.length === 1 && REAL_MOTION_TYPES.has(list[0].type)) {
          Object.assign(ctx.pose, before);
          list[0].async = true;
          running = { act: pushMotions(list, node.comment), name: m[1] || null };
          if (m[1]) ctx.threads.set(m[1], running);
          ctx.log.push(`Parsed ${list[0].type} running in the background`);
          return;
        }
      }

      // Waiting for the running motion
      m = /^(?:\w+\s*(?:\.|->)\s*)?(pid_wait_until|waitUntilTraveled|waitUntilTurned)\s*\(([\s\S]*)\)$/.exec(text) ||
        /^(?:chassis|bot|drive|drivetrain|robot)\s*(?:\.|->)\s*(waitUntil)\s*\(([\s\S]*)\)$/.exec(text) ||
        /^(waitUntil)\s*\(\s*!\s*\w+\.joinable\s*\(\s*\)\s*\|\|[\s\S]*>=?\s*([\d.]+)\s*\)$/.exec(text);
      if (m && !isNaN(evaluateNumericArg(m[2], ctx.env))) {
        const d = evaluateNumericArg(m[2], ctx.env) || 12;
        if (running) {
          // The trigger itself already says the motion keeps going
          running.triggered = true;
          running.act.async = false;
        }
        const turn = running && /^(?:turn|swing)/.test(running.act.type);
        pushWait({ waitType: "distance", distance: d, async: true }, node.comment, `Trigger @ ${d}${turn ? "°" : '"'} into motion`);
        ctx.log.push(`Parsed trigger at ${d}${turn ? " degrees" : " inches"}`);
        return;
      }
      m = /^(?:\w+\s*(?:\.|->)\s*)?(pid_wait_quick_chain|pid_wait_quick|pid_wait|waitForMotion)\s*\(\s*\)$/.exec(text);
      if (m) return settle(node.comment, m[1] === "pid_wait_quick_chain" ? 2 : m[1] === "pid_wait_quick" ? 1 : 0);
      m = /^(\w+)\.join\s*\(\s*\)$/.exec(text);
      if (m && ctx.threads.has(m[1])) return settle(node.comment);
      if (/^(?:chassis|bot|drive|drivetrain|robot)\s*(?:\.|->)\s*waitUntilDone\s*\(\s*\)$/.test(text)) {
        pushWait({ waitType: "done", async: false }, node.comment, "Wait until chassis settles");
        running = null;
        return;
      }

      const motion = parseMotionCall(text, ctx);
      if (motion) {
        const act = motion.acts[0];
        const prev = custom.length ? null : actions[actions.length - 1];
        if (motion.lib === "jar_template" && prev && prev.jarFacing && act.type === "moveToPoint" && prev.x === act.x && prev.y === act.y && !comments.length) {
          // turn_to_point then drive_to_point: the turn only picks which way round to drive
          actions.pop();
          act.forwards = prev.forwards;
          if (prev.label && !node.comment) act.label = prev.label;
          act.jarBackUp = prev.jarBackUp;
          advanceSimPose(ctx.pose, act, ctx.trackWidth);
          actions.push(act);
          running = null;
          return;
        }
        if (motion.lib === "jar_template" && prev && prev.jarBackUp && act.type === "turnToHeading") {
          // drive_to_point then turn_to_angle, written for a pose the robot backs into
          delete prev.jarBackUp;
          prev.type = "moveToPose";
          prev.theta = act.theta;
          prev.forwards = false;
          advanceSimPose(ctx.pose, prev, ctx.trackWidth);
          return;
        }
        if (motion.lib === "jar_template") {
          if (act.type === "turnToPoint") {
            const behind = Math.abs(angleDiff((Math.atan2(act.x - ctx.pose.x, act.y - ctx.pose.y) * 180) / Math.PI, ctx.pose.theta)) > 90;
            if (behind === act.forwards) Object.defineProperty(act, "jarFacing", { value: true, configurable: true });
          }
          if (backUpNote) Object.defineProperty(act, "jarBackUp", { value: true, configurable: true, writable: true });
          backUpNote = false;
        }
        const last = pushMotions(motion.acts, node.comment);
        running = motion.lib === "ez_template" ? { act: last } : motion.lib === "lemlib" ? { act: last, lem: motion.asyncArg } : null;
        ctx.log.push(`Parsed ${motion.acts.map((a) => (/Heading$/.test(a.type) ? `${a.type}(${a.theta}°${a.type === "swingToHeading" ? `, ${a.lockedSide} locked` : ""})` : `${a.type}(${a.x}, ${a.y}${a.type === "moveToPose" ? `, ${a.theta}°` : ""})`)).join(", ")}`);
        return;
      }

      const expanded = expandCustomFunctionCall(text, ctx.fns, ctx.maxSpeed, ctx.minSpeed, ctx.depth, ctx.env, ctx.visitedFns, ctx.pose);
      if (expanded && expanded.length) {
        pushMotions(expanded, node.comment);
        running = null;
        ctx.log.push(`Read ${expanded.length} motion(s) from ${text}`);
        return;
      }

      // A delay on its own is a Wait block; inside a run of mechanism code it stays with that code.
      m = /^(?:(?:pros::(?:c::)?)?delay|(?:vex::)?(?:this_thread::sleep_for|task::sleep))\s*\(\s*([\d.]+)\s*\)$/.exec(text) ||
        /^(?:vex::)?wait\s*\(\s*([\d.]+)\s*,\s*(?:vex::)?(?:timeUnits::)?(msec|sec|seconds)\s*\)$/i.exec(text);
      if (m && !custom.length) {
        const act = pushWait({ waitType: "time", delayMs: Math.round(parseFloat(m[1]) * (/^s/i.test(m[2] || "") ? 1000 : 1)) || 250 }, node.comment);
        ctx.log.push(`Parsed delay: ${act.delayMs}ms`);
        return;
      }

      if (!custom.length) custom.label = takeLabel("");
      custom.push({ raw: dedent(node.raw), comment: node.comment });
    });
    flushCustom();

    return actions.filter((act, i) => {
      const next = actions[i + 1];
      // Exports finish the running motion before the next one starts, so that wait isn't a step of its own
      if (act.implied) {
        delete act.implied;
        if ((!next || REAL_MOTION_TYPES.has(next.type)) && act.label === "Wait until chassis settles") return false;
      }
      if (REAL_MOTION_TYPES.has(act.type) && next) act._next = next;
      return true;
    }).map((act) => {
      const next = act._next;
      delete act._next;
      // LemLib motions carry on into whatever follows unless told to block
      if (next && act._lemAsync === null && (next.type === "custom" || (next.type === "wait" && next.waitType === "time"))) act.async = act.showFlowchart = true;
      delete act._lemAsync;
      return act;
    });
  }

  // Parse several statements into a list of actions
  function parseStatementsToList(codeStr, defaultMaxSpeed = 127, defaultMinSpeed = 0, recursionDepth = 0, visitedFns = null, customFnsMap = null) {
    if (!codeStr || typeof codeStr !== "string") return [];
    return parseBody(codeStr, makeParseContext(defaultMaxSpeed, defaultMinSpeed, recursionDepth, visitedFns, customFnsMap || getActiveCustomFunctionsMap()));
  }

  // Parse one statement. Code that holds several steps becomes the first real one, or a custom block.
  function parseStatementToAction(stmtStr, defaultMaxSpeed = 127, defaultMinSpeed = 0, recursionDepth = 0, visitedFns = null, customFnsMap = null) {
    if (!stmtStr || !String(stmtStr).trim()) return null;
    const text = String(stmtStr).trim();
    const list = parseStatementsToList(/[;}]$/.test(text) ? text : `${text};`, defaultMaxSpeed, defaultMinSpeed, recursionDepth, visitedFns, customFnsMap);
    if (list.length === 1) return list[0];
    const act = createDefaultAction("custom", defaultMaxSpeed, defaultMinSpeed);
    act.customCode = /[;}]$/.test(text) ? text : `${text};`;
    return act;
  }

  // The first if/else in some code, or null
  function parseIfElseFromCode(codeStr, defaultMaxSpeed = 127, defaultMinSpeed = 0, recursionDepth = 0, visitedFns = null, customFnsMap = null) {
    if (!codeStr || !/\bif\b|\?/.test(codeStr)) return null;
    return parseStatementsToList(/[;}]\s*$/.test(codeStr) ? codeStr : `${codeStr};`, defaultMaxSpeed, defaultMinSpeed, recursionDepth, visitedFns, customFnsMap).find((a) => a.type === "ifElse") || null;
  }

  // The first while/for loop in some code, or null
  function parseLoopFromCode(codeStr, defaultMaxSpeed = 127, defaultMinSpeed = 0, recursionDepth = 0, visitedFns = null, customFnsMap = null) {
    if (!codeStr || !/\b(?:while|for)\b/.test(codeStr)) return null;
    return parseStatementsToList(codeStr, defaultMaxSpeed, defaultMinSpeed, recursionDepth, visitedFns, customFnsMap).find((a) => a.type === "loop") || null;
  }

  // Human-readable action label helper
  function getActionHumanLabel(act, defaultCode = "") {
    if (!act) {
      if (/clamp/i.test(defaultCode)) return defaultCode.includes("false") ? "Release Clamp" : "Clamp Goal";
      if (/intake/i.test(defaultCode)) return defaultCode.includes("0") ? "Intake Off" : "Intake On";
      return defaultCode.split("\n")[0] || "Custom Action";
    }
    if (act.type === "moveToPoint") {
      return act.forwards !== false ? "Move forward" : "Move backwards";
    }
    if (act.type === "moveToPose") {
      return act.forwards !== false ? "Move forward (Pose)" : "Move backwards (Pose)";
    }
    if (act.type === "turnToHeading") {
      return `Turn to ${act.theta}°`;
    }
    if (act.type === "turnToPoint") {
      return `Turn to (${act.x}, ${act.y})`;
    }
    if (act.type === "swingToHeading") {
      return `Swing to ${act.theta}° (${act.lockedSide || 'LEFT'})`;
    }
    if (act.type === "swingToPoint") {
      return `Swing to (${act.x}, ${act.y})`;
    }
    if (act.type === "wait") {
      return act.waitType === "distance" ? `Wait ${act.distance}"` : (act.waitType === "done" ? "Wait Until Done" : `Delay ${act.delayMs}ms`);
    }
    if (act.type === "custom") {
      const code = act.customCode || "";
      if (/clamp.*true/i.test(code)) return "Clamp Goal";
      if (/clamp.*false/i.test(code)) return "Release Clamp";
      if (/intake.*0/i.test(code)) return "Intake Off";
      if (/intake/i.test(code)) return "Intake On";
      return code.split("\n")[0] || "Custom Action";
    }
    return act.type;
  }

  function createDefaultAction(type, defaultMaxSpeed = 127, defaultMinSpeed = 0) {
    if (type === "ifElse") {
      const defThen = {
        id: uid(),
        type: "moveToPoint",
        x: 24,
        y: 24,
        timeout: 2000,
        forwards: true,
        maxSpeed: defaultMaxSpeed,
        minSpeed: defaultMinSpeed,
        earlyExitRange: 0,
      };
      const defElse = {
        id: uid(),
        type: "moveToPoint",
        x: -24,
        y: -24,
        timeout: 2000,
        forwards: false,
        maxSpeed: defaultMaxSpeed,
        minSpeed: defaultMinSpeed,
        earlyExitRange: 0,
      };
      return {
        id: uid(),
        type: "ifElse",
        condition: "true",
        thenLabel: "Move forward",
        elseLabel: "Move backwards",
        thenCode: "chassis.moveToPoint(24, 24, 2000);",
        elseCode: "chassis.moveToPoint(-24, -24, 2000, {.forwards = false});",
        thenAction: defThen,
        elseAction: defElse,
        thenChildren: [defThen],
        elseChildren: [defElse],
        activeSimBranch: "then",
        label: "",
        async: false,
      };
    }
    return {
      id: uid(),
      type,
      x: 0,
      y: 0,
      theta: 0,
      lead: 0.6,
      cp1X: null,
      cp1Y: null,
      cp2X: null,
      cp2Y: null,
      lead1: 18,
      lead2: 18,
      timeout: type === "bezierCurve" ? 2500 : 2000,
      forwards: true,
      maxSpeed: defaultMaxSpeed,
      minSpeed: defaultMinSpeed,
      earlyExitRange: 0,
      lockedSide: "LEFT",
      async: false,
      offsetX: 0,
      offsetY: 0,
      offsetTheta: 0,
      customCode: "",
      customDuration: 0,
      label: "",
      // Wait / Event Trigger properties
      waitType: "distance", // "distance" | "done" | "time"
      distance: 12,
      delayMs: 250,
      driftScaler: 1.0,
    };
  }

  // -------------------------------------------------------------
  // Custom Function Definition Extraction & Motion Inference
  // -------------------------------------------------------------
  const THETA_PARAM_REGEX = /^(theta|heading|angle|deg|degrees|dir|h|th|yaw|target_?theta|target_?heading|end_?theta|final_?heading)$/i;
  const CHASSIS_OBJ_REGEX = /^(?:chassis|bot|drive|drivetrain|robot|lemlib|odom)$/i;
  const RESERVED_CPP_CALLS = new Set([
    "if", "else", "while", "for", "switch", "case", "return", "sizeof", "alignof",
    // LemLib
    "setPose", "moveToPoint", "moveToPose", "turnToPoint", "turnToHeading",
    "swingToPoint", "swingToHeading", "waitUntil", "waitUntilDone", "follow",
    "followCurve", "followSpline",
    // EZ-Template
    "pid_odom_set", "pid_drive_set", "pid_turn_set", "pid_swing_set",
    "pid_wait", "pid_wait_quick", "pid_wait_quick_chain", "pid_wait_until",
    "odom_xyt_set", "drive_angle_set", "odom_x_set", "odom_y_set",
    // RW-Template
    "setOdom", "driveTo", "driveDistance", "turnToAngle", "swing", "leftSwing", "rightSwing",
    // JAR-Template
    "drive_to_point", "drive_to_pose", "drive_distance", "turn_to_angle", "turn_to_point",
    "left_swing_to_angle", "right_swing_to_angle", "set_coordinates", "set_heading",
    // System / Subsystems
    "delay", "wait", "sleep", "Task", "move", "move_velocity",
    "move_absolute", "move_relative", "move_voltage", "brake", "set_value", "printf", "print"
  ]);
  const REAL_MOTION_TYPES = new Set([
    "moveToPoint",
    "moveToPose",
    "turnToHeading",
    "turnToPoint",
    "swingToHeading",
    "swingToPoint",
    "bezierCurve"
  ]);

  function isPureChassisAction(a) {
    if (!a) return false;
    if (REAL_MOTION_TYPES.has(a.type)) return true;
    if (a.type === "wait" && (a.waitType === "distance" || a.waitType === "done")) return true;
    return false;
  }

  function isValidChassisReceiver(objName, methodName = "", fnsMap = null) {
    if (objName) {
      return CHASSIS_OBJ_REGEX.test(objName.trim());
    }
    if (methodName && fnsMap && fnsMap.has(methodName)) {
      const def = fnsMap.get(methodName);
      if (def && !def.onlyContainsChassisMotions) {
        return false;
      }
    }
    return true;
  }

  // Strictly verify that a function body ONLY contains chassis motion commands (moveToPoint, moveToPose, turnToHeading, etc.)
  // and no lift/subsystem/motor/PID/control-flow commands.
  function checkBodyOnlyContainsChassisMotions(bodyStr, knownPureFnNames = null) {
    if (!bodyStr || typeof bodyStr !== "string") return false;
    const clean = stripCommentsPreserveLength(bodyStr).trim();
    if (!clean) return false;

    const stmts = [];
    let cur = "";
    let parenDepth = 0;
    let braceDepth = 0;
    let inString = false;
    let quoteChar = "";

    for (let i = 0; i < clean.length; i++) {
      const c = clean[i];
      const prev = i > 0 ? clean[i - 1] : "";
      if (inString) {
        cur += c;
        if (c === quoteChar && prev !== "\\") inString = false;
        continue;
      }
      if (c === '"' || c === "'") {
        inString = true;
        quoteChar = c;
        cur += c;
        continue;
      }
      if (c === "(") {
        parenDepth++;
        cur += c;
        continue;
      }
      if (c === ")") {
        if (parenDepth > 0) parenDepth--;
        cur += c;
        continue;
      }
      if (c === "{") {
        // Braces are only allowed inside (...) for LemLib struct params like {.forwards = false}
        if (parenDepth === 0) return false;
        braceDepth++;
        cur += c;
        continue;
      }
      if (c === "}") {
        if (parenDepth === 0) return false;
        if (braceDepth > 0) braceDepth--;
        cur += c;
        continue;
      }
      if (c === ";" && parenDepth === 0 && braceDepth === 0) {
        const s = cur.trim();
        if (s) stmts.push(s);
        cur = "";
        continue;
      }
      cur += c;
    }

    const trailing = cur.trim();
    if (trailing) stmts.push(trailing);
    if (stmts.length === 0) return false;

    const directMotionRe = /^(?:(?:chassis|bot|drive|drivetrain|robot|lemlib|odom)\s*(?:\.|->)\s*)?(moveToPoint|moveToPose|turnToHeading|turnToPoint|swingToHeading|swingToPoint|followCurve|followSpline|follow|waitUntil|waitUntilDone|setPose|pid_odom_set|pid_drive_set|pid_turn_set|pid_swing_set|pid_wait|pid_wait_quick|pid_wait_quick_chain|pid_wait_until|odom_xyt_set|drive_angle_set|drive_to_point|drive_to_pose|drive_distance|turn_to_angle|turn_to_point|left_swing_to_angle|right_swing_to_angle|set_coordinates|set_heading|driveTo|driveDistance|turnToAngle|swing|leftSwing|rightSwing|setOdom)\s*\([\s\S]*\)$/i;
    const realMoveCmdRe = /^(?:moveToPoint|moveToPose|turnToHeading|turnToPoint|swingToHeading|swingToPoint|followCurve|followSpline|follow|pid_odom_set|pid_drive_set|pid_turn_set|pid_swing_set|drive_to_point|drive_to_pose|drive_distance|turn_to_angle|turn_to_point|left_swing_to_angle|right_swing_to_angle|driveTo|driveDistance|turnToAngle|swing|leftSwing|rightSwing)$/i;
    const standaloneCallRe = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*\([\s\S]*\)$/;

    let hasAtLeastOneMove = false;
    for (let i = 0; i < stmts.length; i++) {
      const st = stmts[i].trim();
      if (!st) continue;
      if (/^(?:if|else|while|for|switch|return)\b/i.test(st)) return false;

      const dm = st.match(directMotionRe);
      if (dm) {
        const cmdName = dm[1];
        if (realMoveCmdRe.test(cmdName)) {
          hasAtLeastOneMove = true;
        }
        continue;
      }

      const sc = st.match(standaloneCallRe);
      if (sc && knownPureFnNames && knownPureFnNames.has(sc[1])) {
        hasAtLeastOneMove = true;
        continue;
      }

      // Any other statement (e.g. lift.move_absolute, intake.move, pros::delay, variables) disqualifies this function
      return false;
    }

    return hasAtLeastOneMove;
  }

  let cachedCustomFunctions = new Map();
  let cachedProjectFunctionsMap = new Map();
  let cachedProjectFingerprint = "";
  const inferredCustomCodeCache = new Map();

  function evaluateNumericArg(exprStr, env = {}) {
    if (exprStr == null) return NaN;
    let s = String(exprStr).trim();
    if (!s) return NaN;
    if (/^(?:ez::)?fwd$/i.test(s)) return 1;
    if (/^(?:ez::)?rev$/i.test(s)) return -1;
    // Substitute known parameter values from env
    if (env && typeof env === "object") {
      for (const [k, v] of Object.entries(env)) {
        if (k.startsWith("__")) continue;
        if (v != null && !isNaN(Number(v))) {
          const re = new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g");
          s = s.replace(re, `(${Number(v)})`);
        }
      }
    }
    // Strip C++ EZ-Template / VEX user-defined unit literals & float suffixes (_in, _deg, _okapi, 24.0f)
    s = s.replace(/(\d)_?(?:in|deg|rad|ft|mm|cm|msec|ms|sec|pct|rpm|volt|f)\b/gi, "$1");
    // Only evaluate if expression consists purely of numbers, arithmetic operators, and parens
    if (/^[0-9.+\-*/()\s]+$/.test(s)) {
      try {
        const val = Function(`"use strict"; return (${s});`)();
        if (typeof val === "number" && isFinite(val)) {
          return Number(val.toFixed(3));
        }
      } catch (_) {}
    }
    const direct = parseFloat(s);
    return isNaN(direct) ? NaN : direct;
  }

  function parseFunctionParamsList(paramsStr) {
    if (!paramsStr || !paramsStr.trim() || paramsStr.trim() === "void") return [];
    const parts = splitCppArgsSafe(paramsStr);
    const params = [];
    parts.forEach((part, idx) => {
      let clean = part.replace(/\/\*.*?\*\//g, "").trim();
      if (!clean) return;
      let defaultVal = null;
      const eqIdx = clean.indexOf("=");
      if (eqIdx !== -1) {
        defaultVal = clean.slice(eqIdx + 1).trim();
        clean = clean.slice(0, eqIdx).trim();
      }
      const tokens = clean.replace(/[&*]+/g, " ").trim().split(/\s+/);
      const name = tokens[tokens.length - 1] || `param${idx}`;
      const type = tokens.slice(0, -1).join(" ") || "double";
      const isThetaLike = THETA_PARAM_REGEX.test(name) || (idx === 2 && /^(x|target_?x|px)$/i.test(params[0]?.name || "") && /^(y|target_?y|py)$/i.test(params[1]?.name || ""));
      params.push({ name, type, defaultVal, index: idx, isThetaLike });
    });
    return params;
  }

  // Replace comments with spaces (preserving newlines and character indices) so commented-out functions are ignored
  function stripCommentsPreserveLength(codeStr) {
    const chars = codeStr.split("");
    let inString = false;
    let strQuote = "";
    let inSingle = false;
    let inMulti = false;
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i];
      const prev = i > 0 ? codeStr[i - 1] : "";
      const next = i < chars.length - 1 ? chars[i + 1] : "";
      if (inSingle) {
        if (c === "\n") {
          inSingle = false;
        } else {
          chars[i] = " ";
        }
        continue;
      }
      if (inMulti) {
        if (c === "*" && next === "/") {
          chars[i] = " ";
          chars[i + 1] = " ";
          inMulti = false;
          i++;
        } else if (c !== "\n") {
          chars[i] = " ";
        }
        continue;
      }
      if (inString) {
        if (c === strQuote && prev !== "\\") inString = false;
        continue;
      }
      if (c === '"' || c === "'") {
        inString = true;
        strQuote = c;
        continue;
      }
      if (c === "/" && next === "/") {
        chars[i] = " ";
        chars[i + 1] = " ";
        inSingle = true;
        i++;
        continue;
      }
      if (c === "/" && next === "*") {
        chars[i] = " ";
        chars[i + 1] = " ";
        inMulti = true;
        i++;
        continue;
      }
    }
    return chars.join("");
  }

  function extractFunctionsFromCodeString(codeStr, sourceFile = "inline", existingPureNames = null) {
    const fnMap = new Map();
    const fnList = [];
    fnMap._orderedList = fnList;
    if (!codeStr || typeof codeStr !== "string" || codeStr.length > 120000) return fnMap;

    const pureFnNames = existingPureNames ? new Set(existingPureNames) : new Set();
    const cleanCode = stripCommentsPreserveLength(codeStr);
    const fnHeaderRegex = /(?:^|[\n;{}])\s*(?:inline\s+|static\s+)?(?:void|int|bool|double|float|auto)\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(([^);{}]*)\)\s*\{/g;
    let match;
    while ((match = fnHeaderRegex.exec(cleanCode)) !== null) {
      const fnName = match[1];
      if (RESERVED_CPP_CALLS.has(fnName) && fnName !== "moveToPoint" && fnName !== "moveToPose") {
        continue;
      }
      const paramsRaw = match[2] || "";
      const startBodyIdx = fnHeaderRegex.lastIndex;

      let depth = 1;
      let endBodyIdx = startBodyIdx;
      let inString = false;
      let strQuote = "";

      for (let i = startBodyIdx; i < cleanCode.length; i++) {
        const char = cleanCode[i];
        const prevChar = i > startBodyIdx ? cleanCode[i - 1] : "";

        if (inString) {
          if (char === strQuote && prevChar !== "\\") inString = false;
          continue;
        }
        if (char === '"' || char === "'") {
          inString = true;
          strQuote = char;
          continue;
        }
        if (char === "{") {
          depth++;
        } else if (char === "}") {
          depth--;
          if (depth === 0) {
            endBodyIdx = i;
            fnHeaderRegex.lastIndex = i + 1;
            break;
          }
        }
      }

      // Ignore unclosed / malformed function blocks
      if (depth !== 0) {
        continue;
      }

      const body = codeStr.substring(startBodyIdx, endBodyIdx);
      const prefixMatch = match[0].match(/^\s*[\n;{}]/);
      const headerStartIdx = match.index + (prefixMatch ? prefixMatch[0].length : 0);
      const params = parseFunctionParamsList(paramsRaw);
      const isThreeCoordThetaSignature = Boolean(params.length >= 3 && params[2].isThetaLike);
      const onlyContainsChassisMotions = checkBodyOnlyContainsChassisMotions(body, pureFnNames);
      if (onlyContainsChassisMotions) {
        pureFnNames.add(fnName);
      }

      // Check if body contains moveToPoint(x, y, theta) or other LemLib movements (only if pure motion function)
      const mtpInBodyMatch = onlyContainsChassisMotions
        ? body.match(/(?:(?:chassis|bot|drive|drivetrain|robot|lemlib|odom)\s*(?:\.|->)\s*)?moveToPoint\s*\(([^;)]+)\)/i)
        : null;
      let hasMoveToPointTheta = Boolean(onlyContainsChassisMotions && isThreeCoordThetaSignature && fnName === "moveToPoint");
      if (mtpInBodyMatch) {
        const bodyMtpArgs = splitCppArgsSafe(mtpInBodyMatch[1]).filter((a) => {
          const t = a.trim();
          return !(t.startsWith("{") && t.endsWith("}"));
        });
        if (bodyMtpArgs.length >= 3) {
          const thirdArg = bodyMtpArgs[2].trim();
          const matchedParam = params.find((p) => p.name === thirdArg);
          if (matchedParam && !/^(timeout|time|ms|duration)$/i.test(matchedParam.name)) {
            matchedParam.isThetaLike = true;
            hasMoveToPointTheta = true;
          } else if (THETA_PARAM_REGEX.test(thirdArg) || bodyMtpArgs.length >= 4) {
            hasMoveToPointTheta = true;
          } else if (!isNaN(parseFloat(thirdArg)) && Math.abs(parseFloat(thirdArg)) <= 360) {
            hasMoveToPointTheta = true;
          }
        }
      }
      const hasMoveToPoint3 = !!mtpInBodyMatch;
      const hasAnyMotion = onlyContainsChassisMotions;

      const fnDef = {
        name: fnName,
        params,
        paramsRaw: paramsRaw.trim(),
        body,
        sourceFile,
        headerStartIdx,
        fullEndIdx: endBodyIdx + 1,
        hasMoveToPoint3,
        hasMoveToPointTheta,
        hasAnyMotion,
        onlyContainsChassisMotions,
        isThreeCoordThetaSignature,
      };
      // If overloaded in same file, prefer the overload that onlyContainsChassisMotions
      const prevDef = fnMap.get(fnName);
      if (!prevDef || fnDef.onlyContainsChassisMotions || !prevDef.onlyContainsChassisMotions) {
        fnMap.set(fnName, fnDef);
      }
      fnList.push(fnDef);
    }

    // Second pass: resolve transitive pure motion wrappers (e.g. wrapper calling another pure motion function defined below it)
    let changed = true;
    while (changed) {
      changed = false;
      for (const def of fnList) {
        if (!def.onlyContainsChassisMotions && checkBodyOnlyContainsChassisMotions(def.body, pureFnNames)) {
          def.onlyContainsChassisMotions = true;
          def.hasAnyMotion = true;
          if (def.isThreeCoordThetaSignature && def.name === "moveToPoint") {
            def.hasMoveToPointTheta = true;
          }
          pureFnNames.add(def.name);
          fnMap.set(def.name, def);
          changed = true;
        }
      }
    }

    return fnMap;
  }

  function shouldScanProjectFile(fileName, content) {
    if (!fileName || typeof content !== "string") return false;
    if (content.length > 100000) return false;
    if (!/\.(cpp|cc|cxx|c|hpp|hh|h)$/i.test(fileName)) return false;
    // Skip vendor/SDK headers and build artifacts (liblvgl, pros, lemlib, okapi, firmware, etc.)
    if (/(?:^|\/)(?:include\/(?:liblvgl|pros|lemlib|okapi|display|Eigen)|firmware|bin|build|\.cache|\.d\b)/i.test(fileName)) {
      return false;
    }
    return true;
  }

  function computeProjectFingerprint(filesObj) {
    if (!filesObj || typeof filesObj !== "object") return "";
    const parts = [];
    const keys = Object.keys(filesObj).sort();
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = filesObj[k];
      if (!shouldScanProjectFile(k, v)) continue;
      parts.push(`${k}:${v.length}:${v.slice(0, 48)}:${v.slice(-48)}`);
    }
    return parts.join("|");
  }

  function extractCustomFunctions(rawCode = "", extraFiles = null) {
    let filesObj = extraFiles || (typeof window !== "undefined" && window.ProjectManager && window.ProjectManager.project && window.ProjectManager.project.files
      ? window.ProjectManager.project.files
      : null);

    if (!filesObj && cachedProjectFunctionsMap.size === 0 && typeof localStorage !== "undefined") {
      try {
        const savedProj = localStorage.getItem("vex_pros_project_v1");
        if (savedProj) {
          const parsedProj = JSON.parse(savedProj);
          if (parsedProj && parsedProj.files && typeof parsedProj.files === "object") {
            filesObj = parsedProj.files;
          }
        }
      } catch (_) {}
    }

    if (filesObj && typeof filesObj === "object") {
      const fp = computeProjectFingerprint(filesObj);
      if (fp !== cachedProjectFingerprint) {
        const nextProjMap = new Map();
        const projPureNames = new Set();
        Object.entries(filesObj).forEach(([fileName, content]) => {
          if (!shouldScanProjectFile(fileName, content)) return;
          const fileFns = extractFunctionsFromCodeString(content, fileName, projPureNames);
          fileFns.forEach((def, name) => {
            if (def.onlyContainsChassisMotions) projPureNames.add(name);
            const prev = nextProjMap.get(name);
            if (!prev || def.onlyContainsChassisMotions || !prev.onlyContainsChassisMotions) {
              nextProjMap.set(name, def);
            }
          });
        });
        cachedProjectFunctionsMap = nextProjMap;
        cachedCustomFunctions = new Map(nextProjMap);
        cachedProjectFingerprint = fp;
        inferredCustomCodeCache.clear();
      }
    }

    const combined = new Map(cachedCustomFunctions);
    cachedProjectFunctionsMap.forEach((def, name) => {
      const prev = combined.get(name);
      if (!prev || def.onlyContainsChassisMotions || !prev.onlyContainsChassisMotions) {
        combined.set(name, def);
      }
    });

    const knownPure = new Set();
    combined.forEach((def, name) => {
      if (def.onlyContainsChassisMotions) knownPure.add(name);
    });

    // 2. Collect from current rawCode (overrides project files if redefined locally)
    if (rawCode && typeof rawCode === "string") {
      const localFns = extractFunctionsFromCodeString(rawCode, "local", knownPure);
      localFns.forEach((def, name) => {
        const prev = combined.get(name);
        if (!prev || def.onlyContainsChassisMotions || !prev.onlyContainsChassisMotions) {
          combined.set(name, def);
        }
      });
    }

    cachedCustomFunctions = combined;
    return combined;
  }

  function getActiveCustomFunctionsMap(rawCode = "", extraFiles = null) {
    if (rawCode || extraFiles || cachedCustomFunctions.size === 0) {
      return extractCustomFunctions(rawCode, extraFiles);
    }
    if (typeof window !== "undefined" && window.ProjectManager && window.ProjectManager.project && window.ProjectManager.project.files) {
      return extractCustomFunctions("", window.ProjectManager.project.files);
    }
    return cachedCustomFunctions;
  }

  // Build either a moveToPoint or moveToPose action, inferring theta when moveToPoint(x, y, theta) is used
  function buildMoveToPointOrThetaAction(rawArgsStr, hasChassisPrefix, defaultMaxSpeed = 127, defaultMinSpeed = 0, customFnsMap = null, paramEnv = null) {
    const args = splitCppArgsSafe(rawArgsStr);
    const structParamStr = args.find((a) => a.startsWith("{") && a.endsWith("}"));
    const lastArg = args[args.length - 1]?.trim().toLowerCase();
    const hasExplicitAsyncBool = lastArg === "true" || lastArg === "false";

    // Extract scalar positional arguments (excluding {...} struct and trailing async bool)
    const scalarArgs = args.filter((a, idx) => {
      const t = a.trim();
      if (t.startsWith("{") && t.endsWith("}")) return false;
      if (idx === args.length - 1 && (t.toLowerCase() === "true" || t.toLowerCase() === "false") && idx >= 3) return false;
      return true;
    });

    // Determine if moveToPoint is being called with (x, y, theta, [timeout])
    let hasThetaArg = false;
    let inferredTheta = 0;
    let inferredTimeout = 2000;

    const customMoveToPointDef = customFnsMap && customFnsMap.get("moveToPoint");
    const isCustomPureMoveToPoint = Boolean(customMoveToPointDef && customMoveToPointDef.onlyContainsChassisMotions);

    if (scalarArgs.length >= 4) {
      // 4 scalar args: moveToPoint(x, y, theta, timeout)
      hasThetaArg = true;
      inferredTheta = evaluateNumericArg(scalarArgs[2], paramEnv);
      if (isNaN(inferredTheta)) inferredTheta = 0;
      inferredTimeout = parseInt(evaluateNumericArg(scalarArgs[3], paramEnv), 10) || 2000;
    } else if (scalarArgs.length === 3) {
      const rawArg3 = scalarArgs[2].trim();
      const val3 = evaluateNumericArg(rawArg3, paramEnv);

      // Numeric values > 360 are always timeouts in milliseconds (e.g., 2000ms), never heading angles
      if (!isNaN(val3) && Math.abs(val3) > 360) {
        hasThetaArg = false;
        inferredTimeout = parseInt(val3, 10) || 2000;
      } else {
        const arg3IsThetaIdent =
          Boolean(paramEnv && paramEnv.__forceMoveToPointTheta) ||
          THETA_PARAM_REGEX.test(rawArg3) ||
          (paramEnv && paramEnv.__thetaParams && paramEnv.__thetaParams.has(rawArg3)) ||
          (isCustomPureMoveToPoint && (customMoveToPointDef.hasMoveToPointTheta || customMoveToPointDef.isThreeCoordThetaSignature || (customMoveToPointDef.params.length >= 3 && customMoveToPointDef.params[2].isThetaLike)));

        if (arg3IsThetaIdent || (!hasChassisPrefix && !isNaN(val3) && Math.abs(val3) <= 360)) {
          hasThetaArg = true;
          inferredTheta = isNaN(val3) ? 0 : val3;
          inferredTimeout = 2000;
        } else {
          inferredTimeout = parseInt(val3, 10) || 2000;
        }
      }
    }

    const actType = hasThetaArg ? "moveToPose" : "moveToPoint";
    const act = createDefaultAction(actType, defaultMaxSpeed, defaultMinSpeed);
    act.x = evaluateNumericArg(scalarArgs[0], paramEnv);
    if (isNaN(act.x)) act.x = 0;
    act.y = evaluateNumericArg(scalarArgs[1], paramEnv);
    if (isNaN(act.y)) act.y = 0;

    if (hasThetaArg) {
      act.theta = inferredTheta;
      act.timeout = inferredTimeout;
      act.lead = 0.4;
      act.inferredFromMoveToPointTheta = true;
    } else {
      act.timeout = inferredTimeout;
    }

    if (structParamStr) {
      const p = parseLemlibStructParams(structParamStr);
      act.forwards = p.forwards;
      if (p.lead != null) act.lead = p.lead;
      if (p.maxSpeed != null) act.maxSpeed = p.maxSpeed;
      if (p.minSpeed != null) act.minSpeed = p.minSpeed;
      if (p.earlyExitRange) act.earlyExitRange = p.earlyExitRange;
      if (p.async) act.async = true;
    }
    if (hasExplicitAsyncBool && lastArg === "true") act.async = true;
    return act;
  }

  function substituteParamsInBody(bodyStr, params, callArgs, parentEnv = null, fnDef = null) {
    const env = {};
    const thetaParams = new Set();
    if (parentEnv) {
      Object.entries(parentEnv).forEach(([k, v]) => {
        if (k !== "__thetaParams" && k !== "__forceMoveToPointTheta") env[k] = v;
      });
      if (parentEnv.__thetaParams) {
        parentEnv.__thetaParams.forEach((p) => thetaParams.add(p));
      }
      if (parentEnv.__forceMoveToPointTheta) {
        env.__forceMoveToPointTheta = true;
      }
    }
    if (fnDef && fnDef.onlyContainsChassisMotions && (fnDef.hasMoveToPointTheta || fnDef.isThreeCoordThetaSignature)) {
      env.__forceMoveToPointTheta = true;
    }

    params.forEach((p, idx) => {
      const rawArg = idx < callArgs.length ? callArgs[idx] : p.defaultVal;
      if (rawArg != null && String(rawArg).trim() !== "") {
        const evalNum = evaluateNumericArg(rawArg, env);
        env[p.name] = !isNaN(evalNum) ? evalNum : String(rawArg).trim();
      } else {
        env[p.name] = 0;
      }
      if (p.isThetaLike && fnDef && fnDef.onlyContainsChassisMotions) {
        thetaParams.add(p.name);
        env.__forceMoveToPointTheta = true;
      }
    });
    env.__thetaParams = thetaParams;

    // Substitute parameter identifiers outside comments/strings
    let substituted = bodyStr;
    params.forEach((p) => {
      const val = env[p.name];
      if (val == null) return;
      const re = new RegExp(`\\b${p.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g");
      substituted = substituted.replace(re, String(val));
    });

    return { substituted, env };
  }

  function expandCustomFunctionCall(stmtStr, customFnsMap = null, defaultMaxSpeed = 127, defaultMinSpeed = 0, depth = 0, parentEnv = null, visitedFns = null, pose = null) {
    if (!stmtStr || depth > 3) return null;
    const clean = stmtStr.trim().replace(/;$/, "").trim();
    if (!clean) return null;

    // Match standalone function call: fnName(args...)
    const callMatch = clean.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*\((.*)\)$/s);
    if (!callMatch) return null;

    const fnName = callMatch[1];
    if (RESERVED_CPP_CALLS.has(fnName)) return null;

    const activeVisited = visitedFns ? new Set(visitedFns) : new Set();
    if (activeVisited.has(fnName)) {
      return null; // Prevent direct or mutual recursion cycles
    }
    activeVisited.add(fnName);

    const rawArgsStr = callMatch[2].trim();
    const callArgs = rawArgsStr ? splitCppArgsSafe(rawArgsStr) : [];
    const fns = customFnsMap || getActiveCustomFunctionsMap();

    // Only assume a custom function is a moving function if its definition exists
    // AND its body ONLY contains chassis movement commands (moveToPoint, moveToPose, turnToHeading, etc.)
    if (fns && fns.has(fnName)) {
      const fnDef = fns.get(fnName);
      if (!fnDef || !fnDef.onlyContainsChassisMotions) {
        return null;
      }

      const { substituted, env } = substituteParamsInBody(fnDef.body, fnDef.params, callArgs, parentEnv, fnDef);
      const subResult = parseCppAuton(substituted, {
        defaultMaxSpeed,
        defaultMinSpeed,
        customFunctionsMap: fns,
        paramEnv: env,
        _recursionDepth: depth + 1,
        _visitedFns: activeVisited,
        initialPose: pose,
      });

      const callSig = `${fnName}(${callArgs.map((a) => {
        const v = evaluateNumericArg(a, parentEnv);
        return !isNaN(v) ? v : a;
      }).join(", ")})`;

      if (
        subResult &&
        Array.isArray(subResult.actions) &&
        subResult.actions.length > 0 &&
        subResult.actions.every(isPureChassisAction)
      ) {
        const realMotionActions = subResult.actions.filter((a) => a && REAL_MOTION_TYPES.has(a.type));
        if (realMotionActions.length > 0) {
          realMotionActions.forEach((a) => {
            a.inferredFromCustomFn = callSig;
            if (!a.label) {
              a.label = `via ${callSig}`;
            }
          });
          return realMotionActions;
        }
      }
    }

    return null;
  }

  // Comprehensive C++ Autonomous Parser
  function parseCppAuton(rawCode, options = {}) {
    const defaultMaxSpeed = options.defaultMaxSpeed || 127;
    const defaultMinSpeed = options.defaultMinSpeed || 0;
    const recursionDepth = options._recursionDepth || 0;
    const visitedFns = options._visitedFns || null;
    let paramEnv = options.paramEnv || null;
    const requestedLibrary = options.library ? normalizeLibraryId(options.library) : "auto";
    const detectedLibrary = requestedLibrary === "auto" ? detectLibraryFromCode(rawCode) : requestedLibrary;

    if (!rawCode || !rawCode.trim() || recursionDepth > 4) {
      return {
        success: false,
        library: detectedLibrary,
        routineName: "Imported Auton",
        startPose: null,
        actions: [],
        stats: { motionsCount: 0, customCount: 0, asyncCount: 0, commentsCount: 0 },
        log: ["No C++ code provided to parse."],
      };
    }

    // The planner writes its condition flags above the routine; they aren't steps.
    rawCode = rawCode.replace(/^\/\/ (?:Autonomous Sensor & Strategy Condition Flags|Flags used by if and loop blocks[^\n]*)\r?\n(?:(?:static )?bool .*(?:\r?\n|$))*/m, "");

    const log = [];
    let routineName = "Imported Auton";
    log.push(`Parser library mode: ${LIBRARIES[detectedLibrary]?.name || detectedLibrary}`);

    // Build custom functions map from project files + rawCode
    const customFnsMap = options.customFunctionsMap || extractCustomFunctions(rawCode, options.projectFiles);
    const localFnsMap = recursionDepth === 0 ? extractFunctionsFromCodeString(rawCode, "snippet") : new Map();

    // Determine which function in rawCode is the primary autonomous routine vs helper functions
    let targetCodeToParse = rawCode;

    if (localFnsMap.size > 0 && recursionDepth === 0) {
      const fnList = localFnsMap._orderedList || Array.from(localFnsMap.values());
      // Find which functions are called by other functions in this snippet
      const calledFnNames = new Set();
      fnList.forEach((f) => {
        fnList.forEach((other) => {
          if (f.name !== other.name) {
            const callRe = new RegExp(`\\b${other.name}\\s*\\(`, "g");
            if (callRe.test(f.body)) calledFnNames.add(other.name);
          }
        });
      });

      // Main routine candidate: prefer "autonomous", else a 0-param function not called by others, else last 0-param function
      let mainFn =
        fnList.find((f) => f.name.toLowerCase() === "autonomous") ||
        fnList.find((f) => f.params.length === 0 && !calledFnNames.has(f.name)) ||
        fnList.find((f) => !calledFnNames.has(f.name)) ||
        fnList[fnList.length - 1];

      if (mainFn) {
        const rawFn = mainFn.name;
        if (rawFn.toLowerCase() === "autonomous") {
          routineName = "Autonomous";
        } else {
          const formatted = rawFn
            .replace(/_/g, " ")
            .replace(/([a-z])([A-Z])/g, "$1 $2")
            .replace(/\b\w/g, (c) => c.toUpperCase());
          routineName = formatted || "Imported Auton";
        }
        log.push(`Detected autonomous routine function: ${mainFn.name} -> "${routineName}"`);

        // Also check if there are top-level statements outside all function definitions
        let outsideCode = "";
        let lastIdx = 0;
        fnList.forEach((f) => {
          if (f.headerStartIdx >= lastIdx) {
            outsideCode += rawCode.slice(lastIdx, f.headerStartIdx) + "\n";
            lastIdx = f.fullEndIdx;
          }
        });
        outsideCode += rawCode.slice(lastIdx);
        const hasOutsideExecutable = outsideCode
          .split("\n")
          .some((l) => {
            const t = l.trim();
            return t && !t.startsWith("//") && !t.startsWith("/*") && !t.startsWith("#") && !t.startsWith("using ");
          });

        if (fnList.length === 1 && mainFn.params.length > 0 && hasOutsideExecutable) {
          // Helper function defined at top of snippet + calls to it below!
          targetCodeToParse = outsideCode;
        } else if (fnList.length === 1 && mainFn.params.length > 0 && !hasOutsideExecutable && mainFn.onlyContainsChassisMotions) {
          // Only a parameterized custom motion function definition was provided (e.g. void driveTo(x, y, theta) { moveToPoint(x, y, theta); })
          // Bind parameters to defaults or sample preview values so its body still infers blocks & simulation
          const sampleArgs = mainFn.params.map((p, idx) => {
            if (p.defaultVal != null) return p.defaultVal;
            if (p.isThetaLike) return "90";
            return idx === 0 ? "24" : idx === 1 ? "24" : "0";
          });
          const sub = substituteParamsInBody(mainFn.body, mainFn.params, sampleArgs, paramEnv, mainFn);
          paramEnv = sub.env;
          targetCodeToParse = sub.substituted;
          log.push(`Inferred motion blocks from parameterized function definition: ${mainFn.name}(${mainFn.paramsRaw})`);
        } else {
          targetCodeToParse = mainFn.body + (hasOutsideExecutable ? "\n" + outsideCode : "");
        }
      }
    }

    const ctx = makeParseContext(defaultMaxSpeed, defaultMinSpeed, recursionDepth, visitedFns, customFnsMap, {
      env: paramEnv,
      library: detectedLibrary,
      log,
      trackWidth: Number(options.trackWidth) || 12,
      pose: options.initialPose
        ? { x: Number(options.initialPose.x || 0), y: Number(options.initialPose.y || 0), theta: Number(options.initialPose.theta || 0) }
        : { x: -60, y: -60, theta: 0 },
    });
    const actions = parseBody(targetCodeToParse, ctx);
    const detectedStartPose = ctx.start;

    // Contextual Multitask Post-processing
    for (let i = 0; i < actions.length - 1; i++) {
      const cur = actions[i];
      const next = actions[i + 1];
      if (cur.type === "custom" && cur.customDuration === 0 && next.type !== "custom") {
        cur.async = true;
        cur.showFlowchart = true;
      }
    }

    let motionsCount = 0;
    let customCount = 0;
    let controlCount = 0;
    let asyncCount = 0;
    let commentsCount = 0;

    actions.forEach((a) => {
      if (a.type === "custom") customCount++;
      else if (a.type === "ifElse") controlCount++;
      else motionsCount++;
      if (a.async) asyncCount++;
      if (a.label) commentsCount++;
    });

    return {
      success: actions.length > 0 || detectedStartPose !== null,
      library: detectedLibrary,
      routineName,
      startPose: detectedStartPose,
      actions,
      stats: {
        motionsCount,
        customCount,
        controlCount,
        asyncCount,
        commentsCount,
      },
      log,
    };
  }

  // Parse LemLib Drivetrain & ControllerSettings from raw C++ code
  function parseLemlibRobotConfig(cppCode) {
    if (!cppCode) return null;
    const resolveWheel = (raw) => {
      if (!raw) return 3.25;
      const str = String(raw).trim();
      if (str.includes("NEW_2") && !str.includes("NEW_275")) return 2.0;
      if (str.includes("OLD_275") || str.includes("NEW_275")) return 2.75;
      if (str.includes("OLD_325") || str.includes("NEW_325")) return 3.25;
      if (str.includes("OLD_4") || str.includes("NEW_4")) return 4.0;
      const num = parseFloat(str.replace(/[^0-9.]/g, ""));
      return isNaN(num) || num <= 0 ? 3.25 : num;
    };

    const res = {
      found: false,
      trackWidth: 12.0,
      wheelDiam: 3.25,
      driveRpm: 600,
      horizontalDrift: 2.0,
      lateralKp: 8.0,
      lateralKi: 0.0,
      lateralKd: 30.0,
      lateralWindup: 3.0,
      lateralSmallErr: 1.0,
      lateralSmallTime: 100,
      lateralLargeErr: 3.0,
      lateralLargeTime: 500,
      lateralSlew: 0,
      angularKp: 2.0,
      angularKi: 0.0,
      angularKd: 10.0,
      angularWindup: 3.0,
      angularSmallErr: 1.0,
      angularSmallTime: 100,
      angularLargeErr: 3.0,
      angularLargeTime: 500,
      angularSlew: 0,
    };

    // Drivetrain
    const dtM = cppCode.match(/(?:extern\s+)?(?:lemlib::)?Drivetrain\s+([a-zA-Z0-9_]+)\s*\(([^;]+)\);/);
    if (dtM && dtM[2]) {
      res.found = true;
      const args = dtM[2].split(",").map(a => a.trim().replace(/\/\*.*?\*\//g, "").replace(/\/\/.*$/gm, "").trim());
      if (args.length >= 3 && !isNaN(parseFloat(args[2]))) res.trackWidth = parseFloat(args[2]);
      if (args.length >= 4) res.wheelDiam = resolveWheel(args[3]);
      if (args.length >= 5 && !isNaN(parseFloat(args[4]))) res.driveRpm = parseFloat(args[4]);
      if (args.length >= 6 && !isNaN(parseFloat(args[5]))) res.horizontalDrift = parseFloat(args[5]);
    }

    // Lateral Controller
    const latM = cppCode.match(/(?:extern\s+)?(?:lemlib::)?ControllerSettings\s+(?:lateral_controller|lateralController|lateral_pid|[a-zA-Z0-9_]*lat[a-zA-Z0-9_]*)\s*\(([^;]+)\);/i);
    if (latM && latM[1]) {
      res.found = true;
      const args = latM[1].split(",").map(a => parseFloat(a.replace(/\/\*.*?\*\//g, "").replace(/\/\/.*$/gm, "").trim()));
      if (!isNaN(args[0])) res.lateralKp = args[0];
      if (!isNaN(args[1])) res.lateralKi = args[1];
      if (!isNaN(args[2])) res.lateralKd = args[2];
      if (!isNaN(args[3])) res.lateralWindup = args[3];
      if (!isNaN(args[4])) res.lateralSmallErr = args[4];
      if (!isNaN(args[5])) res.lateralSmallTime = args[5];
      if (!isNaN(args[6])) res.lateralLargeErr = args[6];
      if (!isNaN(args[7])) res.lateralLargeTime = args[7];
      if (!isNaN(args[8])) res.lateralSlew = args[8];
    }

    // Angular Controller
    const angM = cppCode.match(/(?:extern\s+)?(?:lemlib::)?ControllerSettings\s+(?:angular_controller|angularController|angular_pid|[a-zA-Z0-9_]*ang[a-zA-Z0-9_]*)\s*\(([^;]+)\);/i);
    if (angM && angM[1]) {
      res.found = true;
      const args = angM[1].split(",").map(a => parseFloat(a.replace(/\/\*.*?\*\//g, "").replace(/\/\/.*$/gm, "").trim()));
      if (!isNaN(args[0])) res.angularKp = args[0];
      if (!isNaN(args[1])) res.angularKi = args[1];
      if (!isNaN(args[2])) res.angularKd = args[2];
      if (!isNaN(args[3])) res.angularWindup = args[3];
      if (!isNaN(args[4])) res.angularSmallErr = args[4];
      if (!isNaN(args[5])) res.angularSmallTime = args[5];
      if (!isNaN(args[6])) res.angularLargeErr = args[6];
      if (!isNaN(args[7])) res.angularLargeTime = args[7];
      if (!isNaN(args[8])) res.angularSlew = args[8];
    }

    return res;
  }

  const SAMPLE_ROUTINES = {
    preload_rush: `// Autonomous: 4-Ring Alliance Stake & Mogo Rush
void autonomous() {
  // Set robot starting pose touching alliance wall
  chassis.setPose(-60, -60, 0);

  // Spin intake to grab preload ring
  intake.move(127); // spin intake full
  chassis.moveToPoint(-24, -24, 2000, {.maxSpeed = 110, .earlyExitRange = 2});

  // Rush center mobile goal in reverse
  chassis.moveToPose(0, 48, 90, 2500, {.forwards = false, .lead = 0.5}); // back into the goal
  chassis.waitUntilDone();

  // Clamp goal and pause briefly
  clamp_piston.set_value(true); // grab goal
  pros::delay(200);

  // Turn and score alliance stake
  chassis.turnToHeading(180, 1500, {.maxSpeed = 90}); // face stake
  chassis.moveToPoint(24, 48, 2000); // score stack
}`,

    multitask_subsystems: `// Autonomous: Concurrent Subsystems & Async Movement
void redLeftAuton() {
  chassis.setPose(-54, -54, 45);

  // Start concurrent intake task while driving
  pros::Task intakeTask([]{
    intake.move(127);
  }); // async intake task

  // Drive forward to first stack with async enabled
  chassis.moveToPoint(-24, -24, 2000, {.maxSpeed = 120}, true); // drive async

  // Raise lift while chassis is in motion
  lift.move_absolute(1200, 100);
  chassis.waitUntilDone(); // sync barrier

  // Deploy pneumatic clamp on mogo
  clamp_piston.set_value(true);
  pros::delay(150);

  // Swing to corner and score
  chassis.swingToHeading(270, lemlib::DriveSide::LEFT, 1800); // left side locked
}`,

    boomerang_swings: `// Autonomous: Boomerang Paths & Swing Motions
void skillsAuton() {
  chassis.setPose(0, -60, 0);

  // Boomerang curve to mogo
  chassis.moveToPose(24, -24, 45, 2500, {.lead = 0.65}); // curved approach

  // Swing turn around obstacle
  chassis.swingToPoint(48, 0, lemlib::DriveSide::RIGHT, 2000); // right side locked

  // Turn directly to alliance wall
  chassis.turnToHeading(180, 1400); // turn to wall
  chassis.moveToPoint(48, -48, 2000, {.forwards = false, .maxSpeed = 100}); // reverse to stake
}`,

    conditional_scratch: `// Autonomous: If / Else
static bool isRedAlliance = true;

void autonomous() {
  chassis.setPose(0, -60, 0);

  // Pick a side
  if (isRedAlliance) {
    chassis.moveToPoint(24, 24, 2000);
  } else {
    chassis.moveToPoint(-24, -24, 2000, {.forwards = false});
  }

  // The same choice on one line
  isRedAlliance ? chassis.moveToPoint(48, 0, 1800) : chassis.moveToPoint(-48, 0, 1800);
}`,
  };

  const SAMPLE_ROUTINES_BY_LIBRARY = {
    lemlib: {
      preload_rush: SAMPLE_ROUTINES.preload_rush,
      multitask_subsystems: SAMPLE_ROUTINES.multitask_subsystems,
      boomerang_swings: SAMPLE_ROUTINES.boomerang_swings,
      conditional_scratch: SAMPLE_ROUTINES.conditional_scratch,
    },
    ez_template: {
      preload_rush: `// Autonomous: EZ-Template Odom & Chaining Mogo Rush
void autonomous() {
  // Set robot starting pose touching alliance wall
  chassis.odom_xyt_set(-60_in, -60_in, 0_deg);

  // Spin intake and drive to center coordinate with quick chain
  intake.move(127);
  chassis.pid_odom_set({{-24_in, -24_in}, ez::fwd, 110}); // rush mogo
  chassis.pid_wait_quick_chain();

  // Reverse with target pose heading to clamp goal
  chassis.pid_odom_set({{0_in, 48_in, 90_deg}, ez::rev, 95});
  chassis.pid_wait_until(12_in);
  clamp_piston.set_value(true); // grab goal
  chassis.pid_wait();

  // Turn to corner stack and drive forward
  chassis.pid_turn_set(180_deg, 90);
  chassis.pid_wait();
  chassis.pid_drive_set(24_in, 110);
  chassis.pid_wait();
}`,
      multitask_subsystems: `// Autonomous: EZ-Template Concurrent Wait & Swing
void ezRedLeftAuton() {
  chassis.odom_xyt_set(-54_in, -54_in, 45_deg);

  intake.move(127); // start intake async
  chassis.pid_odom_set({{-24_in, -24_in}, ez::fwd, 115});
  chassis.pid_wait_until(8_in);
  clamp_piston.set_value(true); // clamp early
  chassis.pid_wait();

  chassis.pid_swing_set(ez::LEFT_SWING, 270_deg, 110); // left side drives
  chassis.pid_wait();
}`,
      boomerang_swings: `// Autonomous: EZ-Template Multi-Point Odom Path
void ezSkillsAuton() {
  chassis.odom_xyt_set(0_in, -60_in, 0_deg);

  chassis.pid_odom_set({
    {{18_in, -36_in}, ez::fwd, 110},
    {{36_in, -12_in, 45_deg}, ez::fwd, 100}
  });
  chassis.pid_wait();

  chassis.pid_turn_set({48_in, 24_in}, ez::fwd, 90); // aim at corner
  chassis.pid_wait();
}`,
    },
    rw_template: {
      preload_rush: `// Autonomous: RW-Template VEXcode Mogo Rush
void autonomous() {
  // Initialize odometry pose (X, Y, Heading)
  setPose(-60, -60, 0);

  // Spin intake while driving to center point
  intake.spin(fwd, 12, volt);
  moveToPoint(-24, -24, 1, 2000); // approach mogo

  // Back into the goal, ending at 90 degrees
  boomerang(0, 48, -1, 90, 0.5, 2400);
  clamp_piston.set(true);
  wait(200, msec);

  // Turn and drive forward to stake
  turnToAngle(180, 1400);
  driveTo(24, 1500);
}`,
      multitask_subsystems: `// Autonomous: RW-Template Aim & Swing
void rwRedLeft() {
  setPose(-54, -54, 45);
  intake.spin(fwd, 12, volt);
  runAsync([]{ moveToPoint(-24, -24, 1, 1800); });
  waitUntilTraveled(8);
  clamp_piston.set(true); // clamp on the way
  waitForMotion();
  turnToPoint(24, 0, 1, 1200); // aim at target
  swing(270, 1, 1500); // swing while driving forwards
}`,
      boomerang_swings: `// Autonomous: RW-Template Skills Routine
void rwSkills() {
  setPose(0, -60, 0);
  driveTo(24, 1600);
  turnToAngle(90, 1200);
  moveToPoint(36, -36, 1, 1800);
  moveToPoint(12, -36, -1, 1500); // back up
}`,
    },
    jar_template: {
      preload_rush: `// Autonomous: JAR-Template VEXcode Mogo Rush
void autonomous() {
  // Set field coordinates & heading
  chassis.set_coordinates(-60, -60, 0);

  intake.spin(fwd, 12, volt);
  chassis.drive_to_point(-24, -24); // drive to goal

  chassis.drive_to_pose(0, 48, 90); // approach pose
  clamp_piston.set(true);
  wait(200, msec);

  chassis.turn_to_angle(180);
  chassis.drive_distance(24);
}`,
      multitask_subsystems: `// Autonomous: JAR-Template Swing & Aim
void jarRedLeft() {
  chassis.set_coordinates(-54, -54, 45);
  intake.spin(fwd, 12, volt);
  chassis.drive_to_point(-24, -24);
  chassis.left_swing_to_angle(270); // left side drives
  chassis.turn_to_point(24, 24);
}`,
      boomerang_swings: `// Autonomous: JAR-Template Skills Routine
void jarSkills() {
  chassis.set_coordinates(0, -60, 0);
  chassis.drive_distance(24);
  chassis.turn_to_angle(90);
  chassis.drive_to_pose(36, -24, 45);
  chassis.right_swing_to_angle(180);
}`,
    },
  };

  // Infer LemLib/EZ/RW/JAR motion/control actions from a custom C++ snippet or custom function call
  function inferActionsFromCustomCode(customCode, options = {}) {
    if (!customCode || typeof customCode !== "string" || !customCode.trim() || customCode.length > 20000) {
      return { hasMotion: false, motionActions: [], allActions: [], summaryLabel: "" };
    }
    const defaultMaxSpeed = options.defaultMaxSpeed || 127;
    const defaultMinSpeed = options.defaultMinSpeed || 0;

    // Ensure project functions cache is fresh before computing cache key
    if (!options.projectFiles) {
      getActiveCustomFunctionsMap();
    }
    const cacheKey = !options.projectFiles
      ? `${defaultMaxSpeed}|${defaultMinSpeed}|${cachedProjectFingerprint}|${customCode}`
      : null;

    if (cacheKey && inferredCustomCodeCache.has(cacheKey)) {
      return inferredCustomCodeCache.get(cacheKey);
    }

    const parsed = parseCppAuton(customCode, {
      defaultMaxSpeed,
      defaultMinSpeed,
      library: options.library || "auto",
      projectFiles: options.projectFiles || null,
    });
    const allActions = (parsed && Array.isArray(parsed.actions)) ? parsed.actions : [];
    const rawMotionActions = allActions.filter((a) => a && REAL_MOTION_TYPES.has(a.type));
    // Only treat custom code as a moving function if it ONLY contains chassis motion commands
    const isPureMotionSnippet = allActions.length > 0 && rawMotionActions.length > 0 && allActions.every(isPureChassisAction);
    const motionActions = isPureMotionSnippet ? rawMotionActions : [];
    const summaryParts = motionActions.map((a) => getActionHumanLabel(a, ""));
    const result = {
      hasMotion: isPureMotionSnippet,
      motionActions,
      allActions: isPureMotionSnippet ? allActions : [],
      summaryLabel: summaryParts.join(" → "),
    };

    if (cacheKey) {
      if (inferredCustomCodeCache.size > 250) {
        inferredCustomCodeCache.clear();
      }
      inferredCustomCodeCache.set(cacheKey, result);
    }
    return result;
  }

  return {
    LIBRARIES,
    normalizeLibraryId,
    detectLibraryFromCode,
    splitCppArgsSafe,
    parseLemlibStructParams,
    parseDriveSideEnum,
    cleanCommentText,
    parseCppAuton,
    createDefaultAction,
    parseLemlibRobotConfig,
    parseStatementToAction,
    parseStatementsToList,
    tryParseTernary,
    parseIfElseFromCode,
    parseLoopFromCode,
    extractCustomFunctions,
    expandCustomFunctionCall,
    inferActionsFromCustomCode,
    SAMPLE_ROUTINES,
    SAMPLE_ROUTINES_BY_LIBRARY,
  };
});
