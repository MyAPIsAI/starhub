import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
const browser = await chromium.launch({channel:"chrome",headless:true});
const base="http://127.0.0.1:5193";
async function open(mode,language="zh"){
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 await context.addInitScript(language=>localStorage.setItem("xy-language",language),language);
 const page=await context.newPage(); page.setDefaultTimeout(12000);
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 let calls=0; const payloads=[]; const ledgerOwners=[];
 await page.route("**/api/**",async route=>{
  const p=new URL(route.request().url()).pathname;
  if(!p.startsWith("/api/")) return route.continue(); let data=[], status=200;
  if(p==="/api/user/self") data={id:7,username:"analysis-fixture",role:mode==="root"?100:10,group:"default",status:1,language};
  else if(p==="/api/public/region") data={id:"fixture",default_language:language,supported_languages:["zh","en","ar"],feature_flags:{},timezone:"UTC"};
  else if(p==="/api/user/usage") data=mode==="failed"?{items:[{date:"2026-11-30",requests:5,quota:0,quota_nano:"0",prompt_tokens:0,completion_tokens:0,success_count:0,failed_count:5}],by_model:[{date:"2026-11-30",model:"",requests:5,quota:0,quota_nano:"0",prompt_tokens:0,completion_tokens:0}]}:{items:[],by_model:[]};
  else if(p==="/api/option/status") data={database_version:2,loaded_version:2,in_sync:true,instances:[]};
  else if(p==="/api/resource/routing-status") data={synchronization:{directory_receipt:{snapshot_id:"automatic-receipt-1",source:"manual-import",sequence:1,checksum:"sha256:fixture",resource_revision:1,received_at:"2026-11-30T01:00:01Z"},received:{snapshot_version:"received-v2",checksum:"sha256:"+"f".repeat(64),published_at:"2026-11-30T01:00:00Z",received_at:"2026-11-30T01:00:01Z"},serving_process:{instance_id:"process-one",snapshot_version:"loaded-v1",checksum:"sha256:"+"e".repeat(64),loaded_at:"2026-11-30T00:00:00Z",stale:true,last_error:"Injected reload failure",last_rejected_error:"checksum mismatch",last_rejected_version:"rejected-v3"},instances:[{instance_id:"peer-process",snapshot_version:"loaded-v1",checksum:"sha256:"+"e".repeat(64),last_seen:"2026-11-30T01:00:00Z",last_error:""}],inventory:{id:"manual-inventory",sequence:1,source:"manual-import",revision:3}}};
  else if(p==="/api/ledger/v2"){const owner=Number(new URL(route.request().url()).searchParams.get("user_id"));ledgerOwners.push(owner);data={schema:"money_ledger_v2",amount_unit:"usd_nano",user_id:owner,page:1,page_size:10,total:0,items:[]};}
  else if(p==="/api/wallet") data={user_id:7,balance:0,balance_nano:"0"};
  else if(p==="/api/log") data={items:[{id:1,user_id:2,token_id:1,token_name:"fixture",channel_id:8,model:"fixture-model",requested_model:"fixture-model",status:1,created_at:Math.floor(Date.now()/1000),quota:0,quota_nano:"12345",unfunded_quota:0,prompt_tokens:7,completion_tokens:3,duration_ms:100,used_channels:"8",request_id:"fixture-request",billing_details:{schema:"billing_details_v1",available:true,group:"qa-1127-e2e",mode:"tokens",price_version:"123",unit:"USD/1M tokens",rates:{input:"2",output:"8",read:"0.5"},multipliers:{group:"1",time:"1.5",effective:"1.5"},charged_nano:"12345",unfunded_nano:"0",reservation_id:"n2:fixture",window:"evening",timezone:"Asia/Dubai"}}],total:1,page:1,page_size:20,filtering_supported:true};
  else if(p==="/api/wallet/v2") data={schema:"wallet_v2",user_id:7,amount_unit:"usd_nano",balance_nano:"0",reserved_nano:"0",total_nano:"0",spent_nano:"0",revision:1,api_quota_linked:true,simulation_conversion_available:false};
  else if(p==="/api/user") data=[{id:2,username:"analysis-recipient",role:1,status:1,group:"default",quota:0,quota_nano:"0",used_quota:0,request_count:0}];
  else if(p==="/api/wallet/adjustments"){calls++; payloads.push(route.request().postDataJSON()); status=calls===1?503:409;data=null;}
  else if(p==="/api/audit")data={items:[],total:0};
  else if(p==="/api/metrics")data={usage:{total_requests:0,success_count:0,failed_count:0},channel_stats:[],requests:[],window:100};
  else if(p==="/api/plaza/models")data={items:[],total:0,page:1,page_size:20};
  await route.fulfill({status,json:status===200?{success:true,data}:{success:false,message:"Injected balance conflict for analysis"}});
 });
 await page.goto(base+("/admin?tab=configuration"));
 await page.locator("main").waitFor(); await page.waitForTimeout(700); return {context,page,errors,getCalls:()=>calls,payloads,ledgerOwners};
}

try {
 await mkdir("playwright-report/report3008",{recursive:true});
 for(const language of ["zh","en","ar"]){
  const {context,page,errors}=await open("root",language);
  const section=page.locator("[data-routing-sync]"); await section.waitFor();
  for(const text of ["received-v2","loaded-v1","manual-inventory","automatic-receipt-1","rejected-v3","Injected reload failure"])
   assert.ok((await section.innerText()).includes(text));
  await page.setViewportSize({width:390,height:844});await section.scrollIntoViewIfNeeded();
  await page.screenshot({path:`playwright-report/report3008/sync-${language}.png`});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  assert.deepEqual(errors,[]);await context.close();
 }
 console.log("PASS routing receipt, process load and manual inventory remain separate in three languages");
}finally{await browser.close();}
