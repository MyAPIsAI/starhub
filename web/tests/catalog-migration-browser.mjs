import assert from "node:assert/strict";
import {createServer} from "vite";
import {chromium} from "playwright";
import {mkdir} from "node:fs/promises";
const server=await createServer({server:{host:'127.0.0.1',port:0},logLevel:'error'});let browser;
const pricing={mode:'per_token',input_per_m:1,output_per_m:2,cache_read_per_m:null,cache_write_per_m:null,per_request:null,expression:null,official_input_per_m:3,official_output_per_m:4,official_cache_read_per_m:null,official_cache_write_per_m:null,official_per_request:null,group_ratio:1,explicit:true,currency:'USD'};
try{await server.listen();browser=await chromium.launch({channel:'chrome',headless:true});const base=`http://127.0.0.1:${server.httpServer.address().port}`;
await mkdir('test-results/catalog-migration',{recursive:true});
for(const language of ['zh','en','ar','ko'])for(const width of [1440,390]) {
 const page=await browser.newPage({viewport:{width,height:1000},reducedMotion:'reduce'});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(({language,width})=>{localStorage.setItem('xy-language',language);localStorage.setItem('xy-theme',width===390?'dark':'light')},{language,width});
 const requests=[];
 await page.route(url=>url.pathname.startsWith('/api/'),route=>{const url=new URL(route.request().url());let data;
 if(url.pathname==='/api/user/self')return route.fulfill({status:401,json:{success:false,message:'Not signed in'}});
 if(url.pathname==='/api/plaza/filters') data={vendors:[{value:'fixture',label:'Fixture',count:26}],tags:[{value:'text',label:'Text',count:26}],total:26,group:'default',price_histogram:[]};
 else if(url.pathname==='/api/plaza/models'){requests.push(url.searchParams.toString());data={page:Number(url.searchParams.get('page')||1),page_size:24,total:26,group:'default',items:[{id:'fixture-model',name:'Fixture model',vendor:'fixture',vendor_display:'Fixture',description:'Fixture model',tags:['text'],context_length:128000,max_output:8192,protocols:['OpenAI'],pricing,available_groups:['default'],is_available:true,unavailable_reason:null,score:null,calls_7d:null,channel_count:1,created_at:1,sort_weight:1}]};}
 else return route.fulfill({status:503,json:{success:false,message:'Fixture unavailable'}});
 return route.fulfill({json:{success:true,data}});
 });
 await page.goto(base+'/models');await page.locator('.catalog-card').waitFor();
 await page.locator('.catalog-pagination button').last().click();await page.waitForURL(/page=2/);
 await page.locator('.catalog-filters select').first().selectOption('text');await page.waitForURL(/tag=text/);
 assert.equal(new URL(page.url()).searchParams.has('page'),false);
 await page.locator('.catalog-filters input[type="checkbox"]').click();
 await page.waitForURL(/available=1/);
 await page.waitForFunction(()=>document.querySelector('.catalog-filters input[type=checkbox]')?.checked);
 assert.ok(requests.some(query=>new URLSearchParams(query).get('tags')==='text'));
 await page.locator('.catalog-card').waitFor();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await page.screenshot({path:`test-results/catalog-migration/${language}-${width}.png`});
 assert.deepEqual(errors,[]);console.log(`PASS catalog ${language} ${width}`);await page.close();
}}finally{await browser?.close();await server.close();}
