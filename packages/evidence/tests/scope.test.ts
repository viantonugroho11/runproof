import { describe, it, expect } from "vitest";
import { featureOf, matchTests } from "../src/index.js";

describe("featureOf", () => {
  it("skips container directories and package roots", () => {
    expect(featureOf("src/features/manage-segmentation/list.tsx")).toBe("manage-segmentation");
    expect(featureOf("apps/web/src/features/rac/api.ts")).toBe("rac");
    expect(featureOf("internal/order/service.go")).toBe("order");
    expect(featureOf("src/index.ts")).toBeNull();
  });
});

describe("matchTests", () => {
  const tests = [
    "src/features/manage-segmentation/list.test.tsx",
    "src/features/manage-segmentation/__tests__/api.test.ts",
    "src/features/other/other.test.ts",
    "e2e/mm-2527-rac-segmentation.spec.ts",
    "e2e/login.spec.ts",
  ];
  it("finds co-located, same-feature, ticket-key and keyword tests only", () => {
    const m = matchTests(
      ["src/features/manage-segmentation/list.tsx", "src/features/manage-segmentation/api.ts"],
      tests,
      { ticketKey: "MM-2527", keywords: ["rac"] },
    );
    expect(m.get("src/features/manage-segmentation/list.test.tsx")).toEqual(["co-located", "same feature"]);
    expect(m.get("src/features/manage-segmentation/__tests__/api.test.ts")).toEqual(["co-located", "same feature"]);
    expect(m.get("e2e/mm-2527-rac-segmentation.spec.ts")).toEqual(["ticket key in path", "keyword in path"]);
    expect(m.has("src/features/other/other.test.ts")).toBe(false);
    expect(m.has("e2e/login.spec.ts")).toBe(false);
  });
  it("ignores keywords shorter than 3 chars", () => {
    expect(matchTests([], ["e2e/ab.spec.ts"], { keywords: ["ab"] }).size).toBe(0);
  });
});
