import { z } from "zod";
import { extractAc, storageToLines, adfToLines } from "@ai-self-test/evidence";

export { extractAc, type AcKind, type AcExtracted } from "@ai-self-test/evidence";

export const AcExtractInputSchema = z.object({
  text: z.string().describe("issue description or PRD page body, as fetched by the agent"),
  format: z
    .enum(["markdown", "storage", "adf"])
    .default("markdown")
    .describe("markdown/plain text, Confluence storage (XHTML), or Atlassian Document Format JSON"),
  start_id: z.number().int().min(1).default(1),
});

export type AcExtractInput = z.input<typeof AcExtractInputSchema>;
export function acExtract(raw: AcExtractInput) {
  const input = AcExtractInputSchema.parse(raw);
  const text =
    input.format === "storage"
      ? storageToLines(input.text)
      : input.format === "adf"
        ? adfToLines(input.text)
        : input.text;
  const { items, unparsed } = extractAc(text, input.start_id);
  return {
    items,
    unparsed_sections: unparsed,
    notes: items.length === 0 ? ["no acceptance criteria recognised; ask the user to paste them"] : [],
  };
}
