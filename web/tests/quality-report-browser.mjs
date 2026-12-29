import assert from "node:assert/strict";
import {createServer} from "vite";
import {chromium} from "playwright";
import {mkdir} from "node:fs/promises";
const server=await createServer({server:{host:"127.0.0.1",port:5198},logLevel:"error"});let browser;
try {
 await server.listen();browser=await chromium.launch({channel:'chrome',headless:true});
 const base=`http://127.0.0.1:${server.httpServer.address().port}`;
 await mkdir('test-results/quality-report',{recursive:true});
 for(const language of ['zh','en','ar','ko']) for(const width of [1440,390]) {
 const page=await browser.newPage({viewport:{width,height:1000},reducedMotion:'reduce'});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(({language,width})=>{localStorage.setItem('xy-language',language);localStorage.setItem('xy-theme',width===390?'dark':'light')},{language,width});
 await page.route(url=>url.pathname.startsWith('/api/'),route=>{
  const path=new URL(route.request().url()).pathname;let data;
  if(path==='/api/user/self')data={id:1,username:'fixture',role:100,group:'default',status:1};
  else if(path==='/api/quality-contracts') {
   if(route.request().method()==='POST'){const body=route.request().postDataJSON();assert.equal(body.group,'frozen');assert.equal(body.expected_revision,0);assert.equal(body.success_rate_ppm,990000);data={...body,id:1,version:1};}
   else data=[];
  }
  else if(path==='/api/user/quality-contracts') {const search=new URL(route.request().url()).searchParams;const from=Number(search.get('from')),until=Number(search.get('until'));data={schema:'quality_contracts_v1',from,until,rows:[{contract:{id:1,group:'frozen',version:1,owner_id:0,model:'actual',request_mode:'stream',effective_from:from,effective_until:until,success_rate_ppm:990000,p95_latency_ms:1000,minimum_samples:20,published_at:from},requests:20,success:19,rejected:0,historical:0,duration_samples:19,duration_p95_ms:900,success_state:'below',duration_state:'insufficient'}]};}
  else if(path==='/api/user/quality-report') {
   const search=new URL(route.request().url()).searchParams;
   data={from:Number(search.get('from')),until:Number(search.get('until')),minimum_samples:20,rows:[{group:'frozen',model:'actual',requests:20,success:19,cancelled:1,retry_success:2,historical:3,rejected:4,duration_samples:19,duration_p95_ms:900,target:{revision:1,updated_at:1,targets:{success_rate_ppm:990000,p95_latency_ms:1000}},success_state:'below',duration_state:'insufficient',buckets:[{name:'0-1024',samples:18,p95_ms:150},{name:'1025-8192',samples:0,p95_ms:null},{name:'8193-32768',samples:0,p95_ms:null},{name:'32769+',samples:0,p95_ms:null},{name:'unknown',samples:1,p95_ms:170}]}]};
  }
  else if(path==='/api/log')data={filtering_supported:true,items:[],total:0,page:1,page_size:20};
  else return route.fulfill({status:503,json:{success:false,message:'Fixture unavailable'}});
  return route.fulfill({json:{success:true,data}});
 });
 await page.goto(base+'/console/quality');
 await page.locator('.quality-contracts table').waitFor();
 if(language==='en'&&width===1440){
  await page.locator('.quality-contracts summary').click();
  await page.getByRole('textbox',{name:'Group ID',exact:true}).fill('frozen');
  await page.getByLabel('Effective start (UTC)',{exact:true}).fill('2026-12-03T00:00');
  await page.getByLabel('Effective end (UTC)',{exact:true}).fill('2027-01-01T00:00');
  await page.getByLabel('Success target (PPM)',{exact:true}).fill('990000');
  await page.locator('.quality-contract-confirm input').check();
  await page.screenshot({path:'test-results/quality-report/contract-publication.png'});
  await page.getByRole('button',{name:'Publish version',exact:true}).click();
  await page.getByText('Contract version published.',{exact:true}).waitFor();
 }
 await page.locator('.qr-detail:visible').waitFor();
 await page.locator('.qr-detail:visible').click();
 assert.match(await page.locator('.qr-unit-detail').innerText(),/95.00%/);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await page.screenshot({path:`test-results/quality-report/${language}-${width}.png`});
 const request=page.waitForRequest(req=>new URL(req.url()).pathname==='/api/log'&&new URL(req.url()).searchParams.has('actual_model'));
 await page.locator('.qr-conclusion .qr-detail').click();
 const url=new URL((await request).url());
 assert.equal(url.searchParams.get('actual_model'),'actual');assert.equal(url.searchParams.get('exact_group'),'frozen');assert.equal(url.searchParams.get('scope'),'mine');
 assert.deepEqual(errors,[]);console.log(`PASS quality report ${language} ${width}`);await page.close();
 }
}finally{await browser?.close();await server.close();}


