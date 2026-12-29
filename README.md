# VEX V5 path planner for LemLib, EZ-Template, RW-Template and JAR-Template

**[Open the planner](https://yl-loaf.github.io/vex-path-planner/)** · [Docs and C++ examples](https://yl-loaf.github.io/vex-path-planner/documentation.html) · [Calculators](https://yl-loaf.github.io/vex-path-planner/tools.html) · [Match timer](https://yl-loaf.github.io/vex-path-planner/tm.html) · [Send feedback](https://yl-loaf.github.io/vex-path-planner/feedback.html)

A free path planner and simulator for VEX V5 Robotics Competition teams. Draw an autonomous routine on the Override (2026–27) field, simulate it with your robot's size, speed and PID settings, and copy the C++. It runs in the browser and needs no account.

![The planner with a routine drawn on the Override field](share.png)

## What it does

- **[Path planner](https://yl-loaf.github.io/vex-path-planner/):** drag waypoints on the field or build the routine from blocks, including loops, if/else and your own C++. The simulator shows timing, acceleration and collisions.
- **[C++ IDE](https://yl-loaf.github.io/vex-path-planner/ide.html):** edit every file in a PROS or VEXcode project, with autocomplete from your config files and a syntax check. Compile on your computer with `pros make`.
- **[C++ translator](https://yl-loaf.github.io/vex-path-planner/translator.html):** turn an existing routine into planner blocks.
- **[Calculators](https://yl-loaf.github.io/vex-path-planner/tools.html):** drivetrain speed, PID response, pure pursuit lookahead, pneumatics, battery sag and more.
- **[Match timer and field control](https://yl-loaf.github.io/vex-path-planner/tm.html):** run practice matches with sounds, an audience display, and up to four V5 controllers enabled and disabled in time with the clock. It isn't official VEX field control. See [docs/field-control.md](docs/field-control.md).
- **[Teams](https://yl-loaf.github.io/vex-path-planner/team.html):** edit the same routines with teammates. This needs a Google sign-in.
- **V5 Brain:** read ports and battery over USB, and upload a compiled `.bin` to program slots 1–8.
- **GitHub:** commit and push the generated code to your own repository.

## Coordinates

- (0, 0) is the centre of the field, in inches
- +X is right and +Y is up
- Heading 0° points along +Y and increases **clockwise**

## Run it yourself

The site is plain HTML, CSS and JavaScript, so any static host works. `npm install` and `npm start` run it with `server.js`, which adds a shared tournament that several computers can use. `npm test` runs the tests.

## License

MIT
