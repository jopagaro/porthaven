/**
 * Where the OpenAI key comes from. Never from code, files or logs.
 *
 * 1. `OPENAI_API_KEY` in the environment (CI and hosted servers).
 * 2. On macOS, the login Keychain: a generic password with service
 *    "lien-ledger-openai", read with
 *      security find-generic-password -s lien-ledger-openai -w
 *    only when a call is about to be made. The key is not cached here; it lives
 *    in the caller's stack for one request and is never written anywhere.
 *
 * Set it up once with:
 *   security add-generic-password -a "$USER" -s "lien-ledger-openai" -w
 * (with no value after -w, `security` prompts for it, so it never enters shell history).
 */
import { execFile } from "node:child_process";

export const KEYCHAIN_SERVICE = "lien-ledger-openai";

export type KeySource = "env" | "keychain";
export interface ResolvedKey {
  key: string;
  source: KeySource;
}

/** Runs `security find-generic-password -s <service> -w` and returns stdout, or null on any failure. */
export type KeychainReader = (service: string) => Promise<string | null>;

export const readMacKeychain: KeychainReader = (service) =>
  new Promise((resolve) => {
    if (process.platform !== "darwin") return resolve(null);
    execFile(
      "/usr/bin/security",
      ["find-generic-password", "-s", service, "-w"],
      { timeout: 5_000, windowsHide: true, maxBuffer: 64 * 1024 },
      (err, stdout) => {
        // Deliberately drop err: its message can echo the command and its stderr, never useful to log.
        if (err) return resolve(null);
        const v = String(stdout).trim();
        resolve(v.length ? v : null);
      },
    );
  });

export interface KeyOptions {
  env?: Readonly<Record<string, string | undefined>>;
  keychain?: KeychainReader;
  service?: string;
}

export async function resolveApiKey(opts: KeyOptions = {}): Promise<ResolvedKey | null> {
  const env = opts.env ?? process.env;
  const fromEnv = env["OPENAI_API_KEY"]?.trim();
  if (fromEnv) return { key: fromEnv, source: "env" };
  const read = opts.keychain ?? readMacKeychain;
  const fromKeychain = await read(opts.service ?? KEYCHAIN_SERVICE);
  if (fromKeychain) return { key: fromKeychain, source: "keychain" };
  return null;
}

/** Strip anything key-shaped from a string before it can reach a log, an error or a client. */
export function redactSecrets(s: string, key?: string): string {
  let out = s;
  if (key && key.length >= 8) out = out.split(key).join("[redacted]");
  return out.replace(/sk-[A-Za-z0-9_\-*]{6,}/g, "sk-[redacted]").replace(/Bearer\s+[A-Za-z0-9_\-.]+/gi, "Bearer [redacted]");
}
