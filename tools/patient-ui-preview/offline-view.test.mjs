import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";
import { test } from "node:test";

test("offline markup renders all 67 task layouts and exercises form submits and navigation",()=>{
  const focused=[];
  function fakeElement(){
    return {value:"",innerHTML:"",handlers:{},children:{},
      addEventListener(name,fn){this.handlers[name]=fn;},
      querySelector(key){return this.children[key]??={focus(){focused.push(key);},textContent:""};}
    };
  }
  const root=fakeElement(),directory=fakeElement(),jump=fakeElement(),reset=fakeElement();
  const window=fakeElement(),location={hash:""};
  const document={querySelector(selector){return {"#content":root,"#directory":directory,"#screen-choice":jump,"#reset":reset}[selector];}};
  class FormData { constructor(values){this.values=values;} get(key){return this.values[key]??null;} has(key){return Object.hasOwn(this.values,key);} }
  const model=stripTypeScriptTypes(readFileSync(new URL("./model.ts",import.meta.url),"utf8"),{mode:"strip"}).replace(/^export /gm,"");
  const view=readFileSync(new URL("./offline-view.js",import.meta.url),"utf8");
  runInNewContext(model+"\n"+view,{document,window,location,FormData},{timeout:1000});
  const keys=[...jump.innerHTML.matchAll(/<option value="([^"]+)"/g)].map(x=>x[1]);
  assert.equal(keys.length,67);
  const go=key=>{jump.value=key;jump.handlers.change();};
  const submit=values=>root.handlers.submit({target:values,preventDefault(){}});
  const click=data=>root.handlers.click({target:{closest:()=>({dataset:data})}});
  for(const key of keys){
    go(key);
    assert.match(root.innerHTML,/<h1 id="pv-title"/);
    if(/class="pv-guard"/.test(root.innerHTML))assert.doesNotMatch(root.innerHTML,/<form class="pv-form"/);
    else assert.match(root.innerHTML,/<form class="pv-form"/);
    assert.match(directory.innerHTML,new RegExp('href="#'+key+'" aria-current="page"'));
    assert.doesNotMatch(root.innerHTML,/<h2[^>]*>At a glance/);
    const ids=[...root.innerHTML.matchAll(/\bid="([^"]+)"/g)].map(match=>match[1]);
    assert.equal(new Set(ids).size,ids.length,key+" has unique IDs");
    for(const [,control] of root.innerHTML.matchAll(/<(?:input|select|textarea)\b[^>]*\bid="([^"]+)"/g)){
      assert.ok(root.innerHTML.includes('for="'+control+'"'),key+" labels "+control);
    }
    for(const [,refs] of root.innerHTML.matchAll(/\baria-(?:describedby|labelledby)="([^"]+)"/g)){
      for(const ref of refs.split(/\s+/))assert.ok(ids.includes(ref),key+" resolves "+ref);
    }
    assert.equal(focused.at(-1),"#pv-title");

  }
  go("create-account");
  for(const field of ["name","email","password","confirm","adult"])
    assert.match(root.innerHTML,new RegExp('id="pv-create-account-'+field+'"'));
  submit({name:"Fictional Person",email:"valid@example.invalid",password:"demo-pass",confirm:"bad",adult:true});
  assert.match(root.innerHTML,/aria-invalid="true"/);assert.match(root.innerHTML,/must match/);
  assert.doesNotMatch(root.innerHTML,/demo-pass/);
  assert.match(root.innerHTML,/role="alert"/);
  assert.match(root.innerHTML,/aria-describedby="[^"]*pv-create-account-confirm-error/);
  assert.equal(focused.at(-1),"#pv-feedback");
  root.handlers.change({target:{name:"scenario",value:"Offline"}});
  assert.match(root.innerHTML,/<strong>Offline:/);
  assert.doesNotMatch(root.innerHTML,/<form class="pv-form"/);
  click({retry:""});
  assert.match(root.innerHTML,/<form class="pv-form"/);
  assert.equal(focused.at(-1),"#pv-recovery-state");
  submit({name:"Fictional Person",email:"valid@example.invalid",password:"demo-pass",confirm:"demo-pass",adult:true});
  assert.match(root.innerHTML,/<h1[^>]*>Verify email/);
  submit({code:"000000"});assert.match(root.innerHTML,/Use the demo code 123456/);
  submit({code:"123456"});assert.match(root.innerHTML,/<h1[^>]*>Welcome to your care/);
  go("booking");submit({reason:"Demo",confirmed:true});assert.match(root.innerHTML,/fictional identity review/);
  go("identity");submit({reference:"SYN-ID-DEMO0001"});assert.match(root.innerHTML,/Pending review/);
  click({secondary:"approve"});assert.match(root.innerHTML,/Approved in demo/);
  go("consent-center");submit({scope:"Consultation participation",decision:"Grant in demo"});
  go("availability");submit({clinician:"Demo clinician A",slot:"Tuesday · 10:30 WAT"});
  submit({payment:"Self-pay preview"});submit({event:"Paid exact order"});
  submit({reason:"Demo follow-up",confirmed:true});assert.match(root.innerHTML,/Demo appointment confirmed/);
  assert.match(root.innerHTML,/Open waiting room/);
  go("waiting-room");submit({ready:true});submit({});submit({});
  assert.match(root.innerHTML,/Connected in demo/);
  click({secondary:"camera"});assert.match(root.innerHTML,/On in demo/);
  submit({});assert.match(root.innerHTML,/did not sign or complete/);
  go("summary");assert.match(root.innerHTML,/No signed follow-up/);
  go("live-visit");click({secondary:"release"});assert.match(root.innerHTML,/Clinic.*approved sample/);
  go("notifications");submit({filter:"Unread only"});click({secondary:"read"});
  assert.match(root.innerHTML,/No matching updates/);
  reset.handlers.click();assert.match(root.innerHTML,/Demo reset/);
});
