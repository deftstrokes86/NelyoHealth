import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
assert.equal(process.env.NELYO_DEPLOYMENT_ENV, "local");
assert.ok(!process.env.RENDER);
const root=process.cwd(),children=[];
const apps=[
 {app:"provider-web",port:4393,label:"Open clinician schedule",expected:"/sign-in"},
 {app:"admin-web",port:4394,label:"Open operator workspace",expected:"/operations"},
 {app:"organization-web",port:4395,label:"Open organization home",expected:"/"}
];
let browser;
try{
 for(const app of apps){
   const child=spawn(process.execPath,["node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p",String(app.port)],{cwd:join(root,"apps",app.app),env:{...process.env,NELYO_DEPLOYMENT_ENV:"local",NELYO_API_BASE_URL:"http://127.0.0.1:49999",HOST:"127.0.0.1"},stdio:["ignore","ignore","inherit"]});
   children.push(child);
 }
 browser=await chromium.launch({executablePath:process.env.NELYO_TEST_CHROMIUM});
 for(const app of apps){
   const origin="http://127.0.0.1:"+app.port;
   for(let i=0;i<60;i++){try{if((await fetch(origin+"/")).ok)break}catch{}await new Promise(r=>setTimeout(r,250));}
   const context=await browser.newContext({viewport:{width:390,height:844}});
   try{
    await context.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const page=await context.newPage();
    const missing=await page.goto(origin+"/legitimate-missing-destination");
    assert.equal(missing.status(),404);
    await page.getByRole("heading",{name:/This page couldn.t be found/}).waitFor();
    assert.equal(await page.locator("main").count(),1);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    const audit=await new AxeBuilder({page}).include("main").analyze();
    assert.deepEqual(audit.violations.map(v=>v.id),[]);
    await page.getByRole("link",{name:app.label}).click();
    await page.waitForURL(origin+app.expected);
    console.log(app.app+": genuine 404 recovery link, responsive accessibility and destination passed.");
   }finally{await context.close();}
 }
}finally{
 await browser?.close();
 for(const child of children)child.kill();
}
