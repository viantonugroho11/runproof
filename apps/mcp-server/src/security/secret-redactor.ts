const PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: "aws_access_key", re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: "aws_secret", re: /\b[A-Za-z0-9/+=]{40}\b(?=\s*(?:secret|SECRET))/g },
  { name: "github_pat", re: /\bghp_[A-Za-z0-9]{36,}\b/g },
  { name: "github_oauth", re: /\bgho_[A-Za-z0-9]{36,}\b/g },
  { name: "slack_token", re: /\bxox[abp]-[A-Za-z0-9-]{10,}\b/g },
  { name: "jwt", re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  {
    name: "private_key_block",
    re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/g,
  },
  { name: "generic_bearer", re: /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/g },
  { name: "password_kv", re: /(password|passwd|pwd)\s*[:=]\s*['"]?[^\s'"&]{6,}['"]?/gi },
];

const EXTRA = process.env.RUNPROOF_REDACT_PATTERNS;
if (EXTRA) {
  for (const spec of EXTRA.split(";")) {
    const [name, pattern] = spec.split("::");
    if (name && pattern) {
      try {
        PATTERNS.push({ name: `custom_${name}`, re: new RegExp(pattern, "g") });
      } catch {
        /* ignore invalid */
      }
    }
  }
}

export function redactSecrets(input: string): { output: string; hits: Record<string, number> } {
  const hits: Record<string, number> = {};
  let output = input;
  for (const { name, re } of PATTERNS) {
    output = output.replace(re, () => {
      hits[name] = (hits[name] ?? 0) + 1;
      return `[REDACTED:${name}]`;
    });
  }
  return { output, hits };
}
