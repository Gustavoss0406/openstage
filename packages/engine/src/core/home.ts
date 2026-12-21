// Where OpenStage keeps its state when OMG_HOME doesn't say: ~/.openstage. The Rust CLI (crates/omg/src/engine.rs) and
// the desktop shell (apps/desktop/src/window_state.rs) resolve it the same way.
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * `~/.openstage`.
 * compat: since 0.0.0-beta.7, remove from 0.1.0 and 2027-06-30. A computer that ran OpenStage while it was named Tibum keeps using `~/.tibum`
 * until it is moved (`omg stop`, then rename the folder).
 */
export function defaultHome(): string {
  const own = path.join(os.homedir(), ".openstage");
  const before = path.join(os.homedir(), ".tibum");
  return !existsSync(own) && existsSync(before) ? before : own;
}
