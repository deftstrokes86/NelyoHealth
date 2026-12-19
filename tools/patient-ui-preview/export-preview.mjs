import { readFile, writeFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

const path = process.argv[2];
if (!path) throw new Error("Provide an explicit output HTML path.");
const model = stripTypeScriptTypes(await readFile(new URL("./model.ts",import.meta.url),"utf8"),{mode:"strip"})
  .replace(/^export /gm,"");
const css=await readFile(new URL("../../apps/patient-web/app/patient-preview/preview.css",import.meta.url),"utf8");
const view=await readFile(new URL("./offline-view.js",import.meta.url),"utf8");

await writeFile(path,`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>NelyoHealth · Patient UI Walkthrough</title>
<meta name="robots" content="noindex,nofollow">
<style>
body{margin:0;background:#f6faf8}button,select{font:inherit} ${css}
.pv-wordmark small{font-size:11px}.pv-jump button{cursor:pointer}.pv-card h2{margin:0}.pv-status{overflow-wrap:anywhere}
.pv-picker{display:none}.pv-picker select{min-height:44px;width:100%;border:1px solid #aac6ba;border-radius:8px;background:#fff;color:#152d2a;padding:6px}
@media(max-width:770px){.pv-picker{display:grid;gap:7px;margin:14px 16px 0;font-size:13px;font-weight:700}.pv-sidebar{display:none}}
</style></head><body><div class="patient-preview">
<header class="pv-top"><div class="pv-wordmark"><span aria-hidden="true">✦</span> NelyoHealth <small>Patient workspace</small></div>
<div class="pv-top-actions"><a href="#emergency" class="pv-safety">Emergency guidance</a><button id="reset" class="pv-reset" type="button">Reset demo</button></div></header>
<div class="pv-notice"><strong>Offline UI walkthrough</strong><span>Fictional data · no network calls or live care</span></div>
<div class="pv-shell"><label class="pv-picker">Screen directory <select id="screen-choice"></select></label>
<nav id="directory" class="pv-sidebar" aria-label="Patient screens"></nav>
<main id="content" class="pv-main" aria-labelledby="pv-title"></main></div></div>
<noscript>This walkthrough needs JavaScript to switch among the fictional screens.</noscript>
<script>${model}\n${view}</script></body></html>`);
