import { describe, it, expect } from "vitest";
import { adfToLines, extractAc, storageToLines } from "../src/index.js";

// Same shape as `ai-self-test evidence extract-ac`.
function acExtract(i: { text: string; format?: "markdown" | "storage" | "adf"; start_id?: number }) {
  const text = i.format === "storage" ? storageToLines(i.text) : i.format === "adf" ? adfToLines(i.text) : i.text;
  const { items, unparsed } = extractAc(text, i.start_id ?? 1);
  return {
    items,
    unparsed_sections: unparsed,
    notes: items.length === 0 ? ["no acceptance criteria recognised; ask the user to paste them"] : [],
  };
}

const prd = `# PRD RAC Segmentation

## Background
Users want to filter segments. Given the old UI this was hard.

## Acceptance Criteria

**Given** I am on the segment list
**When** I filter by RAC
**Then** only RAC segments are shown

Given a segment with no RAC
When I open it
And I click "Add RAC"
Then the RAC picker opens

- [ ] Export keeps the RAC column
1. Empty state explains how to add RAC
Some free-form note the parser should hand back.

| # | Criterion | Priority |
| --- | --- | --- |
| 1 | Pagination keeps the filter | P1 |

## Out of scope
- Mobile
`;

describe("ac_extract", () => {
  it("parses GWT, checklist, numbered list and table under the AC heading only", () => {
    const r = acExtract({ text: prd });
    expect(r.items.map((i) => [i.id, i.kind, i.criterion])).toEqual([
      ["AC-1", "gwt", "Given I am on the segment list When I filter by RAC Then only RAC segments are shown"],
      ["AC-2", "gwt", 'Given a segment with no RAC When I open it And I click "Add RAC" Then the RAC picker opens'],
      ["AC-3", "checklist", "Export keeps the RAC column"],
      ["AC-4", "list", "Empty state explains how to add RAC"],
      ["AC-5", "table", "Pagination keeps the filter"],
    ]);
    expect(r.unparsed_sections).toEqual(["Some free-form note the parser should hand back."]);
  });

  it("is stable across calls and honours start_id", () => {
    expect(acExtract({ text: prd })).toEqual(acExtract({ text: prd }));
    expect(acExtract({ text: prd, start_id: 10 }).items[0]!.id).toBe("AC-10");
  });

  it("without an AC heading, only GWT and checklists count", () => {
    const r = acExtract({ text: "Intro\n- bullet that is not AC\n- [x] done item\nGiven a\nThen b" });
    expect(r.items.map((i) => i.kind)).toEqual(["checklist", "gwt"]);
  });

  it("reads Confluence storage format", () => {
    const xhtml =
      "<h2>Acceptance criteria</h2><ul><li>Filter persists after reload</li></ul>" +
      "<ac:task-list><ac:task><ac:task-status>incomplete</ac:task-status><ac:task-body>Shows &amp; hides chip</ac:task-body></ac:task></ac:task-list>" +
      "<h2>Notes</h2><ul><li>not AC</li></ul>";
    const r = acExtract({ text: xhtml, format: "storage" });
    expect(r.items.map((i) => [i.kind, i.criterion])).toEqual([
      ["list", "Filter persists after reload"],
      ["checklist", "Shows & hides chip"],
    ]);
  });

  it("reads Atlassian Document Format", () => {
    const adf = {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: "Acceptance Criteria" }] },
        {
          type: "bulletList",
          content: [
            { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "A works" }] }] },
          ],
        },
        { type: "paragraph", content: [{ type: "text", text: "Given x" }] },
        { type: "paragraph", content: [{ type: "text", text: "Then y" }] },
      ],
    };
    const r = acExtract({ text: JSON.stringify(adf), format: "adf" });
    expect(r.items.map((i) => i.criterion)).toEqual(["A works", "Given x Then y"]);
  });

  it("says so when nothing is recognised", () => {
    expect(acExtract({ text: "just prose" }).notes[0]).toMatch(/ask the user/);
  });
});
