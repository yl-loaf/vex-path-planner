# VEX V5 LemLib Path Planner – Override

Interactive path planner for **VEX V5 Robotics Competition Override (2026-27)** that generates **LemLib** chassis code, featuring a comprehensive V5 development environment.

## Features

- **Visual Path Planning:** Drag start robot and waypoints with full motion set (`moveToPoint`/`Pose`, `turnToHeading`, `swing`, `Custom Code`).
- **Flowchart Editor:** Manage sequential actions with reorder, delete, and inline edit capabilities.
- **2D Kinematic Simulator:** Realistic LemLib behavior simulation (acceleration, deceleration, slip, match timing).
- **VRC Override Engine (Beta):** Simulate game pieces (pins, goals) and perimeter wall toggles.
- **IDE:** Edit every file in a PROS project, with autocomplete from your config files and a syntax check. Compile on your computer with `pros make`.
- **V5 Brain:** Read ports and battery over USB, and upload a compiled `.bin` to program slots 1-8.
- **Field Control Timer:** Run practice matches with sounds, an audience display, and up to four V5 controllers enabled and disabled in time with the clock. See [docs/field-control.md](docs/field-control.md).
- **GitHub Integration:** Direct API support to commit and push generated autonomous routines directly to your GitHub repositories.
- **Productivity Tools:** Auto-save, `.vpath` import/export, and interactive onboarding tutorial for new users.

## Coordinate system

- Origin (0, 0) = field center
- +X = right, +Y = up
- Heading 0° = +Y, increases **clockwise**
- Units: inches

## License

MIT
