// Checks the syntax of every script. "node --check" only looks at the first file it is given.
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";

let bad = 0;
for (const f of readdirSync(".").filter((n) => n.endsWith(".js"))) {
  if (spawnSync(process.execPath, ["--check", f], { stdio: "inherit" }).status) bad++;
}
if (bad) process.exitCode = 1;
else console.log("All scripts parse.");
