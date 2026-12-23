import path from "node:path";
import { simpleCommands } from "./shell-words.js";

const DENY_PATTERNS: RegExp[] = [
  /\brm\s+-rf?\s+\/(?!tmp|var\/tmp)/i,
  /:\(\)\s*\{\s*:\s*\|\s*:&\s*\};:/,
  /\bmkfs\b/i,
  /\bdd\s+.*of=\/dev\//i,
  /\b(shutdown|reboot|halt|poweroff)\b/i,
  /\bchown\s+.*\/(etc|root|usr|bin)\b/i,
  /\b(curl|wget)\s+.+\|\s*(sh|bash|zsh)\b/i,
  /\bsudo\b/i,
  /\bsu\s+-\b/i,
  />\s*\/dev\/sd[a-z]/i,
];

const SECRET_PATH_PATTERNS: RegExp[] = [
  /(?:^|[\s'"=/:@<(])\.ssh(?![\w-])/,
  /\.aws\/credentials(?![\w-])/,
  /\.gcloud\//,
  /\.config\/gcloud(?![\w-])/,
  /\.kube\/config(?![\w-])/,
];

const DOTENV = /(?:^|[\s'"`=/:@<(])\.env((?:\.[\w-]+)*)(?![\w.-])/g;
/** Committed templates and test values, not secrets. */
const PUBLIC_DOTENV = /\.(example|sample|template|dist|defaults|test|ci)$/;

function referencesDotenv(command: string): boolean {
  return [...command.matchAll(DOTENV)].some((m) => !PUBLIC_DOTENV.test(m[1]!));
}

const HOME_TARGET = /^(~|\$HOME\b|\$\{HOME\})/;
const SCRATCH = /^(\/private)?(\/var)?\/tmp(\/|$)/;

/** `rm -r` in any flag spelling, aimed at the home directory or an absolute path outside /tmp. */
function removesOutsideTree(command: string): boolean {
  for (const words of simpleCommands(command)) {
    // `sh -c "..."`, `eval "..."`: a quoted word can be a command of its own.
    if (words.some((w) => /\s/.test(w) && w.length < command.length && removesOutsideTree(w))) return true;
    const at = words.findIndex((w) => path.posix.basename(w) === "rm");
    if (at < 0) continue;
    const args = words.slice(at + 1);
    const recursive = args.some((a) => /^-[a-z]*r/i.test(a) || a === "--recursive");
    const outside = (a: string) => HOME_TARGET.test(a) || (a.startsWith("/") && !SCRATCH.test(path.posix.normalize(a)));
    if (recursive && args.some(outside)) return true;
  }
  return false;
}

export interface PolicyDecision {
  allowed: boolean;
  reason?: string;
}

export function checkCommand(command: string): PolicyDecision {
  for (const p of DENY_PATTERNS) {
    if (p.test(command)) {
      return { allowed: false, reason: `command matches denied pattern ${p}` };
    }
  }
  if (removesOutsideTree(command)) {
    return { allowed: false, reason: "command recursively removes the home directory or an absolute path" };
  }
  if (referencesDotenv(command)) {
    return { allowed: false, reason: "command references a .env file" };
  }
  for (const p of SECRET_PATH_PATTERNS) {
    if (p.test(command)) {
      return { allowed: false, reason: `command references sensitive path ${p}` };
    }
  }
  return { allowed: true };
}

const PROD_INDICATORS: RegExp[] = [/\bprod(uction)?\b/i, /\bprd\b/i, /\bami-prod\b/i];

export function checkProductionUrl(url: string): PolicyDecision {
  for (const p of PROD_INDICATORS) {
    if (p.test(url)) {
      return { allowed: false, reason: `URL looks like production: ${url}` };
    }
  }
  return { allowed: true };
}
