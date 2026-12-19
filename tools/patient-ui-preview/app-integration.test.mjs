import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as web from "../../apps/patient-web/src/lib/patient-preview-model.ts";
import * as native from "../../apps/mobile/src/patient-preview-model.ts";
import { localPatientUiEnabled } from "../../apps/patient-web/src/lib/local-patient-ui.ts";

const file=p=>readFileSync(new URL("../../"+p,import.meta.url),"utf8");
test("all 67 local Next pathnames are unique, addressable and strictly allowlisted",()=>{
  const paths=web.screens.map(screen=>web.patientPath(screen.key));
  assert.equal(paths.length,67);assert.equal(new Set(paths).size,67);
  for(const entry of web.screens){
    const path=web.patientPath(entry.key);
    assert.equal(web.patientKeyFromPath(path),entry.key);
    assert.equal(web.patientKeyFromPath(path+"/"),entry.key);
  }
  for(const bad of ["/patient","/patient/not-in-inventory","/patient/../account","/patient/guardian-dashboard/extra",
    "/patient/%2E%2E","/patient//summary","/dashboard","/appointments","/account","/patient-preview"])
    assert.equal(web.patientKeyFromPath(bad),null,bad);
  assert.equal(web.patientPath("https://example.invalid"),null);
});
test("server gate refuses disabled, hosted, staging and unspecified environments",()=>{
  const good={ NELYO_DEPLOYMENT_ENV:"local",NELYO_LOCAL_PATIENT_UI:"1" };
  assert.equal(localPatientUiEnabled(good),true);
  for(const env of [{},{...good,RENDER:"true"},{...good,NELYO_DEPLOYMENT_ENV:"staging"},
    {...good,NELYO_DEPLOYMENT_ENV:"production"},{...good,NELYO_LOCAL_PATIENT_UI:"0"}])
    assert.equal(localPatientUiEnabled(env),false);
  for(const route of ["patient/layout.tsx","patient/page.tsx","patient/[screen]/page.tsx","patient-preview/page.tsx"])
    assert.match(file("apps/patient-web/app/"+route),/!localPatientUiEnabled\(\).*notFound\(\)/);
  assert.match(file("apps/patient-web/app/patient/[screen]/page.tsx"),/!findScreen\(\(await params\)\.screen\)\) notFound/);
  assert.match(file("apps/patient-web/app/patient/layout.tsx"),/<PatientWorkspace mode="app"/);
});
test("working web routes link to synthetic workspace after their existing session check",()=>{
  const target="apps/patient-web/app/";
  for(const [name,key] of [["(portal)/dashboard","dashboard"],["(portal)/appointments","availability"],["account","account"]]){
    const route=file(target+name+"/page.tsx");
    assert.ok(route.indexOf('redirect("/sign-in")')>=0);
    const match=`<LocalWorkspaceLink screen="${key}" />`;
    assert.ok(route.indexOf(match)>route.indexOf('redirect("/sign-in")'));
  }
  const link=file(target+"(portal)/local-workspace-link.tsx");
  assert.match(link,/!localPatientUiEnabled\(\)\) return null/);
  assert.doesNotMatch(link,/session|cookies\(|fetch\(/);
  const shell=file(target+"patient-preview/patient-preview.tsx");
  assert.match(shell,/usePathname\(\)/);
  assert.match(shell,/router\.push\(path/);
  for(const r of ["sign-in","create-account","verify-email","forgot-password","reset-password","emergency"])
    assert.doesNotMatch(file(target+r+"/page.tsx"),/LocalWorkspaceLink|localPatientUiEnabled/);
});
test("67 native destinations resolve, preserve back history, and never expose unknown route names",()=>{
  const boot=native.startPatientHistory;
  assert.deepEqual(native.patientDestination(boot),{kind:"screen",key:"dashboard"});
  for(const screen of native.screens){
    const history=native.pushPatientDestination(boot,{kind:"screen",key:screen.key});
    assert.deepEqual(native.patientDestination(history),{kind:"screen",key:screen.key});
  }
  let h=native.pushPatientDestination(boot,{kind:"directory"});
  h=native.pushPatientDestination(h,{kind:"screen",key:"guardian-dashboard"});
  assert.equal(native.pushPatientDestination(h,{kind:"screen",key:"guardian-dashboard"}),h);
  assert.equal(native.pushPatientDestination(h,{kind:"screen",key:"missing"}),h);
  h=native.popPatientDestination(h);assert.equal(native.patientDestination(h).kind,"directory");
  h=native.popPatientDestination(h);assert.deepEqual(native.patientDestination(h),{kind:"screen",key:"dashboard"});
  assert.equal(native.popPatientDestination(boot),boot);
  for(let i=0;i<100;i++)h=native.pushPatientDestination(h,{kind:"screen",key:i%2===0?"settings":"account"});
  assert.equal(h.length,40);
  assert.match(file("apps/mobile/App.tsx"),/__DEV__ && \(/);
  assert.match(file("apps/mobile/App.tsx"),/return <PatientApp/);
  assert.match(file("apps/mobile/src/patient-app.tsx"),/hardwareBackPress/);
  assert.match(file("apps/mobile/src/patient-preview.tsx"),/label="Back" onPress=\{onBack\}/);
});
test("deep links and native route transitions do not grant guardian/minor authority or release summaries",()=>{
  for(const key of ["minor-profile","pediatric-summary","minor-labs","minor-school","minor-access-audit","summary"]){
    assert.equal(web.patientKeyFromPath(web.patientPath(key)),key);
    const d=native.patientDestination(native.pushPatientDestination(native.startPatientHistory,{kind:"screen",key}));
    assert.equal(d.key,key);
    assert.ok(web.accessFor(key,web.uiInitial));
    assert.deepEqual(native.screenRows(key,native.uiInitial),[]);
    assert.equal(native.ctaFor(key,native.uiInitial),null);
  }
  assert.equal(web.accessFor("emergency",web.uiInitial),null);
  assert.equal(native.accessFor("minor-emergency",native.uiInitial),null);
});
