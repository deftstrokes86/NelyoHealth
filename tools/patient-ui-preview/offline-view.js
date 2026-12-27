// export-preview.mjs concatenates the stripped model.ts before this classic script.
/* global uiInitial:readonly, groups:readonly, screens:readonly, findScreen:readonly, forms:readonly, journey:readonly, screenRows:readonly, emptyFor:readonly, accessFor:readonly, recoveryCopy:readonly, ctaFor:readonly, recoveryModes:readonly, growthSeries:readonly, secondaryActions:readonly, draftsFor:readonly, submitForm:readonly, runSecondary:readonly */
const root=document.querySelector("#content");
const directory=document.querySelector("#directory");
const jump=document.querySelector("#screen-choice");
const txt=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let active="dashboard",state={...uiInitial},values={},notice="",errors={},scenario=null,statesOpen=false;
jump.innerHTML=groups.map(group=>`<optgroup label="${txt(group)}">${screens
  .filter(x=>x.group===group).map(x=>`<option value="${x.key}">${txt(x.title)}</option>`).join("")}</optgroup>`).join("");

function fieldMarkup(field,key){
  const id="pv-"+key+"-"+field.name,error=errors[field.name],val=txt(values[field.name]);
  const hint=field.hint?`<small id="${id}-hint">${txt(field.hint)}</small>`:"";
  const invalid=error?`<small class="pv-error" id="${id}-error">${txt(error)}</small>`:"";
  const desc=[field.hint?id+"-hint":null,error?id+"-error":null].filter(Boolean).join(" ");
  const attrs=`id="${id}" name="${field.name}" ${field.required?"required":""} ${error?'aria-invalid="true"':""}
    ${desc?`aria-describedby="${desc}"`:""}`;
  if(field.kind==="check")
    return `<div class="pv-field"><label class="pv-check" for="${id}"><input ${attrs} type="checkbox"
      ${values[field.name]===true?"checked":""}><span>${txt(field.label)}</span></label>${hint}${invalid}</div>`;
  const control=field.kind==="select"?`<select ${attrs}><option value="">Select an option</option>${
    field.options.map(o=>`<option value="${txt(o)}" ${values[field.name]===o?"selected":""}>${txt(o)}</option>`).join("")}</select>`:
    field.kind==="multiline"?`<textarea ${attrs} rows="3" maxlength="500">${val}</textarea>`:
      `<input ${attrs} value="${field.kind==="password"?"":val}" type="${field.kind==="password"?"password":field.kind==="email"?"email":"text"}"
      ${field.kind==="code"?'inputmode="numeric" maxlength="6"':'maxlength="100"'}
      autocomplete="${field.kind==="password"?"new-password":"off"}" spellcheck="false">`;
  return `<div class="pv-field"><label for="${id}">${txt(field.label)}${field.required?'<span class="pv-required" aria-hidden="true"> *</span>':""}</label>${control}${hint}${invalid}</div>`;
}
function show(){
  const screen=findScreen(active), form=forms[active], step=journey.indexOf(screen.key);
  const rows=screenRows(active,state),empty=emptyFor(active),blocked=accessFor(active,state);
  const conditions=scenario?recoveryCopy(scenario):null;
  const readOnly=conditions?.readonly===true&&active!=="emergency"&&active!=="minor-emergency";
  const action=readOnly?null:ctaFor(active,state);
  jump.value=active;
  directory.innerHTML="<div class='pv-side-heading'>Screen directory <span>"+screens.length+"</span></div>"+
    groups.map(group=>`<div class="pv-group"><h2>${group}</h2><ul>${screens.filter(s=>s.group===group)
      .map(s=>`<li><a href="#${s.key}" ${active===s.key?'aria-current="page"':''}>${txt(s.title)}</a></li>`).join("")}</ul></div>`).join("");
  root.innerHTML=`<div class="pv-breadcrumb">PATIENT WORKSPACE / ${txt(screen.group.toUpperCase())}</div>
    <div class="pv-hero"><div><span class="pv-flag">Offline synthetic UI</span>
      <h1 id="pv-title" tabindex="-1">${txt(screen.title)}</h1><p>${txt(screen.intro)}</p></div>
      <span class="pv-mark" aria-hidden="true">✦</span></div>
    <div class="pv-jump"><button type="button" data-jump="create-account">Start first-visit walkthrough</button>
      ${step>=0?"<span>Step "+(step+1)+" of "+journey.length+"</span>":""}</div>
    <section class="pv-card" aria-labelledby="pv-task">
      <h2 id="pv-task">${txt(form.heading)}</h2>
      ${form.help||screen.note?`<p class="pv-detail">${txt(form.help??screen.note)}</p>`:""}
      ${blocked?`<p role="status" class="pv-guard">${txt(blocked)}</p>`:""}
      <details class="pv-recovery" ${statesOpen||scenario?"open":""}><summary>Test a screen state</summary>
      <label for="pv-recovery-state">Synthetic state</label>
      <select id="pv-recovery-state" name="scenario"><option value="">Normal demo</option>${recoveryModes.map(mode=>
        `<option value="${txt(mode)}" ${scenario===mode?"selected":""}>${txt(mode)}</option>`).join("")}</select>
      ${conditions?`<p role="status"><strong>${txt(scenario)}:</strong> ${txt(conditions.body)}</p>
        <button type="button" class="pv-secondary" data-retry>${txt(conditions.retry)}</button>`:""}</details>
      ${active==="minor-growth"&&!readOnly&&growthSeries(state).length?`<figure class="pv-growth">
        <figcaption>Fictional series · illustrative units</figcaption>${growthSeries(state).map(x=>
          `<div><span>${txt(x.label)}</span><progress max="100" value="${x.value}" aria-label="${txt(x.label)} fictional index"></progress><span>${x.value}</span></div>`).join("")}</figure>`:""}
      ${!readOnly&&rows.length?`<dl class="pv-context">${rows.map(i=>`<div><dt>${txt(i.label)}</dt><dd>${txt(i.value)}</dd></div>`).join("")}</dl>`:
        empty?`<p class="pv-empty">${txt(empty)}</p>`:""}
      ${notice?`<p id="pv-feedback" class="pv-output" tabindex="-1" role="${Object.keys(errors).length?"alert":"status"}">${txt(notice)}</p>`:""}
      ${action?`<form class="pv-form" novalidate autocomplete="off">
          ${form.fields.map(f=>fieldMarkup(f,active)).join("")}<button class="pv-primary" type="submit">${txt(action)}</button>
        </form>`:""}
      <div class="pv-actions">${(readOnly?[]:secondaryActions(active,state)).map(x=>`<button type="button" class="pv-secondary" data-secondary="${x.id}">${txt(x.label)}</button>`).join("")}</div>
      <nav aria-label="Related screens" class="pv-related">
       ${(form.links??[]).map(x=>`<a href="#${x.key}">${txt(x.label)}</a>`).join("")}
       ${active==="booking"&&state.appointment==="booked"?'<a href="#waiting-room">Open waiting room</a>':""}
      </nav>
    </section><p class="pv-footer">Screen ${screen.id} · No network calls. Demo state clears on reload.</p>`;
}
function go(key,message=""){
  if(!findScreen(key))return;
  active=key;notice=message;errors={};values=draftsFor(key,state);scenario=null;statesOpen=false;
  location.hash=key;
  show();
  root.querySelector("#pv-title")?.focus({preventScroll:true});
}
function apply(result){
  state=result.state;
  if(result.go){go(result.go,result.message);return;}
  errors=result.errors??{};notice=result.message;
  // Never rehydrate a password field after any submission.
  for(const f of forms[active].fields)if(f.kind==="password")delete values[f.name];
  show();
  root.querySelector("#pv-feedback")?.focus({preventScroll:true});
}
function edit(event){
  const input=event.target;
  if(!forms[active].fields.some(f=>f.name===input.name))return;
  values[input.name]=input.type==="checkbox"?input.checked:input.value;
}
root.addEventListener("input",edit);
root.addEventListener("change",event=>{
  if(event.target.name==="scenario"){
    scenario=recoveryModes.includes(event.target.value)?event.target.value:null;
    statesOpen=true;show();root.querySelector("#pv-recovery-state")?.focus();return;
  }
  edit(event);
});
root.addEventListener("submit",event=>{
  event.preventDefault();
  // Read the form itself so autofill and keyboard submit work without input events.
  const data=new FormData(event.target);
  const actual={};
  for(const f of forms[active].fields)actual[f.name]=f.kind==="check"?data.has(f.name):String(data.get(f.name)??"");
  values=actual;
  apply(submitForm(active,values,state));
});
root.addEventListener("click",event=>{
  const button=event.target.closest("button");
  if(!button)return;
  if(button.dataset.jump){go(button.dataset.jump);return;}
  if("retry" in button.dataset){scenario=null;statesOpen=true;show();root.querySelector("#pv-recovery-state")?.focus();return;}
  if(button.dataset.secondary)apply(runSecondary(active,button.dataset.secondary,state));
});
jump.addEventListener("change",()=>go(jump.value));
document.querySelector("#reset").addEventListener("click",()=>{state={...uiInitial};go("dashboard","Demo reset.");});
window.addEventListener("hashchange",()=>{
  const key=location.hash.slice(1);
  if(key!==active&&findScreen(key))go(key);
});
go(findScreen(location.hash.slice(1))?location.hash.slice(1):"dashboard");
