// Where the engine keeps a secret: the system's keychain when it has one that works, else a file only this user
// can read. One item per engine home, so a test or second home never sees another's.
//
// OMG_KEYCHAIN chooses: unset for the system's (macOS Keychain through `security`, Linux Secret Service through
// `secret-tool`, on Windows a file sealed for the Windows user with DPAPI), `file` for the plain file only, `dpapi` for the sealed file, `secret-tool` for Secret Service anywhere, or the path of a macOS
// keychain file. Tests and experiments use `file` or a keychain they made; never the person's login keychain.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { EngineError } from "./errors.ts";
import { writeAtomicSync } from "./stored.ts";

const SERVICE = "OpenStage";
/** compat: since 0.0.0-beta.7, remove from 0.1.0 and 2027-06-30. The service secrets were kept under before the rename to OpenStage; each moves over the first time it is read. */
const SERVICE_BEFORE = "Tibum";
const TIMEOUT_MS = 15_000;
/** `secret-tool` stderr when there is no D-Bus session bus or Secret Service daemon (fall back to the private file). */
const NO_SECRET_SERVICE = /\bd-?bus\b|(?:session|message) bus|autolaunch|not provided by any \.service files|org\.freedesktop\.DBus\.Error\.(?:ServiceUnknown|NoServer|Spawn)/i;

/** The store isn't available here (no keychain, no `secret-tool`, no session bus): use the next one. */
class Unusable extends Error {}

/** An existing store couldn't be read right now (locked keychain, unreadable file): never treat as empty on write. */
class Locked extends Error {}

interface Store {
  /** Where it is kept, for people. */
  readonly label: string;
  /** undefined when there is nothing; throws Unusable when absent here or Locked when temporarily unreadable. */
  read(): string | undefined;
  /** Throws Unusable when the value didn't stick. */
  write(value: string): void;
  delete(): void;
}

class FileStore implements Store {
  readonly label = "a file only you can read";
  readonly file: string;

  constructor(file: string) {
    this.file = file;
  }

  read() {
    try {
      return readFileSync(this.file, "utf8");
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
      throw new Locked(cause instanceof Error ? cause.message : String(cause));
    }
  }

  write(value: string) {
    writeAtomicSync(this.file, value, 0o600);
  }

  delete() {
    rmSync(this.file, { force: true });
  }
}

/** What the keychain shows for an item: the sign-in, or the second secret named after `#`. */
const itemLabel = (account: string) => `${SERVICE} ${account.includes("#") ? account.slice(account.lastIndexOf("#") + 1) : "sign-in"}`;

const run = (command: string, args: string[], input?: string) => {
  const result = spawnSync(command, args, { input, encoding: "utf8", timeout: TIMEOUT_MS, windowsHide: true });
  if (result.error) {
    if ((result.error as NodeJS.ErrnoException).code === "ETIMEDOUT") throw new Locked(`${command}: ${result.error.message}`);
    throw new Unusable(`${command}: ${result.error.message}`);
  }
  return result;
};

/** macOS Keychain. The value goes in through stdin (`security -i`), never on a command line others can see. */
class KeychainStore implements Store {
  readonly label = "macOS Keychain";
  readonly #account: string;
  readonly #keychain: string[];
  readonly #service: string;

  constructor(account: string, keychain?: string, service = SERVICE) {
    this.#account = account;
    this.#keychain = keychain ? [keychain] : [];
    this.#service = service;
  }

  /** `security` given a keychain file that isn't there writes to the login keychain instead, without a word. */
  #check() {
    if (this.#keychain[0] && !existsSync(this.#keychain[0])) throw new Unusable(`No keychain at ${this.#keychain[0]}.`);
  }

  read() {
    this.#check();
    const result = run("security", ["find-generic-password", "-s", this.#service, "-a", this.#account, "-w", ...this.#keychain]);
    // 44: no such item; 50: no such keychain (e.g. headless session without a login keychain).
    if (result.status === 44) return undefined;
    if (result.status === 50) throw new Unusable(result.stderr.trim() || "No keychain available.");
    if (result.status !== 0) throw new Locked(result.stderr.trim() || `security exited ${result.status ?? result.signal}`);
    return Buffer.from(result.stdout.trim(), "base64").toString("utf8");
  }

  write(value: string) {
    this.#check();
    const quote = (text: string) => `"${text.replace(/["\\]/g, "\\$&")}"`;
    const encoded = Buffer.from(value, "utf8").toString("base64");
    const keychain = this.#keychain.map(quote).join(" ");
    run("security", ["-i"], `add-generic-password -U -s ${quote(this.#service)} -a ${quote(this.#account)} -l ${quote(itemLabel(this.#account))} -w ${encoded} ${keychain}\n`);
    // `security -i` exits 0 whatever happened: read it back.
    if (this.read() !== value) throw new Unusable("The keychain didn't keep the value.");
  }

  delete() {
    this.#check();
    run("security", ["delete-generic-password", "-s", this.#service, "-a", this.#account, ...this.#keychain]);
  }
}

/** Linux Secret Service (GNOME Keyring, KWallet) through libsecret's `secret-tool`; the value goes through stdin. */
class SecretToolStore implements Store {
  readonly label = "the system keyring";
  readonly #attributes: string[];

  constructor(account: string, service = SERVICE) {
    this.#attributes = ["service", service, "account", account];
  }

  read() {
    const result = run("secret-tool", ["lookup", ...this.#attributes]);
    if (result.status === 0) return result.stdout;
    const message = result.stderr.trim();
    if (message) {
      if (NO_SECRET_SERVICE.test(message)) throw new Unusable(message);
      throw new Locked(message);
    }
    // Nothing found exits 1 quietly; any other non-zero exit or signal means the lookup didn't complete.
    if (result.status === 1) return undefined;
    throw new Locked(`secret-tool exited ${result.status ?? result.signal}`);
  }

  write(value: string) {
    const result = run("secret-tool", ["store", `--label=${itemLabel(this.#attributes[3]!)}`, ...this.#attributes], value);
    if (result.status !== 0) throw new Unusable(result.stderr.trim() || `secret-tool exited ${result.status}`);
  }

  delete() {
    run("secret-tool", ["clear", ...this.#attributes]);
  }
}

/** The DPAPI calls, through Windows PowerShell (every Windows 10 and 11 has it); bytes in and out as base64 on stdin and stdout. */
const DPAPI = (call: "Protect" | "Unprotect") =>
  "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; " +
  "$bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); " +
  `[Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${call}($bytes,$null,'CurrentUser')))`;

/**
 * Windows: the value sealed with DPAPI for this Windows user, in a file beside the plain one. Other users of the
 * computer, and anyone who copies the file elsewhere, can't open it. The value goes through stdin, never a command line.
 */
class DpapiStore implements Store {
  readonly label = "a file sealed for your Windows user";
  readonly #file: FileStore;

  constructor(file: string) {
    this.#file = new FileStore(file);
  }

  #call(call: "Protect" | "Unprotect", base64: string): string {
    const result = run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", DPAPI(call)], base64);
    if (result.status !== 0) throw new Locked(result.stderr.trim() || `powershell exited ${result.status ?? result.signal}`);
    return result.stdout.trim();
  }

  read() {
    const sealed = this.#file.read();
    if (sealed === undefined) return undefined;
    return Buffer.from(this.#call("Unprotect", sealed.trim()), "base64").toString("utf8");
  }

  write(value: string) {
    const sealed = this.#call("Protect", Buffer.from(value, "utf8").toString("base64"));
    if (!sealed) throw new Unusable("DPAPI returned nothing.");
    this.#file.write(sealed);
  }

  delete() {
    this.#file.delete();
  }
}

/** A secret kept under OpenStage's service, moved from the one before the rename the first time it is read there. */
class RenamedStore implements Store {
  readonly label: string;
  readonly #now: Store;
  readonly #before: Store;

  constructor(now: Store, before: Store) {
    this.label = now.label;
    this.#now = now;
    this.#before = before;
  }

  read() {
    const value = this.#now.read();
    if (value !== undefined) return value;
    let kept: string | undefined;
    try {
      kept = this.#before.read();
    } catch {
      return undefined;
    }
    if (kept === undefined) return undefined;
    this.#now.write(kept);
    this.#before.delete();
    return kept;
  }

  write(value: string) {
    this.#now.write(value);
  }

  delete() {
    this.#now.delete();
    try {
      this.#before.delete();
    } catch {
      // Nothing kept there.
    }
  }
}

function systemStore(account: string, sealedFile: string): Store | undefined {
  const chosen = process.env.OMG_KEYCHAIN;
  const keychain = (place?: string) => new RenamedStore(new KeychainStore(account, place), new KeychainStore(account, place, SERVICE_BEFORE));
  const secretTool = () => new RenamedStore(new SecretToolStore(account), new SecretToolStore(account, SERVICE_BEFORE));
  if (chosen === "file") return undefined;
  if (chosen === "secret-tool") return secretTool();
  if (chosen === "dpapi") return new DpapiStore(sealedFile);
  if (chosen) return keychain(chosen);
  if (process.platform === "darwin") return keychain();
  if (process.platform === "linux") return secretTool();
  if (process.platform === "win32") return new DpapiStore(sealedFile);
  return undefined;
}

/**
 * A secret of an engine home: in the system's keychain if it works, else in `<home>/<file>`. Never in both: a
 * value that made it into the keychain is removed from the file.
 */
export class Secret {
  readonly #system: Store | undefined;
  readonly #file: FileStore;
  #where: string;
  /** Cached result of system keychain reads so hot paths don't spawn `security` / `secret-tool` on every call. */
  #cached: { value: string | undefined } | undefined;

  /** `item` names a second secret of the same home (the plugins' keys), kept apart from the sign-in. */
  constructor(home: string, file: string, item?: string) {
    this.#system = systemStore(`${path.resolve(home)}${item ? `#${item}` : ""}`, path.join(home, `${file}.sealed`));
    this.#file = new FileStore(path.join(home, file));
    this.#where = this.#system?.label ?? this.#file.label;
  }

  /** Where the value is (or would go). */
  get keptIn(): string {
    return this.#where;
  }

  read(options: { strict?: boolean } = {}): string | undefined {
    // A fallback file exists only when a keychain write couldn't complete (e.g., locked keychain) or before keychain
    // storage: reading it first prevents an older stale keychain entry from overwriting a newer rotated token.
    try {
      const fromFile = this.#file.read();
      if (fromFile !== undefined) {
        this.#where = this.#file.label;
        return fromFile;
      }
    } catch (cause) {
      if (options.strict && cause instanceof Locked) {
        throw new EngineError("unavailable", `Couldn't read existing secrets from ${this.#file.label}, so nothing was overwritten (${cause.message}).`);
      }
      return undefined;
    }
    if (this.#system) {
      if (!options.strict && this.#cached !== undefined) return this.#cached.value;
      try {
        const value = this.#system.read();
        if (value !== undefined) {
          this.#where = this.#system.label;
          this.#cached = { value };
          return value;
        }
        this.#cached = { value: undefined };
        return undefined;
      } catch (cause) {
        // Keychain may be locked or unavailable: don't cache a transient failure.
        this.#cached = undefined;
        if (options.strict && cause instanceof Locked) {
          throw new EngineError("unavailable", `Couldn't read existing secrets from ${this.#system.label}, so nothing was overwritten (${cause.message}).`);
        }
        return undefined;
      }
    }
    return undefined;
  }

  write(value: string): void {
    this.#cached = undefined;
    if (this.#system) {
      try {
        this.#system.write(value);
        this.#file.delete();
        this.#where = this.#system.label;
        this.#cached = { value };
        return;
      } catch {
        // Fall back to the file; best-effort remove any stale system entry.
        try {
          this.#system.delete();
        } catch {
          // Keychain is unavailable.
        }
      }
    }
    this.#file.write(value);
    this.#where = this.#file.label;
  }

  delete(): void {
    this.#cached = undefined;
    try {
      this.#system?.delete();
    } catch {
      // Nothing there to remove.
    }
    this.#file.delete();
    if (this.#system) this.#cached = { value: undefined };
  }
}
