import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { isAuthEntryPath, isAuthenticatedPortalPath, portalNavigation } from "./portal-navigation";
const patient = { workspace: "personal", actorRole: "patient" };
describe("authenticated workspace navigation", () => {
  it("places only actual private routes in the private shell", () => {
    for (const path of [
      "/dashboard",
      "/appointments",
      "/care-intake",
      "/clinical-records",
      "/pharmacy",
      "/diagnostics",
      "/family-funding",
      "/referrals",
      "/care-coordination",
      "/clinician-onboarding",
      "/notification-preferences",
      "/account",
      "/account/support",
      "/dashboard/"
    ]) {
      expect(isAuthenticatedPortalPath(path)).toBe(true);
    }
    for (const path of [
      "/",
      "/medical-records",
      "/pharmacies",
      "/patients",
      "/patient-preview",
      "/patient/sign-in",
      "/dashboard-unknown",
      "/sign-in"
    ]) {
      expect(isAuthenticatedPortalPath(path)).toBe(false);
    }
  });
  it("uses real routes, hides disabled previews and protects organization context", () => {
    const base = portalNavigation({ NELYO_DEPLOYMENT_ENV: "local" }, patient);
    expect(base.map((i) => i.href)).toEqual(["/dashboard", "/appointments", "/account"]);
    const flags = {
      NELYO_DEPLOYMENT_ENV: "local",
      NELYO_LOCAL_DIAGNOSTICS: "1",
      NELYO_LOCAL_CARE_COORDINATION: "1",
      NELYO_LOCAL_CLINICAL_RECORDS: "1",
      NELYO_LOCAL_PATIENT_SUPPORT: "1"
    };
    const enabled = portalNavigation(flags, patient);
    for (const path of [
      "/dashboard",
      "/appointments",
      "/diagnostics",
      "/care-coordination",
      "/clinical-records",
      "/account",
      "/account/support"
    ])
      expect(enabled.some((i) => i.href === path)).toBe(true);
    expect(enabled.some((i) => i.href === "/pharmacy")).toBe(false);
    expect(new Set(enabled.map((i) => i.href)).size).toBe(enabled.length);
    for (const i of enabled) {
      expect(isAuthenticatedPortalPath(i.href)).toBe(true);
      const relative =
        i.href === "/account" || i.href.startsWith("/account/")
          ? "app" + i.href
          : "app/(portal)" + i.href;
      expect(existsSync("apps/patient-web/" + relative + "/page.tsx")).toBe(true);
    }
    expect(portalNavigation({ ...flags, RENDER: "1" }, patient).map((i) => i.href)).toEqual(
      base.map((i) => i.href)
    );
    expect(
      portalNavigation({ ...flags, NELYO_DEPLOYMENT_ENV: "staging" }, patient).map((i) => i.href)
    ).toEqual(base.map((i) => i.href));
    expect(
      portalNavigation(flags, { workspace: "organization", actorRole: "member" }).map((i) => i.href)
    ).toEqual(["/account"]);
  });
});

it("isolates the real account entry routes without hiding ordinary public or protected routes", () => {
  for (const path of [
    "/sign-in",
    "/create-account",
    "/forgot-password",
    "/reset-password",
    "/verify-email",
    "/sign-in/"
  ])
    expect(isAuthEntryPath(path)).toBe(true);
  for (const path of ["/", "/account", "/dashboard", "/patient/sign-in", "/not-sign-in"])
    expect(isAuthEntryPath(path)).toBe(false);
});

it("offers real authorized workspace navigation only inside the synthetic local boundary", () => {
  const env = { NELYO_DEPLOYMENT_ENV: "local", NELYO_LOCAL_WORKSPACE_SWITCH: "1" };
  expect(isAuthenticatedPortalPath("/account/workspaces")).toBe(true);
  expect(existsSync("apps/patient-web/app/account/workspaces/page.tsx")).toBe(true);
  for (const context of [patient, { workspace: "organization", actorRole: "organization-admin" }]) {
    expect(portalNavigation(env, context).some((i) => i.href === "/account/workspaces")).toBe(true);
    expect(
      portalNavigation({ ...env, RENDER: "1" }, context).some(
        (i) => i.href === "/account/workspaces"
      )
    ).toBe(false);
    expect(
      portalNavigation({ ...env, NELYO_LOCAL_WORKSPACE_SWITCH: "0" }, context).some(
        (i) => i.href === "/account/workspaces"
      )
    ).toBe(false);
  }
});

it("offers real session review only in the authorized personal local workspace", () => {
  const flags = { NELYO_DEPLOYMENT_ENV: "local", NELYO_LOCAL_SESSION_REVIEW: "1" };
  expect(isAuthenticatedPortalPath("/account/security/sessions")).toBe(true);
  expect(existsSync("apps/patient-web/app/account/security/sessions/page.tsx")).toBe(true);
  expect(
    portalNavigation(flags, patient).some((i) => i.href === "/account/security/sessions")
  ).toBe(true);
  expect(
    portalNavigation({ ...flags, RENDER: "1" }, patient).some(
      (i) => i.href === "/account/security/sessions"
    )
  ).toBe(false);
  expect(
    portalNavigation(flags, { workspace: "organization", actorRole: "organization-admin" }).some(
      (i) => i.href === "/account/security/sessions"
    )
  ).toBe(false);
});

it("offers a real organization home only in an enabled organization context", () => {
  const flags = {
    NELYO_DEPLOYMENT_ENV: "local",
    NELYO_LOCAL_ORGANIZATION_OVERVIEW: "1",
    NELYO_LOCAL_WORKSPACE_SWITCH: "1"
  };
  expect(isAuthenticatedPortalPath("/account/organization")).toBe(true);
  expect(existsSync("apps/patient-web/app/account/organization/page.tsx")).toBe(true);
  expect(
    portalNavigation(flags, { workspace: "organization", actorRole: "organization-admin" }).map(
      (i) => i.href
    )
  ).toEqual(["/account/organization", "/account", "/account/workspaces"]);
  expect(portalNavigation(flags, patient).some((i) => i.href === "/account/organization")).toBe(
    false
  );
  expect(
    portalNavigation(
      { ...flags, RENDER: "1" },
      { workspace: "organization", actorRole: "organization-admin" }
    ).map((i) => i.href)
  ).toEqual(["/account"]);
});

it("links identity review only to a real configured personal account route",()=>{
 const flags={NELYO_DEPLOYMENT_ENV:"local",NELYO_LOCAL_SYNTHETIC_ID_REVIEW:"1"};
 expect(isAuthenticatedPortalPath("/account/identity-review")).toBe(true);
 expect(existsSync("apps/patient-web/app/account/identity-review/page.tsx")).toBe(true);
 expect(portalNavigation(flags,patient).some(i=>i.href==="/account/identity-review")).toBe(true);
 expect(portalNavigation({...flags,RENDER:"1"},patient).some(i=>i.href==="/account/identity-review")).toBe(false);
 expect(portalNavigation(flags,{workspace:"organization",actorRole:"organization-admin"}).some(i=>i.href==="/account/identity-review")).toBe(false);
});
