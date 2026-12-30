// guides.js - The calculator and moving diagrams on the guide pages:
// vex-drivetrain-speed-calculator.html, lemlib-boomerang-controller.html and what-is-odometry-in-vex.html.
// The math is in plain functions (window.Guides) so the tests can check it without a page.
(function (global) {
  "use strict";

  const rad = (deg) => (deg * Math.PI) / 180;
  const angleError = (from, to) => ((((to - from + 180) % 360) + 360) % 360) - 180;

  // ---- Drivetrain speed ----
  function drivetrainSpeed({ motorRpm, motorTeeth, wheelTeeth, wheelDiameter }) {
    const wheelRpm = (motorRpm * motorTeeth) / wheelTeeth;
    const inches = (wheelRpm / 60) * Math.PI * wheelDiameter;
    return { wheelRpm, inches, feet: inches / 12, meters: inches * 0.0254, fieldSeconds: 144 / inches };
  }

  // ---- Boomerang controller, as in LemLib 0.5's moveToPose ----
  const SETTLE_INCHES = 7.5; // closer than this, LemLib aims at the target itself
  function carrotPoint(robot, target, lead) {
    const distance = Math.hypot(target.x - robot.x, target.y - robot.y);
    const reach = distance < SETTLE_INCHES ? 0 : distance * lead;
    return { x: target.x - reach * Math.sin(rad(target.heading)), y: target.y - reach * Math.cos(rad(target.heading)) };
  }

  // A simplified robot: it turns toward the carrot, and slows down while it faces away from it
  function boomerangPath(start, target, lead) {
    const dt = 0.01, maxSpeed = 50, maxTurn = 300;
    let { x, y, heading } = start;
    let settling = false;
    const path = [];
    for (let t = 0; t < 8; t += dt) {
      const robot = { x, y };
      const distance = Math.hypot(target.x - x, target.y - y);
      if (distance < SETTLE_INCHES) settling = true;
      const carrot = settling ? { x: target.x, y: target.y } : carrotPoint(robot, target, lead);
      path.push({ x, y, heading, carrot });
      const toCarrot = (Math.atan2(carrot.x - x, carrot.y - y) * 180) / Math.PI;
      const turnError = angleError(heading, settling ? target.heading : toCarrot);
      const facing = Math.cos(rad(angleError(heading, toCarrot)));
      const away = Math.hypot(carrot.x - x, carrot.y - y) * (settling ? facing : 1);
      if (settling && Math.abs(turnError) < 1 && Math.abs(away) < 0.3) break;
      const speed = Math.max(-maxSpeed, Math.min(maxSpeed, away * 6)) * (settling ? 1 : Math.max(0, facing));
      heading += Math.max(-maxTurn, Math.min(maxTurn, turnError * 8)) * dt;
      x += speed * Math.sin(rad(heading)) * dt;
      y += speed * Math.cos(rad(heading)) * dt;
    }
    return path;
  }

  // ---- Odometry: one step at a time ----
  function odometryStep(pose, distance) {
    return { ...pose, x: pose.x + distance * Math.sin(rad(pose.heading)), y: pose.y + distance * Math.cos(rad(pose.heading)) };
  }

  const api = { drivetrainSpeed, carrotPoint, boomerangPath, odometryStep, angleError };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.Guides = api;
  if (typeof document === "undefined") return;

  const byId = (id) => document.getElementById(id);
  const num = (n, digits = 1) => { const s = n.toFixed(digits); return Number(s) === 0 ? (0).toFixed(digits) : s; };

  function startCalculator() {
    const wheel = byId("speedWheel"), motor = byId("speedMotor"), motorTeeth = byId("speedMotorTeeth"), wheelTeeth = byId("speedWheelTeeth");
    const NAMES = { "2.75": "NEW_275", "3.25": "NEW_325", "4": "NEW_4", "4.18": "OLD_4" };
    let shown = null;
    function update() {
      const input = { motorRpm: +motor.value, motorTeeth: +motorTeeth.value, wheelTeeth: +wheelTeeth.value, wheelDiameter: +wheel.value };
      const usable = input.motorTeeth > 0 && input.wheelTeeth > 0;
      byId("speedToPlanner").disabled = !usable;
      byId("speedStatus").textContent = "";
      if (!usable) {
        for (const id of ["speedInches", "speedFeet", "speedMeters", "speedRpm", "speedField"]) byId(id).textContent = "–";
        byId("speedWorking").textContent = "Enter the number of teeth on both gears.";
        return;
      }
      const s = drivetrainSpeed(input);
      shown = { wheelDiam: input.wheelDiameter, driveRpm: Math.round(s.wheelRpm) };
      byId("speedInches").textContent = `${num(s.inches)} in/s`;
      byId("speedFeet").textContent = `${num(s.feet)} ft/s`;
      byId("speedMeters").textContent = `${num(s.meters, 2)} m/s`;
      byId("speedRpm").textContent = `${Math.round(s.wheelRpm)} RPM`;
      byId("speedField").textContent = `${num(s.fieldSeconds)} s`;
      byId("speedWorking").textContent = `${input.motorRpm} × ${input.motorTeeth} ÷ ${input.wheelTeeth} = ${Math.round(s.wheelRpm)} RPM, then ${Math.round(s.wheelRpm)} ÷ 60 × π × ${input.wheelDiameter} = ${num(s.inches)} in/s`;
      byId("speedCode").textContent = byId("speedCode").textContent
        .replace(/Omniwheel::\w+/, `Omniwheel::${NAMES[wheel.value]}`)
        .replace(/\d+, \/\/ wheel RPM/, `${Math.round(s.wheelRpm)}, // wheel RPM`);
    }
    for (const field of [wheel, motor, motorTeeth, wheelTeeth]) field.addEventListener("input", update);
    byId("speedToPlanner").addEventListener("click", () => {
      // The same saved robot settings that "Use in the planner" on the Tools page changes
      try {
        const key = "vex-lemlib-path-v1";
        const data = JSON.parse(localStorage.getItem(key) || "{}");
        data.bot = { ...data.bot, ...shown };
        localStorage.setItem(key, JSON.stringify(data));
        byId("speedStatus").textContent = "Saved to the planner's robot settings.";
      } catch (_) {
        byId("speedStatus").textContent = "Couldn't save: browser storage is unavailable.";
      }
    });
    update();
  }

  // Drawings use field coordinates in inches with Y up, so every y is flipped for the SVG
  const at = (p) => `${num(p.x, 2)},${num(-p.y, 2)}`;
  const arrow = (p, size) => `<path d="M0,${-size} L${size * 0.72},${size * 0.8} L0,${size * 0.35} L${-size * 0.72},${size * 0.8} Z" transform="translate(${at(p)}) rotate(${num(p.heading)})"/>`;
  function tiles(x0, y0, x1, y1) {
    let lines = "";
    for (let x = Math.ceil(x0 / 24) * 24; x <= x1; x += 24) lines += `<line x1="${x}" x2="${x}" y1="${-y0}" y2="${-y1}"/>`;
    for (let y = Math.ceil(y0 / 24) * 24; y <= y1; y += 24) lines += `<line x1="${x0}" x2="${x1}" y1="${-y}" y2="${-y}"/>`;
    return `<g class="g-grid">${lines}</g>`;
  }

  function startBoomerang() {
    const lead = byId("boomLead"), heading = byId("boomHeading"), progress = byId("boomProgress"), svg = byId("boomSvg");
    const start = { x: 0, y: 0, heading: 0 };
    function draw() {
      const target = { x: 36, y: 36, heading: +heading.value };
      const path = boomerangPath(start, target, +lead.value);
      const now = path[Math.round((progress.value / 100) * (path.length - 1))];
      byId("boomLeadOut").textContent = (+lead.value).toFixed(2).replace(/0$/, "");
      byId("boomHeadingOut").textContent = `${heading.value}°`;
      byId("boomProgressOut").textContent = `${progress.value}%`;
      svg.innerHTML = tiles(-14, -12, 62, 78) +
        `<polyline class="g-path" points="${path.filter((_, i) => i % 3 === 0 || i === path.length - 1).map(at).join(" ")}"/>` +
        `<line class="g-reach" x1="${num(target.x, 2)}" y1="${num(-target.y, 2)}" x2="${num(now.carrot.x, 2)}" y2="${num(-now.carrot.y, 2)}"/>` +
        `<g class="g-target">${arrow(target, 4.5)}</g>` +
        `<circle class="g-carrot" cx="${num(now.carrot.x, 2)}" cy="${num(-now.carrot.y, 2)}" r="1.9"/>` +
        `<g class="g-robot">${arrow(now, 4.5)}</g>`;
    }
    for (const slider of [lead, heading, progress]) slider.addEventListener("input", draw);
    draw();
  }

  function startOdometry() {
    const svg = byId("odomSvg"), FIELD = 70; // the robot's center stays on the 144 inch field
    let pose, trail;
    function draw() {
      svg.innerHTML = tiles(-72, -72, 72, 72) +
        `<polyline class="g-path" points="${trail.map(at).join(" ")}"/><g class="g-robot">${arrow(pose, 8)}</g>`;
      byId("odomPose").textContent = `X ${num(pose.x)} · Y ${num(pose.y)} · heading ${pose.heading}°`;
    }
    function reset() { pose = { x: 0, y: 0, heading: 0 }; trail = [pose]; }
    document.querySelectorAll("[data-odom]").forEach((button) => button.addEventListener("click", () => {
      const [kind, amount] = button.dataset.odom.split(":");
      const math = byId("odomMath");
      if (kind === "reset") {
        reset();
        math.textContent = "Back at (0, 0), facing up the field.";
      } else if (kind === "turn") {
        const before = pose.heading;
        pose = { ...pose, heading: (before + +amount + 360) % 360 };
        math.textContent = `heading = ${before}° ${amount < 0 ? "−" : "+"} ${Math.abs(amount)}° = ${pose.heading}°. X and Y stay the same.`;
      } else {
        const next = odometryStep(pose, +amount);
        if (Math.abs(next.x) > FIELD || Math.abs(next.y) > FIELD) {
          math.textContent = "That would hit the field wall. Turn first, or start again.";
          return;
        }
        const d = amount < 0 ? `(−${Math.abs(amount)})` : amount;
        math.textContent = `x = ${num(pose.x)} + ${d} × sin(${pose.heading}°) = ${num(next.x)}, y = ${num(pose.y)} + ${d} × cos(${pose.heading}°) = ${num(next.y)}`;
        pose = next;
        trail.push(pose);
      }
      draw();
    }));
    reset();
    draw();
  }

  if (byId("speedCalculator")) startCalculator();
  if (byId("boomerangDemo")) startBoomerang();
  if (byId("odomDemo")) startOdometry();
})(typeof window !== "undefined" ? window : globalThis);
