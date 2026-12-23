// Names are not unique (parameterised or nested tests share them), so a lookup by name
// must never let a passing entry hide a failing one.
const SEVERITY = ["failed", "blocked", "not_run", "unknown"];

const rank = (status: string) => {
  const i = SEVERITY.indexOf(status);
  if (i >= 0) return i;
  // An unrecognised status is worse than passed, better than any known problem.
  return status === "passed" ? SEVERITY.length + 1 : SEVERITY.length;
};

/** The entry with the worst status; the first one wins a tie. */
export function worstOf<T extends { status: string }>(items: readonly T[]): T | undefined {
  return items.reduce<T | undefined>((w, x) => (w && rank(w.status) <= rank(x.status) ? w : x), undefined);
}

export function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const group = out.get(k);
    if (group) group.push(item);
    else out.set(k, [item]);
  }
  return out;
}
