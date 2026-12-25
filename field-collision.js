// field-collision.js - Field obstacles and robot collision checks, shared by the planner and its tests.
// Coordinates: inches, (0, 0) at field centre, heading 0° = +Y, increasing clockwise.
// create({ getBot, getConfig }) returns the checks bound to the planner's live robot and settings.
(function (global) {
  "use strict";

  const HALF = 70.5;

  // Start poses on each alliance wall, facing into the field. Red's wall is the west side (its loaders
  // and goals are there), blue's is the east. Left and right are as the drivers see them from their
  // station. y = ±40 keeps an 18" robot, with a 1" safety buffer, clear of the loaders and goals.
  const START_PRESETS = Object.freeze({
    redL: Object.freeze({ x: -60, y: 40, theta: 90 }),
    redR: Object.freeze({ x: -60, y: -40, theta: 90 }),
    blueL: Object.freeze({ x: 60, y: -40, theta: 270 }),
    blueR: Object.freeze({ x: 60, y: 40, theta: 270 }),
  });

  function create({ getBot, getConfig }) {
    // ==========================================================================
    // FIELD COLLISION DETECTION ENGINE (VEX High Stakes: Walls, Loaders & Mogos)
    // ==========================================================================

    const FIELD_OBSTACLES = {
      // 1. Perimeter Walls: 144" x 144" field, inner boundaries ±70.5"
      walls: [
        { id: "wall_west", name: "West Wall (Left)", type: "wall", axis: "x", value: -70.5, sign: -1, label: "Left Perimeter Wall (-70.5\")" },
        { id: "wall_east", name: "East Wall (Right)", type: "wall", axis: "x", value: 70.5, sign: 1, label: "Right Perimeter Wall (+70.5\")" },
        { id: "wall_south", name: "South Wall (Bottom)", type: "wall", axis: "y", value: -70.5, sign: -1, label: "Bottom Perimeter Wall (-70.5\")" },
        { id: "wall_north", name: "North Wall (Top)", type: "wall", axis: "y", value: 70.5, sign: 1, label: "Top Perimeter Wall (+70.5\")" },
      ],
      // 2. Wall Match Loaders: 4 official loaders mounted on perimeter walls (calibrated to VEX High Stakes field specs & field.jpg)
      loaders: [
        {
          id: "loader_red_tl",
          name: "Red Loader (Top-Left)",
          color: "red",
          wall: "west",
          minX: -70.5, maxX: -60.0,
          minY: 51.5, maxY: 65.5,
          center: { x: -65.25, y: 58.5 },
          width: 10.5, height: 14.0,
          label: "Red Match Loader (Top-Left, Y=58.5\")"
        },
        {
          id: "loader_red_bl",
          name: "Red Loader (Bottom-Left)",
          color: "red",
          wall: "west",
          minX: -70.5, maxX: -60.0,
          minY: -65.5, maxY: -51.5,
          center: { x: -65.25, y: -58.5 },
          width: 10.5, height: 14.0,
          label: "Red Match Loader (Bottom-Left, Y=-58.5\")"
        },
        {
          id: "loader_blue_tr",
          name: "Blue Loader (Top-Right)",
          color: "blue",
          wall: "east",
          minX: 60.0, maxX: 70.5,
          minY: 51.5, maxY: 65.5,
          center: { x: 65.25, y: 58.5 },
          width: 10.5, height: 14.0,
          label: "Blue Match Loader (Top-Right, Y=58.5\")"
        },
        {
          id: "loader_blue_br",
          name: "Blue Loader (Bottom-Right)",
          color: "blue",
          wall: "east",
          minX: 60.0, maxX: 70.5,
          minY: -65.5, maxY: -51.5,
          center: { x: 65.25, y: -58.5 },
          width: 10.5, height: 14.0,
          label: "Blue Match Loader (Bottom-Right, Y=-58.5\")"
        }
      ],
      // 3. Mobile Goals: 9 starting field positions (including Middle Goal)
      // Radius = 3.1 inches (hexagonal base diameter ~6.2 inches) precisely matching field graphic
      goals: [
        { id: "goal_center", name: "Middle Goal", color: "yellow", x: 0.0, y: 0.0, radius: 3.1, label: "Middle Goal (0\", 0\")" },
        { id: "goal_red_1", name: "Red Mobile Goal 1", color: "red", x: -48.0, y: -24.0, radius: 3.1, label: "Red Mogo (-48\", -24\")" },
        { id: "goal_red_2", name: "Red Mobile Goal 2", color: "red", x: -24.0, y: -48.0, radius: 3.1, label: "Red Mogo (-24\", -48\")" },
        { id: "goal_blue_1", name: "Blue Mobile Goal 1", color: "blue", x: 48.0, y: 24.0, radius: 3.1, label: "Blue Mogo (48\", 24\")" },
        { id: "goal_blue_2", name: "Blue Mobile Goal 2", color: "blue", x: 24.0, y: 48.0, radius: 3.1, label: "Blue Mogo (24\", 48\")" },
        { id: "goal_neutral_tl", name: "Neutral Mobile Goal (Top-Left)", color: "yellow", x: -24.0, y: 48.0, radius: 3.1, label: "Neutral Mogo (-24\", 48\")" },
        { id: "goal_neutral_ml", name: "Neutral Mobile Goal (Mid-Left)", color: "yellow", x: -48.0, y: 24.0, radius: 3.1, label: "Neutral Mogo (-48\", 24\")" },
        { id: "goal_neutral_mr", name: "Neutral Mobile Goal (Mid-Right)", color: "yellow", x: 48.0, y: -24.0, radius: 3.1, label: "Neutral Mogo (48\", -24\")" },
        { id: "goal_neutral_br", name: "Neutral Mobile Goal (Bottom-Right)", color: "yellow", x: 24.0, y: -48.0, radius: 3.1, label: "Neutral Mogo (24\", -48\")" }
      ],
      // 4. Center Ladder Structure
      ladder: []
    };

    /**
     * Computes the 4 corners of the robot's oriented bounding box in field inches.
     * Heading 0° = +Y, increases clockwise.
     */
    function getRobotCorners(x, y, thetaDeg, extraBuffer = 0) {
      const hl = (getBot().robotL || 14.0) / 2 + extraBuffer;
      const hw = (getBot().robotW || 14.0) / 2 + extraBuffer;
      const rad = (thetaDeg * Math.PI) / 180;
      const fx = Math.sin(rad), fy = Math.cos(rad);
      const rx = Math.cos(rad), ry = -Math.sin(rad);
      return [
        { x: x + hl * fx + hw * rx, y: y + hl * fy + hw * ry }, // Front-Right
        { x: x + hl * fx - hw * rx, y: y + hl * fy - hw * ry }, // Front-Left
        { x: x - hl * fx - hw * rx, y: y - hl * fy - hw * ry }, // Rear-Left
        { x: x - hl * fx + hw * rx, y: y - hl * fy + hw * ry }, // Rear-Right
      ];
    }

    /**
     * Check collision against field perimeter walls (±70.5")
     */
    function checkWallCollision(x, y, thetaDeg, buffer = 0) {
      if (!getConfig().checkWalls) return null;
      const corners = getRobotCorners(x, y, thetaDeg, buffer);
      const half = HALF; // 70.5
      for (const c of corners) {
        if (c.x < -half) {
          return {
            type: "wall",
            id: "wall_west",
            name: "West Perimeter Wall",
            penetration: Math.abs(c.x - (-half)),
            point: { x: c.x, y: c.y }
          };
        }
        if (c.x > half) {
          return {
            type: "wall",
            id: "wall_east",
            name: "East Perimeter Wall",
            penetration: Math.abs(c.x - half),
            point: { x: c.x, y: c.y }
          };
        }
        if (c.y < -half) {
          return {
            type: "wall",
            id: "wall_south",
            name: "South Perimeter Wall",
            penetration: Math.abs(c.y - (-half)),
            point: { x: c.x, y: c.y }
          };
        }
        if (c.y > half) {
          return {
            type: "wall",
            id: "wall_north",
            name: "North Perimeter Wall",
            penetration: Math.abs(c.y - half),
            point: { x: c.x, y: c.y }
          };
        }
      }
      return null;
    }

    /**
     * Separating Axis Theorem (SAT) collision test between robot OBB and an AABB box (e.g. wall match loader).
     */
    function checkAABBvsOBB(aabb, x, y, thetaDeg, buffer = 0) {
      const corners = getRobotCorners(x, y, thetaDeg, buffer);
      const boxMinX = aabb.minX;
      const boxMaxX = aabb.maxX;
      const boxMinY = aabb.minY;
      const boxMaxY = aabb.maxY;

      const boxCorners = [
        { x: boxMinX, y: boxMinY },
        { x: boxMaxX, y: boxMinY },
        { x: boxMaxX, y: boxMaxY },
        { x: boxMinX, y: boxMaxY }
      ];

      const rad = (thetaDeg * Math.PI) / 180;
      const axes = [
        { x: 1, y: 0 },
        { x: 0, y: 1 },
        { x: Math.sin(rad), y: Math.cos(rad) },
        { x: Math.cos(rad), y: -Math.sin(rad) }
      ];

      let minOverlap = Infinity;

      for (const axis of axes) {
        let minA = Infinity, maxA = -Infinity;
        for (const p of corners) {
          const proj = p.x * axis.x + p.y * axis.y;
          if (proj < minA) minA = proj;
          if (proj > maxA) maxA = proj;
        }

        let minB = Infinity, maxB = -Infinity;
        for (const p of boxCorners) {
          const proj = p.x * axis.x + p.y * axis.y;
          if (proj < minB) minB = proj;
          if (proj > maxB) maxB = proj;
        }

        if (maxA < minB || maxB < minA) {
          return null; // Separating axis exists: no collision
        }

        const overlap = Math.min(maxA - minB, maxB - minA);
        if (overlap < minOverlap) minOverlap = overlap;
      }

      return { hit: true, penetration: minOverlap };
    }

    /**
     * Collision check between a circle obstacle (e.g. Mobile Goal) and Robot OBB.
     */
    function checkCircleVsOBB(circleX, circleY, radius, robotX, robotY, thetaDeg, buffer = 0) {
      const dx = circleX - robotX;
      const dy = circleY - robotY;
      const rad = (thetaDeg * Math.PI) / 180;
      const fx = Math.sin(rad), fy = Math.cos(rad);
      const rx = Math.cos(rad), ry = -Math.sin(rad);

      // Transform circle center to robot local coordinate frame
      const localX = dx * rx + dy * ry;
      const localY = dx * fx + dy * fy;

      const hl = (getBot().robotL || 14.0) / 2 + buffer;
      const hw = (getBot().robotW || 14.0) / 2 + buffer;

      // Find closest point on box [-hw, hw] x [-hl, hl]
      const clampX = Math.max(-hw, Math.min(hw, localX));
      const clampY = Math.max(-hl, Math.min(hl, localY));

      const distX = localX - clampX;
      const distY = localY - clampY;
      const distSq = distX * distX + distY * distY;

      if (distSq <= radius * radius) {
        const dist = Math.sqrt(distSq);
        const penetration = radius - dist;
        return { hit: true, penetration: Math.max(0.1, penetration) };
      }
      return null;
    }

    /**
     * Main collision evaluation for robot at arbitrary pose (x, y, theta).
     */
    function checkRobotCollisionAtPose(x, y, thetaDeg, buffer = 0) {
      if (!getConfig().enabled) return { hit: false, obstacles: [] };
      const hits = [];

      // 1. Perimeter Walls
      if (getConfig().checkWalls) {
        const wallHit = checkWallCollision(x, y, thetaDeg, buffer);
        if (wallHit) hits.push(wallHit);
      }

      // 2. Wall Match Loaders
      if (getConfig().checkLoaders) {
        for (const loader of FIELD_OBSTACLES.loaders) {
          if (getConfig().disabledObstacleIds[loader.id]) continue;
          const res = checkAABBvsOBB(loader, x, y, thetaDeg, buffer);
          if (res) {
            hits.push({
              type: "loader",
              id: loader.id,
              name: loader.name,
              color: loader.color,
              penetration: res.penetration,
              obstacle: loader
            });
          }
        }
      }

      // 3. Mobile Goals
      if (getConfig().checkGoals) {
        for (const goal of FIELD_OBSTACLES.goals) {
          if (getConfig().disabledObstacleIds[goal.id]) continue;
          if (getConfig().clampedObstacleIds[goal.id]) continue; // Ignore if clamped/carried
          const res = checkCircleVsOBB(goal.x, goal.y, goal.radius, x, y, thetaDeg, buffer);
          if (res) {
            hits.push({
              type: "goal",
              id: goal.id,
              name: goal.name,
              color: goal.color,
              penetration: res.penetration,
              obstacle: goal
            });
          }
        }
      }

      // 4. Center Ladder
      if (getConfig().checkLadder) {
        for (const lad of FIELD_OBSTACLES.ladder) {
          if (getConfig().disabledObstacleIds[lad.id]) continue;
          const res = checkCircleVsOBB(lad.x, lad.y, lad.radius, x, y, thetaDeg, buffer);
          if (res) {
            hits.push({
              type: "ladder",
              id: lad.id,
              name: lad.name,
              penetration: res.penetration,
              obstacle: lad
            });
          }
        }
      }

      return { hit: hits.length > 0, obstacles: hits };
    }

    return { FIELD_OBSTACLES, getRobotCorners, checkWallCollision, checkAABBvsOBB, checkCircleVsOBB, checkRobotCollisionAtPose };
  }

  const api = { create, HALF, START_PRESETS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.FieldCollision = api;
})(typeof window !== "undefined" ? window : globalThis);
