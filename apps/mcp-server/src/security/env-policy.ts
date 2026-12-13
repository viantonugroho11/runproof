/**
 * Host environment variables are inherited by sandboxed commands (they need PATH,
 * HOME, toolchain vars). Credentials must not be: an agent reading stdout of
 * `env` would otherwise receive the operator's tokens verbatim.
 */
const SECRET_NAME = /(TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|PRIVATE_KEY|API_KEY|ACCESS_KEY|SESSION_KEY|AUTH)/i;

export interface EnvPolicyOptions {
  scrub: boolean;
  passthrough: string[];
}

export function envPolicyFromProcess(env: NodeJS.ProcessEnv = process.env): EnvPolicyOptions {
  return {
    scrub: env.RUNPROOF_ENV_SCRUB !== "0",
    passthrough: (env.RUNPROOF_ENV_PASSTHROUGH ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

export function isSecretEnvName(name: string): boolean {
  if (name.startsWith("RUNPROOF_")) return name.includes("API_KEY");
  return SECRET_NAME.test(name);
}

/** Returns a copy of `base` with credential-looking variables removed. */
export function sanitizeEnv(
  base: NodeJS.ProcessEnv,
  opts: EnvPolicyOptions = envPolicyFromProcess(),
): { env: Record<string, string>; dropped: string[] } {
  const env: Record<string, string> = {};
  const dropped: string[] = [];
  const allow = new Set(opts.passthrough);
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined) continue;
    if (opts.scrub && !allow.has(k) && isSecretEnvName(k)) {
      dropped.push(k);
      continue;
    }
    env[k] = v;
  }
  return { env, dropped };
}
