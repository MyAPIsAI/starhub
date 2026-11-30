import assert from "node:assert/strict";
import {createServer} from "vite";
import {chromium} from "playwright";
import {mkdir} from "node:fs/promises";
const server=await createServer({server:{host:"127.0.0.1",port:0},logLevel:"error"});let browser;
try {
 await server.listen();browser=await chromium.launch({channel:'chrome',headless:true});
 const base=`http://127.0.0.1:${server.httpServer.address().port}`;
 await mkdir('test-results/usage-report',{recursive:true});
 for(const language of ['zh','en','ar','ko']) for(const width of [1440,390]) {
 const page=await browser.newPage({viewport:{width,height:1000},reducedMotion:'reduce'});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(({language,width})=>{localStorage.setItem('xy-language',language);localStorage.setItem('xy-theme',width===390?'dark':'light')},{language,width});
 await page.route(url=>url.pathname.startsWith('/api/'),route=>{
  const path=new URL(route.request().url()).pathname;let data;
  if(path==='/api/user/self')data={id:1,username:'fixture',role:1,group:'default',status:1};
  else if(path==='/api/user/usage-report') {
   const search=new URL(route.request().url()).searchParams;
   const row={value:search.get('dimension')==='group'?'historical-group':'2026-11-29',requests:3,success:1,failed:1,cancelled:1,input_tokens:'9007199254740993',output_tokens:'2',amount_nano:'2001',unfunded_nano:'1'};
   data={from:Number(search.get('from')),until:Number(search.get('until')),dimension:search.get('dimension'),timezone:'UTC',time_basis:'created_at',rows:[row],total:row};
  }
  else if(path==='/api/log')data={filtering_supported:true,items:[],total:0,page:1,page_size:20};
  else return route.fulfill({status:503,json:{success:false,message:'Fixture unavailable'}});
  return route.fulfill({json:{success:true,data}});
 });
 await page.goto(base+'/console/usage?from=1795900000&until=1796072800&group=historical-group');
 await page.locator('.usage-report table tbody tr').waitFor();
 assert.match(await page.locator('.usage-report table').innerText(),/9007199254740993/);
 await page.locator('[data-usage-dimension]').selectOption('group');
 await page.waitForFunction(()=>document.querySelector('.usage-report table')?.textContent.includes('historical-group'));
 await page.locator('[data-usage-unit]').selectOption('input_tokens');
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await page.screenshot({path:`test-results/usage-report/${language}-${width}.png`});
 const csv=await page.locator('.usage-report-actions a[href$="format=csv"]').getAttribute('href');
 assert.ok(csv.includes('from=1795900000')&&csv.includes('group=historical-group')&&csv.includes('format=csv'));
 const request=page.waitForRequest(req=>new URL(req.url()).pathname==='/api/log'&&new URL(req.url()).searchParams.get('scope')==='mine');
 await page.locator('.usage-report-actions a[href^="/console"]').click();
 const url=new URL((await request).url());
 assert.equal(url.searchParams.get('from'),'1795900000');assert.equal(url.searchParams.get('until'),'1796072800');assert.equal(url.searchParams.get('group'),'historical-group');
 await page.locator('.request-report-scope').waitFor();
 const detailCSV=await page.locator('[data-report-export]').getAttribute('href');
 assert.ok(detailCSV.includes('group=historical-group')&&detailCSV.includes('from=1795900000')&&detailCSV.includes('format=requests_csv'));
 assert.ok((await page.locator('.request-report-scope').innerText()).includes('UTC'));
 assert.deepEqual(errors,[]);console.log(`PASS usage report ${language} ${width}`);await page.close();
 }
}finally{await browser?.close();await server.close();}
