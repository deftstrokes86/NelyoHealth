import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import ProviderHome from "../../apps/provider-web/app/page";
import AdminHome from "../../apps/admin-web/app/page";
import OrganizationHome from "../../apps/organization-web/app/page";
afterEach(() => vi.unstubAllEnvs());
describe("role entry screens", () => {
  it("has no development scaffold or inactive navigation when role access is unavailable", () => {
    vi.stubEnv("NELYO_DEPLOYMENT_ENV", "production");
    vi.stubEnv("RENDER", "1");
    for (const Page of [ProviderHome, AdminHome, OrganizationHome]) {
      const html = renderToStaticMarkup(<Page />);
      expect(html).not.toContain("Phase 2 Foundation");
      expect(html).not.toContain("shell navigation scaffold");
      expect(html).not.toContain("href=");
      expect(html).toContain("Professional access");
    }
  });
  it("only links to configured clinician, laboratory, pharmacy and operations routes", () => {
    vi.stubEnv("NELYO_DEPLOYMENT_ENV", "local");
    vi.stubEnv("RENDER", undefined);
    vi.stubEnv("NELYO_LOCAL_CARE_JOURNEY_TENANT", "00000000-0000-0000-0000-000000000001");
    vi.stubEnv("NELYO_LOCAL_DIAGNOSTICS", "1");
    vi.stubEnv("NELYO_LOCAL_PHARMACY", "1");
    vi.stubEnv("NELYO_LOCAL_OPERATOR_MFA", "1");
    const provider = renderToStaticMarkup(<ProviderHome />);
    for (const route of [
      "/sign-in",
      "/diagnostics",
      "/pharmacy-workspace",
      "/pharmacy-management",
      "/pharmacy-operations"
    ])
      expect(provider).toContain('href="' + route + '"');
    expect(renderToStaticMarkup(<AdminHome />)).toContain('href="/operations"');
    expect(renderToStaticMarkup(<OrganizationHome />)).not.toContain("href=");
  });
});
