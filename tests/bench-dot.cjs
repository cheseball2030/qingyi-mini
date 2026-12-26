'use strict';
// node tests/bench-dot.cjs with Playwright and a separate Chrome for Testing.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const {setTimeout: wait} = require('node:timers/promises');
const fs = require('node:fs');
const path = require('node:path');
const chromePath = path.resolve(process.env.QY_CHROME || path.resolve(__dirname, '../.qa/chrome-win64/chrome.exe'));
const ext = path.resolve(__dirname, '../mini');
const url = 'https://api.deepseek.com/local-test';
const body = fs.readFileSync(path.join(__dirname,'lite-reader.html'));
const round = n => Math.round(n * 100) / 100;

async function measure(cdp) {
  await wait(500);
  const heapKiB = [];
  for (let i = 0; i < 3; i++) {
    await cdp.send('HeapProfiler.collectGarbage');
    heapKiB.push(round((await cdp.send('Runtime.getHeapUsage')).usedSize / 1024));
  }
  const {jsEventListeners} = await cdp.send('Memory.getDOMCounters');
  const metrics = async () => Object.fromEntries(
    (await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  const a = await metrics();
  await wait(4000);
  const b = await metrics();
  return {heapKiB, medianKiB: [...heapKiB].sort((x,y) => x-y)[1], jsEventListeners,
    idleWindowMs: round(1000*(b.Timestamp-a.Timestamp)),
    idleTaskMs: round(1000*(b.TaskDuration-a.TaskDuration))};
}

(async () => {
  assert.equal(fs.realpathSync(chromePath).toLowerCase(), chromePath.toLowerCase());
  assert.ok(fs.existsSync(path.join(ext,'dot.js')), 'Build mini/dot.js first');
  const ctx = await chromium.launchPersistentContext('', {
    executablePath: chromePath, headless: true, locale: 'zh-CN',
    args: ['--headless=new','--disable-gpu','--mute-audio','--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server',
      '--disable-extensions-except='+ext, '--load-extension='+ext]
  });
  try {
    await ctx.route(/^https?:/, r => r.request().url() === url
      ? r.fulfill({body, contentType:'text/html;charset=utf-8'}) : r.abort());
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker',{timeout:7000});
    await worker.evaluate(() => {
      self.requests = 0;
      self.fetch = async () => { self.requests++; return new Response('{}',{status:403}); };
    });
    const page = ctx.pages()[0];
    await page.goto(url);
    const popup = await ctx.newPage();
    await page.bringToFront();
    await popup.goto(worker.url().replace('background.js','popup.html'));
    await popup.locator('#setup').waitFor({timeout:5000});
    const id = await popup.evaluate(async () => {
      await chrome.storage.session.set({dsKey:'sk-test-only'});
      return (await chrome.tabs.query({active:true,currentWindow:true}))[0].id;
    });
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Performance.enable');
    const off = await measure(cdp);
    const injected = await popup.evaluate(async tabId => {
      await chrome.storage.local.set({dotOn:true});
      const result = await chrome.scripting.executeScript({target:{tabId},files:['dot.js']});
      return result.some(r => r.frameId === 0);
    }, id);
    assert.ok(injected);
    const on = await measure(cdp);
    const idleRequests = await worker.evaluate(() => self.requests);
    console.log(JSON.stringify({browser:ctx.browser().version(), off, on, idleRequests,
      heapDeltaKiB:round(on.medianKiB-off.medianKiB),
      idleTaskDeltaMs:round(on.idleTaskMs-off.idleTaskMs),
      limits:'同一测试页注入前后各取 3 次 GC 后的 JS 堆中位数，含扩展隔离环境，未计浏览器总内存。4 秒空闲主线程任务时长受采样与调度误差影响，不代表整机 CPU 使用率。未触发悬停或调用真实翻译。'
    },null,2));
    assert.equal(idleRequests,0);
  } finally { await ctx.close(); }
})().catch(e => { console.error(e); process.exitCode=1; });
