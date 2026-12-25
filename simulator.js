// simulator.js - LemLib motion and drivetrain physics used to simulate a routine on the field.
// Shared by the planner and its tests. create({ getBot, evaluateCondition }) binds it to the planner's
// live robot settings and to how it evaluates if/else conditions.
(function (global) {
  "use strict";

  function normalizeAngle(deg) {
    deg = deg % 360;
    if (deg < 0) deg += 360;
    return deg;
  }
  // LemLib heading from one point to another: 0° = +Y, clockwise
  function angleToPoint(fromX, fromY, toX, toY) {
    return normalizeAngle((Math.atan2(toX - fromX, toY - fromY) * 180) / Math.PI);
  }
  // Shortest signed error from current to target, in (-180, 180]
  function angleError(current, target) {
    let e = target - current;
    while (e > 180) e -= 360;
    while (e <= -180) e += 360;
    return e;
  }
  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function create({ getBot, evaluateCondition = () => true }) {
    // -- LemLib Movement Math & Differential-Drive Physics ----------------

    /**
     * Theoretical max wheel linear speed in inches/second:
     * vMax = (pi * wheelDiam * driveRpm) / 60 * efficiency (approx 0.95)
     */
    function getMaxLinearSpeed(customBot) {
      const b = customBot || getBot();
      const theoretical = (Math.max(b.wheelDiam || 3.25, 0.5) * Math.PI * Math.max(b.driveRpm || 600, 1)) / 60;
      return theoretical * 0.95;
    }

    /**
     * Maximum turn rate in degrees/sec for differential drivetrain with trackWidth:
     * maxOmegaDeg = (2 * vMax / trackWidth) * (180 / Math.PI)
     */
    function getMaxTurnRateDps(customBot) {
      const b = customBot || getBot();
      const vMax = getMaxLinearSpeed(b);
      const w = Math.max(b.trackWidth || 12, 1);
      return (2 * vMax / w) * (180 / Math.PI);
    }

    /**
     * LemLib motor desaturation algorithm (matching src/lemlib/util.cpp: desaturate)
     * Prioritizes angular steering over lateral driving when total power saturates.
     */
    function lemlibDesaturate(lateral, angular, maxSpeed = 1.0) {
      let left = lateral + angular;
      let right = lateral - angular;
      const maxVal = Math.max(Math.abs(left), Math.abs(right));
      if (maxVal > maxSpeed) {
        left = (left / maxVal) * maxSpeed;
        right = (right / maxVal) * maxSpeed;
      }
      return { left, right };
    }

    /**
     * LemLib rate limiter (matching src/lemlib/util.cpp: slew)
     */
    function lemlibSlew(target, current, maxRate, dt) {
      if (maxRate <= 0) return target;
      const step = Math.abs(maxRate * dt);
      const diff = target - current;
      if (Math.abs(diff) > step) {
        return current + step * Math.sign(diff);
      }
      return target;
    }

    /**
     * Real-Time Robot Drive Dynamics & Kinematic Limit Calculations
     */
    function getRobotPhysicsProps(customBot) {
      const b = customBot || getBot();
      const motorCount = Number(b.motorCount) || 6;
      const baseWeight = Math.max(Number(b.robotWeightLbs) || 15.0, 1.0);
      let extraGoalWeight = 0;
      if (typeof ScoringEngine !== "undefined" && ScoringEngine.getIsEnabled && ScoringEngine.getIsEnabled()) {
        if (typeof ScoringEngine.getCarriedPinWeightLbs === "function") {
          extraGoalWeight = ScoringEngine.getCarriedPinWeightLbs();
        } else if (typeof ScoringEngine.getClampedGoalWeightLbs === "function") {
          extraGoalWeight = ScoringEngine.getClampedGoalWeightLbs();
        }
      }
      const weightLbs = baseWeight + extraGoalWeight;
      const tractionMu = Math.max(Number(b.wheelTraction) || 0.85, 0.1);
      const battVolts = Number(b.batteryVolts) || 12.8;
      const rpm = Math.max(Number(b.driveRpm) || 600, 1);
      const wheelDiam = Math.max(Number(b.wheelDiam) || 3.25, 0.5);
      const trackWidth = Math.max(Number(b.trackWidth) || 12.0, 1.0);
      const robotW = Math.max(Number(b.robotW) || 14.0, 1.0);
      const robotL = Math.max(Number(b.robotL) || 14.0, 1.0);

      const gInSec2 = 386.09; // 1g in in/s^2
      const massSlugs = weightLbs / gInSec2;

      // V5 11W motor stall torque (in-lbs): ~210 / rpm
      const singleMotorStallTorque = 210 / rpm;
      const totalDriveStallTorque = motorCount * singleMotorStallTorque;
      const wheelRadius = wheelDiam / 2;
      const maxDriveForceLbf = totalDriveStallTorque / wheelRadius;

      // Dynamic acceleration limits
      const maxMotorAccelInSec2 = (maxDriveForceLbf / massSlugs); // F = m*a => a = F/m
      const maxTractionAccelInSec2 = tractionMu * gInSec2;
      const maxLinearAccelInSec2 = Math.min(maxMotorAccelInSec2, maxTractionAccelInSec2);
      const maxLinearAccelG = maxLinearAccelInSec2 / gInSec2;

      // Rotational moment of inertia (uniform rectangular chassis): J = (1/12)*m*(w^2 + l^2)
      const inertiaJ = (1 / 12) * massSlugs * (robotW * robotW + robotL * robotL);
      const turnTorque = maxDriveForceLbf * (trackWidth / 2);
      const maxAngularAccelDegSec2 = (turnTorque / inertiaJ) * (180 / Math.PI);

      const vMaxInSec = getMaxLinearSpeed(b);
      const vMaxMph = (vMaxInSec * 3600) / 63360;

      return {
        motorCount,
        weightLbs,
        tractionMu,
        battVolts,
        rpm,
        wheelDiam,
        trackWidth,
        massSlugs,
        maxDriveForceLbf,
        maxTractionAccelInSec2,
        maxLinearAccelInSec2,
        maxLinearAccelG,
        inertiaJ,
        maxAngularAccelDegSec2,
        vMaxInSec,
        vMaxMph,
      };
    }

    /**
     * Calculate live discrete step physics (acceleration, lateral G, wheel slip, battery sag)
     */
    function calculateStepPhysics(prevVLin, newVLin, newOmegaDeg, dt, phys, b) {
      const aLin = (newVLin - prevVLin) / Math.max(dt, 0.001);
      const gLin = aLin / 386.09;
      const omegaRad = (newOmegaDeg * Math.PI) / 180;
      const aLateral = Math.abs(newVLin * omegaRad);
      const gLateral = aLateral / 386.09;
      const gTotal = Math.hypot(gLin, gLateral);
      const isSlipping = gTotal > (phys.tractionMu + 0.05);
      const gripMargin = Math.max(0, Math.min(100, Math.round((1 - (gTotal / phys.tractionMu)) * 100)));

      // Motor load & battery voltage sag
      const speedRatio = Math.abs(newVLin) / Math.max(phys.vMaxInSec, 1);
      const turnRatio = Math.abs(newOmegaDeg) / Math.max(getMaxTurnRateDps(b), 1);
      const accelRatio = Math.abs(aLin) / Math.max(phys.maxLinearAccelInSec2, 1);
      const motorEffort = Math.min(1.0, 0.15 * speedRatio + 0.15 * turnRatio + 0.70 * accelRatio);
      const currentPerMotor = 0.25 + 2.25 * motorEffort; // Up to 2.5A peak
      const totalCurrent = phys.motorCount * currentPerMotor;
      const internalR = 0.08; // 80 milliohm pack impedance
      const voltSag = totalCurrent * internalR;
      const actualVoltage = Math.max(9.0, phys.battVolts - voltSag);
      const totalWatts = actualVoltage * totalCurrent;

      return {
        aLin,
        gLin,
        gLateral,
        gTotal,
        isSlipping,
        gripMargin,
        voltage: actualVoltage,
        current: totalCurrent,
        watts: totalWatts,
      };
    }

    /**
     * LemLib discrete PID controller (matching src/lemlib/PID.cpp)
     */
    class LemLibPID {
      constructor(kP, kI, kD, windup = 0, slew = 0) {
        this.kP = kP || 0;
        this.kI = kI || 0;
        this.kD = kD || 0;
        this.windup = windup || 0;
        this.slew = slew || 0;
        this.prevError = 0;
        this.totalError = 0;
        this.prevOutput = 0;
        this.initialized = false;
      }

      reset() {
        this.prevError = 0;
        this.totalError = 0;
        this.prevOutput = 0;
        this.initialized = false;
      }

      update(error, dt = 0.01) {
        if (!this.initialized) {
          this.prevError = error;
          this.initialized = true;
        }
        // Anti-windup
        if (this.windup > 0) {
          if (Math.abs(error) < this.windup) {
            this.totalError += error;
          } else {
            this.totalError = 0;
          }
        } else {
          this.totalError += error;
        }
        // Reset integral on sign change
        if ((error > 0 && this.prevError < 0) || (error < 0 && this.prevError > 0)) {
          this.totalError = 0;
        }

        // Authentic LemLib PID (src/lemlib/pid.cpp): derivative is raw error difference per 10ms cycle
        const deriv = error - this.prevError;
        let output = (this.kP * error) + (this.kI * this.totalError) + (this.kD * deriv);

        // Slew rate limiting
        if (this.slew > 0) {
          output = lemlibSlew(output, this.prevOutput, this.slew, dt);
        }
        this.prevOutput = output;
        this.prevError = error;
        return output;
      }
    }

    /** Apply a swing about locked side: returns new {x,y,theta} after turning dth degrees (CW+) */
    function applySwing(x, y, theta, endTheta, lockedSide, customTrackWidth) {
      const dth = angleError(theta, endTheta);
      if (Math.abs(dth) < 1e-6) return { x, y, theta: endTheta };
      const trackWidth = customTrackWidth || (getBot().trackWidth || 12);
      const h = trackWidth / 2;
      const lockLeft = (lockedSide || "LEFT") === "LEFT";
      const rad0 = (theta * Math.PI) / 180;
      const pivotX = lockLeft ? x - h * Math.cos(rad0) : x + h * Math.cos(rad0);
      const pivotY = lockLeft ? y + h * Math.sin(rad0) : y - h * Math.sin(rad0);
      const endRad = (endTheta * Math.PI) / 180;
      const endX = lockLeft ? pivotX + h * Math.cos(endRad) : pivotX - h * Math.cos(endRad);
      const endY = lockLeft ? pivotY - h * Math.sin(endRad) : pivotY + h * Math.sin(endRad);
      return { x: endX, y: endY, theta: endTheta };
    }

    /**
     * Evaluates or derives Cubic Bezier control points and heading vectors.
     * Auto-computes departure and arrival curvature handles along the robot's
     * tangent headings with intuitive arc bulge offset support.
     */
    function getBezierControlPoints(action, fromPose) {
      const p0 = { x: fromPose.x, y: fromPose.y };
      const p3 = { x: action.x, y: action.y };
      const dx = p3.x - p0.x;
      const dy = p3.y - p0.y;
      const dist = Math.hypot(dx, dy) || 1e-4;
      const defaultLead = Math.max(8, Math.min(36, dist * 0.45));
      const lead1 = action.lead1 != null && !isNaN(Number(action.lead1)) ? Number(action.lead1) : defaultLead;
      const lead2 = action.lead2 != null && !isNaN(Number(action.lead2)) ? Number(action.lead2) : defaultLead;

      const rad0 = (fromPose.theta * Math.PI) / 180;
      const dir0 = action.forwards === false ? -1 : 1;
      const targetHeading = action.theta != null && !isNaN(Number(action.theta)) ? Number(action.theta) : fromPose.theta;
      const rad1 = (targetHeading * Math.PI) / 180;

      // Base tangent positions
      const baseCp1 = {
        x: p0.x + Math.sin(rad0) * lead1 * dir0,
        y: p0.y + Math.cos(rad0) * lead1 * dir0,
      };
      const baseCp2 = {
        x: p3.x - Math.sin(rad1) * lead2 * dir0,
        y: p3.y - Math.cos(rad1) * lead2 * dir0,
      };

      // Normal unit vector perpendicular to chord (pointing to the right of travel direction)
      const nx = dy / dist;
      const ny = -dx / dist;

      const commonBulge = action.bulge != null && !isNaN(Number(action.bulge)) ? Number(action.bulge) : 0;
      const b1 = action.bulge1 != null && !isNaN(Number(action.bulge1)) ? Number(action.bulge1) : commonBulge;
      const b2 = action.bulge2 != null && !isNaN(Number(action.bulge2)) ? Number(action.bulge2) : commonBulge;

      let cp1 = {
        x: baseCp1.x + nx * b1,
        y: baseCp1.y + ny * b1,
      };
      let cp2 = {
        x: baseCp2.x + nx * b2,
        y: baseCp2.y + ny * b2,
      };

      // If freeHandles is enabled and explicit custom coordinates exist, use them
      if (action.freeHandles === true) {
        if (action.cp1X != null && !isNaN(Number(action.cp1X))) cp1.x = Number(action.cp1X);
        if (action.cp1Y != null && !isNaN(Number(action.cp1Y))) cp1.y = Number(action.cp1Y);
        if (action.cp2X != null && !isNaN(Number(action.cp2X))) cp2.x = Number(action.cp2X);
        if (action.cp2Y != null && !isNaN(Number(action.cp2Y))) cp2.y = Number(action.cp2Y);
      }

      return { cp1, cp2, lead1, lead2, targetHeading, bulge: commonBulge, b1, b2, dist, nx, ny };
    }

    /**
     * Evaluates position, first derivative, second derivative, curvature, and tangent angle
     * for a cubic Bezier curve at parameter u in [0, 1].
     */
    function evalCubicBezier(p0, cp1, cp2, p3, u, forwards = true) {
      const inv = 1 - u;
      const inv2 = inv * inv;
      const inv3 = inv2 * inv;
      const u2 = u * u;
      const u3 = u2 * u;

      const x = inv3 * p0.x + 3 * inv2 * u * cp1.x + 3 * inv * u2 * cp2.x + u3 * p3.x;
      const y = inv3 * p0.y + 3 * inv2 * u * cp1.y + 3 * inv * u2 * cp2.y + u3 * p3.y;

      const dx = 3 * inv2 * (cp1.x - p0.x) + 6 * inv * u * (cp2.x - cp1.x) + 3 * u2 * (p3.x - cp2.x);
      const dy = 3 * inv2 * (cp1.y - p0.y) + 6 * inv * u * (cp2.y - cp1.y) + 3 * u2 * (p3.y - cp2.y);

      const d2x = 6 * inv * (cp2.x - 2 * cp1.x + p0.x) + 6 * u * (p3.x - 2 * cp2.x + cp1.x);
      const d2y = 6 * inv * (cp2.y - 2 * cp1.y + p0.y) + 6 * u * (p3.y - 2 * cp2.y + cp1.y);

      const speed = Math.hypot(dx, dy);
      const curvature = speed > 1e-4 ? (dx * d2y - dy * d2x) / Math.pow(speed, 3) : 0;
      let thetaDeg = (Math.atan2(dx, dy) * 180) / Math.PI;
      if (!forwards) thetaDeg = (thetaDeg + 180) % 360;

      return { u, x, y, dx, dy, speed, curvature, thetaDeg };
    }

    /**
     * Computes arc length, minimum turning radius, maximum curvature, and control handles
     * for a Bezier spline action.
     */
    function computeBezierMetrics(action, fromPose) {
      const p0 = { x: fromPose.x, y: fromPose.y };
      const p3 = { x: action.x, y: action.y };
      const { cp1, cp2 } = getBezierControlPoints(action, fromPose);
      const SAMPLES = 100;
      let prevX = p0.x, prevY = p0.y;
      let arcLength = 0;
      let maxCurvature = 0;

      for (let i = 0; i <= SAMPLES; i++) {
        const u = i / SAMPLES;
        const pt = evalCubicBezier(p0, cp1, cp2, p3, u, action.forwards !== false);
        if (i > 0) {
          arcLength += Math.hypot(pt.x - prevX, pt.y - prevY);
        }
        if (Math.abs(pt.curvature) > maxCurvature) {
          maxCurvature = Math.abs(pt.curvature);
        }
        prevX = pt.x;
        prevY = pt.y;
      }

      const minRadius = maxCurvature > 1e-4 ? (1 / maxCurvature) : 999.0;
      return { arcLength, maxCurvature, minRadius, cp1, cp2 };
    }

    /**
     * Dynamically calculates the recommended LemLib execution timeout (in ms)
     * based on movement distance/arc length, heading angle change, robot physical top speed,
     * acceleration ramps, and PID settling tolerances.
     */
    function computeDynamicTimeout(action, fromPose) {
      if (!action) return 2000;
      const type = action.type;

      // Subsystem actions or conditions/loops without chassis motion:
      if (type === "wait" || type === "clampPiston" || type === "intakeMotor" || type === "togglePiston" || type === "ifElse" || type === "loop" || type === "custom") {
        return action.timeout || (type === "wait" ? 1000 : 2000);
      }

      const p0 = fromPose || pose;
      const maxSpeedFrac = Math.max(0.2, (action.maxSpeed != null ? action.maxSpeed : (getBot().defaultMaxSpeed || 127)) / 127);

      // Top theoretical linear velocity in inches/sec based on drive motor and wheel diameter
      const wheelDiam = getBot().wheelDiam || 3.25;
      const rpm = getBot().driveRpm || 600;
      const vMaxTheory = (Math.PI * wheelDiam * rpm) / 60; // e.g. ~102 in/s
      // Effective cruise speed factoring in acceleration ramp and traction
      const vEffective = Math.max(15, Math.min(85, vMaxTheory * maxSpeedFrac * 0.55)); // ~35 - 55 in/s

      let distanceInches = 0;
      let angularChangeDeg = 0;
      let baseSettlingMs = 550;

      if (type === "moveToPoint") {
        distanceInches = Math.hypot(action.x - p0.x, action.y - p0.y);
        baseSettlingMs = 500;
      } else if (type === "moveToPose") {
        distanceInches = Math.hypot(action.x - p0.x, action.y - p0.y);
        const tgtTheta = action.theta != null ? action.theta : p0.theta;
        angularChangeDeg = Math.abs(angleError(p0.theta, tgtTheta));
        baseSettlingMs = 650;
      } else if (type === "bezierCurve") {
        try {
          const metrics = computeBezierMetrics(action, p0);
          distanceInches = metrics.arcLength || Math.hypot(action.x - p0.x, action.y - p0.y);
        } catch (_) {
          distanceInches = Math.hypot(action.x - p0.x, action.y - p0.y);
        }
        const tgtTheta = action.theta != null ? action.theta : p0.theta;
        angularChangeDeg = Math.abs(angleError(p0.theta, tgtTheta));
        baseSettlingMs = 700;
      } else if (type === "turnToHeading") {
        const tgtTheta = action.theta != null ? action.theta : p0.theta;
        angularChangeDeg = Math.abs(angleError(p0.theta, tgtTheta));
        baseSettlingMs = 500;
      } else if (type === "turnToPoint") {
        const faceAngle = angleToPoint(p0.x, p0.y, action.x, action.y);
        angularChangeDeg = Math.abs(angleError(p0.theta, faceAngle));
        baseSettlingMs = 500;
      } else if (type === "swingToHeading" || type === "swingToPoint") {
        const tgtTheta = action.theta != null ? action.theta : p0.theta;
        angularChangeDeg = Math.abs(angleError(p0.theta, tgtTheta));
        distanceInches = (getBot().trackWidth || 12.0) * (angularChangeDeg * Math.PI / 180);
        baseSettlingMs = 700;
      }

      // Motion time estimation (ms)
      const linearMs = (distanceInches / vEffective) * 1000 * 1.35; // 35% margin for acceleration/deceleration
      const angularMs = (angularChangeDeg / 180) * 800; // ~800ms for 180 deg turn

      // Large error timeout settings from getBot() PID (if configured)
      const extraPidSettling = Math.min(500, (getBot().lateralLargeTime || 500) * 0.4);

      const rawMs = baseSettlingMs + linearMs + angularMs + extraPidSettling;

      // Round to clean 50ms intervals (e.g., 1450ms, 2100ms) and clamp between 500ms and 15000ms
      const cleanTimeout = Math.min(15000, Math.max(500, Math.round(rawMs / 50) * 50));
      return cleanTimeout;
    }


    /**
     * Simulates a single action using authentic LemLib motion control math
     * and differential-drive kinematics with a 10ms discrete integration loop.
     *
     * Returns: { endPose, path: [{x, y, theta, t, vLin, omegaDeg}], duration, carrot: {x, y} }
     */
    function simulateAction(action, fromPose, customBot) {
      const b = customBot || getBot();
      const vMax = getMaxLinearSpeed(b);
      const trackWidth = Math.max(b.trackWidth || 12, 1);
      const dt = 0.01; // 10ms LemLib loop period
      const tau = 0.07; // motor response time constant (70ms)

      const defMax = b.defaultMaxSpeed != null ? b.defaultMaxSpeed : 127;
      const defMin = b.defaultMinSpeed != null ? b.defaultMinSpeed : 0;
      const maxSpeed = clamp((action.maxSpeed != null ? action.maxSpeed : defMax) / 127, 0.1, 1.0);
      const minSpeed = clamp((action.minSpeed != null ? action.minSpeed : defMin) / 127, 0, 1.0);
      const timeoutS = Math.max(0.1, (action.timeout || 2000) / 1000);
      const earlyExitRange = Math.max(0, action.earlyExitRange || 0);

      // Lateral & Angular Controller Settings
      const latKp = b.lateralKp != null ? b.lateralKp : 8.0;
      const latKi = b.lateralKi != null ? b.lateralKi : 0.0;
      const latKd = b.lateralKd != null ? b.lateralKd : 30.0;
      const latWindup = b.lateralWindup != null ? b.lateralWindup : 3.0;
      const latSlew = b.lateralSlew != null ? b.lateralSlew : 0;
      const latSmallErr = b.lateralSmallErr != null ? b.lateralSmallErr : 1.0;
      const latSmallTime = (b.lateralSmallTime != null ? b.lateralSmallTime : 100) / 1000;
      const latLargeErr = b.lateralLargeErr != null ? b.lateralLargeErr : 3.0;
      const latLargeTime = (b.lateralLargeTime != null ? b.lateralLargeTime : 500) / 1000;

      const angKp = b.angularKp != null ? b.angularKp : 2.0;
      const angKi = b.angularKi != null ? b.angularKi : 0.0;
      const angKd = b.angularKd != null ? b.angularKd : 10.0;
      const angWindup = b.angularWindup != null ? b.angularWindup : 3.0;
      const angSlew = b.angularSlew != null ? b.angularSlew : 0;
      const angSmallErr = b.angularSmallErr != null ? b.angularSmallErr : 1.0;
      const angSmallTime = (b.angularSmallTime != null ? b.angularSmallTime : 100) / 1000;
      const angLargeErr = b.angularLargeErr != null ? b.angularLargeErr : 3.0;
      const angLargeTime = (b.angularLargeTime != null ? b.angularLargeTime : 500) / 1000;

      const latPid = new LemLibPID(latKp, latKi, latKd, latWindup, latSlew);
      const angPid = new LemLibPID(angKp, angKi, angKd, angWindup, angSlew);

      const phys = getRobotPhysicsProps(b);
      const maxStepV = phys.maxLinearAccelInSec2 * dt;
      const maxStepW = phys.maxAngularAccelDegSec2 * dt;

      let pose = { x: fromPose.x, y: fromPose.y, theta: fromPose.theta };
      let vLin = 0;
      let omegaDeg = 0;
      let t = 0;
      const initPhys = calculateStepPhysics(0, 0, 0, dt, phys, b);
      let points = [{ x: pose.x, y: pose.y, theta: pose.theta, t: 0, vLin: 0, omegaDeg: 0, targetVLin: 0, targetOmega: 0, ...initPhys }];
      let carrotPoint = null;

      if (action.type === "custom") {
        const dur = action.customDuration != null ? Math.max(0, Number(action.customDuration)) : 0;
        if (action.customCode && window.CppTranslator && typeof window.CppTranslator.inferActionsFromCustomCode === "function") {
          const inferred = window.CppTranslator.inferActionsFromCustomCode(action.customCode, {
            defaultMaxSpeed: b.defaultMaxSpeed || 127,
            defaultMinSpeed: b.defaultMinSpeed || 0,
          });
          if (inferred && inferred.hasMotion && inferred.motionActions.length > 0) {
            let curPose = { x: pose.x, y: pose.y, theta: pose.theta };
            let totalDur = 0;
            let lastCarrot = null;
            for (const subAct of inferred.motionActions) {
              const subSim = simulateAction(subAct, curPose, b);
              if (subSim && Array.isArray(subSim.path)) {
                for (let pi = 1; pi < subSim.path.length; pi++) {
                  const pt = subSim.path[pi];
                  points.push({
                    ...pt,
                    t: totalDur + pt.t,
                  });
                }
                totalDur += subSim.duration || 0;
                curPose = { ...subSim.endPose };
                if (subSim.carrot) lastCarrot = subSim.carrot;
              }
            }
            if (dur > 0) {
              totalDur += dur;
              points.push({ x: curPose.x, y: curPose.y, theta: curPose.theta, t: totalDur, vLin: 0, omegaDeg: 0, targetVLin: 0, targetOmega: 0, ...initPhys });
            }
            return {
              endPose: curPose,
              path: points,
              duration: Math.max(totalDur, 0.1),
              carrot: lastCarrot,
              inferredMotion: true,
              inferredActions: inferred.motionActions,
              inferredSummary: inferred.summaryLabel,
            };
          }
        }
        if (dur > 0) {
          points.push({ x: pose.x, y: pose.y, theta: pose.theta, t: dur, vLin: 0, omegaDeg: 0, targetVLin: 0, targetOmega: 0, ...initPhys });
        }
        return { endPose: pose, path: points, duration: dur, carrot: null };
      }

      if (action.type === "wait") {
        const isTime = action.waitType === "time";
        const dur = isTime ? Math.max(0, (action.delayMs != null ? action.delayMs : 250) / 1000) : 0;
        if (dur > 0) {
          points.push({ x: pose.x, y: pose.y, theta: pose.theta, t: dur, vLin: 0, omegaDeg: 0, targetVLin: 0, targetOmega: 0, ...initPhys });
        }
        return { endPose: pose, path: points, duration: dur, carrot: null };
      }

      if (action.type === "ifElse") {
        let isElse = action.activeSimBranch === "else";
        if (action.activeSimBranch !== "else" && action.activeSimBranch !== "then") {
          const evalRes = evaluateCondition(action.condition || "true");
          isElse = !evalRes;
        }
        const branchChildren = isElse ? action.elseChildren : action.thenChildren;
        if (Array.isArray(branchChildren) && branchChildren.length > 0) {
          let curPose = { ...fromPose };
          let combinedPath = [];
          let totalDuration = 0;
          let lastCarrot = null;
          for (const child of branchChildren) {
            const childSeg = simulateAction(child, curPose, customBot);
            if (childSeg && childSeg.path) {
              for (const pt of childSeg.path) {
                combinedPath.push({ ...pt, t: pt.t + totalDuration });
              }
              curPose = { ...childSeg.endPose };
              totalDuration += (childSeg.duration || 0);
              lastCarrot = childSeg.carrot || lastCarrot;
            }
          }
          return {
            path: combinedPath.length ? combinedPath : [{ ...fromPose, t: 0, vLin: 0, omegaDeg: 0, targetVLin: 0, targetOmega: 0 }],
            endPose: curPose,
            duration: totalDuration,
            carrot: lastCarrot,
          };
        }

        let branchAct = isElse ? action.elseAction : action.thenAction;
        if (!branchAct) {
          const code = isElse ? action.elseCode : action.thenCode;
          if (code && window.CppTranslator && typeof window.CppTranslator.parseStatementToAction === "function") {
            branchAct = window.CppTranslator.parseStatementToAction(code, b.defaultMaxSpeed || 127, b.defaultMinSpeed || 0);
          }
        }
        if (!branchAct) {
          return { endPose: pose, path: points, duration: 0, carrot: null };
        }
        return simulateAction({ ...branchAct, id: action.id }, fromPose, customBot);
      }

      if (action.type === "loop") {
        if (Array.isArray(action.children) && action.children.length > 0) {
          let curPose = { ...fromPose };
          let combinedPath = [];
          let totalDuration = 0;
          let lastCarrot = null;
          for (const child of action.children) {
            const childSeg = simulateAction(child, curPose, customBot);
            if (childSeg && childSeg.path) {
              for (const pt of childSeg.path) {
                combinedPath.push({ ...pt, t: pt.t + totalDuration });
              }
              curPose = { ...childSeg.endPose };
              totalDuration += (childSeg.duration || 0);
              lastCarrot = childSeg.carrot || lastCarrot;
            }
          }
          return {
            path: combinedPath.length ? combinedPath : [{ ...fromPose, t: 0, vLin: 0, omegaDeg: 0, targetVLin: 0, targetOmega: 0 }],
            endPose: curPose,
            duration: totalDuration,
            carrot: lastCarrot,
          };
        }
        let branchAct = action.loopAction;
        if (!branchAct) {
          const code = action.loopCode;
          if (code && window.CppTranslator && typeof window.CppTranslator.parseStatementToAction === "function") {
            branchAct = window.CppTranslator.parseStatementToAction(code, b.defaultMaxSpeed || 127, b.defaultMinSpeed || 0);
          }
        }
        if (!branchAct) {
          return { endPose: pose, path: points, duration: 0, carrot: null };
        }
        return simulateAction({ ...branchAct, id: action.id }, fromPose, customBot);
      }

      if (action.type === "moveToPose") {
        const lead = action.lead != null ? clamp(action.lead, 0, 1.0) : (b.defaultLead != null ? b.defaultLead : 0.6);
        const drift = (action.driftScaler != null ? action.driftScaler : (b.lateralDrift != null ? b.lateralDrift : 1.0));
        const reversed = action.forwards === false;
        const target = { x: action.x, y: action.y, theta: action.theta };
        // When reversed, chassis rear approaches target along target.theta
        const approachTheta = reversed ? normalizeAngle(target.theta + 180) : target.theta;
        const approachRad = (approachTheta * Math.PI) / 180;
        let close = false;
        let settleSmallTimer = 0;
        let settleLargeTimer = 0;
        let isSettled = false;

        while (t < timeoutS) {
          const dist = Math.hypot(target.x - pose.x, target.y - pose.y);
          if (dist < 7.5 && !close) close = true;

          let carrot;
          if (close) {
            carrot = { x: target.x, y: target.y };
          } else {
            const leadDist = lead * dist;
            carrot = {
              x: target.x - Math.sin(approachRad) * leadDist,
              y: target.y - Math.cos(approachRad) * leadDist,
            };
          }
          if (!carrotPoint) carrotPoint = { ...carrot };

          const carrotAngle = angleToPoint(pose.x, pose.y, carrot.x, carrot.y);
          const desiredHeading = close ? target.theta : (reversed ? normalizeAngle(carrotAngle + 180) : carrotAngle);
          const angError = angleError(pose.theta, desiredHeading);

          // LemLib settling timers
          if (dist < latSmallErr && Math.abs(angError) < angSmallErr) {
            settleSmallTimer += dt;
          } else {
            settleSmallTimer = 0;
          }
          if (dist < latLargeErr && Math.abs(angError) < angLargeErr) {
            settleLargeTimer += dt;
          } else {
            settleLargeTimer = 0;
          }

          if (settleSmallTimer >= latSmallTime || settleLargeTimer >= latLargeTime || (earlyExitRange > 0 && dist < earlyExitRange)) {
            isSettled = true;
            break;
          }

          const alignCos = Math.cos((angError * Math.PI) / 180);
          const rawLatPid = latPid.update(dist, dt);
          let latPower = clamp(rawLatPid / 127, -maxSpeed, maxSpeed);
          if (close) {
            // Near the end the robot holds the target heading, so scale by how far ahead the target is,
            // as LemLib does. Once the robot passes it this goes negative and it backs up instead of
            // driving on until the timeout.
            const toTarget = angleError(pose.theta, reversed ? normalizeAngle(carrotAngle + 180) : carrotAngle);
            latPower *= Math.cos((toTarget * Math.PI) / 180);
          } else {
            // Slow down linearly if heading is misaligned with carrot
            latPower *= Math.max(0.15, alignCos);
          }
          if (Math.abs(latPower) < minSpeed) latPower = Math.sign(latPower) * minSpeed;
          if (reversed) latPower = -latPower;

          const rawAngPid = angPid.update(angError, dt);
          let angPower = clamp((rawAngPid / 127) * Math.max(0.2, drift), -maxSpeed, maxSpeed);

          // Desaturation / overturn prioritization
          const desat = lemlibDesaturate(latPower, angPower, maxSpeed);
          const targetVLin = ((desat.left + desat.right) / 2) * vMax;
          const targetOmega = (((desat.left - desat.right) * vMax) / trackWidth) * (180 / Math.PI);

          const prevVLin = vLin;
          const dV = clamp(((targetVLin - vLin) / tau) * dt, -maxStepV, maxStepV);
          vLin += dV;

          const dW = clamp(((targetOmega - omegaDeg) / tau) * dt, -maxStepW, maxStepW);
          omegaDeg += dW;

          // Smooth physical settling decay to prevent high-frequency numeric PID shaking
          if (dist < 1.0) {
            vLin *= 0.75;
          }
          if (Math.abs(angError) < 1.5) {
            omegaDeg *= 0.75;
          }

          const midTheta = normalizeAngle(pose.theta + (omegaDeg * dt) / 2);
          const rad = (midTheta * Math.PI) / 180;
          pose.x += Math.sin(rad) * vLin * dt;
          pose.y += Math.cos(rad) * vLin * dt;
          pose.theta = normalizeAngle(pose.theta + omegaDeg * dt);

          t += dt;
          const stepPhys = calculateStepPhysics(prevVLin, vLin, omegaDeg, dt, phys, b);
          points.push({ x: pose.x, y: pose.y, theta: pose.theta, t, vLin, omegaDeg, targetVLin, targetOmega, ...stepPhys });
        }

        if (isSettled) {
          if (points.length) {
            const finalPhys = calculateStepPhysics(0, 0, 0, dt, phys, b);
            points[points.length - 1] = { x: pose.x, y: pose.y, theta: pose.theta, t, vLin: 0, omegaDeg: 0, targetVLin: 0, targetOmega: 0, ...finalPhys };
          }
        }
        return { endPose: pose, path: points, duration: Math.max(t, 0.1), carrot: carrotPoint };
      }

      if (action.type === "moveToPoint") {
        const drift = (action.driftScaler != null ? action.driftScaler : (b.lateralDrift != null ? b.lateralDrift : 1.0));
        const reversed = action.forwards === false;
        const target = { x: action.x, y: action.y };
        let close = false;
        let settleSmallTimer = 0;
        let settleLargeTimer = 0;
        let isSettled = false;

        while (t < timeoutS) {
          const dist = Math.hypot(target.x - pose.x, target.y - pose.y);
          if (dist < 7.5 && !close) close = true;

          const targetAngle = angleToPoint(pose.x, pose.y, target.x, target.y);
          const desiredHeading = reversed ? normalizeAngle(targetAngle + 180) : targetAngle;
          const angError = angleError(pose.theta, desiredHeading);

          if (dist < latSmallErr) settleSmallTimer += dt;
          else settleSmallTimer = 0;
          if (dist < latLargeErr) settleLargeTimer += dt;
          else settleLargeTimer = 0;

          if (settleSmallTimer >= latSmallTime || settleLargeTimer >= latLargeTime || dist < 0.65 + earlyExitRange) {
            isSettled = true;
            break;
          }

          const alignCos = Math.cos((angError * Math.PI) / 180);
          const rawLatPid = latPid.update(dist, dt);
          let latPower = clamp(rawLatPid / 127, -maxSpeed, maxSpeed);
          if (close) {
            latPower *= Math.max(0, alignCos);
          } else {
            latPower *= Math.max(0.18, alignCos);
          }
          if (Math.abs(latPower) < minSpeed) latPower = Math.sign(latPower) * minSpeed;
          if (reversed) latPower = -latPower;

          // LemLib turns off angular steering when settling within 7.5 in
          const rawAngPid = angPid.update(angError, dt);
          const angPower = close ? 0 : clamp((rawAngPid / 127) * Math.max(0.2, drift), -maxSpeed, maxSpeed);

          const desat = lemlibDesaturate(latPower, angPower, maxSpeed);
          const targetVLin = ((desat.left + desat.right) / 2) * vMax;
          const targetOmega = (((desat.left - desat.right) * vMax) / trackWidth) * (180 / Math.PI);

          const prevVLin = vLin;
          const dV = clamp(((targetVLin - vLin) / tau) * dt, -maxStepV, maxStepV);
          vLin += dV;

          const dW = clamp(((targetOmega - omegaDeg) / tau) * dt, -maxStepW, maxStepW);
          omegaDeg += dW;

          // Smooth physical settling decay to prevent high-frequency numeric PID shaking
          if (dist < 1.0) {
            vLin *= 0.75;
          }
          if (Math.abs(angError) < 1.5) {
            omegaDeg *= 0.75;
          }

          const midTheta = normalizeAngle(pose.theta + (omegaDeg * dt) / 2);
          const rad = (midTheta * Math.PI) / 180;
          pose.x += Math.sin(rad) * vLin * dt;
          pose.y += Math.cos(rad) * vLin * dt;
          pose.theta = normalizeAngle(pose.theta + omegaDeg * dt);

          t += dt;
          const stepPhys = calculateStepPhysics(prevVLin, vLin, omegaDeg, dt, phys, b);
          points.push({ x: pose.x, y: pose.y, theta: pose.theta, t, vLin, omegaDeg, targetVLin, targetOmega, ...stepPhys });
        }

        if (isSettled) {
          if (points.length) {
            const finalPhys = calculateStepPhysics(0, 0, 0, dt, phys, b);
            points[points.length - 1] = { x: pose.x, y: pose.y, theta: pose.theta, t, vLin: 0, omegaDeg: 0, targetVLin: 0, targetOmega: 0, ...finalPhys };
          }
        }
        return { endPose: pose, path: points, duration: Math.max(t, 0.1), carrot: null };
      }

      if (action.type === "bezierCurve") {
        const p0 = { x: fromPose.x, y: fromPose.y };
        const p3 = { x: action.x, y: action.y };
        const { cp1, cp2, targetHeading } = getBezierControlPoints(action, fromPose);
        const reversed = action.forwards === false;

        // Sample curve densely into an arc-length parameterized lookup table
        const SAMPLES = 200;
        const table = [];
        let prevX = p0.x, prevY = p0.y;
        let totalLength = 0;

        for (let i = 0; i <= SAMPLES; i++) {
          const u = i / SAMPLES;
          const pt = evalCubicBezier(p0, cp1, cp2, p3, u, !reversed);
          if (i > 0) totalLength += Math.hypot(pt.x - prevX, pt.y - prevY);
          table.push({ ...pt, s: totalLength });
          prevX = pt.x;
          prevY = pt.y;
        }

        function sampleAtDistance(distAlong) {
          const d = clamp(distAlong, 0, totalLength);
          let low = 0, high = table.length - 1;
          while (low <= high) {
            const mid = (low + high) >> 1;
            if (table[mid].s < d) low = mid + 1;
            else high = mid - 1;
          }
          const idx = clamp(low, 1, table.length - 1);
          const pA = table[idx - 1];
          const pB = table[idx];
          const span = Math.max(1e-4, pB.s - pA.s);
          const frac = clamp((d - pA.s) / span, 0, 1);
          return {
            x: pA.x + (pB.x - pA.x) * frac,
            y: pA.y + (pB.y - pA.y) * frac,
            thetaDeg: normalizeAngle(pA.thetaDeg + angleError(pA.thetaDeg, pB.thetaDeg) * frac),
            curvature: pA.curvature + (pB.curvature - pA.curvature) * frac,
          };
        }

        const mu = Math.max(0.1, Number(b.wheelTraction) || 0.85);
        const g = 386.09;
        const maxDecel = phys.maxLinearAccelInSec2;
        const maxAccel = phys.maxLinearAccelInSec2;

        let sDist = 0;
        let vLin = 0;
        let omegaDeg = 0;
        let isSettled = false;

        while (t < timeoutS) {
          const remaining = Math.max(0, totalLength - sDist);
          if (remaining <= (0.5 + earlyExitRange) && t > 0.05) {
            isSettled = true;
            break;
          }

          const curSample = sampleAtDistance(sDist);
          const kappa = curSample.curvature;
          const absKappa = Math.abs(kappa);

          // Curvature speed limit based on wheel traction & differential drive geometry
          const vGrip = Math.sqrt((mu * g) / Math.max(absKappa, 0.001));
          const vDiff = vMax / (1 + (absKappa * trackWidth) / 2);
          const vMaxAllowed = Math.min(vMax * maxSpeed, vGrip, vDiff);

          // Smooth deceleration profiling into target
          const vBrake = Math.sqrt(2 * maxDecel * Math.max(0, remaining));
          let vTarget = Math.min(vMaxAllowed, vBrake);
          if (vTarget < minSpeed * vMax && remaining > 1.5) {
            vTarget = minSpeed * vMax;
          }

          const prevVLin = vLin;
          const dV = clamp(vTarget - vLin, -maxDecel * dt, maxAccel * dt);
          vLin += dV;

          // Kinematic angular velocity from curve curvature & linear speed
          const targetOmega = (vLin * kappa * (180 / Math.PI));
          const dW = clamp(((targetOmega - omegaDeg) / tau) * dt, -maxStepW, maxStepW);
          omegaDeg += dW;

          sDist += Math.max(0.1, vLin) * dt;
          t += dt;

          pose.x = curSample.x;
          pose.y = curSample.y;
          pose.theta = curSample.thetaDeg;

          const stepPhys = calculateStepPhysics(prevVLin, vLin, omegaDeg, dt, phys, b);
          points.push({
            x: pose.x,
            y: pose.y,
            theta: pose.theta,
            t,
            vLin: reversed ? -vLin : vLin,
            omegaDeg,
            targetVLin: vTarget,
            targetOmega,
            curvature: kappa,
            ...stepPhys,
          });
        }

        pose.x = p3.x;
        pose.y = p3.y;
        pose.theta = targetHeading;

        if (isSettled && points.length) {
          const finalPhys = calculateStepPhysics(0, 0, 0, dt, phys, b);
          points[points.length - 1] = {
            x: pose.x,
            y: pose.y,
            theta: pose.theta,
            t,
            vLin: 0,
            omegaDeg: 0,
            targetVLin: 0,
            targetOmega: 0,
            ...finalPhys,
          };
        }

        return {
          endPose: pose,
          path: points,
          duration: Math.max(t, 0.1),
          carrot: { x: cp2.x, y: cp2.y },
          bezierCPs: { cp1, cp2 },
        };
      }

      if (action.type === "turnToHeading" || action.type === "turnToPoint") {
        let targetHeading = pose.theta;
        if (action.type === "turnToHeading") {
          targetHeading = action.theta;
        } else {
          targetHeading = angleToPoint(pose.x, pose.y, action.x, action.y);
          if (action.forwards === false) targetHeading = normalizeAngle(targetHeading + 180);
        }

        const maxOmega = getMaxTurnRateDps(b);
        let settleSmallTimer = 0;
        let settleLargeTimer = 0;
        let isSettled = false;

        while (t < timeoutS) {
          const angError = angleError(pose.theta, targetHeading);
          if (Math.abs(angError) < angSmallErr) settleSmallTimer += dt;
          else settleSmallTimer = 0;
          if (Math.abs(angError) < angLargeErr) settleLargeTimer += dt;
          else settleLargeTimer = 0;

          if (settleSmallTimer >= angSmallTime || settleLargeTimer >= angLargeTime || Math.abs(angError) < 1.0 + earlyExitRange) {
            isSettled = true;
            break;
          }

          const rawAngPid = angPid.update(angError, dt);
          let angPower = clamp(rawAngPid / 127, -maxSpeed, maxSpeed);
          if (Math.abs(angPower) < minSpeed) angPower = Math.sign(angPower) * minSpeed;

          const targetOmega = angPower * maxOmega;
          const dW = clamp(((targetOmega - omegaDeg) / tau) * dt, -maxStepW, maxStepW);
          omegaDeg += dW;

          // Smooth physical settling decay to prevent high-frequency numeric PID shaking
          if (Math.abs(angError) < 1.0) {
            omegaDeg *= 0.75;
          }

          pose.theta = normalizeAngle(pose.theta + omegaDeg * dt);
          t += dt;
          const stepPhys = calculateStepPhysics(0, 0, omegaDeg, dt, phys, b);
          points.push({ x: pose.x, y: pose.y, theta: pose.theta, t, vLin: 0, omegaDeg, targetVLin: 0, targetOmega, ...stepPhys });
        }

        if (isSettled) {
          if (points.length) {
            const finalPhys = calculateStepPhysics(0, 0, 0, dt, phys, b);
            points[points.length - 1] = { x: pose.x, y: pose.y, theta: pose.theta, t, vLin: 0, omegaDeg: 0, targetVLin: 0, targetOmega: 0, ...finalPhys };
          }
        }
        return { endPose: pose, path: points, duration: Math.max(t, 0.08), carrot: null };
      }

      if (action.type === "swingToHeading" || action.type === "swingToPoint") {
        const lockLeft = (action.lockedSide || "LEFT") === "LEFT";
        const h = trackWidth / 2;
        const rad0 = (fromPose.theta * Math.PI) / 180;
        const pivotX = lockLeft ? fromPose.x - h * Math.cos(rad0) : fromPose.x + h * Math.cos(rad0);
        const pivotY = lockLeft ? fromPose.y + h * Math.sin(rad0) : fromPose.y - h * Math.sin(rad0);

        function getCenter(th) {
          const rad = (th * Math.PI) / 180;
          const cx = lockLeft ? pivotX + h * Math.cos(rad) : pivotX - h * Math.cos(rad);
          const cy = lockLeft ? pivotY - h * Math.sin(rad) : pivotY + h * Math.sin(rad);
          return { x: cx, y: cy };
        }

        let vDrive = 0;
        let settleSmallTimer = 0;
        let settleLargeTimer = 0;
        let isSettled = false;

        while (t < timeoutS) {
          let targetHeading = pose.theta;
          if (action.type === "swingToHeading") {
            targetHeading = action.theta;
          } else {
            targetHeading = angleToPoint(pose.x, pose.y, action.x, action.y);
            if (action.forwards === false) targetHeading = normalizeAngle(targetHeading + 180);
          }

          const angError = angleError(pose.theta, targetHeading);
          if (Math.abs(angError) < angSmallErr) settleSmallTimer += dt;
          else settleSmallTimer = 0;
          if (Math.abs(angError) < angLargeErr) settleLargeTimer += dt;
          else settleLargeTimer = 0;

          if (settleSmallTimer >= angSmallTime || settleLargeTimer >= angLargeTime || (Math.abs(angError) < 0.6 + earlyExitRange && t > 0.04)) {
            isSettled = true;
            break;
          }

          const rawAngPid = angPid.update(angError, dt);
          let pwr = clamp(rawAngPid / 127, -maxSpeed, maxSpeed);
          if (Math.abs(pwr) < minSpeed) pwr = Math.sign(pwr) * minSpeed;

          const prevVDrive = vDrive;
          const targetVDrive = pwr * vMax;
          const dVDrive = clamp(((targetVDrive - vDrive) / tau) * dt, -maxStepV, maxStepV);
          vDrive += dVDrive;

          // Smooth physical settling decay to prevent high-frequency numeric PID shaking
          if (Math.abs(angError) < 1.0) {
            vDrive *= 0.75;
          }

          // Driven wheel turns around stationary locked wheel:
          const wDeg = (vDrive / trackWidth) * (180 / Math.PI);
          pose.theta = normalizeAngle(pose.theta + wDeg * dt);

          const c = getCenter(pose.theta);
          pose.x = c.x;
          pose.y = c.y;

          t += dt;
          const targetW = (targetVDrive / trackWidth) * (180 / Math.PI);
          const vEff = Math.abs(vDrive) / 2;
          const prevVEff = Math.abs(prevVDrive) / 2;
          const stepPhys = calculateStepPhysics(prevVEff, vEff, wDeg, dt, phys, b);
          points.push({ x: pose.x, y: pose.y, theta: pose.theta, t, vLin: vEff, omegaDeg: wDeg, targetVLin: Math.abs(targetVDrive) / 2, targetOmega: targetW, ...stepPhys });
        }

        if (isSettled) {
          if (points.length) {
            const finalPhys = calculateStepPhysics(0, 0, 0, dt, phys, b);
            points[points.length - 1] = { x: pose.x, y: pose.y, theta: pose.theta, t, vLin: 0, omegaDeg: 0, targetVLin: 0, targetOmega: 0, ...finalPhys };
          }
        }

        return { endPose: pose, path: points, duration: Math.max(t, 0.08), carrot: null };
      }

      return { endPose: pose, path: points, duration: 0.1, carrot: null };
    }

    return { LemLibPID, applySwing, calculateStepPhysics, computeBezierMetrics, computeDynamicTimeout, evalCubicBezier, getBezierControlPoints, getMaxLinearSpeed, getMaxTurnRateDps, getRobotPhysicsProps, lemlibDesaturate, lemlibSlew, simulateAction };
  }

  const api = { create, normalizeAngle, angleToPoint, angleError };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.Simulator = api;
})(typeof window !== "undefined" ? window : globalThis);
