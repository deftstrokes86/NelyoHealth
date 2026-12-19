import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import { constants } from "node:fs";
import { pathToFileURL } from "node:url";
import { screens, patientPath } from "./model.ts";

const addr=new URL(process.env.NELYO_EXISTING_PATIENT_ORIGIN??"http://127.0.0.1:3000");
assert.ok(addr.protocol==="http:"&&addr.hostname==="127.0.0.1"&&!addr.username&&!addr.password);
const disabled=process.argv.includes("--disabled");
const checks=disabled?["/patient","/patient/dashboard","/patient/guardian-dashboard","/patient-preview"]:
  screens.map(s=>patientPath(s.key));
for(const path of checks){
  const result=await fetch(new URL(path,addr),{signal:AbortSignal.timeout(5000),redirect:"manual"});
  assert.equal(result.status,disabled?404:200,path);
}
assert.equal((await fetch(new URL("/patient/not-in-inventory",addr),{signal:AbortSignal.timeout(5000)})).status,404);
if(disabled){console.log("Both local workspace entrances and a guardian direct link returned 404.");process.exit(0);}
const executablePath=process.env.NELYO_EXISTING_CHROMIUM;
if(executablePath)await access(executablePath,constants.X_OK);
const modulePath=process.env.NELYO_EXISTING_PLAYWRIGHT;
const {chromium}=await import(modulePath?pathToFileURL(modulePath).href:"playwright");
const browser=await chromium.launch({executablePath,headless:true});
try{
  for(const viewport of [{width:1280,height:900},{width:390,height:844}]){
    const ctx=await browser.newContext({viewport});
    await ctx.route("**/*",route=>new URL(route.request().url()).origin===addr.origin?route.continue():route.abort());
    try {
      const page=await ctx.newPage(),errors=[];page.on("pageerror",err=>errors.push(err.message));
      const at=path=>new URL(path,addr).href;
      await page.goto(at("/patient/guardian-dashboard"));
      await page.getByRole("heading",{name:"Guardian dashboard",exact:true}).waitFor();
      await page.getByRole("link",{name:"Add fictional dependent"}).click();
      await page.waitForURL(at("/patient/add-dependent"));
      await page.getByText(/Verified fictional guardian authority is required/).waitFor();
      await page.getByRole("link",{name:"Guardian dashboard",exact:true}).last().click();
      await page.getByLabel("Authority state").selectOption("Verified guardian · fixture");
      await page.getByRole("button",{name:"Apply guardian fixture"}).click();
      await page.getByRole("link",{name:"Add fictional dependent"}).click();
      await page.getByRole("button",{name:"Save dependent fixture"}).waitFor();
      await page.reload();
      await page.getByText(/Verified fictional guardian authority is required/).waitFor();
      await page.getByRole("link",{name:"Emergency guidance",exact:true}).first().click();
      await page.waitForURL(at("/patient/emergency"));
      await page.getByRole("heading",{name:"Emergency guidance",exact:true}).waitFor();
      assert.deepEqual(errors,[]);
    }finally{await ctx.close();}
  }
  console.log("All named web screens responded. Direct navigation, in-memory state, reload and emergency smoke passed at two widths.");
}finally{await browser.close();}
