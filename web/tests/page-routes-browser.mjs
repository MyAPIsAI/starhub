import assert from "node:assert/strict";
import {createServer} from "vite";
import {chromium} from "playwright";
import {mkdir} from "node:fs/promises";
const server=await createServer({server:{host:"127.0.0.1",port:0},logLevel:"error"});
let browser;
try {
 await server.listen();
 browser=await chromium.launch({channel:"chrome",headless:true});
 const base=`http://127.0.0.1:${server.httpServer.address().port}`;
 await mkdir("test-results/page-routes",{recursive:true});
 for(const language of ["zh","en","ar","ko"]) {
  const width=language==='zh'?1440:390;
  const page=await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(({language})=>{localStorage.setItem('xy-language',language);localStorage.setItem('xy-theme',language==='ar'?'dark':'light')},{language});
  await page.route(url=>url.pathname.startsWith('/api/'),route=>{
    if(new URL(route.request().url()).pathname==='/api/user/self') return route.fulfill({json:{success:true,data:{id:1,username:'fixture',role:1,group:'default',status:1}}});
    return route.fulfill({status:503,json:{success:false,message:'Fixture unavailable'}});
  });
  await page.goto(base+'/docs?article=responses&source=legacy#anchor');
  await page.waitForURL(base+'/docs/responses?source=legacy#anchor');
  await page.locator('.docs-article').waitFor();
  await page.locator('.docs-sidebar nav button').nth(1).click();
  await page.waitForURL(base+'/docs/auth?source=legacy');
  await page.evaluate(()=>history.back());
  await page.waitForURL(base+'/docs/responses?source=legacy#anchor');
  await page.reload();await page.locator('.docs-article').waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.screenshot({path:`test-results/page-routes/docs-${language}.png`});
  await page.goto(base+'/docs?article=claudeCode');
  await page.waitForURL(base+'/docs/claude-code');
  await page.locator('.docs-article').waitFor();
  await page.goto(base+'/console/settings?tab=devices&source=legacy#devices');
  await page.waitForURL(base+'/console/account?tab=devices&source=legacy#devices');
  await page.locator('#ac-devices-title').waitFor();
  await page.locator('.workspace-tabs a[href*="tab=security"]').click();
  await page.locator('.ac-close').waitFor();
  await page.locator('.workspace-tabs a[href*="tab=profile"]').click();
  await page.locator('#account-username').waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.screenshot({path:`test-results/page-routes/account-${language}.png`});
  await page.goto(base+'/console/requests?status=failed&page=3&query=model#trace');
  await page.waitForURL(base+'/console/usage/logs?status=failed&page=3&query=model#trace');
  await page.locator('.workspace-tabs a[href^="/console/usage/exports"]').click();
  await page.waitForURL(base+'/console/usage/exports?status=failed&page=3&query=model');
  await page.locator('.workspace-tabs a[aria-current="page"]').waitFor();
  await page.goto(base+'/console/exports?source=legacy');
  await page.waitForURL(base+'/console/usage/exports?source=legacy');
  await page.goto(base+'/console/connect?test=1&key=42&model=fixture&protocol=Responses#output');
  await page.waitForURL(base+'/console/playground?key=42&model=fixture&protocol=Responses#output');
  await page.locator('.myapis-workspace').waitFor();
  await page.goto(base+'/console/models?tag=text&source=legacy#catalog');
  await page.waitForURL(base+'/models?tag=text&source=legacy#catalog');
  assert.deepEqual(errors,[]);
  console.log(`PASS document routes ${language}`);await page.close();
 }
} finally {await browser?.close();await server.close();}
