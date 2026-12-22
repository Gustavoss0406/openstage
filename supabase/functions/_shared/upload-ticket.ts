// A short-lived permission to put one version's files in R2 (docs/decisions.md, "Published games go straight to R2"):
// the cloud function signs it for the publisher once the version is made, and the sites Worker checks it before it
// writes under sites/<game>/<version>/ or sources/<game>/<version>.zip. Both sides hold the same secret
// (UPLOAD_SECRET). Web Crypto only, so Deno and Workers run the same file.

export interface UploadTicket {
  game: string;
  version: string;
  /** Unix seconds after which it no longer works. */
  expires: number;
}

const encoder = new TextEncoder();

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromBase64url = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));

const key = (secret: string) => crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

export async function signTicket(ticket: UploadTicket, secret: string): Promise<string> {
  const body = base64url(encoder.encode(JSON.stringify({ g: ticket.game, v: ticket.version, e: ticket.expires })));
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", await key(secret), encoder.encode(body)));
  return `${body}.${base64url(signature)}`;
}

/** The ticket `text` carries, when `secret` signed it and it hasn't expired; undefined otherwise. */
export async function readTicket(text: string | null | undefined, secret: string, now = Date.now() / 1000): Promise<UploadTicket | undefined> {
  const [body, signature, extra] = (text ?? "").replace(/^Bearer\s+/i, "").split(".");
  if (!body || !signature || extra !== undefined) return undefined;
  try {
    if (!(await crypto.subtle.verify("HMAC", await key(secret), fromBase64url(signature), encoder.encode(body)))) return undefined;
    const { g, v, e } = JSON.parse(new TextDecoder().decode(fromBase64url(body))) as { g?: unknown; v?: unknown; e?: unknown };
    if (typeof g !== "string" || typeof v !== "string" || typeof e !== "number" || e < now) return undefined;
    return { game: g, version: v, expires: e };
  } catch {
    return undefined;
  }
}
