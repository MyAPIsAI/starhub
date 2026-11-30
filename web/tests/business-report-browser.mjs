import assert from "node:assert/strict";
import {createServer} from "vite";
import {chromium} from "playwright";
import {mkdir} from "node:fs/promises";
const server=await createServer({server:{host:"127.0.0.1",port:0},logLevel:"error"});let browser;
try {
 await server.listen();browser=await chromium.launch({channel:'chrome',headless:true});
 const base=`http://127.0.0.1:${server.httpServer.address().port}`;
 await mkdir('test-results/business-report',{recursive:true});
 for(const language of ['zh','en','ar','ko']) for(const width of [1440,390]) {
 const page=await browser.newPage({viewport:{width,height:1000},reducedMotion:'reduce'});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(({language,width})=>{localStorage.setItem('xy-language',language);localStorage.setItem('xy-theme',width===390?'dark':'light')},{language,width});
 await page.route(url=>url.pathname.startsWith('/api/'),route=>{
  const path=new URL(route.request().url()).pathname;let data;
  if(path==='/api/user/self')data={id:1,username:'fixture',role:100,group:'default',status:1};
  else if(path==='/api/business-report') data={active_accounts:2,new_accounts:1,consuming_accounts:1,verified_paying_accounts:null,collected_nano:'2001',rankings:[{user_id:2,username:'fixture consumer',amount_nano:'2001'}]};
  else return route.fulfill({status:503,json:{success:false,message:'Fixture unavailable'}});
  return route.fulfill({json:{success:true,data}});
 });
 await page.goto(base+'/console/system');
 await page.locator('.business-report table tbody tr').waitFor();
 assert.match(await page.locator('.business-report table').innerText(),/0.000002001/);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await page.screenshot({path:`test-results/business-report/${language}-${width}.png`});
 await page.route('**/api/business-report?*',route=>route.fulfill({status:503,json:{success:false,message:'unavailable'}}));
 await page.locator('.business-report button').click();
 await page.locator('.business-report [role="alert"]').waitFor();
 assert.equal(await page.locator('.business-report table').count(),0);
 assert.deepEqual(errors,[]);console.log(`PASS business report ${language} ${width}`);await page.close();
 }
}finally{await browser?.close();await server.close();}
