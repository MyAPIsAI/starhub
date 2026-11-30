import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
const browser = await chromium.launch({channel:"chrome",headless:true});
const base="http://127.0.0.1:5193";
async function open(mode,language="zh"){
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 await context.addInitScript(language=>localStorage.setItem("xy-language",language),language);
 const page=await context.newPage(); page.setDefaultTimeout(12000); await page.addInitScript(()=>Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async text=>{window.__copied=text;}}}));
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 let calls=0; const payloads=[];
 await page.route("**/api/**",async route=>{
  const p=new URL(route.request().url()).pathname;
  if(!p.startsWith("/api/")) return route.continue(); let data=[], status=200;
  if(p==="/api/user/self") data={id:7,username:"analysis-fixture",role:mode==="root"?100:1,group:"default",status:1,language};
  else if(p==="/api/public/region") data={id:"fixture",default_language:language,supported_languages:["zh","en","ar"],feature_flags:{},timezone:"UTC"};
  else if(p==="/api/user/usage") data=mode==="failed"?{items:[{date:"2026-11-30",requests:5,quota:0,quota_nano:"0",prompt_tokens:0,completion_tokens:0,success_count:0,failed_count:5}],by_model:[{date:"2026-11-30",model:"",requests:5,quota:0,quota_nano:"0",prompt_tokens:0,completion_tokens:0}]}:{items:[],by_model:[]};
  else if(p==="/api/log") data={items:[{id:1,user_id:7,token_id:1,token_name:"fixture",channel_id:8,model:"fixture-model",requested_model:"fixture-model",status:1,created_at:Math.floor(Date.now()/1000),quota:0,quota_nano:"12345",unfunded_quota:0,prompt_tokens:7,completion_tokens:3,duration_ms:100,used_channels:"8",request_id:"fixture-request",routing_trace:{schema:"routing_trace_v1",attempts:[{attempt_id:"attempt-id",node:"gateway-node",channel_id:"8",model:"fixture-model",group:"qa-1127-e2e",stage:"normal",selection:"scored_instance",resource_id:"selected-resource",snapshot_version:"snapshot-v1",snapshot_checksum:"sha256:fixture",publication_id:"2",source_count:1,sources:[{kind:"inventory",resource_id:"source-resource",source_channel_id:"8",snapshot_id:"inventory-v1",sequence:"2"}],sent:true,status:200,outcome:"success"}]},billing_details:{schema:"billing_details_v1",available:true,group:"qa-1127-e2e",mode:"tokens",price_version:"123",unit:"USD/1M tokens",rates:{input:"2",output:"8",read:"0.5"},multipliers:{group:"1",time:"1.5",effective:"1.5"},charged_nano:"12345",unfunded_nano:"0",reservation_id:"n2:fixture",window:"evening",timezone:"Asia/Dubai"}}],total:1,page:1,page_size:20,filtering_supported:true};
  else if(p==="/api/wallet/v2") data={schema:"wallet_v2",user_id:7,amount_unit:"usd_nano",balance_nano:"0",reserved_nano:"0",total_nano:"0",spent_nano:"0",revision:0,api_quota_linked:true,simulation_conversion_available:false};
  else if(p==="/api/user") data=[{id:2,username:"analysis-recipient",role:1,status:1,group:"default",quota:0,quota_nano:"0",used_quota:0,request_count:0}];
  else if(p==="/api/wallet/adjustments"){calls++; payloads.push(route.request().postDataJSON()); status=calls===1?503:409;data=null;}
  else if(p==="/api/audit")data={items:[],total:0};
  else if(p==="/api/metrics")data={usage:{total_requests:0,success_count:0,failed_count:0},channel_stats:[],requests:[],window:100};
  else if(p==="/api/plaza/models")data={items:[],total:0,page:1,page_size:20};
  await route.fulfill({status,json:status===200?{success:true,data}:{success:false,message:"Injected balance conflict for analysis"}});
 });
 await page.goto(base+("/console/requests?range=all&trace=log_1"));
 await page.locator("main").waitFor(); await page.waitForTimeout(700); return {context,page,errors,getCalls:()=>calls,payloads};
}

try {
 for(const mode of ["root","user"]){
  const {context,page,errors}=await open(mode);
  const dialog=page.getByRole("dialog");await dialog.waitFor();
  await dialog.getByText("高级诊断",{exact:true}).click();
  if(mode==="root") {
   await dialog.getByText("selected-resource",{exact:true}).waitFor();
   assert.ok((await dialog.innerText()).includes("snapshot-v1"));
   await page.setViewportSize({width:390,height:844});
   await dialog.getByText("snapshot-v1",{exact:true}).scrollIntoViewIfNeeded();
   await mkdir("playwright-report/report3008",{recursive:true});
   await page.screenshot({path:"playwright-report/report3008/routing-trace.png",fullPage:true});
  }else assert.equal(await dialog.getByText("selected-resource",{exact:true}).count(),0);
  await dialog.getByRole("button",{name:"复制诊断信息",exact:true}).click();
  await page.waitForFunction(()=>!!window.__copied);
  const copied=JSON.parse(await page.evaluate(()=>window.__copied));
  assert.equal(copied.request_id,"fixture-request");
  assert.equal(!!copied.routing_trace,mode==="root");
  assert.deepEqual(errors,[]);await context.close();
 }
 console.log("PASS routing instances, frozen snapshots and role-scoped diagnostic copies");
}finally{await browser.close();}
