import assert from "node:assert/strict";
import {createServer} from "vite";
import {chromium} from "playwright";
import {mkdir} from "node:fs/promises";
const server=await createServer({server:{host:"127.0.0.1",port:5198},logLevel:"error"});let browser;
try {
 await server.listen();browser=await chromium.launch({channel:'chrome',headless:true});
 const base=`http://127.0.0.1:${server.httpServer.address().port}`;
 await mkdir('test-results/finance-history',{recursive:true});
 for(const language of ['zh','en','ar','ko']) for(const width of [1440,390]) {
 const page=await browser.newPage({viewport:{width,height:1000},reducedMotion:'reduce'});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(({language,width})=>{localStorage.setItem('xy-language',language);localStorage.setItem('xy-theme',width===390?'dark':'light')},{language,width});
 await page.route(url=>url.pathname.startsWith('/api/'),route=>{
  const path=new URL(route.request().url()).pathname;let data;
  if(path==='/api/user/self')data={id:1,username:'fixture',role:100,group:'default',status:1};
  else if(path==='/api/finance/history') {
   const search=new URL(route.request().url()).searchParams,from=Number(search.get('from')),until=Number(search.get('until'));
   data={user_id:1,from,until,read_at:Math.floor(Date.now()/1000),ledger_available:true,current_ledger_verified:true,chronology_verified:true,current_sequence:2,days:[{date:new Date(from*1000).toISOString().slice(0,10),cutoff:from+86400,opening:null,closing:{sequence:2,available_nano:'2001',reserved_nano:'1',spent_nano:'2'},available_change_nano:'2001',reserved_change_nano:'1',spent_change_nano:'2',entries:2}],entries:[{sequence:2,created_at:from+2,type:'consumption',available_delta_nano:'-1',reserved_delta_nano:'0',spent_delta_nano:'1',log_id:5}],entries_total:1,entries_truncated:false,reconciliations:[{report_key:'fixture',date:'2026-11-29',business_timezone:'Asia/Dubai',business_start:from-14400,business_end:from+72000,revision:2,money_sequence:2,state:'difference',accounting_version:3,log_quota_nano_sum:'3',ledger_spent_nano:'2',difference_nano:'1',funding_difference_nano:'0',unverifiable_logs:1,unverifiable_funding:0,ledger_verified:true}]};
  }
  else return route.fulfill({status:503,json:{success:false,message:'Fixture unavailable'}});
  return route.fulfill({json:{success:true,data}});
 });
 await page.goto(base+'/console/system/finance');
 await page.locator('.finance-archive > summary').click();
 await page.locator('.finance-history table tbody tr').first().waitFor();
 assert.match(await page.locator('.finance-history').innerText(),/0.000002001/);
 await page.locator('.finance-history details').first().locator('summary').click();
 await page.locator('.finance-history details').last().locator('summary').click();
 const csv=await page.locator('.finance-history a[download]').getAttribute('href');assert.ok(csv.includes('user_id=1')&&csv.includes('format=csv'));
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await page.screenshot({path:`test-results/finance-history/${language}-${width}.png`});
 await page.route('**/api/finance/history?*',route=>route.fulfill({status:503,json:{success:false,message:'unavailable'}}));
 await page.locator('.finance-history button').first().click();
 await page.locator('.finance-history [role="alert"]').waitFor();
 assert.equal(await page.locator('.finance-history table').count(),0);
 assert.deepEqual(errors,[]);console.log(`PASS finance history ${language} ${width}`);await page.close();
 }
}finally{await browser?.close();await server.close();}
