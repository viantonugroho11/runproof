// Acceptance-criteria extraction from ticket/PRD text. Pure: no I/O.

export type AcKind = "gwt" | "checklist" | "list" | "table";

export interface AcExtracted {
  id: string;
  criterion: string;
  kind: AcKind;
  raw: string;
}

export const AC_HEADING = /acceptance\s+criteria|kriteria\s+penerimaan|\bAC\b|definition\s+of\s+done/i;
export const HEADING = /^\s*(#{1,6})\s+(.*)$|^\s*h([1-6])\.\s+(.*)$/;
export const GWT = /^(given|when|then|and|but|diberikan|ketika|maka|dan)\b[\s:]*/i;
export const GWT_START = /^(given|diberikan)\b/i;
export const BULLET = /^\s*(?:[-*+•]|\d+[.)])\s+/;
export const CHECK = /^\s*[-*+]?\s*\[[ xX]?\]\s+/;

export function decode(s: string): string {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

export function storageToLines(xhtml: string): string {
  return decode(
    xhtml
      .replace(/<h([1-6])[^>]*>/gi, (_m, n: string) => `\n${"#".repeat(Number(n))} `)
      .replace(/<ac:task-status>complete<\/ac:task-status>|<ac:task-status>incomplete<\/ac:task-status>/gi, "")
      .replace(/<ac:task>/gi, "\n- [ ] ")
      .replace(/<li[^>]*>/gi, "\n- ")
      .replace(/<tr[^>]*>/gi, "\n|")
      .replace(/<\/t[dh]>/gi, " |")
      .replace(/<(br|\/p|\/h[1-6]|\/li|\/tr)[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  );
}

export type AdfNode = { type?: string; text?: string; attrs?: { level?: number; state?: string }; content?: AdfNode[] };

export function adfToLines(json: string): string {
  const doc = JSON.parse(json) as AdfNode;
  const text = (n: AdfNode): string => (n.text ?? "") + (n.content ?? []).map(text).join("");
  const out: string[] = [];
  const walk = (n: AdfNode) => {
    switch (n.type) {
      case "heading":
        out.push(`${"#".repeat(n.attrs?.level ?? 2)} ${text(n)}`);
        return;
      case "paragraph":
        out.push(text(n));
        return;
      case "listItem":
        out.push(`- ${text(n)}`);
        return;
      case "taskItem":
        out.push(`- [${n.attrs?.state === "DONE" ? "x" : " "}] ${text(n)}`);
        return;
      case "tableRow":
        out.push(`| ${(n.content ?? []).map((c) => text(c)).join(" | ")} |`);
        return;
      default:
        (n.content ?? []).forEach(walk);
    }
  };
  walk(doc);
  return out.join("\n");
}

export const strip = (s: string) =>
  s
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+/g, " ")
    .trim();

export function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => strip(c));
}

/** Pure extraction over normalised markdown-ish lines. */
export function extractAc(text: string, startId = 1): { items: AcExtracted[]; unparsed: string[] } {
  const lines = text.split(/\r?\n/);
  // Restrict to the AC section(s) when the document has one.
  const sections: string[][] = [];
  let inAc = false;
  let acLevel = 0;
  let current: string[] = [];
  for (const line of lines) {
    const h = HEADING.exec(line);
    if (h) {
      const level = (h[1]?.length ?? Number(h[3])) || 1;
      const title = h[2] ?? h[4] ?? "";
      if (inAc && level <= acLevel) {
        sections.push(current);
        inAc = false;
      }
      if (!inAc && AC_HEADING.test(title)) {
        inAc = true;
        acLevel = level;
        current = [];
      }
      continue;
    }
    if (inAc) current.push(line);
  }
  if (inAc) sections.push(current);
  const scoped = sections.length > 0;
  const body = scoped ? sections.flat() : lines;

  const items: Omit<AcExtracted, "id">[] = [];
  const unparsed: string[] = [];
  let gwt: string[] | null = null;
  let header: string[] | null = null;
  const flushGwt = () => {
    if (gwt) items.push({ kind: "gwt", criterion: strip(gwt.join(" ")), raw: gwt.join("\n") });
    gwt = null;
  };

  for (const line of body) {
    const t = line.trim();
    if (!t) {
      flushGwt();
      continue;
    }
    const noBullet = t.replace(CHECK, "").replace(BULLET, "");
    const plain = strip(noBullet);
    if (GWT.test(plain)) {
      if (GWT_START.test(plain) || !gwt) {
        flushGwt();
        gwt = [];
      }
      gwt!.push(noBullet);
      continue;
    }
    flushGwt();
    if (t.startsWith("|")) {
      const row = cells(t);
      if (row.every((c) => /^:?-{2,}:?$/.test(c) || c === "")) continue;
      if (!header) {
        header = row;
        continue;
      }
      const col = header.findIndex((c) => /criteri|expected|acceptance|then|kriteria/i.test(c));
      const value = row[col >= 0 ? col : row.length - 1];
      if (value) items.push({ kind: "table", criterion: value, raw: t });
      continue;
    }
    header = null;
    if (CHECK.test(t)) {
      items.push({ kind: "checklist", criterion: strip(t.replace(CHECK, "")), raw: t });
      continue;
    }
    if (scoped && BULLET.test(t)) {
      items.push({ kind: "list", criterion: plain, raw: t });
      continue;
    }
    if (scoped) unparsed.push(t);
  }
  flushGwt();

  return {
    items: items.filter((i) => i.criterion).map((i, n) => ({ id: `AC-${startId + n}`, ...i })),
    unparsed,
  };
}
