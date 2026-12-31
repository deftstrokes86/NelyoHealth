import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProfessionalEntry } from "./professional-entry.js";
describe("professional entry workspace options", () => {
  it("renders only working configured actions and truthful unavailable states", () => {
    const html = renderToStaticMarkup(
      <ProfessionalEntry
        eyebrow="Clinical teams"
        headline="Your workspace"
        description="Role scoped."
        options={[
          {
            kind: "clinical",
            title: "Clinician",
            description: "Assigned schedule.",
            href: "/sign-in"
          },
          {
            kind: "laboratory",
            title: "Laboratory",
            description: "Authorized orders.",
            unavailable: "Not configured"
          }
        ]}
        footer="Local rehearsal"
      />
    );
    expect(html).toContain('href="/sign-in"');
    expect(html).toContain("Open clinician");
    expect(html).not.toContain('href="/diagnostics"');
    expect(html).toContain("Not configured");
    expect(html).not.toContain("Phase 2 Foundation");
  });
});
