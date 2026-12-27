'use strict';
// Run against an unpacked test build, never a browser's installed extension.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');

const bundle=path.resolve(process.env.QY_BUNDLE || path.join(__dirname,'../mini'));
const executablePath=path.resolve(process.env.QY_CHROME || path.join(__dirname,'../.qa/chrome-win64/chrome.exe'));
const fixture='https://api.deepseek.com/local-persistence-test';
const fakeKeys=['0','1'].map(digit=>'sk-'+digit.repeat(32));
const flash='deepseek-flash', pro='deepseek-v4-pro';

async function checkStorage(worker){
  const leaked=await worker.evaluate(async keys=>{
    const found=[];
    for(const area of ['local','session','sync']){
      const data=JSON.stringify(await chrome.storage[area].get(null));
      if(keys.some(key=>data.includes(key))) found.push(area);
    }
    return found;
  },fakeKeys);
  assert.deepEqual(leaked,[],'plaintext appeared in chrome.storage');
}

async function checkTranslation(worker,model,expectedKey){
  const result=await worker.evaluate(async model=>{
    const before=self.testRequests.length;
    const response=await DeepSeek.translate({
      texts:['An isolated test.'],target:'zh',source:'auto',kind:'page',model
    });
    return {
      translated:response?.translations?.[0]==='测试译文',
      missing:/请先.*(?:密钥|key)/i.test(response?.error || ''),
      requests:self.testRequests.slice(before)
    };
  },model);
  if(expectedKey===null){
    assert.deepEqual(result,{translated:false,missing:true,requests:[]},'a forgotten key must not authorize a request');
  }else{
    assert.deepEqual(result,{translated:true,missing:false,requests:[{endpoint:true,model,keyIndex:expectedKey}]});
  }
  await checkStorage(worker);
}

async function checkNoEcho(popup){
  assert.equal(await popup.evaluate(keys=>{
    const field=document.querySelector('#key');
    return field.type==='password' && !field.value &&
      !keys.some(key=>document.documentElement.outerHTML.includes(key));
  },fakeKeys),true,'the popup must not echo the saved key');
}

async function settings(popup,saved){
  if(saved) await popup.click('#config');
  await popup.locator('#setup').waitFor();
  assert.equal(await popup.locator('#forget').isVisible(),saved);
  await checkNoEcho(popup);
}

async function save(popup,model,index){
  await popup.selectOption('#model',model);
  if(index!==undefined) await popup.fill('#key',fakeKeys[index]);
  await popup.click('#save');
  await popup.locator('#setup').waitFor({state:'hidden'});
  await popup.locator('#page:enabled').waitFor();
  await checkNoEcho(popup);
}

async function checkRegistrations(worker,dot){
  const expected=dot?['qy-ctrl','qy-dot','qy-float']:['qy-ctrl','qy-float'];
  // onInstalled and onStartup may still be registering the launchers when
  // the first tab responds. Wait for the actual browser registration list.
  const ids=await worker.evaluate(async expected=>{
    const deadline=performance.now()+5000;
    while(true){
      const scripts=await chrome.scripting.getRegisteredContentScripts();
      const ids=scripts.map(script=>script.id).sort();
      if(ids.join()===expected.join() || performance.now()>=deadline) return ids;
      await new Promise(resolve=>setTimeout(resolve,60));
    }
  },expected);
  assert.deepEqual(ids,expected,'launcher registrations must respect the saved choice without enabling site translation');
}

async function checkSwitches(popup,dot){
  await popup.locator('#page:enabled').waitFor();
  assert.deepEqual(await popup.evaluate(()=>['floating','dot','ctrl','auto'].map(id=>
    document.getElementById(id).checked)),[true,dot,true,false],'incorrect launcher or automatic translation switches');
}

async function test(root){
  const profile=path.join(root,'profile');
  const extension=path.join(root,'extension');
  fs.mkdirSync(profile);
  fs.cpSync(bundle,extension,{recursive:true,filter:file=>!fs.lstatSync(file).isSymbolicLink()});
  const manifestFile=path.join(extension,'manifest.json');
  const manifest=JSON.parse(fs.readFileSync(manifestFile,'utf8'));
  // Simulate previously granted optional access only in the disposable copy.
  // HTTP(S) remains blocked except for the one local Playwright response.
  manifest.host_permissions=[...new Set([...(manifest.host_permissions||[]),...(manifest.optional_host_permissions||[])])];
  delete manifest.optional_host_permissions;
  // A cold MV3 worker can be asleep until the first event. In the temporary
  // copy only, have our one fixture trigger the ordinary hasKey message.
  fs.writeFileSync(path.join(extension,'qa-wake.js'),`
    (async()=>{
      // A content script may ask for a boolean, never replace or erase a key.
      for(const op of ['clear','save']){
        const reply=await chrome.runtime.sendMessage({qy:'key',op,key:'sk-'+'2'.repeat(16)}).catch(()=>null);
        if(reply?.ok) throw Error();
      }
      const ready=await chrome.runtime.sendMessage({qy:'hasKey'});
      document.documentElement.dataset.testReady=String(ready);
    })().catch(()=>document.documentElement.dataset.testReady='error');
  `,{flag:'wx'});
  (manifest.content_scripts??=[]).push({matches:[fixture],js:['qa-wake.js'],run_at:'document_idle'});
  fs.writeFileSync(manifestFile,JSON.stringify(manifest));
  let extensionId;

  async function run(saved,expectedCalls,steps){
    const freshInstall=extensionId===undefined;
    const context=await chromium.launchPersistentContext(profile,{
      executablePath,headless:true,locale:'zh-CN',
      args:['--headless=new','--mute-audio','--disable-gpu','--disable-background-networking',
        '--disable-extensions-except='+extension,'--load-extension='+extension,
        '--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server']
    });
    try{
      context.setDefaultTimeout(7000);
      await context.route(/^https?:/,route=>route.request().url()===fixture
        ? route.fulfill({contentType:'text/html;charset=utf-8',body:'<!doctype html><p>An isolated test.</p>'})
        : route.abort());
      assert.ok(!context.pages().some(p=>p.url().endsWith('/popup.html')),'startup must not restore a popup');
      const page=context.pages()[0] || await context.newPage();
      await page.goto(fixture);
      await page.waitForFunction(()=>document.documentElement.dataset.testReady!==undefined);
      assert.equal(await page.evaluate(()=>document.documentElement.dataset.testReady),String(saved));
      const target=worker=>worker.url().endsWith('/'+manifest.background.service_worker);
      const worker=context.serviceWorkers().find(target) || await context.waitForEvent('serviceworker',target);
      const identity=await worker.evaluate(keys=>{
        // Only the numeric fixture index leaves the mock. Never record or log headers.
        self.testRequests=[];
        self.fetch=async(url,options)=>{
          const auth=new Headers(options.headers).get('Authorization');
          self.testRequests.push({
            endpoint:String(url)==='https://api.deepseek.com/chat/completions',
            model:JSON.parse(options.body).model,
            keyIndex:keys.findIndex(key=>auth==='Bearer '+key)
          });
          return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({translations:['测试译文']})}}],
            usage:{prompt_tokens:10,completion_tokens:3}});
        };
        return {id:chrome.runtime.id,version:chrome.runtime.getManifest().version};
      },fakeKeys);
      extensionId??=identity.id;
      assert.equal(identity.id,extensionId,'the extension ID must survive a restart');
      assert.equal(identity.version,manifest.version);
      await checkStorage(worker);
      assert.equal(await worker.evaluate(()=>chrome.permissions.contains({origins:['https://*/*','http://*/*']})),true);
      await checkRegistrations(worker,freshInstall);
      // A dynamic script registered after the initial navigation is injected
      // on the next document. Verify it appears before any popup is opened.
      const launcher=page.locator('[data-qy-ui="float"]');
      if(!await launcher.count()){
        await page.reload();
        await page.waitForFunction(()=>document.documentElement.dataset.testReady!==undefined);
        assert.equal(await page.evaluate(()=>document.documentElement.dataset.testReady),String(saved));
      }
      await launcher.waitFor();
      assert.equal(await page.locator('[data-qy-paragraph]').count(),0);
      assert.equal(await worker.evaluate(()=>self.testRequests.length),0,'launchers must never initiate translation on startup');
      const openPopup=async()=>{
        const popup=await context.newPage();
        await page.bringToFront();
        await popup.goto('chrome-extension://'+extensionId+'/'+manifest.action.default_popup);
        await popup.locator(saved?'#page:enabled':'#setup').waitFor();
        await checkNoEcho(popup);
        if(saved) await checkSwitches(popup,false);
        return popup;
      };
      await steps(worker,openPopup);
      await checkRegistrations(worker,false);
      assert.equal(await worker.evaluate(()=>self.testRequests.length),expectedCalls,'unexpected translation request');
      await checkStorage(worker);
    }finally{
      await context.close();
    }
  }

  await run(false,0,async(worker,openPopup)=>{
    const popup=await openPopup();
    await settings(popup,false);
    await save(popup,flash,0);
    await checkSwitches(popup,true);
    await popup.uncheck('#dot');
    await popup.waitForFunction(()=>{
      const dot=document.querySelector('#dot');
      return !dot.disabled && !dot.checked;
    });
    await checkSwitches(popup,false);
    await popup.close();
  });
  await run(true,3,async(worker,openPopup)=>{
    await checkTranslation(worker,flash,0); // Before loading any popup code.
    const popup=await openPopup();
    await settings(popup,true);
    await save(popup,pro); // Blank field must retain the existing credential.
    await checkTranslation(worker,pro,0);
    await settings(popup,true);
    await save(popup,pro,1);
    await checkTranslation(worker,pro,1);
    await popup.close();
  });
  // Change the version at the same unpacked path while Chrome is fully closed.
  const parts=manifest.version.split('.').map(Number);
  while(parts.length<3) parts.push(0);
  parts[2]++;
  manifest.version=parts.join('.');
  fs.writeFileSync(manifestFile,JSON.stringify(manifest));
  await run(true,1,async(worker,openPopup)=>{
    await checkTranslation(worker,pro,1);
    const popup=await openPopup();
    await settings(popup,true);
    await popup.click('#forget');
    await popup.locator('#forget').waitFor({state:'hidden'});
    await checkNoEcho(popup);
    await checkTranslation(worker,pro,null);
    await popup.close();
  });
  await run(false,0,async(worker,openPopup)=>{
    await checkTranslation(worker,pro,null);
    const popup=await openPopup();
    await settings(popup,false);
    await popup.click('#cancel');
    await checkSwitches(popup,false);
    await popup.close();
  });
}

async function main(){
  const temp=fs.realpathSync(os.tmpdir());
  const root=fs.mkdtempSync(path.join(temp,'qingyi-persistence-'));
  const original=fs.lstatSync(root);
  try{
    await test(root);
  }finally{
    // Only remove the exact temp directory created above, never either input path.
    const current=fs.lstatSync(root);
    assert.ok(path.dirname(root)===temp && /^qingyi-persistence-[a-zA-Z0-9]{6}$/.test(path.basename(root)) &&
      fs.realpathSync(root)===root && current.isDirectory() && !current.isSymbolicLink() &&
      current.dev===original.dev && current.ino===original.ino,'temporary test directory identity changed');
    fs.rmSync(root,{recursive:true,maxRetries:8,retryDelay:200});
  }
  console.log('PASS persistence: launcher defaults, opt-out, restart, model change, key replacement, update and removal');
}
main().catch(error=>{
  console.error(String(error.stack || error).replace(/sk-[A-Za-z0-9_-]+/g,'[redacted]'));
  process.exitCode=1;
});
