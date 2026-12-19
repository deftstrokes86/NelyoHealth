import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { access } from "node:fs/promises";
import { constants } from "node:fs";

const chromiumPath=process.env.NELYO_EXISTING_CHROMIUM;
if(chromiumPath)await access(chromiumPath,constants.X_OK);
const modulePath=process.env.NELYO_EXISTING_PLAYWRIGHT;
const {chromium}=await import(modulePath?pathToFileURL(modulePath).href:"playwright");
const html=process.argv[2];
if(!html)throw new Error("Pass the exported walkthrough HTML.");
const browser=await chromium.launch({executablePath:chromiumPath,headless:true});
try{
  for(const viewport of [{width:1280,height:900},{width:390,height:844}]){
    const context=await browser.newContext({viewport,offline:true});
    try {
      const page=await context.newPage();
      const errors=[];page.on("pageerror",err=>errors.push(err.message));
      await page.goto(pathToFileURL(resolve(html)).href);
      await page.getByRole("button",{name:"Start first-visit walkthrough"}).click();
      await page.getByLabel("Full name").fill("Example Browser Patient");
      await page.getByLabel("Demo email address").fill("demo@example.invalid");
      await page.getByLabel("Demo password",{exact:false}).first().fill("example-pass-1");
      await page.getByLabel("Confirm demo password").fill("mismatch-pass");
      await page.getByRole("checkbox").check();
      await page.getByRole("button",{name:"Create demo account"}).click();
      await page.getByText("The two demo passwords must match.").waitFor();
      await page.getByLabel("Demo password",{exact:false}).first().fill("example-pass-1");
      await page.getByLabel("Confirm demo password").fill("example-pass-1");
      await page.getByRole("button",{name:"Create demo account"}).click();
      await page.getByRole("heading",{name:"Verify email",exact:true}).waitFor();
      await page.getByLabel("Demo verification code").fill("123456");
      await page.getByRole("button",{name:"Verify demo email"}).click();
      await page.getByRole("heading",{name:"Welcome to your care"}).waitFor();
      assert.deepEqual(errors,[]);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    }finally{await context.close();}
  }
  console.log("Offline walkthrough Chromium smoke passed at 1280px and 390px.");
}finally{await browser.close();}
