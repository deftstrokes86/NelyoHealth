import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { carePathways, publicCareStages, publicProfessionalPaths } from "./care-thread-model";
describe("workflow-first public care entry", () => {
  it("offers personal and supporter pathways whose actual routes exist", () => {
    expect(carePathways.map((p) => p.id)).toEqual(["personal", "support"]);
    for (const p of carePathways) {
      expect(p.steps.length).toBeGreaterThanOrEqual(3);
      for (const path of [p.primaryHref, p.secondaryHref, ...p.steps.map((s) => s.href)])
        expect(existsSync("apps/patient-web/app" + path + "/page.tsx")).toBe(true);
    }
  });
  it("links educational service and professional cards only to real existing pages", () => {
    const cards = [...publicCareStages, ...publicProfessionalPaths];
    expect(new Set(cards.map((c) => c.href)).size).toBe(cards.length);
    for (const c of cards)
      expect(existsSync("apps/patient-web/app" + c.href + "/page.tsx")).toBe(true);
    expect(JSON.stringify(cards)).not.toMatch(
      /guaranteed|instant results|best doctors|nationwide coverage|fully licensed/i
    );
  });
});
