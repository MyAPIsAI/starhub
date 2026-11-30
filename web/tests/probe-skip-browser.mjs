import { createServer } from "vite";
import { chromium, expect } from "playwright/test";
import { mkdir, mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
const web = fileURLToPath(new URL("../", import.meta.url));
const temp = await mkdtemp(path.join(os.tmpdir(), "starhub-probe-review-"));
const out = path.join(web, "test-results", "probe-skip");
await mkdir(out, { recursive: true });
const vite = await createServer({ root: web, cacheDir: path.join(temp,"vite"), logLevel:"error", server:{host:"127.0.0.1",port:0,strictPort:false}, plugins:[{
  name:"probe-review-page",
  configureServer(server){server.middlewares.use(async(req,res,next)=>{
    if(!req.url.startsWith("/__probe-review")) return next();
    const html = await server.transformIndexHtml(req.url,`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:24px;background:var(--bg);color:var(--fg)"><h1>Channel diagnostics</h1><div id="root"></div><script type="module">
import React from 'react';
import {createRoot} from 'react-dom/client';
import i18n from '/src/i18n/index.ts';
import {ChannelProbeResult} from '/src/features/channel-probe-result.tsx';
const q=new URLSearchParams(location.search);await i18n.changeLanguage(q.get('language'));document.documentElement.dir=q.get('language')==='ar'?'rtl':'ltr';document.documentElement.dataset.theme=q.get('theme');
document.documentElement.style.setProperty('--muted',q.get('theme')==='dark'?'#b9c2d0':'#526071');document.documentElement.style.setProperty('--bg',q.get('theme')==='dark'?'#101827':'#ffffff');document.documentElement.style.setProperty('--fg',q.get('theme')==='dark'?'#ffffff':'#111827');
createRoot(document.getElementById('root')).render(React.createElement(ChannelProbeResult,{hasPreviousResult:false,result:{model:'fixture-model',protocol:'OpenAI',scope:'protected_skip',code:'probe_blocked',ok:false,elapsed_ms:0,status:1,message:'probe deferred by resource protection'}}));
</script></body></html>`);
    res.setHeader("Content-Type","text/html");res.end(html);
  });}
}]});
let browser;
try {
 await vite.listen();browser=await chromium.launch({channel:"chrome",headless:true});
 for(const language of ["zh","en","ar"]) for(const theme of ["light","dark"]){
  const page=await browser.newPage({viewport:{width:390,height:700}});const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
  await page.goto(`http://127.0.0.1:${vite.httpServer.address().port}/__probe-review.html?language=${language}&theme=${theme}`);
  const result=page.locator('[data-skipped="true"]');await expect(result).toBeVisible();await expect(result).toHaveAttribute('role','status');
  if(!(await page.evaluate(()=>getComputedStyle(document.querySelector('.channel-probe-state')).color===getComputedStyle(document.querySelector('.channel-probe-model')).color))) throw Error('skipped state is not neutral');
  await expect(result).toContainText({zh:'未执行',en:'Not run',ar:'لم يُنفذ'}[language]);await expect(page.locator('.channel-probe-latency')).toHaveCount(0);await expect(result).toContainText({zh:'暂无真实测试结果',en:'No completed test',ar:'لا تتوفر نتيجة اختبار منفذ'}[language]);
  if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)) throw Error('horizontal overflow');
  if(errors.length) throw Error(errors.join('\n'));
  await page.screenshot({path:path.join(out,`${language}-${theme}.png`)});await page.close();
 }
 console.log('Six localized narrow-screen skipped-probe checks passed.');
} finally {await browser?.close();await vite.close();}
