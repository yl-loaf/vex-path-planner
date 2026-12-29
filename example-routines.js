// example-routines.js - Routines to open and learn from: the examples on the homepage, and the one a new
// team starts with. tests/examples.test.mjs runs each through the simulator, collision and scoring code.
(function (global) {
  "use strict";

  // Backed against the red wall, between the two pins that stand there
  const START = Object.freeze({ x: -63, y: 0, theta: 90 });

  const face = (x, y) => ({ type: "turnToPoint", x, y, timeout: 1000 });
  const drive = (x, y) => ({ type: "moveToPoint", x, y, timeout: 2000, maxSpeed: 90 });
  const curve = (x, y, theta) => ({ type: "moveToPose", x, y, theta, timeout: 3000, maxSpeed: 90, lead: 0.3 });
  const go = (x, y) => [face(x, y), drive(x, y)];
  // The Scoring panel reads the labels
  const run = (label, customCode, customDuration) => ({ type: "custom", label, customCode, customDuration });
  const collect = run("pin collected", "intake.move(127);\npros::delay(300);", 0.3);
  const deposit = run("pin deposited", "intake.move(-127);\npros::delay(300);", 0.3);
  const turnToggle = run("turn toggle CW", "intake.move(127);\npros::delay(400);", 0.4);

  // The 15 s ones stay on the red side of the Autonomous Line
  const placePreload = [drive(-55, 0), face(-48, -24), drive(-52, -10), deposit];
  const EXAMPLES = {
    goals: {
      name: "Two red goals",
      steps: [
        ...placePreload,
        ...go(-35, -4), face(-24, 0), collect,
        ...go(-33, -35), face(-24, -48), deposit,
      ],
    },
    toggle: {
      name: "Preload and toggle",
      steps: [
        ...placePreload,
        ...go(-57, 0), face(-70, 0), drive(-62, 0), turnToggle,
      ],
    },
    skills: {
      name: "Skills lap",
      steps: [
        ...placePreload,
        ...go(-9, -15), face(0, -24), collect,
        ...go(-13, -36), face(-24, -48), deposit,
        ...go(35.5, -31.5), face(29, -24), collect, face(48, -24), deposit,
        ...go(34, -5), face(24, 0), collect,
        face(31, 34), curve(31, 34, 335), face(24, 48), deposit,
        ...go(13, 13),
      ],
    },
  };

  // A fresh copy each time, because the planner edits the blocks it's given
  function routine(key, id) {
    const { name, steps } = EXAMPLES[key];
    return { id, name, pose: { ...START }, actions: steps.map((step, i) => ({ id: `${id}_${i + 1}`, ...step })) };
  }

  global.ExampleRoutines = Object.freeze({ keys: Object.keys(EXAMPLES), routine });
})(typeof window !== "undefined" ? window : globalThis);
