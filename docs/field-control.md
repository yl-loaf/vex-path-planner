# Field Control: how it works

For practice and scrimmages. Not official VEX field control. Keep a person ready to stop each robot.

The user guide and the real-robot checklist are in the site's Docs page, under "Field control timer".

## Files

| File | What it does |
|---|---|
| `tm-match.js` | The match clock, its phases and the saved match formats. No page or USB code. |
| `v5-brain-serial.js` | Every V5 serial packet. `window.V5FieldLink` holds the controller link and the simulated controller. |
| `tm-controllers.js` | Up to four controllers: positions, unplugging, rejoining, the debug log. |
| `tm-sounds.js` | Sound cues, scheduling and imported files. |
| `tm-display.js` | The match screen used on the console, the audience window and the preview. |
| `tm-control.js` | Joins the parts above. Decides which tab is in control, and handles stops, refreshes and shortcuts. |
| `tm-field.js` | Everything you click on the Field Control and Timer Settings views. |

## Modes

| Phase | Mode sent |
|---|---|
| IDLE, COUNTDOWN, AUTON_ENDED, PAUSED, ENDED, ABORTED | Disabled |
| AUTON | Autonomous |
| DRIVER | Driver |

## Protocol

The packets were read from the source of [vex-cdc](https://crates.io/crates/vex-cdc) 0.1.1 and [vex-v5-serial](https://crates.io/crates/vex-v5-serial) 0.5.2, not guessed.

Competition control, 15 bytes in all:

| Bytes | Value |
|---|---|
| Header | `C9 36 B8 47` |
| Command, extended command | `58`, `C1` |
| Length of the payload | `05` |
| `match_mode` | Driver `08`, Autonomous `0A`, Disabled `0B` |
| `match_time` | Seconds, unsigned 32-bit, little-endian |
| Checksum | CRC-16/XMODEM of everything before it, big-endian |

A reply starts with `AA 55`. A mode counts as **Confirmed** only when a reply to that packet arrives with a valid checksum and the acknowledge code `76`. Until then it is **Sent**. With no valid answer after the retries it is **Failed**.

USB IDs: VEX is vendor `2888`. A V5 controller is product `0503`, a V5 Brain is `0501` and an EXP Brain is `0600`. The page also asks the device what it is before it sends a mode.

### Does the mode have to be sent again and again?

No. In the reference code, `cargo-v5` sends the mode once for each change and waits for the answer. Neither it nor `vex-v5-serial` repeats it. This page does the same, and sends again only when there was no answer.

### Not confirmed

- What a robot does when the USB cable is pulled out while the robot is enabled. No source says, so the page always warns that the robot may still be moving.
- There is no identify command in the reference. **Identify** sends Disabled with a different time for each position (11, 22, 33 or 44 seconds). Whether the controller shows that time needs checking on hardware.
- Battery levels use command `C2`, which is in the npm package `@v5x/serial` and not in the Rust crates. They are only displayed, and are left out if the answer can't be read.

## Tests

```
npm run lint
npm test
```

`tests/reference/` is a small Rust program that uses the real `vex-cdc` crate to write `packets.json`. The unit tests compare this site's packets with that file byte for byte. To make the file again, run `cargo run > packets.json` in that folder.
