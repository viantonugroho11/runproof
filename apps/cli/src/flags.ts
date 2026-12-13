export interface Flags {
  _: string[];
  [k: string]: string | boolean | string[];
}

export function parseFlags(argv: string[]): Flags {
  const out: Flags = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const k = eq > 2 ? a.slice(2, eq) : a.slice(2);
      const inline = eq > 2 ? a.slice(eq + 1) : undefined;
      const next = argv[i + 1];
      if (k === "var") {
        // Repeatable: --var port=4300 --var base=http://x (or --var=port=4300).
        const v = inline ?? next;
        if (v === undefined) continue;
        if (inline === undefined) i++;
        out.var = [...((out.var as string[] | undefined) ?? []), v];
      } else if (inline !== undefined) out[k] = inline;
      else if (
        next !== undefined &&
        !next.startsWith("--") &&
        [
          "out",
          "junit",
          "workspace",
          "file",
          "name",
          "image",
          "source",
          "in",
          "format",
          "start-id",
          "parser",
          "type",
          "ticket",
          "branch",
          "base",
          "head",
        ].includes(k)
      ) {
        out[k] = next;
        i++;
      } else out[k] = true;
    } else out._.push(a);
  }
  return out;
}

/** `--var k=v` pairs → object; numbers, booleans and JSON values are parsed. */
export function parseVars(pairs: string[] | undefined): Record<string, unknown> | undefined {
  if (!pairs?.length) return undefined;
  const out: Record<string, unknown> = {};
  for (const p of pairs) {
    const idx = p.indexOf("=");
    if (idx <= 0) throw new Error(`--var expects key=value, got "${p}"`);
    const raw = p.slice(idx + 1);
    let value: unknown = raw;
    try {
      value = JSON.parse(raw);
    } catch {
      /* plain string */
    }
    out[p.slice(0, idx)] = value;
  }
  return out;
}
