"use client";

import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  accessFor,growthSeries,recoveryCopy,recoveryModes,ctaFor, draftsFor, emptyFor, findScreen, forms, groups, journey, runSecondary, screenRows,
  screens, secondaryActions, submitForm, uiInitial, patientPath, patientKeyFromPath, type UIResult, type Values, type RecoveryMode
} from "../../src/lib/patient-preview-model";

export function PatientWorkspace({ mode="walkthrough" }: { mode?: "walkthrough" | "app" }) {
  const router=useRouter();
  const pathname=usePathname();
  const appRoute=mode==="app";
  const routeKey=appRoute?patientKeyFromPath(pathname??""):null;
  const [key,setKey]=useState(()=>routeKey??"dashboard");
  const expectedNavigation=useRef<string|null>(null);
  const [state,setState]=useState(uiInitial);
  const [values,setValues]=useState<Values>({});
  const [errors,setErrors]=useState<Record<string,string>>({});
  const [notice,setNotice]=useState("");
  const [open,setOpen]=useState(false);
  const [scenario,setScenario]=useState<RecoveryMode|null>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  const feedback=useRef<HTMLParagraphElement>(null);
  const screen=findScreen(key)??screens[0]!;
  const form=forms[screen.key]!;
  const rows=screenRows(key,state), empty=emptyFor(key);
  const blocked=accessFor(key,state);
  const conditions=scenario?recoveryCopy(scenario):null;
  const readOnly=conditions?.readonly===true&&key!=="emergency"&&key!=="minor-emergency";
  const action=readOnly?null:ctaFor(key,state), secondary=readOnly?[]:secondaryActions(key,state);
  const step=journey.findIndex(x=>x===key);

  useEffect(()=>{
    if(appRoute)return;
    const sync=()=>{
      const target=window.location.hash.slice(1);
      setKey(findScreen(target)?target:"dashboard");
      setOpen(false);setScenario(null);
    };
    sync(); window.addEventListener("hashchange",sync);
    return ()=>window.removeEventListener("hashchange",sync);
  },[appRoute]);
  useEffect(()=>{
    if(!appRoute||!routeKey)return;
    if(expectedNavigation.current===routeKey)expectedNavigation.current=null;
    else{setNotice("");setScenario(null);}
    setKey(routeKey);
    setOpen(false);
  },[appRoute,routeKey]);
  useEffect(()=>{
    setValues(draftsFor(key,state));setErrors({});
    heading.current?.focus({preventScroll:true});
  },[key]); // Values are editable; state writes must not reset an in-flight form.

  function hrefFor(next:string){
    return appRoute?patientPath(next)??"/patient/dashboard":"#"+next;
  }
  function navigate(event:MouseEvent<HTMLAnchorElement>,next:string){
    if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    event.preventDefault();
    openScreen(next);
  }
  function openScreen(next:string,nextState=state,message="") {
    const path=patientPath(next);
    if(!path)return;
    if(appRoute){
      if(path!==pathname){expectedNavigation.current=next;router.push(path,{scroll:false});}
    } else window.location.hash=next;
    setKey(next);setValues(draftsFor(next,nextState));setErrors({});setNotice(message);setOpen(false);setScenario(null);
  }
  function edit(name:string,value:string|boolean) {
    setValues(previous=>({...previous,[name]:value}));
    setErrors(previous=>({...previous,[name]:""}));
  }
  function apply(result:UIResult) {
    setState(result.state);
    if(result.go){openScreen(result.go,result.state,result.message);return;}
    setNotice(result.message);setErrors(result.errors??{});
    if(result.errors)window.requestAnimationFrame(()=>feedback.current?.focus());
  }
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result=submitForm(key,values,state);
    apply(result);
    if(!result.errors && form.fields.some(f=>f.kind==="password"))
      setValues(previous=>({...previous,password:"",confirm:""}));
  }
  function reset() {
    setState(uiInitial);
    openScreen("dashboard",uiInitial,"Synthetic preview reset.");
  }

  if (appRoute && !routeKey) return null;
  return <div className="patient-preview">
    <header className="pv-top">
      <div className="pv-wordmark"><span aria-hidden="true">✦</span> NelyoHealth <small>Patient workspace</small></div>
      <div className="pv-top-actions">
        <a href={hrefFor("emergency")} className="pv-safety" onClick={event=>navigate(event,"emergency")}>Emergency guidance</a>
        <button type="button" className="pv-reset" onClick={reset}>Reset demo</button>
      </div>
    </header>
    <div className="pv-notice">
      <strong>{appRoute?"Local app workspace · synthetic":"Local UI demo"}</strong><span>Use invented information only. No email, booking, payment or clinical service is connected here.</span>
    </div>
    <div className="pv-shell">
      <button className="pv-menu" type="button" aria-controls="patient-preview-menu" aria-expanded={open}
        onClick={()=>setOpen(x=>!x)}>{open?"Hide screens":`Browse all ${screens.length} screens`}</button>
      <nav id="patient-preview-menu" className={`pv-sidebar ${open?"pv-visible":""}`} aria-label="Patient screen directory">
        <div className="pv-side-heading">Screen directory <span>{screens.length}</span></div>
        {groups.map(group=><div className="pv-group" key={group}>
          <h2>{group}</h2>
          <ul>{screens.filter(x=>x.group===group).map(entry=><li key={entry.key}>
            <a href={hrefFor(entry.key)} aria-current={entry.key===key?"page":undefined}
              onClick={event=>navigate(event,entry.key)}>{entry.title}</a>
          </li>)}</ul>
        </div>)}
      </nav>
      <section className="pv-main" aria-labelledby="pv-title">
        <div className="pv-breadcrumb">PATIENT WORKSPACE <span aria-hidden="true">/</span> {screen.group.toUpperCase()}</div>
        <div className="pv-hero"><div><span className="pv-flag">Synthetic walkthrough</span>
          <h1 id="pv-title" tabIndex={-1} ref={heading}>{screen.title}</h1><p>{screen.intro}</p></div>
          <span className="pv-mark" aria-hidden="true">✦</span>
        </div>
        <div className="pv-jump">
          <button type="button" onClick={()=>openScreen("create-account")}>Start first-visit walkthrough</button>
          {step>=0 && <span>Step {step+1} of {journey.length}</span>}
        </div>
        <section className="pv-card" aria-labelledby="pv-task">
          <h2 id="pv-task">{form.heading}</h2>
          {(form.help||screen.note)&&<p className="pv-detail">{form.help??screen.note}</p>}
          {blocked&&<p className="pv-guard" role="status">{blocked}</p>}
          <details className="pv-recovery">
            <summary>Test a screen state</summary>
            <label htmlFor="pv-recovery-state">Synthetic state</label>
            <select id="pv-recovery-state" value={scenario??""} onChange={e=>setScenario((e.target.value||null) as RecoveryMode|null)}>
              <option value="">Normal demo</option>{recoveryModes.map(mode=><option key={mode}>{mode}</option>)}
            </select>
            {conditions&&<><p role="status"><strong>{scenario}:</strong> {conditions.body}</p>
              <button type="button" className="pv-secondary" onClick={()=>setScenario(null)}>{conditions.retry}</button></>}
          </details>
          {key==="minor-growth"&&!readOnly&&growthSeries(state).length>0&&<figure className="pv-growth">
            <figcaption>Fictional series · illustrative units, not medical thresholds</figcaption>
            {growthSeries(state).map(x=><div key={x.label}><span>{x.label}</span>
              <progress max={100} value={x.value} aria-label={x.label+" fictional index"}/><span>{x.value}</span></div>)}
          </figure>}
          {!readOnly&&rows.length>0?<dl className="pv-context">{rows.map(item=><div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>:
            empty&&<p className="pv-empty">{empty}</p>}
          {notice&&<p ref={feedback} tabIndex={-1} className="pv-output" role={Object.values(errors).some(Boolean)?"alert":"status"}>{notice}</p>}
          {action&&<form className="pv-form" onSubmit={submit} noValidate autoComplete="off" key={key}>
            {form.fields.map(f=>{
              const id=`pv-${key}-${f.name}`, error=errors[f.name];
              const described=[f.hint?`${id}-hint`:"",error?`${id}-error`:""].filter(Boolean).join(" ")||undefined;
              const val=String(values[f.name]??"");
              const common={id,name:f.name,required:f.required,"aria-invalid":error?true:undefined,"aria-describedby":described};
              return <div className="pv-field" key={f.name}>
                {f.kind==="check"?<label className="pv-check" htmlFor={id}><input {...common} type="checkbox"
                  checked={values[f.name]===true} onChange={e=>edit(f.name,e.target.checked)}/><span>{f.label}</span></label>:
                  <><label htmlFor={id}>{f.label}{f.required&&<span className="pv-required" aria-hidden="true"> *</span>}</label>
                  {f.kind==="select"?<select {...common} value={val} onChange={e=>edit(f.name,e.target.value)}>
                    <option value="">Select an option</option>{f.options?.map(o=><option key={o}>{o}</option>)}
                  </select>:f.kind==="multiline"?<textarea {...common} value={val} rows={3} maxLength={500}
                    onChange={e=>edit(f.name,e.target.value)}/>:<input {...common}
                    type={f.kind==="password"?"password":f.kind==="email"?"email":"text"}
                    inputMode={f.kind==="code"?"numeric":undefined} maxLength={f.kind==="code"?6:100}
                    autoComplete={f.kind==="password"?"new-password":"off"} spellCheck={false}
                    value={val} onChange={e=>edit(f.name,e.target.value)}/>}</>}
                {f.hint&&<small id={`${id}-hint`}>{f.hint}</small>}
                {error&&<small className="pv-error" id={`${id}-error`}>{error}</small>}
              </div>;
            })}
            <button className="pv-primary" type="submit">{action}</button>
          </form>}
          {secondary.length>0&&<div className="pv-actions">{secondary.map(x=><button key={x.id} type="button"
            className="pv-secondary" onClick={()=>apply(runSecondary(key,x.id,state))}>{x.label}</button>)}</div>}
          <nav aria-label="Related screens" className="pv-related">
            {form.links?.map(x=><a key={x.key} href={hrefFor(x.key)}
              onClick={event=>navigate(event,x.key)}>{x.label}</a>)}
            {key==="booking"&&state.appointment==="booked"&&<a href={hrefFor("waiting-room")}
              onClick={event=>navigate(event,"waiting-room")}>Open waiting room</a>}
          </nav>
          {screen.liveWeb&&<p className="pv-existing"><a href={screen.liveWeb}>Open the existing local web page</a> (separate from this demo)</p>}
        </section>
        <p className="pv-footer">Screen {screen.id} · Demo data resets on reload; nothing is sent or saved to a live system.</p>
      </section>
    </div>
  </div>;
}
