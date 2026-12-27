import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import * as model from "./model.ts";
import * as web from "../../apps/patient-web/src/lib/patient-preview-model.ts";
import * as native from "../../apps/mobile/src/patient-preview-model.ts";

const syntheticPassword = randomUUID();
const examples={name:"Example Person",email:"patient.demo@example.invalid",password:syntheticPassword,confirm:syntheticPassword,
  code:"123456",reference:"SYN-ID-DEMO0001",notes:"Fictional note",history:"Fictional history",reason:"Routine follow-up",
  subject:"Example support subject",details:"Fictional request message",contact:"Example contact"};
function valid(form){
  return Object.fromEntries(form.fields.map(f=>[f.name,f.kind==="check"?true:f.kind==="select"?f.options[0]:examples[f.name]??"Example"]));
}
for(const [name,app] of [["Web",web],["shared iOS/Android",native]]) {
  test(name+" has 67 distinct primary interfaces and every related destination exists",()=>{
    assert.deepEqual(app.forms,model.forms);
    assert.equal(Object.keys(app.forms).length,67);
    assert.equal(new Set(Object.values(app.forms).map(f=>f.heading)).size,67);
    for(const screen of app.screens){
      const f=app.forms[screen.key];
      assert.ok(f.heading.length>=8&&f.primary.length>=6);
      assert.ok(f.fields.length||screen.key==="live-visit",screen.key);
      const fields=new Set();
      for(const field of f.fields){
        assert.ok(field.label.length);
        assert.ok(!fields.has(field.name));fields.add(field.name);
        if(field.kind==="select")assert.ok(field.options.length);
      }
      for(const link of f.links??[])assert.ok(app.findScreen(link.key),screen.key+":"+link.key);
    }
  });
  test(name+" executes every screen's primary action and validates all required empty forms",()=>{
    const ready={...app.uiInitial,identity:"approved",slot:"Tuesday · 10:30 WAT",intake:"Routine fixture",
      verified:true,careConsent:true,paidSlot:"Tuesday · 10:30 WAT",guardian:"verified",dependent:"Child",
      minorConsent:true,assent:"given",minorBooked:true};
    for(const [key,form] of Object.entries(app.forms)){
      const fixture={...ready,released:key==="summary",minorReleased:key==="pediatric-summary"};
      if(form.fields.some(f=>f.required)){
        const bad=app.submitForm(key,{},fixture);
        assert.ok(Object.keys(bad.errors??{}).length,key+" rejected blank");
        assert.equal(bad.state,fixture);
      }
      const good=app.submitForm(key,valid(form),fixture);
      assert.equal(good.errors,undefined,key+" executes");
      assert.ok(good.message.length,key);
      if(good.go)assert.ok(app.findScreen(good.go));
      assert.notEqual(good.state,fixture,key+" records outcome");
    }
  });
  test(name+" rejects bad synthetic values and proves the fresh demo first-visit sequence",()=>{
    const initial=app.uiInitial;
    const create=valid(app.forms["create-account"]);
    assert.ok(app.submitForm("create-account",{...create,email:"person@company.com",confirm:"not matching"},initial).errors.confirm);
    assert.ok(app.submitForm("create-account",{...create,email:"person@company.com"},initial).errors.email);
    let result=app.submitForm("create-account",create,initial);
    assert.equal(result.go,"verify-email");
    assert.ok(!JSON.stringify(result.state).includes(create.password));
    assert.equal(app.submitForm("verify-email",{code:"000000"},result.state).state.verified,false);
    result=app.submitForm("verify-email",{code:"123456"},result.state);
    assert.ok(result.state.verified);assert.equal(result.state.identity,"not-started");
    let s=app.submitForm("identity",{reference:"SYN-ID-DEMO0001"},result.state).state;
    assert.equal(s.identity,"pending");
    assert.match(app.submitForm("booking",valid(app.forms.booking),s).message,/identity review/);
    s=app.runSecondary("identity","revise",s).state;assert.equal(s.identity,"not-started");
    assert.ok(app.submitForm("identity",{reference:"1234567890"},s).errors.reference);
    s=app.submitForm("identity",{reference:"SYN-ID-DEMO0002"},s).state;
    s=app.runSecondary("identity","approve",s).state;
    assert.equal(s.identity,"approved");
    s=app.submitForm("availability",valid(app.forms.availability),s).state;
    assert.match(app.submitForm("booking",valid(app.forms.booking),s).message,/consent/);
    s=app.submitForm("consent-center",{scope:"Consultation participation",decision:"Grant in demo"},s).state;
    assert.match(app.submitForm("booking",valid(app.forms.booking),s).message,/payment fixture/);
    s=app.submitForm("checkout",{payment:"Self-pay preview"},s).state;
    s=app.submitForm("payment-recovery",{event:"Paid exact order"},s).state;
    s=app.submitForm("booking",valid(app.forms.booking),s).state;
    assert.equal(s.appointment,"booked");
    assert.equal(app.ctaFor("booking",s),null);
    assert.match(app.submitForm("booking",valid(app.forms.booking),s).message,/already booked/);
    assert.equal(app.submitForm("waiting-room",{ready:true},s).go,"live-visit");
    s=app.submitForm("live-visit",{},s).state;assert.equal(s.signal,"waiting");
    s=app.submitForm("live-visit",{},s).state;assert.equal(s.signal,"connected");
    s=app.runSecondary("live-visit","camera",s).state;assert.equal(s.camera,true);
    s=app.runSecondary("live-visit","microphone",s).state;assert.equal(s.microphone,true);
    s=app.submitForm("live-visit",{},s).state;
    assert.equal(s.signal,"ended");assert.equal(s.appointment,"booked");assert.equal(s.camera,false);assert.equal(s.microphone,false);
    assert.ok(app.accessFor("summary",s));
    assert.equal(app.submitForm("summary",{reviewed:true},s).state.summary,false);
    s=app.runSecondary("live-visit","release",s).state;
    assert.equal(app.submitForm("summary",{reviewed:true},s).state.summary,true);
  });
  test(name+" filters show empty/read states; sensitive demo entries are not retained",()=>{
    let s=app.uiInitial;
    s=app.submitForm("notifications",{filter:"Unread only"},s).state;
    assert.equal(app.screenRows("notifications",s).length,1);
    s=app.runSecondary("notifications","read",s).state;
    assert.equal(app.screenRows("notifications",s).length,0);
    assert.ok(app.emptyFor("notifications"));
    s=app.submitForm("notifications",{filter:"Read only"},s).state;
    assert.equal(app.screenRows("notifications",s)[0].label,"Read");
    s=app.submitForm("support",valid(app.forms.support),s).state;
    assert.ok(s.support);
    assert.ok(!JSON.stringify(s).includes(examples.details));
    assert.equal(app.submitForm("account",{task:"Sign out of demo"},s).state.email,"");
  });
}
