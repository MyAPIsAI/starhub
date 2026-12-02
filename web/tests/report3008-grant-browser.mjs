import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
const browser = await chromium.launch({channel:"chrome",headless:true});
const base=process.env.STARHUB_WEB_URL || "http://127.0.0.1:5193";
async function open(mode){
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 await context.addInitScript(()=>localStorage.setItem("xy-language","zh"));
 const page=await context.newPage(); page.setDefaultTimeout(12000);
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 let calls=0; const payloads=[];
 await page.route("**/api/**",async route=>{
  const p=new URL(route.request().url()).pathname;
  if(!p.startsWith("/api/")) return route.continue(); let data=[], status=200;
  if(p==="/api/user/self") data={id:7,username:"analysis-fixture",role:mode==="grant"?100:1,group:"default",status:1,language:"zh"};
  else if(p==="/api/public/region") data={id:"fixture",default_language:"zh",supported_languages:["zh","en","ar"],feature_flags:{},timezone:"UTC"};
  else if(p==="/api/user/usage") data=mode==="failed"?{items:[{date:"2026-11-30",requests:5,quota:0,quota_nano:"0",prompt_tokens:0,completion_tokens:0,success_count:0,failed_count:5}],by_model:[{date:"2026-11-30",model:"",requests:5,quota:0,quota_nano:"0",prompt_tokens:0,completion_tokens:0}]}:{items:[],by_model:[]};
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
 await page.locator("main").waitFor(); await page.waitForTimeout(700); return {context,page,errors,getCalls:()=>calls,payloads};
}

try {
 const {context,page,errors,payloads}=await open("grant");
 await page.locator('.accounts-id').filter({hasText:'#2'}).locator('..').locator('.accounts-username').click();
 await page.locator("[data-admin-money-user='2']").click();
 await page.locator("#admin-top-up-amount").fill("0.02");
 await page.locator("#admin-top-up-reason").fill("Fixture grant");
 await page.locator("button[form='admin-top-up-form']").click();
 const dialog=page.getByRole("dialog");
 await dialog.getByRole("alert").waitFor();
 assert.ok(await page.locator("#admin-top-up-amount").isDisabled());
 await page.reload();
 await page.getByRole("dialog").waitFor();
 assert.equal(await page.locator("#admin-top-up-amount").inputValue(),"0.020000000");
 await page.locator("button[form='admin-top-up-form']").click();
 await page.getByRole("dialog").getByRole("alert").waitFor();
 assert.equal(payloads.length,2);
 assert.deepEqual(payloads[0],payloads[1]);
 assert.ok(await page.locator("#admin-top-up-amount").isEnabled());
 await page.setViewportSize({width:390,height:844});
 await mkdir("playwright-report/report3008",{recursive:true});
 await page.screenshot({path:"playwright-report/report3008/grant-error.png",fullPage:true});
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 assert.deepEqual(errors,[]);
 console.log("PASS inline grant errors and exact operation replay after refresh");
 await context.close();
} finally {await browser.close();}
