import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("../", import.meta.url));
const out = fileURLToPath(new URL("../test-results/workspace-migration/", import.meta.url));
await mkdir(out, {recursive:true});
const server = await createServer({root,logLevel:"error",server:{host:"127.0.0.1",port:0,strictPort:false}});
let browser;
try {
  await server.listen();
  const base=`http://127.0.0.1:${server.httpServer.address().port}`;
  browser=await chromium.launch({channel:"chrome",headless:true});
  for (const role of (process.env.TEST_ROLES?.split(",").map(Number) ?? [1,5,10,100])) for(const width of [1440,390]) {
    const page=await browser.newPage({viewport:{width,height:900},reducedMotion:"reduce"});
    const apiPaths=[];
    const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
    await page.addInitScript(({width})=>{localStorage.setItem('xy-language',width===390?'ar':'zh');localStorage.setItem('xy-theme',width===390?'dark':'light')},{width});
    await page.route(url=>url.pathname.startsWith('/api/'),route=>{
      const path=new URL(route.request().url()).pathname;
      apiPaths.push(path);
      let data;
      if(path==='/api/user/self')data={id:1,username:'fixture',email:'',role,status:1,quota:0,used_quota:0,group:'default',aff_code:'',inviter_id:0,created_at:1};
      else if(['/api/token','/api/user','/api/channel'].includes(path))data=[];
      else if(path==='/api/log')data={items:[],total:0,page:1,page_size:20};
      else if(path==='/api/user/usage')data={days:7,items:[],by_model:[],by_token:[]};
      else return route.fulfill({status:503,json:{success:false,message:'Fixture data unavailable'}});
      return route.fulfill({json:{success:true,data}});
    });
    await page.goto(base+'/console/keys');
    await page.locator('.myapis-workspace').waitFor();
    if(width===390){await page.locator('.xy-menu-toggle').click();await page.locator('.xy-sidebar.is-open').waitFor();await page.keyboard.press('Escape');await page.locator('.xy-sidebar.is-open').waitFor({state:'detached'});}
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.screenshot({path:`${out}/keys-${role}-${width}.png`});
    await page.goto(base+'/admin?tab=customers');
    await page.locator('.myapis-workspace').waitFor();
    if(role===10||role===100)assert.equal(await page.locator('.myapis-workspace').getAttribute('data-management'),'true');
    else await page.waitForURL(base+'/console');
    await page.screenshot({path:`${out}/admin-${role}-${width}.png`});
    await page.goto(base+'/console/gateway-settings?tab=limits#policy');
    await page.waitForURL(base+'/console/system/gateway?tab=limits#policy');
    await page.locator('.gateway-settings').first().waitFor();
    if(role!==100) assert.equal(await page.locator('.gateway-settings form').count(),0);
    apiPaths.length=0;
    await page.goto(base+'/console/system/upstream');
    await page.locator('.myapis-workspace').waitFor();
    if(role===10 || role===100) await page.locator('.upstream-panel').first().waitFor();
    else assert.equal(apiPaths.includes('/api/upstream/health'),false);
    await page.goto(base+'/console/system/sync');
    await page.locator('.myapis-workspace').waitFor();
    if(role===10 || role===100) await page.locator('.configuration-sync').first().waitFor();
    else assert.equal(await page.locator('.configuration-sync').count(),0);
    if(role===100 && width===1440) {
      await page.goto(base+'/preview/console/keys?create=1#details');
      await page.waitForURL(base+'/console/keys?create=1#details');
      await page.goto(base+'/console/usage/logs?status=failed&page=2');
      await page.locator('.myapis-workspace').waitFor();
      assert.equal(await page.locator('main').getByText('页面不存在',{exact:true}).count(),0);
      await page.goto(base+'/console/usage/unknown');
      await page.getByRole('heading',{name:'页面不存在'}).waitFor();
    }
    assert.deepEqual(errors,[]);
    await page.close();console.log(`PASS workspace role=${role} width=${width}`);
  }
}finally{await browser?.close();await server.close();}
