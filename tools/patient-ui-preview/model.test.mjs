import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as shared from "./model.ts";
import * as iosAndroid from "../../apps/mobile/src/patient-preview-model.ts";
import * as web from "../../apps/patient-web/src/lib/patient-preview-model.ts";

test("covers every documented adult, guardian/minor and auth ID without duplicates",()=>{
  const inventory=readFileSync(new URL("../../docs/design/screens.md",import.meta.url),"utf8");
  const ids=[...inventory.matchAll(/^\| (MED-(?:PAT|MIN|AUTH)-\d{3}) \|/gm)].map(x=>x[1]);
  assert.equal(ids.filter(x=>x.startsWith("MED-PAT")).length,22);
  assert.equal(ids.filter(x=>x.startsWith("MED-AUTH")).length,8);
  assert.equal(ids.filter(x=>x.startsWith("MED-MIN")).length,22);
  assert.equal(shared.screens.length,67);
  assert.equal(new Set(shared.screens.map(x=>x.id)).size,67);
  assert.equal(new Set(shared.screens.map(x=>x.key)).size,67);
  for(const id of ids) assert.equal(shared.screens.filter(x=>x.id===id).length,1);
  for(const id of ["EXT-EMAIL","EXT-ACCOUNT","EXT-ID","PAGE-PAT-PROVIDERS"])
    assert.equal(shared.screens.filter(x=>x.id===id).length,1);
  assert.ok(shared.findScreen("fulfillment")?.rows.some(x=>x.value.includes("verified order access")));
});

for(const [name,platform] of [["web",web],["iOS/Android shared",iosAndroid]]) {
  test(name+" model matches the inventory and all destinations resolve",()=>{
    assert.deepEqual(platform.screens,shared.screens);
    assert.deepEqual(platform.groups,shared.groups);
    for(const screen of platform.screens) {
      assert.ok(platform.groups.includes(screen.group));
      assert.ok(screen.title.length>=4 && screen.intro.length>=15);
      assert.ok(platform.forms[screen.key]?.heading && screen.rows.every(x=>x.label&&x.value));
      if(screen.next) assert.ok(platform.findScreen(screen.next)&&screen.nextLabel);
      if(screen.liveWeb) assert.match(screen.liveWeb,/^\/[a-z][a-z0-9-]*$/);
    }
    for(const key of platform.journey) assert.ok(platform.findScreen(key));
  });
  test(name+" synthetic first-visit interaction gates and no duplicate booking",()=>{
    const find=platform.findScreen;
    let s={...platform.initial};
    assert.match(platform.applyAction(find("booking"),s).message,/identity review/);
    assert.match(platform.applyAction(find("live-visit"),s).message,/Book a demo/);
    s=platform.applyAction(find("identity"),s).state;
    assert.equal(s.identity,"pending");
    assert.equal(platform.applyAction(find("booking"),s).state.appointment,"none");
    s=platform.applyAction(find("identity"),s).state;
    assert.equal(s.identity,"approved");
    assert.match(platform.applyAction(find("booking"),s).message,/Choose an example time/);
    s={...s,slot:find("availability").choices[0]};
    s=platform.applyAction(find("booking"),s).state;
    assert.equal(s.appointment,"booked");
    assert.equal(platform.actionLabel(find("booking"),s),null);
    assert.match(platform.applyAction(find("booking"),s).message,/already booked/);
    s=platform.applyAction(find("live-visit"),s).state;
    assert.equal(s.signal,"waiting");
    s=platform.applyAction(find("live-visit"),s).state;
    assert.equal(s.signal,"connected");
    const ended=platform.applyAction(find("live-visit"),s);
    assert.equal(ended.state.signal,"ended");
    assert.equal(ended.state.appointment,"booked");
    assert.match(ended.message,/did not sign or complete/);
  });
  test(name+" notifications and reset remain in memory",()=>{
    const s=platform.applyAction(platform.findScreen("notifications"),platform.initial).state;
    assert.equal(platform.statusFor(platform.findScreen("notifications"),s),"Read");
    assert.equal(platform.initial.read,false);
    assert.equal(platform.initial.appointment,"none");
  });
}

test("existing authenticated routes retained, account gates local, native dev opt-in only",()=>{
  const file=p=>readFileSync(new URL("../../"+p,import.meta.url),"utf8");
  for(const path of ["sign-in","create-account","verify-email","forgot-password","reset-password","account","(portal)/dashboard","(portal)/appointments"])
    assert.ok(file("apps/patient-web/app/"+path+"/page.tsx").length>500);
  const page=file("apps/patient-web/app/patient-preview/page.tsx");
  assert.match(page,/if \(!localPatientUiEnabled\(\)\) notFound\(\)/);
  assert.match(file("apps/mobile/App.tsx"),/__DEV__ && \(/);
  assert.match(file("apps/mobile/App.tsx"),/process.env.EXPO_PUBLIC_NELYO_LOCAL_PATIENT_APP === "1"/);
  const clientFiles=[
    "apps/patient-web/app/patient-preview/patient-preview.tsx","apps/mobile/src/patient-preview.tsx",
    "tools/patient-ui-preview/model.ts"
  ];
  for(const path of clientFiles)
    assert.doesNotMatch(file(path),/\b(fetch|XMLHttpRequest|localStorage|AsyncStorage|getUserMedia)\b/);
});
