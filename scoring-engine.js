/**
 * Scores a routine for V5RC Override (2026-27) from the comments on its blocks. Setup and rules are from
 * game manual 2.0; what each thing is worth is in override-points.js.
 *
 * - "// pin collected": picks up the nearest pin on the field, or one from a loader. One pin at a time.
 * - "// pin deposited": places it on the nearest goal. With nothing collected, it's the preload.
 * - "// turn toggle CW": turns the nearest toggle clockwise, to red.
 * - "// turn toggle CCW": turns it counter-clockwise, to blue.
 *
 * Cups aren't tracked, so each pin counts once, for the half that shows.
 */

(function (root, factory) {
  if (typeof define === "function" && define.amd) {
    define([], factory);
  } else if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.ScoringEngine = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Official Dimensions (Inches)
  const PIN_RADIUS = 1.4;       // ~2.8" diameter base
  const PIN_HEIGHT = 6.5;       // 6.5" height
  const GOAL_BASE_RADIUS = 3.6; // Goal base radius
  const TOGGLE_REACH = 48.0;    // Interaction radius for wall toggles
  const PIN_PICKUP_REACH = 36.0; // Reach distance for collecting pins
  const GOAL_DEPOSIT_REACH = 48.0; // Reach distance for depositing into goals
  const PIN_MASS_LBS = 0.45;    // Pin weight

  // 4 Official Wall Match Loaders (Loaders always have a pin ready)
  const DEFAULT_LOADERS = [
    { id: "loader_red_tl", name: "Red Top-Left Loader", wall: "west", color: "red", x: -65.25, y: 58.5 },
    { id: "loader_red_bl", name: "Red Bottom-Left Loader", wall: "west", color: "red", x: -65.25, y: -58.5 },
    { id: "loader_blue_tr", name: "Blue Top-Right Loader", wall: "east", color: "blue", x: 65.25, y: 58.5 },
    { id: "loader_blue_br", name: "Blue Bottom-Right Loader", wall: "east", color: "blue", x: 65.25, y: -58.5 },
  ];

  // 4 Official Perimeter Wall Toggles (North, South, East, West wall centers)
  const DEFAULT_TOGGLES = [
    { id: "toggle_west", name: "West Wall Toggle", wall: "west", x: -70.5, y: 0.0, state: "neutral", rotation: 0, label: "West Toggle" },
    { id: "toggle_east", name: "East Wall Toggle", wall: "east", x: 70.5, y: 0.0, state: "neutral", rotation: 0, label: "East Toggle" },
    { id: "toggle_north", name: "North Wall Toggle", wall: "north", x: 0.0, y: 70.5, state: "neutral", rotation: 0, label: "North Toggle" },
    { id: "toggle_south", name: "South Wall Toggle", wall: "south", x: 0.0, y: -70.5, state: "neutral", rotation: 0, label: "South Toggle" },
  ];

  // The 9 goals: two red, two blue, four neutral and the tall one in the Midfield
  const DEFAULT_GOALS = [
    { id: "goal_center", name: "Midfield Goal", type: "neutral_tall", color: "yellow", x: 0.0, y: 0.0, height: 8.7, radius: 4.2 },
    { id: "goal_neutral_tl", name: "Neutral Goal (top left)", type: "neutral_short", color: "yellow", x: -24.0, y: 48.0, height: 5.8, radius: 3.6 },
    { id: "goal_neutral_ml", name: "Neutral Goal (middle left)", type: "neutral_short", color: "yellow", x: -48.0, y: 24.0, height: 5.8, radius: 3.6 },
    { id: "goal_neutral_mr", name: "Neutral Goal (middle right)", type: "neutral_short", color: "yellow", x: 48.0, y: -24.0, height: 5.8, radius: 3.6 },
    { id: "goal_neutral_br", name: "Neutral Goal (bottom right)", type: "neutral_short", color: "yellow", x: 24.0, y: -48.0, height: 5.8, radius: 3.6 },
    { id: "goal_red_1", name: "Red Goal 1", type: "alliance", color: "red", x: -48.0, y: -24.0, height: 3.25, radius: 3.6 },
    { id: "goal_red_2", name: "Red Goal 2", type: "alliance", color: "red", x: -24.0, y: -48.0, height: 3.25, radius: 3.6 },
    { id: "goal_blue_1", name: "Blue Goal 1", type: "alliance", color: "blue", x: 48.0, y: 24.0, height: 3.25, radius: 3.6 },
    { id: "goal_blue_2", name: "Blue Goal 2", type: "alliance", color: "blue", x: 24.0, y: 48.0, height: 3.25, radius: 3.6 },
  ];

  // The 32 pins that start on the tiles (figure FO-2). A pin has two halves: color is the half facing up,
  // or for the ones lying on the Autonomous Line, the half that isn't yellow. In a match the five neutral
  // goals start with a yellow pin each as well.
  const lyingAround = (x, y) => [
    { color: "blue", x, y: y + 5 }, { color: "blue", x: x + 5, y },
    { color: "red", x, y: y - 5 }, { color: "red", x: x - 5, y },
  ];
  const DEFAULT_FIELD_PINS = [
    ...lyingAround(-48, 48), ...lyingAround(-24, 24), ...lyingAround(24, -24), ...lyingAround(48, -48),
    { color: "red", x: -24, y: 0 }, { color: "red", x: 0, y: -24 }, { color: "blue", x: 0, y: 24 }, { color: "blue", x: 24, y: 0 },
    ...[[-48, -48], [-24, -24], [24, 24], [48, 48], [-24, 69], [24, 69], [-24, -69], [24, -69], [-69, 24], [-69, -24], [69, 24], [69, -24]]
      .map(([x, y]) => ({ color: "yellow", x, y })),
  ].map((pin, i) => ({ id: `pin_${i + 1}`, ...pin }));

  // Dynamic State - Default state is OFF (disabled)
  let isEnabled = false;
  let pins = [];
  let loaders = [];
  let toggles = [];
  let goals = [];
  let carriedPin = null; // Robot carries exactly ONE pin at a time
  let placedPins = 0;    // By the routine, not counting the pins that start in goals
  let allianceColor = "red"; // 'red' | 'blue'
  let gameMode = "match15"; // 'match15' | 'skills60'
  let pinCounter = 100;
  let executedActionTriggers = new Set();

  function init() {
    resetFieldElements();
    try {
      const saved = localStorage.getItem("vex_override_engine_v2");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed.isEnabled === "boolean") {
          isEnabled = parsed.isEnabled;
        } else {
          isEnabled = false;
        }
        if (parsed.allianceColor) allianceColor = parsed.allianceColor;
        if (parsed.gameMode) gameMode = parsed.gameMode;
      } else {
        isEnabled = false;
      }
    } catch (_) {
      isEnabled = false;
    }
  }

  function saveConfig() {
    try {
      localStorage.setItem("vex_override_engine_v2", JSON.stringify({
        isEnabled,
        allianceColor,
        gameMode,
      }));
    } catch (_) {}
  }

  function resetFieldElements() {
    carriedPin = null;
    placedPins = 0;
    executedActionTriggers.clear();

    // Initialize Loaders (each with a ready pin)
    loaders = DEFAULT_LOADERS.map((l) => ({
      ...l,
      hasPin: true,
      pinColor: l.color,
    }));

    // Initialize Toggles
    toggles = DEFAULT_TOGGLES.map((t) => ({
      ...t,
      state: "neutral",
      rotationDeg: 0,
    }));

    // In a match the neutral goals start with a yellow pin. In skills every goal starts empty (<RSC4>).
    goals = DEFAULT_GOALS.map((g) => {
      const startPins = gameMode !== "skills60" && g.color === "yellow" ? 1 : 0;
      return {
        ...g,
        startPins,
        stackedPins: startPins ? [{ id: `pin_${g.id}`, color: "yellow" }] : [],
        redCount: 0,
        blueCount: 0,
        yellowCount: startPins,
        totalCount: startPins,
      };
    });

    // Initialize Field Pins
    pins = DEFAULT_FIELD_PINS.map((p) => ({
      id: p.id,
      color: p.color,
      x: p.x,
      y: p.y,
      initialX: p.x,
      initialY: p.y,
      state: "field",
      goalId: null,
    }));
  }

  function setEnabled(val) {
    isEnabled = !!val;
    saveConfig();
  }

  function getIsEnabled() {
    return isEnabled;
  }

  function setAllianceColor(col) {
    allianceColor = col === "blue" ? "blue" : "red";
    saveConfig();
  }

  function getAllianceColor() {
    return allianceColor;
  }

  function setGameMode(mode) {
    gameMode = mode === "skills60" ? "skills60" : "match15";
    saveConfig();
  }

  function getGameMode() {
    return gameMode;
  }

  function getCarriedPin() {
    return carriedPin;
  }

  function getCarriedPinWeightLbs() {
    return carriedPin ? PIN_MASS_LBS : 0;
  }

  /**
   * Flexible detection of comment triggers in action properties
   */
  function parseOverrideTriggers(action) {
    if (!action) return {};
    const text = [
      action.label || "",
      action.comment || "",
      action.customCode || "",
      action.subsystemCode || "",
      action.commentText || "",
    ].join(" ").toLowerCase();

    const pinCollected = /\/\/\s*pin\s*collected|pin\s*collected|collect\s*pin|grab\s*pin|pickup\s*pin|intake\s*pin/i.test(text);
    const pinDeposited = /\/\/\s*pin\s*deposited|pin\s*deposited|deposit\s*pin|score\s*pin|drop\s*pin|stack\s*pin|place\s*pin/i.test(text);
    const turnToggleCcw = /\/\/\s*turn\s*toggle\s*ccw|\bturn\s*toggle\s*ccw\b|\btoggle\s*ccw\b|\bturn\s*toggle\s*blue\b/i.test(text);
    const turnToggleCw = (/\/\/\s*turn\s*toggle\s*cw|\bturn\s*toggle\s*cw\b|\btoggle\s*cw\b|\bturn\s*toggle\s*red\b|\bturn\s*toggle\b/i.test(text)) && !turnToggleCcw;

    return {
      pinCollected,
      pinDeposited,
      turnToggleCw,
      turnToggleCcw,
    };
  }

  /**
   * Action: Collect Pin (grabs nearest pin from field or loader; robot only holds 1 pin at a time)
   */
  function collectNearestPin(robotX, robotY) {
    if (carriedPin) {
      return carriedPin;
    }

    let nearestPin = null;
    let nearestDist = PIN_PICKUP_REACH;
    let fromLoader = null;

    // Check Wall Loaders
    for (const loader of loaders) {
      const dist = Math.hypot(loader.x - robotX, loader.y - robotY);
      if (dist <= TOGGLE_REACH) {
        if (dist < nearestDist) {
          nearestDist = dist;
          fromLoader = loader;
        }
      }
    }

    if (fromLoader) {
      pinCounter++;
      const newPin = {
        id: `pin_loader_${fromLoader.id}_${pinCounter}`,
        color: fromLoader.pinColor || allianceColor,
        x: robotX,
        y: robotY,
        state: "held",
        goalId: null,
      };
      carriedPin = newPin;
      fromLoader.hasPin = true; // Always keeps pin ready
      return carriedPin;
    }

    // Check on-field pins
    for (const pin of pins) {
      if (pin.state !== "field") continue;
      const dist = Math.hypot(pin.x - robotX, pin.y - robotY);
      if (dist < nearestDist) {
        nearestDist = dist;
        nearestPin = pin;
      }
    }

    if (nearestPin) {
      nearestPin.state = "held";
      nearestPin.x = robotX;
      nearestPin.y = robotY;
      carriedPin = nearestPin;
      return carriedPin;
    }

    // Fallback: spawn an alliance pin
    pinCounter++;
    const spawnedPin = {
      id: `pin_spawned_${pinCounter}`,
      color: allianceColor,
      x: robotX,
      y: robotY,
      state: "held",
      goalId: null,
    };
    carriedPin = spawnedPin;
    return carriedPin;
  }

  /**
   * Action: Deposit Pin (drops carried pin into nearest goal, stacks on goal)
   */
  function depositCarriedPin(robotX, robotY) {
    if (goals.length === 0) resetFieldElements();
    // Nothing collected first? Every robot starts with a preload in its own colour
    if (!carriedPin) carriedPin = { id: `pin_preload_${++pinCounter}`, color: allianceColor, x: robotX, y: robotY, state: "held", goalId: null };

    let nearestGoal = null;
    let nearestDist = 9999;
    for (const goal of goals) {
      const dist = Math.hypot(goal.x - robotX, goal.y - robotY);
      if (dist < nearestDist) {
        nearestDist = dist;
        nearestGoal = goal;
      }
    }

    if (!nearestGoal || nearestDist > GOAL_DEPOSIT_REACH) {
      nearestGoal = goals[0]; // Center goal fallback
    }

    carriedPin.state = "stacked";
    carriedPin.goalId = nearestGoal.id;
    carriedPin.x = nearestGoal.x;
    carriedPin.y = nearestGoal.y;

    nearestGoal.stackedPins.push({
      id: carriedPin.id,
      color: carriedPin.color,
    });

    if (carriedPin.color === "red") nearestGoal.redCount++;
    else if (carriedPin.color === "blue") nearestGoal.blueCount++;
    else nearestGoal.yellowCount++;

    nearestGoal.totalCount = nearestGoal.stackedPins.length;
    placedPins++;

    const deposited = carriedPin;
    carriedPin = null;
    return { deposited, goal: nearestGoal };
  }

  /**
   * Action: Turn Toggle (CW or CCW)
   * The toggle that changes is strictly the closest one to the robot.
   */
  function turnToggle(robotX, robotY, direction) {
    if (!toggles || toggles.length === 0) return null;

    let nearestToggle = null;
    let minDistance = Infinity;

    for (const toggle of toggles) {
      const dist = Math.hypot(toggle.x - robotX, toggle.y - robotY);
      if (dist < minDistance) {
        minDistance = dist;
        nearestToggle = toggle;
      }
    }

    if (nearestToggle) {
      if (direction === "CW") {
        nearestToggle.rotationDeg = (nearestToggle.rotationDeg + 120) % 360;
        // 2x CW turns flips toggle from red to blue (CCW state); otherwise sets to red (CW state)
        nearestToggle.state = nearestToggle.state === "red" ? "blue" : "red";
      } else {
        nearestToggle.rotationDeg = (nearestToggle.rotationDeg - 120 + 360) % 360;
        // 2x CCW turns flips toggle from blue to red (CW state); otherwise sets to blue (CCW state)
        nearestToggle.state = nearestToggle.state === "blue" ? "red" : "blue";
      }
      return nearestToggle;
    }
    return null;
  }

  /**
   * Scores the whole routine without playing it. posesList is the start pose, then where the robot is
   * after each action.
   */
  function evaluateFullRoutine(actionsList, posesList, botConfig) {
    resetFieldElements();
    if (!Array.isArray(actionsList) || actionsList.length === 0) return calculateScore();

    let curX = (posesList && posesList[0] && !isNaN(posesList[0].x)) ? posesList[0].x : 0;
    let curY = (posesList && posesList[0] && !isNaN(posesList[0].y)) ? posesList[0].y : 0;
    let curTheta = (posesList && posesList[0] && posesList[0].theta) || 0;

    for (let i = 0; i < actionsList.length; i++) {
      const a = actionsList[i];
      let px = curX;
      let py = curY;

      if (posesList && posesList[i + 1] && !isNaN(posesList[i + 1].x) && !isNaN(posesList[i + 1].y)) {
        px = posesList[i + 1].x;
        py = posesList[i + 1].y;
        curX = px;
        curY = py;
        curTheta = posesList[i + 1].theta || 0;
      }

      const triggers = parseOverrideTriggers(a);

      if (triggers.pinCollected) {
        collectNearestPin(px, py);
      }
      if (triggers.pinDeposited) {
        depositCarriedPin(px, py);
      }
      if (triggers.turnToggleCw) {
        turnToggle(px, py, "CW");
      }
      if (triggers.turnToggleCcw) {
        turnToggle(px, py, "CCW");
      }
    }

    return calculateScore({ x: curX, y: curY, theta: curTheta }, botConfig);
  }

  /**
   * Simulation Discrete Step Update
   */
  function updateStep(robotPose, robotDimensions, action, isSimulating) {
    if (!robotPose) return calculateScore();

    if (carriedPin) {
      carriedPin.x = robotPose.x;
      carriedPin.y = robotPose.y;
    }

    if (action) {
      const actKey = action.id || `act_${action.x}_${action.y}_${action.label || ''}`;
      if (!executedActionTriggers.has(actKey)) {
        const triggers = parseOverrideTriggers(action);
        const rx = (robotPose && !isNaN(robotPose.x)) ? robotPose.x : (action.x || 0);
        const ry = (robotPose && !isNaN(robotPose.y)) ? robotPose.y : (action.y || 0);

        if (triggers.pinCollected) {
          executedActionTriggers.add(actKey);
          collectNearestPin(rx, ry);
        }
        if (triggers.pinDeposited) {
          executedActionTriggers.add(actKey);
          depositCarriedPin(rx, ry);
        }
        if (triggers.turnToggleCw) {
          executedActionTriggers.add(actKey);
          turnToggle(rx, ry, "CW");
        }
        if (triggers.turnToggleCcw) {
          executedActionTriggers.add(actKey);
          turnToggle(rx, ry, "CCW");
        }
      }
    }

    return calculateScore();
  }

  // A quadrant is the triangle between two of the diagonal lines: two goals and the toggle on that wall.
  // The west and south ones are red and hold the red goals. The centre goal is in the Midfield, not a quadrant.
  function quadrantOf(goal) {
    if (goal.x === 0 && goal.y === 0) return null;
    const side = Math.abs(goal.x) > Math.abs(goal.y) ? (goal.x < 0 ? "west" : "east") : (goal.y < 0 ? "south" : "north");
    return { color: side === "west" || side === "south" ? "red" : "blue", toggle: toggles.find((t) => t.wall === side) };
  }

  // Is any part of the robot over the Midfield, the diamond that reaches 24" from the centre?
  function touchesMidfield(robotPose, bot) {
    const hl = ((bot && bot.robotL) || 14) / 2;
    const hw = ((bot && bot.robotW) || 14) / 2;
    const rad = ((robotPose.theta || 0) * Math.PI) / 180;
    for (let i = -4; i <= 4; i++) {
      for (let j = -4; j <= 4; j++) {
        const along = (i / 4) * hl, across = (j / 4) * hw;
        const x = robotPose.x + along * Math.sin(rad) + across * Math.cos(rad);
        const y = robotPose.y + along * Math.cos(rad) - across * Math.sin(rad);
        if (Math.abs(x) + Math.abs(y) <= 24) return true;
      }
    }
    return false;
  }

  /**
   * Scores the field by the Override game manual: <SC3> to <SC7> for the 15 s autonomous period and
   * <RSC3> for skills. Points come from override-points.js.
   * endPose is where the robot finishes. Without it (mid-run), the Midfield isn't counted.
   */
  function calculateScore(endPose, botConfig) {
    const skills = gameMode === "skills60";
    // The Midfield only counts at the end of a match, so never in a 15 s autonomous period
    const endsInMidfield = skills && !!endPose && touchesMidfield(endPose, botConfig);
    const red = { pins: 0, yellow: 0, robots: endsInMidfield ? 1 : 0 };
    const blue = { pins: 0, yellow: 0, robots: 0 };
    let redTogglesOwned = 0;
    let blueTogglesOwned = 0;

    for (const toggle of toggles) {
      if (toggle.state === "red") redTogglesOwned++;
      else if (toggle.state === "blue") blueTogglesOwned++;
    }

    for (const goal of goals) {
      const quadrant = quadrantOf(goal);
      const owner = quadrant ? quadrant.toggle.state : (endsInMidfield ? "red" : "neutral");
      // In skills a pin or toggle only counts in a quadrant of its own colour. In a match any goal will do.
      const counts = (color) => !skills || !quadrant || quadrant.color === color;
      if (counts("red")) red.pins += goal.redCount;
      if (counts("blue")) blue.pins += goal.blueCount;
      if (owner === "red" && counts("red")) red.yellow += goal.yellowCount;
      if (owner === "blue" && counts("blue")) blue.yellow += goal.yellowCount;
    }

    const redScore = OverrideGame.allianceScore(red);
    const blueScore = OverrideGame.allianceScore(blue);
    // A skills run scores pins of both colours
    const myScore = skills ? redScore + blueScore : allianceColor === "blue" ? blueScore : redScore;

    return {
      totalScore: myScore,
      redScore,
      blueScore,
      totalPinsStacked: placedPins,
      redTogglesOwned,
      blueTogglesOwned,
      endsInMidfield,
      carriedPin: carriedPin ? { ...carriedPin } : null,
      loaders: loaders.map((l) => ({ ...l })),
      toggles: toggles.map((t) => ({ ...t })),
      goals: goals.map((g) => ({
        id: g.id,
        name: g.name,
        color: g.color,
        redCount: g.redCount,
        blueCount: g.blueCount,
        yellowCount: g.yellowCount,
        totalCount: g.totalCount,
        stackedPins: g.stackedPins ? [...g.stackedPins] : [],
      })),
    };
  }

  /**
   * Renders dynamic VRC Override Field elements (Pins on Goals, Active Toggles, Carried Pin)
   * Purely visual graphics without any text words or labels cluttering the field.
   */
  function render(ctx, fieldToCanvas, scale, theme = "dark") {
    if (!ctx) return;

    ctx.save();

    // 1. Draw Active Perimeter Wall Toggles (Clean physical indicator bar, no text words)
    for (const toggle of toggles) {
      if (toggle.state === "neutral") continue;

      const { cx, cy } = fieldToCanvas(toggle.x, toggle.y);
      const len = 16.0 * scale;
      const th = 4.5 * scale;

      ctx.save();
      ctx.translate(cx, cy);

      const isVertical = (toggle.wall === "west" || toggle.wall === "east");
      if (isVertical) ctx.rotate(Math.PI / 2);

      const isRed = toggle.state === "red";
      const toggleBg = isRed ? "rgba(220, 38, 38, 0.85)" : "rgba(37, 99, 235, 0.85)";
      const toggleBorder = isRed ? "#fca5a5" : "#93c5fd";
      const glowColor = isRed ? "rgba(239, 68, 68, 0.9)" : "rgba(59, 130, 246, 0.9)";

      ctx.shadowColor = glowColor;
      ctx.shadowBlur = 10;

      // Toggle outer bar
      ctx.fillStyle = toggleBg;
      ctx.strokeStyle = toggleBorder;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(-len / 2, -th / 2, len, th, 3) : ctx.rect(-len / 2, -th / 2, len, th);
      ctx.fill();
      ctx.stroke();

      // Sleek physical indicator dot
      ctx.beginPath();
      ctx.arc(0, 0, th * 0.45, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();

      ctx.restore();
    }

    // 2. Draw Stacked Pins directly ON the Goals (Clean 3D stacked pins, no text badges)
    for (const goal of goals) {
      if (goal.totalCount === goal.startPins) continue; // nothing added; the field picture shows the first one

      const { cx, cy } = fieldToCanvas(goal.x, goal.y);
      const goalR = (goal.radius || GOAL_BASE_RADIUS) * scale;

      ctx.save();

      // Goal Radiant Scored Halo
      const hasRed = goal.redCount > 0;
      const hasBlue = goal.blueCount > 0;
      const dominantHalo = hasRed && !hasBlue ? "rgba(239, 68, 68, 0.35)" : (hasBlue && !hasRed ? "rgba(59, 130, 246, 0.35)" : "rgba(250, 204, 21, 0.35)");
      ctx.beginPath();
      ctx.arc(cx, cy, goalR * 1.4, 0, Math.PI * 2);
      ctx.fillStyle = dominantHalo;
      ctx.fill();

      // Draw Individual Stacked 3D Pins in Goal
      const pinCount = goal.stackedPins.length;
      for (let i = 0; i < pinCount; i++) {
        const pin = goal.stackedPins[i];
        let pX = cx;
        let pY = cy;

        // Radial offset if multiple pins stacked
        if (pinCount > 1) {
          const angle = (i * 2 * Math.PI) / pinCount;
          const dist = goalR * 0.52;
          pX = cx + Math.cos(angle) * dist;
          pY = cy + Math.sin(angle) * dist;
        }

        const pinRadiusPx = Math.max(6.5, PIN_RADIUS * scale * 1.35);

        ctx.save();
        const pinFill = pin.color === "red" ? "#dc2626" : (pin.color === "blue" ? "#2563eb" : "#eab308");
        const pinHighlight = pin.color === "red" ? "#f87171" : (pin.color === "blue" ? "#60a5fa" : "#fde047");

        ctx.shadowColor = pinHighlight;
        ctx.shadowBlur = 8;

        // Pin Outer Cone Base
        ctx.beginPath();
        ctx.arc(pX, pY, pinRadiusPx, 0, Math.PI * 2);
        ctx.fillStyle = pinFill;
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();

        // Pin Inner Cone Tip
        ctx.beginPath();
        ctx.arc(pX, pY, pinRadiusPx * 0.45, 0, Math.PI * 2);
        ctx.fillStyle = pinHighlight;
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();

        ctx.restore();
      }

      ctx.restore();
    }

    // 3. Draw Carried Pin on Robot (Clean 3D pin icon, no text box)
    if (carriedPin) {
      const { cx, cy } = fieldToCanvas(carriedPin.x, carriedPin.y);
      const pinR = PIN_RADIUS * scale * 1.5;

      ctx.save();
      const pinColor = carriedPin.color === "red" ? "#ef4444" : (carriedPin.color === "blue" ? "#3b82f6" : "#eab308");
      const pinLight = carriedPin.color === "red" ? "#fca5a5" : (carriedPin.color === "blue" ? "#93c5fd" : "#fef08a");
      ctx.shadowColor = pinColor;
      ctx.shadowBlur = 14;

      // Outer cone
      ctx.beginPath();
      ctx.arc(cx, cy, pinR, 0, Math.PI * 2);
      ctx.fillStyle = pinColor;
      ctx.fill();
      ctx.lineWidth = 2.0;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();

      // Inner tip
      ctx.beginPath();
      ctx.arc(cx, cy, pinR * 0.45, 0, Math.PI * 2);
      ctx.fillStyle = pinLight;
      ctx.fill();

      ctx.restore();
    }

    ctx.restore();
  }

  // Fills in the score above the field and in the Scoring panel, which the planner and Team pages both have
  function showScore(res) {
    const set = (id, text) => {
      const el = document.getElementById(id);
      if (el && el.textContent !== text) el.textContent = text;
    };
    const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
    const toggled = res.redTogglesOwned + res.blueTogglesOwned;
    const held = res.carriedPin ? res.carriedPin.color : "";

    set("simHudScore", `${res.totalScore} pts · ${count(res.totalPinsStacked, "pin")} · ${count(toggled, "toggle")}${held ? " · 1 held" : ""}`);
    set("scoreModalTotalPoints", `${res.totalScore} pts`);
    set("scoreModalStackedCount", String(res.totalPinsStacked));
    set("scoreModalTogglesCount", `${res.redTogglesOwned} red, ${res.blueTogglesOwned} blue`);
    set("scoreModalCarriedPin", held ? `${held[0].toUpperCase()}${held.slice(1)} pin` : "Nothing");
    const midfield = document.getElementById("scoreModalMidfield");
    if (midfield) {
      midfield.hidden = !res.endsInMidfield;
      midfield.textContent = `Ends in the Midfield (+${OverrideGame.POINTS.midfield})`;
    }
  }

  return {
    init,
    showScore,
    setEnabled,
    getIsEnabled,
    setAllianceColor,
    getAllianceColor,
    setGameMode,
    getGameMode,
    getCarriedPin,
    getCarriedPinWeightLbs,
    getClampedGoalWeightLbs: getCarriedPinWeightLbs,
    isGoalClamped: () => !!carriedPin,
    resetFieldElements,
    collectNearestPin,
    depositCarriedPin,
    turnToggle,
    updateStep,
    evaluateFullRoutine,
    calculateScore,
    render,
    parseOverrideTriggers,
    getPins: () => pins,
    getLoaders: () => loaders,
    getToggles: () => toggles,
    getGoals: () => goals,
  };
});
