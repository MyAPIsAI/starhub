import assert from 'node:assert/strict';import {createServer} from 'vite';import {chromium} from 'playwright';import {mkdir} from 'node:fs/promises';
const tab=process.env.ADMIN_TAB||'analytics', path=process.env.ADMIN_PATH||'/console/system';
const consolePage=process.env.CONSOLE_SECTION==='1';
const roles=process.env.CHECK_ROLES==='1'?[1,5,10,100]:[100];
const server=await createServer({server:{host:'127.0.0.1',port:0},logLevel:'error'});let browser;
try{await server.listen();browser=await chromium.launch({channel:'chrome',headless:true});const base=`http://127.0.0.1:${server.httpServer.address().port}`;await mkdir('test-results/management-migration',{recursive:true});
for(const role of roles)for(const width of [1440,390]){
 const page=await browser.newPage({viewport:{width,height:1000},reducedMotion:'reduce'});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(({width})=>{localStorage.setItem('xy-language',width===390?'ar':'zh');localStorage.setItem('xy-theme',width===390?'dark':'light')},{width});
 await page.route(url=>url.pathname.startsWith('/api/'),route=>{const pathname=new URL(route.request().url()).pathname;
 if(pathname==='/api/user/self')return route.fulfill({json:{success:true,data:{id:1,username:'fixture',role,group:'default',status:1}}});
 return route.fulfill({status:503,json:{success:false,message:'Fixture unavailable'}});
 });
 await page.goto(base+(consolePage ? `/console/${tab}?source=legacy#anchor` : `/admin?tab=${tab}&source=legacy#anchor`));
 if(role===1||role===5){await page.waitForURL(base+'/console');assert.equal(await page.locator('[data-admin-tab]').count(),0);}
 else {
 await page.waitForURL(base+path+'?source=legacy#anchor');
 await page.locator(`[${consolePage?"data-console-section":"data-admin-tab"}="${tab}"]`).waitFor();
 await page.reload();await page.locator(`[${consolePage?"data-console-section":"data-admin-tab"}="${tab}"]`).waitFor();
 assert.equal(await page.locator('.xy-sidebar-nav a[aria-current="page"]').count(),1);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await page.screenshot({path:`test-results/management-migration/${tab}-${role}-${width}.png`});
 }
 assert.deepEqual(errors,[]);console.log(`PASS management ${tab} role=${role} width=${width}`);await page.close();
}}finally{await browser?.close();await server.close();}
