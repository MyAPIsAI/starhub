import assert from "node:assert/strict";
import {createServer} from "vite";
import {chromium} from "playwright";
import {mkdir} from "node:fs/promises";
const server=await createServer({server:{host:"127.0.0.1",port:0},logLevel:"error"});let browser;
try {
 await server.listen();browser=await chromium.launch({channel:'chrome',headless:true});
 const base=`http://127.0.0.1:${server.httpServer.address().port}`;
 await mkdir('test-results/key-cards',{recursive:true});
 for(const language of ['zh','en','ar','ko']) for(const width of [1440,390]) {
 const page=await browser.newPage({viewport:{width,height:1000},reducedMotion:'reduce'});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(({language,width})=>{localStorage.setItem('xy-language',language);localStorage.setItem('xy-theme',width===390?'dark':'light')},{language,width});
 await page.route(url=>url.pathname.startsWith('/api/'),route=>{
  const path=new URL(route.request().url()).pathname;let data;
  if(path==='/api/user/self')data={id:1,username:'fixture',role:1,group:'default',status:1};
  else if(path==='/api/token/owned-choices')data={schema:'owned_token_choices_v1',guarded_actions:true,user_id:1,revision:'b'.repeat(64),choices:[{group:'default',model:'fixture',protocols:['OpenAI']}],groups:[{group:'default',ratio:1,state:'available'}]};
  else if(path==='/api/token/quota-regions')data=[{id:'us',name:'UTC',timezone:'UTC'}];
  else if(path==='/api/token/owned')data=[1,2].map(id=>({id,last_used_at:id===2?1700000000:null,user_id:1,name:`Fixture ${id}`,key:`sk-fixture****000${id}`,status:id===1?1:2,group:'default',expired_time:0,remain_quota:4500000,used_quota:500000,remain_quota_nano:'9000000000',used_quota_nano:'1000000000',pending_quota_nano:'200000000',unlimited_quota:false,model_limits:'fixture',allow_ips:'',auto_groups:'',created_at:1,management_revision:'a'.repeat(64)}));
  else return route.fulfill({status:503,json:{success:false,message:'Fixture unavailable'}});
  return route.fulfill({json:{success:true,data}});
 });
 await page.goto(base+'/console/keys');
 await page.locator('.key-card-grid [data-key-id="1"]').waitFor();
 assert.equal(await page.locator('.key-card-grid [role="listitem"]').count(),2);
 assert.match(await page.locator('[data-key-id="1"] .key-quota-values').innerText(),/1\.00/);
 assert.match(await page.locator('[data-key-id="1"] .key-quota-values').innerText(),/10\.20/);
 assert.equal(await page.locator('[data-key-id="2"] [data-key-action="debug"]').isDisabled(),true);
 await page.locator('[data-key-sort]').selectOption('last-used');
 await page.waitForFunction(()=>document.querySelector('.key-card-grid [role="listitem"]')?.getAttribute('data-key-id')==='2');
 assert.ok((await page.locator('[data-key-id="2"] .key-card-last-used').innerText()).includes('2023'));
 await page.locator('.key-card-filters input').fill('Fixture 2');
 await page.locator('[data-key-id="1"]').waitFor({state:'detached'});
 await page.locator('.key-card-filters input').fill('');
 await page.locator('[data-key-id="1"] [data-key-action="reveal"]').click();
 await page.locator('[role="dialog"] input[type="password"]').waitFor();
 await page.keyboard.press('Escape');
 await page.getByRole('dialog').waitFor({state:'hidden'});
 await page.locator('.overlay').waitFor({state:'hidden'});
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await page.screenshot({path:`test-results/key-cards/${language}-${width}.png`});
 await page.locator('.key-manager-header button').click();
 await page.locator('#new-key-name').fill('Form fixture');
 await page.locator('#native-key-period').selectOption('monthly');
 await page.locator('#native-key-quota-region').waitFor();
 assert.ok(await page.locator('.native-key-editor').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 await page.screenshot({path:`test-results/key-cards/form-${language}-${width}.png`});
 await page.keyboard.press('Escape');await page.locator('.overlay').waitFor({state:'hidden'});
 await page.locator('[data-key-id="1"] [data-key-action="edit"]').click();
 await page.locator('#edit-key-name').waitFor();
 assert.equal(await page.locator('#new-key-quota').inputValue(),'10.2');
 await page.keyboard.press('Escape');await page.locator('.overlay').waitFor({state:'hidden'});
 assert.deepEqual(errors,[]);console.log(`PASS key cards ${language} ${width}`);await page.close();
 }
}finally{await browser?.close();await server.close();}
