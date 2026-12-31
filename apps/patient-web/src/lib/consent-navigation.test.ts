import { expect,it } from "vitest";
import { existsSync } from "node:fs";
import { isAuthenticatedPortalPath,portalNavigation } from "./portal-navigation";
it("only offers the real consent centre for permitted local patient capabilities",()=>{
  const patient={workspace:"personal",actorRole:"patient"};
  const local={NELYO_DEPLOYMENT_ENV:"local"};
  const href="/account/consents";
  expect(isAuthenticatedPortalPath(href)).toBe(true);
  expect(existsSync("apps/patient-web/app/account/consents/page.tsx")).toBe(true);
  expect(portalNavigation(local,patient).some(i=>i.href===href)).toBe(false);
  for(const flag of ["NELYO_LOCAL_SYNTHETIC_ID_REVIEW","NELYO_LOCAL_PATIENT_INTAKE","NELYO_LOCAL_CLINICAL_RECORDS","NELYO_LOCAL_CARE_COORDINATION"]){
    const env={...local,[flag]:"1"};
    expect(portalNavigation(env,patient).some(i=>i.href===href)).toBe(true);
    expect(portalNavigation({...env,RENDER:"1"},patient).some(i=>i.href===href)).toBe(false);
    expect(portalNavigation(env,{workspace:"organization",actorRole:"clinician"}).some(i=>i.href===href)).toBe(false);
  }
});
