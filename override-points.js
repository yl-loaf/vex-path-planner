// override-points.js - What everything is worth in V5RC Override, from game manual 2.0 (3 September 2026).
// VEX can change these during the season. This is the only place to edit: the planner, Team page,
// score calculator and tournament scorer all read them from here.
(function (global) {
  "use strict";

  // Toggles aren't in the list because they score nothing. They decide which alliance owns the yellow
  // pins in their quadrant, and only owned yellow pins count.
  const POINTS = Object.freeze({ pin: 5, yellowPin: 10, midfield: 8, autonBonus: 12, autonTie: 6 });

  // One alliance's score. Each visible half of a pin counts as one pin, as in the manual.
  // yellow: yellow pins this alliance owns. robots: its robots that end in the Midfield.
  // auton: "won", "tie" or "none".
  function allianceScore({ pins = 0, yellow = 0, robots = 0, auton = "none" }) {
    const bonus = auton === "won" ? POINTS.autonBonus : auton === "tie" ? POINTS.autonTie : 0;
    return pins * POINTS.pin + yellow * POINTS.yellowPin + robots * POINTS.midfield + bonus;
  }

  global.OverrideGame = Object.freeze({ POINTS, allianceScore });
})(typeof window !== "undefined" ? window : globalThis);
