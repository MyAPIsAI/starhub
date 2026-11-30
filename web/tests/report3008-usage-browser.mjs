import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
const browser = await chromium.launch({channel:"chrome",headless:true});
const base="http://127.0.0.1:5193";
async function open(mode){
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 await context.addInitScript(()=>localStorage.setItem("xy-language","zh"));
 const page=await context.newPage(); page.setDefaultTimeout(12000);
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 let calls=0; const payloads=[]; let rejectUsage=mode==="error";
 await page.route("**/api/**",async route=>{
  const p=new URL(route.request().url()).pathname;
  if(!p.startsWith("/api/")) return route.continue(); let data=[], status=200;
  if(p==="/api/user/self") data={id:7,username:"analysis-fixture",role:mode==="grant"?100:1,group:"default",status:1,language:"zh"};
  else if(p==="/api/public/region") data={id:"fixture",default_language:"zh",supported_languages:["zh","en","ar"],feature_flags:{},timezone:"UTC"};
  else if(p==="/api/user/usage" && rejectUsage){status=503;data=null;} else if(p==="/api/user/usage") data=mode==="failed"?{items:[{date:"2026-11-30",requests:5,quota:0,quota_nano:"0",prompt_tokens:0,completion_tokens:0,success_count:0,failed_count:5}],by_model:[{date:"2026-11-30",model:"",requests:5,success_count:0,failed_count:5,cancelled_count:0,quota:0,quota_nano:"0",prompt_tokens:0,completion_tokens:0}]}:{items:[],by_model:[]};
  else if(p==="/api/log") data={items:[],total:0,page:1,page_size:20,filtering_supported:true};
  else if(p==="/api/wallet/v2") data={schema:"wallet_v2",user_id:7,amount_unit:"usd_nano",balance_nano:"0",reserved_nano:"0",total_nano:"0",spent_nano:"0",revision:0,api_quota_linked:true,simulation_conversion_available:false};
  else if(p==="/api/user") data=[{id:2,username:"analysis-recipient",role:1,status:1,group:"default",quota:0,quota_nano:"0",used_quota:0,request_count:0}];
  else if(p==="/api/wallet/adjustments"){calls++; payloads.push(route.request().postDataJSON()); status=calls===1?503:409;data=null;}
  else if(p==="/api/audit")data={items:[],total:0};
  else if(p==="/api/metrics")data={usage:{total_requests:0,success_count:0,failed_count:0},channel_stats:[],requests:[],window:100};
  else if(p==="/api/plaza/models")data={items:[],total:0,page:1,page_size:20};
  await route.fulfill({status,json:status===200?{success:true,data}:{success:false,message:"Injected balance conflict for analysis"}});
 });
 await page.goto(base+(mode==="grant"?"/admin?tab=customers":"/console/usage"));
 await page.locator("main").waitFor(); await page.waitForTimeout(700); return {context,page,errors,getCalls:()=>calls,payloads,recover:()=>{rejectUsage=false;}};
}

try {
 for(const mode of ["empty","error","failed"]){
  const {context,page,errors,recover}=await open(mode);
  if(mode==="error") {
   await page.getByRole("alert").waitFor();
   const body=await page.locator("main").innerText();
   assert.ok(!body.includes("1,095")&&!body.includes("5.1241"));
   recover(); await page.getByRole("alert").getByRole("button").click();
  }
  if(mode==="failed") {
    await page.locator("main tbody tr").waitFor();
    assert.ok((await page.locator("main tbody tr").innerText()).includes("0.00%"));
    assert.ok(!(await page.locator("main").innerText()).includes("100%"));
    assert.deepEqual(errors,[]); await context.close(); continue;
  }
  await page.getByRole("status").filter({hasText:"当前周期"}).waitFor();
  const body=await page.locator("main").innerText();
  assert.ok(!body.includes("1,095")&&!body.includes("5.1241")&&!body.includes("2509"));
  assert.equal(await page.locator("main tbody tr").count(),0);
  assert.deepEqual(errors,[]);
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await mkdir("playwright-report/report3008",{recursive:true});
  await page.screenshot({path:`playwright-report/report3008/usage-${mode}.png`,fullPage:true});
  await context.close();
 }
 console.log("PASS real usage empty and error recovery never display Demo metrics");
}finally{await browser.close();}
