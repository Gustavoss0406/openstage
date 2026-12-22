// `node scripts/release-desktop.ts <openstage-desktop> <home>`: starts an installed desktop app as a double-click
// would, with nothing on the PATH it needs, and fails unless its window loads the engine's sign-in page. The engine's
// data goes to <home>, and the engine is stopped after. The release check (.github/workflows/release-check.yml) runs it
// on the published installer and disk images.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";

const [desktop, home] = process.argv.slice(2);
if (!desktop || !home) {
  console.error("Usage: release-desktop.ts <openstage-desktop> <home>");
  process.exit(2);
}
mkdirSync(home, { recursive: true });
// The omg it ships with: beside it in OpenStage.app, in bin\ beside it on Windows.
const omg = process.platform === "win32" ? path.join(path.dirname(desktop), "bin", "omg.exe") : path.join(path.dirname(desktop), "omg");
if (!existsSync(omg)) throw new Error(`No omg beside the desktop app: ${omg}`);
const env: NodeJS.ProcessEnv = { ...process.env, OMG_HOME: home, OMG_DESKTOP_SMOKE: "1", PATH: process.platform === "win32" ? `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}` : "/usr/bin:/bin:/usr/sbin:/sbin" };
delete env.OMG_BIN;
try {
  const shell = spawnSync(desktop, [], { env, encoding: "utf8", timeout: 120_000 });
  const page = shell.stdout.split(/\r?\n/).find((line) => line.startsWith("loaded "));
  if (!page || !/^loaded http:\/\/127\.0\.0\.1:\d+\/login/.test(page)) throw new Error(`The desktop app didn't open the engine's page:\n${shell.stdout}${shell.stderr}${shell.error ?? ""}`);
  console.log(`desktop app: ${page.replace(/#.*/, "")}`);
} finally {
  spawnSync(omg, ["stop", "--no-start"], { env });
}
