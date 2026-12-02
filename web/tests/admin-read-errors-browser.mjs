import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright';
const server=await createServer({server:{host:'127.0.0.1',port:5199},logLevel:'error'});let browser;
try{await server.listen();browser=await chromium.launch({channel:'chrome',headless:true});const base=`http://127.0.0.1:${server.httpServer.address().port}`;
for(const tab of ['accounts','audit','redemption']){
 const page=await browser.newPage();let failed=false;
 await page.addInitScript(()=>localStorage.setItem('xy-language','en'));
 await page.route(url=>url.pathname.startsWith('/api/'),route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/api/user/self')return route.fulfill({json:{success:true,data:{id:1,username:'fixture',role:100,group:'default',status:1}}});
  const rows={
   '/api/user':[{id:2,username:'cached-fixture-user',status:1,role:1,quota:0,used_quota:0,group:'default'}],
   '/api/audit':{items:[{id:1,user_id:1,username:'cached-fixture-user',method:'GET',path:'/fixture',status:200,ip:'127.0.0.1',created_at:1700000000}],total:1},
   '/api/redemption':[{id:1,code:'cached-fixture-code',quota:1,status:1,created_at:1700000000,expired_at:0}]
  };
  if(!failed&&rows[path])return route.fulfill({json:{success:true,data:rows[path]}});
  return route.fulfill({status:503,json:{success:false,message:'fixture unavailable'}});
 });
 await page.goto(base+'/console/system/'+tab);
 await page.getByText(tab==='redemption'?'cached-fixture-code':'cached-fixture-user',{exact:true}).waitFor();
 failed=true;
 await page.clock.setFixedTime(Date.now()+120000);
 await page.evaluate(()=>{window.dispatchEvent(new Event('offline'));window.dispatchEvent(new Event('online'));});
 if(tab==='accounts')await page.getByRole('alert').filter({hasText:'Failed to load'}).waitFor();else await page.locator('[data-admin-tab] [role=alert]').waitFor();
 assert.equal(await page.getByText(tab==='redemption'?'cached-fixture-code':'cached-fixture-user',{exact:true}).count(),0);
 if(tab==='accounts')assert.ok((await page.locator('.accounts-heading').innerText()).includes('— accounts'));
 console.log('PASS cached admin error '+tab);await page.close();
}
}finally{await browser?.close();await server.close();}

