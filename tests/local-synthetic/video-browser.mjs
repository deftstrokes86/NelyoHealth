import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { stripTypeScriptTypes } from "node:module";
import { createLocalVideoRooms } from "../../apps/api/src/local-synthetic/local-video-room.ts";

const modulePath = process.env.NELYO_EXISTING_PLAYWRIGHT;
const { chromium } = await import(modulePath ? pathToFileURL(modulePath).href : "playwright");
const src = stripTypeScriptTypes(await readFile(
  new URL("../../packages/ui-foundation/src/local-video-peer.ts", import.meta.url),"utf8"
), {mode:"strip"});
const rooms = createLocalVideoRooms();
const appointment = "fixture-first-visit";
let status = "confirmed";
function page(side) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Local media fixture</title>
  <h1>${side} synthetic visit</h1><p id="state">Not connected</p>
  <video id="local" muted autoplay playsinline></video>
  <video id="remote" muted autoplay playsinline></video>
  <button id="start">Start video</button><button id="end">End video</button>
  <script type="module">
  import {localVideoPeer} from "/peer.js";
  const side=${JSON.stringify(side)};
  const peer=localVideoPeer({side,
    local:s=>document.querySelector("#local").srcObject=s,
    remote:s=>document.querySelector("#remote").srcObject=s,
    state:s=>document.querySelector("#state").textContent=s,
    signal:async command=>{
      const r=await fetch("/signal/${appointment}",{
        method:command?"POST":"GET",credentials:"same-origin",
        ...(command?{headers:{"content-type":"application/json"},body:JSON.stringify(command)}:{})
      });
      if(!r.ok) throw new Error("Video is unavailable for this appointment.");
      return (await r.json()).data;
    }
  });
  document.querySelector("#start").onclick=()=>peer.start();
  document.querySelector("#end").onclick=()=>peer.stop();
  document.body.dataset.ready="1";
  </script></html>`;
}
const server = createServer(async (req,res)=>{
  res.setHeader("cache-control","no-store");
  if (req.url==="/peer.js") { res.setHeader("content-type","text/javascript");res.end(src);return; }
  if (req.url==="/clinician" || req.url==="/patient" || req.url==="/unassigned") {
    const side=req.url.slice(1);
    res.setHeader("set-cookie",`fixture=${side}; HttpOnly; SameSite=Strict; Path=/`);
    res.setHeader("content-type","text/html; charset=UTF-8");
    res.end(page(side));return;
  }
  const side=req.headers.cookie?.split("=").at(-1);
  if (req.url!=="/signal/"+appointment || status!=="checked-in" || !["patient","clinician"].includes(side)) {
    res.writeHead(404).end();return;
  }
  let outcome;
  if(req.method==="POST"){
    let raw="";
    for await (const data of req) raw+=data;
    outcome=rooms.write(appointment,side,JSON.parse(raw));
  } else outcome=rooms.read(appointment);
  if(typeof outcome==="string"){res.writeHead(409).end();return;}
  res.setHeader("content-type","application/json");res.end(JSON.stringify({data:outcome}));
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
let browser;
try {
  const origin = "http://127.0.0.1:"+server.address().port;
  browser=await chromium.launch({headless:true,executablePath:process.env.NELYO_EXISTING_CHROMIUM || undefined,
    args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream","--no-sandbox","--disable-background-networking"]});
  const make=async (side,view={},reject=false)=>{
    const context=await browser.newContext(view);
    if(reject) await context.addInitScript(()=>Object.defineProperty(navigator.mediaDevices,"getUserMedia",{
      value:async()=>{throw new DOMException("Denied by fixture","NotAllowedError");}
    }));
    const tab=await context.newPage();
    await tab.goto(origin+"/"+side);
    await tab.waitForSelector('body[data-ready="1"]');
    return tab;
  };
  const doctor=await make("clinician",{viewport:{width:1280,height:800}});
  const patient=await make("patient",{viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const stranger=await make("unassigned");
  const denied=await make("clinician",{},true);
  const state=(tab,text)=>tab.waitForFunction(t=>document.querySelector("#state").textContent.includes(t),text,{timeout:14000});
  await doctor.click("#start");await state(doctor,"unavailable");
  status="checked-in";
  await stranger.click("#start");await state(stranger,"unavailable");
  await denied.click("#start");await state(denied,"permission was denied");
  await patient.click("#start");await state(patient,"Wait for the clinician");
  async function connect() {
    await doctor.click("#start");await state(doctor,"Waiting for the patient");
    await patient.click("#start");
    await Promise.all([state(doctor,"Video connected"),state(patient,"Video connected")]);
    for(const t of [doctor,patient]) await t.waitForFunction(()=>{
      const el=document.querySelector("#remote");
      return el.videoWidth>0 && el.srcObject.getAudioTracks().length===1 &&
        el.srcObject.getVideoTracks().length===1 && el.currentTime>0;
    },null,{timeout:12000});
  }
  await connect();
  await patient.click("#end");
  await Promise.all([state(patient,"Video ended"),state(doctor,"Video ended")]);
  assert.equal(status,"checked-in");
  for(const t of [doctor,patient]) assert.equal(await t.$eval("#local",el=>el.srcObject===null),true);
  await connect();
  status="completed"; // Separate mock clinical action, never caused by media.
  await Promise.all([state(patient,"could not be verified"),state(doctor,"could not be verified")]);
  console.log("PASS: two Chromium tabs received fake audio/video on the fixture appointment; off-schedule and unassigned denied, camera denial, hang-up and rejoin, clinical completion terminates media independently.");
} finally {
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}
