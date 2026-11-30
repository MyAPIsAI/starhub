import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
const browser = await chromium.launch({channel:"chrome",headless:true});
const base="http://127.0.0.1:5193";
async function open(mode,language="zh"){
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 await context.addInitScript(language=>localStorage.setItem("xy-language",language),language);
 const page=await context.newPage(); page.setDefaultTimeout(12000);
 let orderCalls=0; let allowRetry=false; const order={id:42,order_number:"fixture-order-42",amount_nano:"100000000000",amount_usd:"100.00",status:"pending",created_at:new Date().toISOString(),expires_at:new Date(Date.now()+1800000).toISOString(),funding_source:"demo"};
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 let calls=0; const payloads=[]; const ledgerOwners=[];
 await page.route("**/api/**",async route=>{
  const p=new URL(route.request().url()).pathname;
  if(!p.startsWith("/api/")) return route.continue(); let data=[], status=200;
  if(p==="/api/user/self") data={id:7,username:"analysis-fixture",role:mode==="root"?100:10,group:"default",status:1,language};
  else if(p==="/api/public/region") data={id:"fixture",default_language:language,supported_languages:["zh","en","ar"],feature_flags:{},timezone:"UTC"};
  else if(p==="/api/user/usage") data=mode==="failed"?{items:[{date:"2026-11-30",requests:5,quota:0,quota_nano:"0",prompt_tokens:0,completion_tokens:0,success_count:0,failed_count:5}],by_model:[{date:"2026-11-30",model:"",requests:5,quota:0,quota_nano:"0",prompt_tokens:0,completion_tokens:0}]}:{items:[],by_model:[]};
  else if(p==="/api/recharge/42") {orderCalls++; if(mode==="delayed") await new Promise(resolve=>setTimeout(resolve,1800)); if(mode==="missing")status=404; else if(mode==="retry" && !allowRetry)status=503; data=order;}
  else if(p==="/api/recharge") data=route.request().method()==="POST"?order:[];
  else if(p==="/api/plaza/models/glm-5.3")data={group:"default",model:{id:"glm-5.3",name:"GLM 5.3",vendor:"fixture",vendor_display:"Fixture",description:"Local visual fixture",tags:["text"],context_length:128000,max_output:4096,protocols:["OpenAI"],is_available:true,available_groups:["default"],channel_count:1,pricing:{mode:"tokens",input_per_m:2,output_per_m:8,group_ratio:1,currency:"USD",explicit:true}},related:{same_vendor:[],same_price:[]},meta:null};
  else if(p==="/api/service-quality")data={by_model:[]};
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
 await page.goto(base+(mode==="model"?"/models/glm-5.3":mode==="create"?"/console/billing/recharge":"/console/billing/recharge?order=42"));
 await page.locator("main").waitFor(); await page.waitForTimeout(700); return {context,page,errors,allowRetry:()=>{allowRetry=true;},getCalls:()=>calls,payloads,ledgerOwners};
}

try {
 await mkdir("playwright-report/report3008",{recursive:true});
 {
  const {context,page,errors}=await open("delayed");
  await page.locator('[data-stage="loading"]').waitFor();
  assert.ok(!(await page.locator("main").innerText()).includes("未找到这笔充值订单"));
  await page.locator('[data-stage="pending"]').waitFor();
  assert.deepEqual(errors,[]);await context.close();
 }
 {
  const {context,page,errors,allowRetry}=await open("retry");
  await page.locator('[data-stage="error"]').waitFor();
  assert.ok(!(await page.locator("main").innerText()).includes("未找到这笔充值订单"));
  allowRetry();await page.getByRole("button",{name:"重试",exact:true}).click();
  await page.locator('[data-stage="pending"]').waitFor();
  assert.deepEqual(errors,[]);await context.close();
 }
 {
  const {context,page,errors}=await open("missing");
  await page.locator('[data-stage="missing"]').waitFor();
  assert.deepEqual(errors,[]);await context.close();
 }
 {
  const {context,page,errors}=await open("create");
  await page.getByRole("button",{name:"确认金额并创建订单",exact:true}).click();
  await page.locator('[data-stage="pending"]').waitFor();
  assert.ok(!(await page.locator("main").innerText()).includes("未找到这笔充值订单"));
  assert.deepEqual(errors,[]);await context.close();
 }
 for(const [language,label] of [["zh","真实调用测试（按用量计费）"],["en","Test a real call (usage charges apply)"],["ar","اختبار طلب فعلي (برسوم الاستخدام)"]]){
  const {context,page,errors}=await open("model",language);
  const link=page.getByRole("link",{name:label,exact:true});await link.waitFor();
  assert.ok((await link.getAttribute("href")).includes("/console/playground?model=glm-5.3"));
  await page.setViewportSize({width:390,height:844});await link.scrollIntoViewIfNeeded();
  await page.screenshot({path:`playwright-report/report3008/live-call-${language}.png`});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  assert.deepEqual(errors,[]);await context.close();
 }
 console.log("PASS order loading, network retry, confirmed 404, create cache and billed model links");
}finally{await browser.close();}

