import assert from 'node:assert/strict';
import {createServer} from 'vite';import {chromium} from 'playwright';import {mkdir} from 'node:fs/promises';
const server=await createServer({server:{host:'127.0.0.1',port:0},logLevel:'error'});let browser;
try{await server.listen();browser=await chromium.launch({channel:'chrome',headless:true});const base=`http://127.0.0.1:${server.httpServer.address().port}`;
await mkdir('test-results/billing-migration',{recursive:true});
for(const language of ['zh','en','ar','ko'])for(const width of [1440,390]){
const page=await browser.newPage({viewport:{width,height:1000},reducedMotion:'reduce'});let unavailable=false;const errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.addInitScript(({language,width})=>{localStorage.setItem('xy-language',language);localStorage.setItem('xy-theme',width===390?'dark':'light')},{language,width});
await page.route(url=>url.pathname.startsWith('/api/'),route=>{const path=new URL(route.request().url()).pathname;let data;
if(path==='/api/user/self')data={id:1,username:'fixture',role:1,group:'default',status:1};
else if(path==='/api/wallet/v2'&&!unavailable)data={schema:'wallet_v2',user_id:1,amount_unit:'usd_nano',balance_nano:'120123450000',reserved_nano:'5500000000',total_nano:'125623450000',spent_nano:'9000000000',revision:1,api_quota_linked:true,simulation_conversion_available:false};
else if(['/api/ledger','/api/recharge'].includes(path))data=[];
else if(path==='/api/ledger/v2')data={schema:'money_ledger_v2',amount_unit:'usd_nano',user_id:1,page:1,page_size:20,total:0,items:[]};
else return route.fulfill({status:503,json:{success:false,message:'Fixture unavailable'}});
return route.fulfill({json:{success:true,data}});
});
await page.goto(base+'/console/billing');await page.waitForFunction(()=>document.querySelector('.bc-balance strong')?.textContent.includes('120.12'));
assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:`test-results/billing-migration/billing-${language}-${width}.png`});
await page.locator('.bc-wallet-actions button').click();await page.waitForURL(/billing\/recharge$/);await page.locator('.rf-presets button').first().click();
assert.equal(await page.locator('.rf-input-wrap input').inputValue(),'50');
assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:`test-results/billing-migration/recharge-${language}-${width}.png`});
await page.locator('.rf-page-back').click();await page.waitForURL(/console\/billing$/);
unavailable=true;await page.reload();await page.locator('[data-wallet-error="true"]').waitFor();assert.equal(await page.locator('.bc-balance strong').innerText(),'—');
assert.deepEqual(errors,[]);console.log(`PASS billing ${language} ${width}`);await page.close();
}}finally{await browser?.close();await server.close();}
