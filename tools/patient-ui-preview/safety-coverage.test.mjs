import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as m from "./model.ts";

const call=(key,s,values)=>m.submitForm(key,values,s).state;
const adult={
  ...m.uiInitial,verified:true,identity:"approved",careConsent:true,
  slot:"Tuesday · 10:30 WAT",paidSlot:"Tuesday · 10:30 WAT",
  payment:"Self-pay preview",appointment:"booked",signal:"connected"
};
test("coverage is reconciled to requirements: 34 baseline + 4 shared + paid fulfillment + 22 minors + 6 recovery views",()=>{
  const ids=new Set(m.screens.map(x=>x.id));
  assert.equal(ids.size,67);assert.equal(m.screens.length,67);
  const doc=readFileSync(new URL("../../docs/design/screens.md",import.meta.url),"utf8");
  for(const [,id] of doc.matchAll(/^\| (MED-(?:PAT|AUTH|MIN)-\d+) \|/gm))assert.ok(ids.has(id),id);
  for(const id of ["PAGE-EMERGENCY","MED-HSP-003","MED-HSP-004","MED-HSP-005","PAGE-PAT-FULFILMENT",
    "FLOW-JRN-001-RECOVERY","FLOW-JRN-015","FLOW-JRN-017","FLOW-JRN-009-RESULT","FLOW-JRN-016","FLOW-JRN-002-004"])assert.ok(ids.has(id),id);
  assert.equal(m.screens.filter(x=>x.id.startsWith("MED-MIN")).length,22);
});
test("emergency and pediatric warning remain reachable without login, payment, location or guardian authority",()=>{
  const s={...m.uiInitial,guardian:"disputed",payStatus:"Payment failed"};
  for(const key of ["emergency","minor-emergency"]){
    assert.equal(m.accessFor(key,s),null);
    assert.match(m.screenRows(key,s)[0].value,/Not required/);
    assert.match(m.submitForm(key,{situation:"Location unavailable"},s).message,/does not request your location/);
    assert.match(m.submitForm(key,{situation:"Receiving service unreachable"},s).message,/local emergency help/);
  }
  assert.equal(m.submitForm("minor-safeguarding",{event:"Immediate safety concern"},s).go,"minor-emergency");
  assert.equal(m.submitForm("symptoms",{reason:"General appointment",duration:"New today",urgency:"Immediate safety example"},s).go,"emergency");
});
test("specialist flow requires choosing an available fictional profile and does not double book",()=>{
  const choose={slot:"Monday · 11:00 WAT",consent:true};
  assert.equal(call("specialist-booking",m.uiInitial,choose).specialistBooking,"");
  const noMatch=call("specialist-directory",m.uiInitial,{specialty:"Other · no example availability"});
  assert.deepEqual(m.screenRows("specialist-directory",noMatch),[]);
  const selected=call("specialist-profile",m.uiInitial,{scope:"Routine referral preview"});
  const booked=call("specialist-booking",selected,choose);
  assert.equal(booked.specialistBooking,choose.slot);
  assert.equal(call("specialist-booking",booked,{...choose,slot:"Friday · 15:30 WAT"}).specialistBooking,choose.slot);
});
test("fulfillment denies pending/reversed/wrong order/actor/organization, and redacts again after payment change",()=>{
  const exact={order:"DEMO-ORDER-001",actor:"Patient and organization match",payment:"Paid exact order"};
  for(const bad of [{payment:"Pending"},{payment:"Reversed"},{order:"DEMO-OTHER-ORDER"},{actor:"Wrong patient"},{actor:"Wrong organization"}]){
    const s=call("authorized-fulfillment",m.uiInitial,{...exact,...bad});
    assert.equal(m.screenRows("authorized-fulfillment",s).length,1);
    assert.doesNotMatch(JSON.stringify(m.screenRows("authorized-fulfillment",s)),/Training counter|DEMO-ORDER-001/);
  }
  let s=call("authorized-fulfillment",m.uiInitial,exact);
  assert.match(JSON.stringify(m.screenRows("authorized-fulfillment",s)),/Training counter/);
  s=call("payment-recovery",s,{event:"Reversed"});
  assert.doesNotMatch(JSON.stringify(m.screenRows("authorized-fulfillment",s)),/Training counter/);
});
test("adult booking requires email, consent and exact payment and preserves the separate release boundary",()=>{
  const choose={reason:"Fictional",confirmed:true};
  const ready={...adult,appointment:"none"};
  for(const missing of [{verified:false},{careConsent:false},{paidSlot:"Wrong appointment"},{identity:"pending"}])
    assert.equal(call("booking",{...ready,...missing},choose).appointment,"none");
  const booked=call("booking",ready,choose);
  assert.equal(booked.appointment,"booked");
  assert.deepEqual(m.screenRows("summary",booked),[]);
  const ended=call("live-visit",booked,{});
  assert.equal(ended.signal,"ended");assert.equal(ended.released,false);
  assert.deepEqual(m.screenRows("summary",ended),[]);
  assert.ok(m.runSecondary("live-visit","release",ended).state.released);
  const cancelled=call("visit-recovery",booked,{event:"Cancel appointment"});
  assert.equal(cancelled.appointment,"none");assert.equal(cancelled.paidSlot,null);
  for(const event of ["Slot taken","Reschedule","Patient no-show","Clinician no-show"])
    assert.equal(call("visit-recovery",booked,{event}).appointment,"none");
});
test("adult connection interruption, permission failure, reconnect and audio fallback never release care",()=>{
  for(const event of ["Connection lost","Camera permission denied","Audio unavailable"]){
    const interrupted=call("visit-recovery",adult,{event});
    assert.equal(interrupted.signal,"interrupted");
    assert.equal(interrupted.released,false);
    assert.equal(m.runSecondary("live-visit","release",interrupted).state.released,false);
    const reconnected=call("visit-recovery",interrupted,{event:"Reconnect"});
    assert.equal(reconnected.signal,"waiting");
    const fallback=call("visit-recovery",interrupted,{event:"Clinician-approved audio fallback"});
    assert.equal(fallback.signal,"audio-only");assert.equal(fallback.released,false);
  }
});
const verify=s=>call("guardian-dashboard",s,{authority:"Verified guardian · fixture"});
const dependent=(s,age="Adolescent",match="No existing match")=>call("add-dependent",s,{age,match});
const bookMinor=s=>call("pediatric-booking",s,{slot:"Thursday · 10:00 WAT",present:true});
test("guardian authority denied on direct jumps; duplicate resolution never links another patient",()=>{
  for(const authority of ["Pending verification","Funding only","Disputed or revoked"]){
    const s=call("guardian-dashboard",m.uiInitial,{authority});
    for(const key of ["minor-profile","pediatric-booking","minor-prescriptions","minor-labs","minor-school","minor-access-audit"]){
      assert.ok(m.accessFor(key,s),key);assert.deepEqual(m.screenRows(key,s),[],key);
    }
    assert.equal(m.accessFor("minor-emergency",s),null);
  }
  const s=dependent(verify(m.uiInitial),"Adolescent","Possible duplicate");
  assert.equal(s.duplicate,true);assert.equal(s.dependent,"");
  assert.match(m.accessFor("minor-profile",s),/Possible match/);
  assert.equal(dependent(s).dependent,"");
  assert.equal(dependent(m.runSecondary("add-dependent","resolve-duplicate",s).state).dependent,"Adolescent");
});
test("pediatric fixture requires guardian consent, adolescent assent and presence; separate signed release; revoke closes access",()=>{
  let s=dependent(verify(m.uiInitial));
  assert.equal(bookMinor(s).minorBooked,false);
  s=call("minor-consent",s,{consent:"Grant consultation consent",understood:true});
  assert.equal(bookMinor(s).minorBooked,false);
  s=call("adolescent-assent",s,{assent:"Assent given"});
  s=bookMinor(s);assert.equal(s.minorBooked,true);
  assert.equal(call("pediatric-waiting",s,{present:false}).minorSignal,"idle");
  s=call("pediatric-waiting",s,{present:true});assert.equal(s.minorSignal,"waiting");
  s=call("pediatric-live",s,{event:"Connect demo"});assert.equal(s.minorSignal,"connected");
  s=call("pediatric-live",s,{event:"Guardian disconnected"});assert.equal(s.minorSignal,"interrupted");
  assert.equal(call("pediatric-live",s,{event:"End demo call"}).minorSignal,"interrupted");
  s=call("pediatric-live",s,{event:"Reconnect guardian"});
  s=call("pediatric-live",s,{event:"Connect demo"});
  s=call("pediatric-live",s,{event:"End demo call"});assert.equal(s.minorSignal,"ended");
  assert.deepEqual(m.screenRows("pediatric-summary",s),[]);
  s=m.runSecondary("pediatric-live","minor-release",s).state;
  assert.equal(s.minorReleased,true);assert.equal(m.screenRows("pediatric-summary",s).length,1);
  s=call("minor-consent",s,{consent:"Dispute authority",understood:true});
  assert.equal(s.guardian,"disputed");assert.equal(s.minorBooked,false);assert.equal(s.dependent,"");
  assert.deepEqual(m.screenRows("pediatric-summary",s),[]);
});
test("shared recovery previews: reviewed vs critical result, lost-device and complaint privacy",()=>{
  assert.equal(m.recoveryModes.length,12);
  for(const mode of m.recoveryModes)assert.ok(m.recoveryCopy(mode).body);
  assert.ok(m.recoveryCopy("Offline").readonly);
  assert.ok(m.recoveryCopy("Forbidden").readonly);
  const recovered=call("account-recovery",m.uiInitial,{event:"Duplicate identity"});
  assert.equal(recovered.filters["account-recovery"],"Duplicate identity");
  assert.equal(recovered.signedIn,false);
  const critical=call("result-detail",m.uiInitial,{event:"Critical · contact workflow only"});
  assert.match(m.screenRows("result-detail",critical)[0].value,/No clinical result/);
  const corrected=call("result-detail",m.uiInitial,{event:"Corrected · same result history"});
  assert.match(m.screenRows("result-detail",corrected)[0].value,/Original retained/);
  assert.deepEqual(m.screenRows("complaint-status",call("complaint-status",m.uiInitial,{event:"Wrong account"})),[]);
  const sample=call("minor-growth",dependent(verify(m.uiInitial),"Child"),{event:"Height timeline"});
  assert.equal(m.growthSeries(sample).length,3);
  assert.deepEqual(m.growthSeries({...sample,guardian:"funding"}),[]);
});
