'use strict';
const {chromium}=require('playwright');
const {strict:assert}=require('node:assert');
const path=require('node:path');
const fs=require('node:fs');
const qa=path.resolve(__dirname,'../.qa');
const ext=process.env.QY_BUNDLE || path.resolve(__dirname,'../mini');
const manifest=JSON.parse(fs.readFileSync(path.join(ext,'manifest.json'),'utf8'));
assert.equal(manifest.content_scripts,undefined,'Lite must not inject static content scripts');
assert.deepEqual(Object.keys(manifest.commands),['page'],'Only the page translation shortcut should remain');
const mockUrl='https://api.deepseek.com/local-test';
const fixture=fs.readFileSync(path.resolve(__dirname,'lite-reader.html'),'utf8');
fs.mkdirSync(qa,{recursive:true});
(async()=>{
 const ctx=await chromium.launchPersistentContext('',{
   executablePath:process.env.QY_CHROME || path.resolve(qa,'chrome-win64/chrome.exe'),headless:true,locale:'zh-CN',deviceScaleFactor:1.25,
   args:['--headless=new','--mute-audio','--disable-gpu','--disable-extensions-except='+ext,'--load-extension='+ext,
     '--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server']
 });
 try{
   const errors=[];
   ctx.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
   await ctx.route(/^https?:/,r=>r.request().url()===mockUrl?r.fulfill({body:fixture,contentType:'text/html;charset=utf-8'}):r.abort());
   const worker=ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker',{timeout:6500});
   await worker.evaluate(()=>{
     self.calls=[];
     self.fetch=async (url, options)=>{
       const {messages,model,thinking,response_format}=JSON.parse(options.body);
       const {texts}=JSON.parse(messages[1].content);
       calls.push({url, auth:options.headers.Authorization==='Bearer sk-'+'0'.repeat(16),texts,model,thinking,response_format});
       if(self.failure) return new Response('{}',{status:self.failure});
       const pairs=[
         ['夜空','一起看看夜空中的星星吧'],
         ['Şehrin','找一个远离城市灯光的安静角落。'],
         ['별을','看星星并不需要望远镜。'],
         ['مرحبا','欢迎来到星星的世界。'],
         ['A bright','今晚能看见一颗明亮的彗星。\n日落后，向西看。🌠'],
         ['The spring workshop','春季工作坊将在周六开放。'],
         ['Bring a notebook','带一本笔记本，记录花园里光线的变化。'],
         ['The east gate','东门会在日落前一小时关闭。'],
         ['Our next walk','下次散步从池塘边的木桥出发。']
       ];
       const translations=texts.map(t=>pairs.find(([start])=>t.startsWith(start))?.[1]||'你好');
       return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({translations})}}],
         usage:{prompt_tokens:200,prompt_cache_hit_tokens:10,completion_tokens:75}}));
     };
   });
   const page=ctx.pages()[0];
   page.setDefaultTimeout(5000);
   page.on('pageerror',e=>errors.push(e.message));
   await page.goto(mockUrl);
   const popup=await ctx.newPage();
   popup.on('pageerror',e=>console.error('Popup',e));
   popup.on('console',m=>{if(m.type()==='error')console.error(m.text())});
   popup.setDefaultTimeout(4500);
   await popup.setViewportSize({width:360,height:610});
   await page.bringToFront();
   await popup.goto(worker.url().replace('background.js','popup.html'));
   const shot=async name=>popup.locator('body').screenshot({path:path.join(qa,name+'.png')});
   await popup.locator('#setup').waitFor();
   await shot('setup');
   const id=await popup.evaluate(async()=> (await chrome.tabs.query({active:true,currentWindow:true}))[0].id);
   const command=(action,value)=>worker.evaluate(([id,action,value])=>QY.tabCommand(id,action,value),[id,action,value]);
   // Query the tab directly. Calling QY.tabCommand here could inject the scripts being tested.
   const probe=()=>popup.evaluate(id=>chrome.tabs.sendMessage(id,{qy:'status'},{frameId:0}),id);
   const history=()=>worker.evaluate(()=>calls);
   await assert.rejects(probe(),/Receiving end does not exist/);
   assert.deepEqual(await history(),[]);
   await popup.click('#save');
   assert.equal(await popup.locator('#problem').isVisible(),true);
   await popup.fill('#key','sk-'+'0'.repeat(16));
   await popup.click('#save');
   await popup.waitForFunction(()=>document.querySelector('#page').disabled===false);
   assert.deepEqual(await history(),[]);
   await shot('ungranted');
   await assert.rejects(probe(),/Receiving end does not exist/);
   await popup.click('#page');
   await page.waitForFunction(()=>document.querySelectorAll('[data-qy-paragraph]').length===4);
   assert.equal((await probe()).page.count,4);
   const calls=await history();
   console.log('batch',calls);
   assert.equal(calls.length,1);
   const call=calls[0];
   assert.equal(call.url,'https://api.deepseek.com/chat/completions');
   assert.equal(call.auth,true);
   assert.equal(call.model,'deepseek-flash');
   assert.equal(call.thinking.type,'disabled');
   assert.equal(call.response_format.type,'json_object');
   assert.equal(call.texts.length,4);
   for(const s of ['夜空','Şehrin','별을','مرحبا']) assert.ok(call.texts.some(t=>t.includes(s)));
   await popup.waitForTimeout(1200);
   await shot('translated');
   await page.screenshot({clip:{x:317,y:16,width:646,height:450},path:path.join(qa,'bilingual.png')});
   for (const mode of ['only','first','dual']) {
     await popup.click('#reading [data-reading="'+mode+'"]');
     await page.waitForFunction(mode=>document.querySelectorAll('[data-qy-paragraph="'+mode+'"]').length===4,mode);
     const layout=await page.locator('#first').evaluate(el=>{
       const host=el.querySelector('[data-qy-paragraph]');
       return {
         source:getComputedStyle(el).visibility,
         translation:getComputedStyle(host).visibility,
         readable:host.getBoundingClientRect().height>0,
         before:el.firstChild===host
       };
     });
     assert.deepEqual(layout,{source:mode==='only'?'hidden':'visible',translation:'visible',readable:true,before:mode==='first'});
     assert.equal((await history()).length,1,'changing reading order must reuse translations');
   }
   await popup.click('#page');
   await page.locator('[data-qy-paragraph]').first().waitFor({state:'detached'});
   await command('page');
   await page.waitForFunction(()=>document.querySelectorAll('[data-qy-paragraph]').length===4);
   assert.equal((await history()).length,1,'same-page repeat should use the cache');
   await command('page');
   // Dispatch the same action as the selection context-menu handler.
   await command('translateSelection','Merhaba!');
   await page.locator('[data-qy-ui="selection"]').waitFor();
   await page.waitForTimeout(180);
   assert.equal((await history()).at(-1).texts[0],'Merhaba!');
   await page.keyboard.press('Escape');
   await page.locator('[data-qy-ui="selection"]').waitFor({state:'detached'});

   // Exercise real registrations and trusted mouse events, but grant no new
   // host permissions. Only the already-authorized fixture can load these scripts.
   await worker.evaluate(()=>{
     chrome.permissions.contains=async()=>!!(await chrome.storage.session.get('qaGranted')).qaGranted;
     const register=chrome.scripting.registerContentScripts.bind(chrome.scripting);
     chrome.scripting.registerContentScripts=entries=>register(entries.map(entry=>
       ['qy-float','qy-dot','qy-ctrl'].includes(entry.id)?{...entry,matches:['https://api.deepseek.com/*']}:entry
     ));
   });
   const mockPermissions=()=>popup.evaluate(()=>{
     chrome.permissions.request=async({origins})=>{
       if(origins.length!==2 || !origins.includes('https://*/*') || !origins.includes('http://*/*')) return false;
       await chrome.storage.session.set({qaGranted:true});
       return true;
     };
     chrome.permissions.remove=async()=>{
       await chrome.storage.session.remove('qaGranted');
       return true;
     };
   });
   const toggle=async(selector,scriptId,on)=>{
     await popup.locator(selector).setChecked(on);
     await popup.waitForFunction(async ([selector,scriptId,on])=>{
       const control=document.querySelector(selector);
       const scripts=await chrome.scripting.getRegisteredContentScripts({ids:[scriptId]});
       return !control.disabled && control.checked===on && Boolean(scripts.length)===on;
     },[selector,scriptId,on]);
   };
   const floating=page.locator('[data-qy-ui="float"]');
   const dot=page.locator('[data-qy-ui="dot"]');
   const card=page.locator('[data-qy-ui="selection"]');
   const floatLabel=text=>page.waitForFunction(text=>
     document.querySelector('[data-qy-ui="float"]')?.getAttribute('aria-label')?.includes(text),text);
   const initialCalls=(await history()).length;
   for(const id of ['floating','dot','ctrl']) assert.equal(await popup.isChecked('#'+id),true);
   assert.equal(await popup.isChecked('#auto'),false);
   await popup.evaluate(()=>chrome.permissions.request=async()=>false);
   await popup.click('#grant');
   await popup.waitForFunction(()=>!document.querySelector('#grant').disabled && document.querySelector('#message').textContent.includes('尚未授权'));
   assert.equal(await floating.count(),0);
   assert.deepEqual(await worker.evaluate(()=>chrome.scripting.getRegisteredContentScripts()),[]);
   assert.equal((await history()).length,initialCalls);
   await mockPermissions();
   await popup.click('#grant');
   await floatLabel('翻译本页');
   await popup.waitForFunction(()=>document.querySelector('#grant').hidden && !document.querySelector('#dot').disabled);
   assert.deepEqual(await worker.evaluate(async()=>(await chrome.scripting.getRegisteredContentScripts()).map(e=>e.id).sort()),['qy-ctrl','qy-dot','qy-float']);
   assert.equal((await history()).length,initialCalls);
   await shot('home');
   await toggle('#ctrl','qy-ctrl',false);
   await toggle('#dot','qy-dot',false);
   assert.equal(await popup.isChecked('#dot'),false);
   const viewport=page.viewportSize();
   const clientWidth=()=>page.evaluate(()=>document.documentElement.clientWidth);
   const docked=async side=>{
     await page.waitForFunction(side=>{
       const host=document.querySelector('[data-qy-ui="float"]');
       if(host?.dataset.dock!==side) return false;
       const r=host.getBoundingClientRect();
       const x=side==='left'?0:document.documentElement.clientWidth-40;
       return r.width===40 && r.height===40 && Math.abs(r.x-x)<1;
     },side);
     return floating.boundingBox();
   };
   const leaveDock=async()=>{
     await page.mouse.move(viewport.width/2,12);
     await page.waitForTimeout(320);
   };
   const dragDock=async(side,x,y)=>{
     const box=await docked(side);
     // First hit the exposed part of the collapsed button, then grab its center.
     await page.mouse.move(box.x+(side==='left'?6:34),box.y+20);
     await page.waitForTimeout(210);
     await page.mouse.move(box.x+20,box.y+20);
     await page.mouse.down();
     try { await page.mouse.move(x,y,{steps:20}); }
     finally { await page.mouse.up(); }
   };
   await leaveDock();
   const start=await docked('right');
   const width=await clientWidth();
   const clip={x:width-312,y:Math.round(start.y+20)-52,width:312,height:105};
   const rest=await page.screenshot({clip,path:path.join(qa,'launcher-rest.png')});
   // Enter the 40px hover area without touching the visible 17px strip.
   await page.mouse.move(width-33,start.y+20);
   await page.waitForTimeout(210);
   const expanded=await page.screenshot({clip,path:path.join(qa,'launcher.png')});
   assert.ok(!expanded.equals(rest),'hover must visibly expand the docked button');
   await leaveDock();
   assert.ok((await page.screenshot({clip})).equals(rest),'the launcher must retract on pointer exit');
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width,'the dock must not widen the page');
   assert.equal((await history()).length,initialCalls,'hover must not request translation');

   for(const side of ['left','right']){
     const left=side==='left';
     await dragDock(left?'right':'left',left?38:width-5,left?244:376);
     await leaveDock();
     const placed=await docked(side);
     if(left){
       const leftClip={...clip,x:0,y:Math.round(placed.y+20)-52};
       await page.screenshot({clip:leftClip,path:path.join(qa,'launcher-left-rest.png')});
       await page.mouse.move(33,placed.y+20);
       await page.waitForTimeout(220);
       await page.screenshot({clip:leftClip,path:path.join(qa,'launcher-left.png')});
       await leaveDock();
     }
     await page.reload();
     await floatLabel('翻译本页');
     const reloaded=await docked(side);
     assert.ok(Math.abs(reloaded.y-placed.y)<2,side+' dock height must persist across reloads');
     await page.setViewportSize({...viewport,width:viewport.width-180});
     await docked(side);
     await page.setViewportSize(viewport);
     await docked(side);
     assert.equal((await history()).length,initialCalls,'docking and resizing must not request translation');
   }

   // A single click on the exposed edge must act immediately, even without a
   // preceding hover. Restoring the original must not send another request.
   const right=await docked('right');
   const clickEdge=()=>page.mouse.click(right.x+34,right.y+20);
   await clickEdge();
   await floatLabel('还原原文');
   await page.waitForFunction(()=>document.querySelectorAll('[data-qy-paragraph]').length===4);
   await leaveDock();
   await clickEdge();
   await floatLabel('翻译本页');
   await page.locator('[data-qy-paragraph]').first().waitFor({state:'detached'});
   const dockCalls=(await history()).length;
   assert.equal(dockCalls,initialCalls+1,'a docked translate/restore pair must issue exactly one request');
   await dragDock('right',135,285);
   await page.waitForTimeout(150);
   const moved=await floating.boundingBox();
   assert.equal(await floating.getAttribute('data-dock'),null);
   assert.ok(Math.abs(moved.x+20-135)<2 && Math.abs(moved.y+20-285)<2,'dragging away must undock the launcher');
   assert.equal((await history()).length,dockCalls,'drag must not request translation');
   await page.reload();
   await floatLabel('翻译本页');
   const restored=await floating.boundingBox();
   assert.equal(await floating.getAttribute('data-dock'),null);
   await assert.rejects(probe(),/Receiving end does not exist/);
   assert.ok(Math.abs(restored.x-moved.x)<2 && Math.abs(restored.y-moved.y)<2,'drag position must persist');
   await floating.click({button:'right'});
   await floating.waitFor({state:'detached'});
   await page.reload();
   await page.waitForTimeout(160);
   assert.equal(await floating.count(),0,'site-specific hide must persist');
   await page.bringToFront();
   await popup.reload();
   await mockPermissions();
   await popup.click('#restore');
   await floatLabel('翻译本页');
   assert.equal(await popup.isChecked('#dot'),false,'explicit opt-out must persist');
   assert.equal(await popup.isChecked('#ctrl'),false,'explicit opt-out must persist');
   await toggle('#dot','qy-dot',true);
   await shot('shortcuts');
   assert.equal(await popup.isChecked('#floating'),true);
   await page.reload();
   await floatLabel('翻译本页');
   assert.equal((await history()).length,dockCalls,'showing optional controls must not translate the page');
   await floating.click();
   await floatLabel('还原原文');
   await page.waitForFunction(()=>document.querySelectorAll('[data-qy-paragraph]').length===4);
   const translatedCalls=(await history()).length;
   assert.equal(translatedCalls,dockCalls+1);

   // Select the first word with a real pointer drag, without touching its
   // translated sibling. A short pass over the dot must not issue a request.
   const selectWord=async()=>{
     await page.mouse.click(5,5);
     const {left,right,y}=await page.locator('#first').evaluate(el=>{
       const range=document.createRange();
       range.setStart(el.firstChild,0);
       range.setEnd(el.firstChild,6);
       const rect=range.getBoundingClientRect();
       return {left:rect.left+1,right:rect.right-1,y:rect.top+rect.height/2};
     });
     await page.mouse.move(left,y);
     await page.mouse.down();
     await page.mouse.move(right,y,{steps:6});
     await page.mouse.up();
     assert.equal(await page.evaluate(()=>getSelection().toString().trim()),'Şehrin');
   };
   await selectWord();
   await dot.waitFor();
   await page.screenshot({clip:{x:310,y:201,width:450,height:86},path:path.join(qa,'dot.png')});
   await dot.hover();
   await page.waitForTimeout(60);
   await page.mouse.move(5,5);
   await page.waitForTimeout(370);
   assert.equal(await card.count(),0);
   assert.equal((await history()).length,translatedCalls);
   await selectWord();
   await dot.hover();
   await card.waitFor();
   await page.waitForTimeout(140);
   const fromDot=await history();
   assert.equal(fromDot.length,translatedCalls+1);
   assert.deepEqual(fromDot.at(-1).texts,['Şehrin']);
   assert.equal((await probe()).page.count,4,'selection translation must not stop page translation');
   await page.keyboard.press('Escape');
   await card.waitFor({state:'detached'});

   for(const tag of ['input','textarea','div']){
     await page.evaluate(tag=>{
       const field=document.createElement(tag);
       field.id='private-field';
       field.style.cssText='position:fixed;top:12px;left:12px;width:200px;height:42px;font:18px/30px system-ui';
       if(tag==='input') field.type='password';
       if(tag==='div') {field.contentEditable='true';field.textContent='PrivateWords';}
       else field.value='PrivateWords';
       document.body.append(field);
     },tag);
     const field=page.locator('#private-field');
     await field.dblclick({position:{x:16,y:16}});
     await page.waitForTimeout(100);
     assert.equal(await dot.count(),0,'selection dot must ignore '+tag);
     await field.evaluate(el=>el.remove());
   }
   assert.equal((await history()).length,fromDot.length);
   await selectWord();
   await dot.waitFor();
   await toggle('#dot','qy-dot',false);
   await dot.waitFor({state:'detached'});
   await selectWord();
   await page.waitForTimeout(140);
   assert.equal(await dot.count(),0);
   await floatLabel('还原原文');
   await floating.click();
   await floatLabel('翻译本页');
   await page.locator('[data-qy-paragraph]').first().waitFor({state:'detached'});
   await toggle('#floating','qy-float',false);
   await floating.waitFor({state:'detached'});
   assert.equal((await history()).length,fromDot.length);
   assert.deepEqual(await worker.evaluate(()=>chrome.scripting.getRegisteredContentScripts()),[]);

   // Start with no page engine, then insert two posts after the registered
   // launcher has loaded. The pointer is over a nested span of the first post.
   const ctrlCalls=(await history()).length;
   const ctrlOn=()=>worker.evaluate(async()=>!!(await chrome.storage.local.get('ctrlOn')).ctrlOn);
   const tapCtrl=()=>page.keyboard.press('Control',{delay:55});
   const single=page.locator('[data-qy-paragraph="single"]');
   assert.equal(await popup.isChecked('#ctrl'),false);
   await toggle('#ctrl','qy-ctrl',true);
   assert.equal(await ctrlOn(),true);
   await page.reload();
   await page.bringToFront();
   await page.mouse.click(5,5);
   await page.waitForFunction(()=>document.hasFocus());
   await page.evaluate(()=>{
     const posts=document.createElement('section');
     posts.id='mock-posts';
     posts.innerHTML='<div data-testid="tweetText" lang="en"><span id="comet">A bright comet is visible tonight.</span>'+
       '<br><span>Look west after sunset.</span><img alt="🌠" width="20" height="20"></div>'+
       '<div data-testid="tweetText" lang="en"><span>A different post must stay local.</span></div>'+
       '<input id="ctrl-field" value="Private words"> '+
       '<a id="ctrl-link" href="#local-reference">Open reference</a> '+
       '<button id="ctrl-button" type="button">Next</button>'+
       '<p id="ctrl-chinese" lang="zh" style="margin:0">这段文字已经是简体中文。</p>'+
       '<div id="ctrl-gap" style="position:fixed;left:20px;top:300px;width:80px;height:40px"></div>';
     document.querySelector('article').prepend(posts);
   });
   const comet=page.locator('#comet');
   const noSingle=async (reason,expected=ctrlCalls)=>{
     await page.waitForTimeout(250);
     assert.equal(await page.locator('[data-qy-paragraph]').count(),0,reason);
     assert.equal((await history()).length,expected,reason);
   };
   await comet.hover();
   await page.keyboard.press('Control+ArrowLeft');
   await noSingle('Ctrl combined with another key must not translate');
   await page.keyboard.down('Control');
   try {
     await page.mouse.down();
     await page.mouse.up();
   } finally { await page.keyboard.up('Control'); }
   await noSingle('Ctrl with a pointer click must not translate');
   await page.click('#ctrl-field');
   await tapCtrl();
   await noSingle('Ctrl in an input must not translate');
   await comet.hover();
   await tapCtrl();
   await noSingle('an active input must suppress Ctrl even when the pointer has moved away');

   await page.mouse.click(5,5);
   await comet.hover();
   await tapCtrl();
   await single.waitFor();
   assert.equal(await page.locator('[data-qy-paragraph]').count(),1);
   assert.ok(await single.evaluate(host=>host.parentElement.querySelector('#comet')!==null));
   const afterCtrl=await history();
   assert.equal(afterCtrl.length,ctrlCalls+1);
   assert.deepEqual(afterCtrl.at(-1).texts,['A bright comet is visible tonight.\nLook west after sunset.🌠']);
   await comet.hover();
   await tapCtrl();
   await single.waitFor({state:'detached'});
   assert.equal((await history()).length,afterCtrl.length,'hiding the translation must not request it again');

   // A skipped paragraph or control is not empty space. Hover these controls
   // without focusing them so the active-element guard cannot mask a regression.
   for(const target of ['#ctrl-chinese','#ctrl-link','#ctrl-button','#ctrl-field']){
     await page.locator(target).hover();
     await tapCtrl();
     await noSingle('Ctrl on '+target+' must not fall back to translating the page',afterCtrl.length);
     assert.equal((await probe()).page.state,'off');
   }
   await page.mouse.move(5,300);
   assert.ok(await page.evaluate(()=>document.elementFromPoint(5,300).matches('body,html')));
   await page.keyboard.press('Control+ArrowRight');
   await noSingle('Ctrl in a shortcut on the blank margin must be ignored',afterCtrl.length);

   // A real page margin and an empty layout element should both toggle the
   // reader. Use a non-default layout to verify the saved preferences survive.
   const previousCtrlPrefs=(await probe()).prefs;
   await command('preferences',{reading:'first',style:'tint'});
   const expectedCtrlTexts=[...call.texts,afterCtrl.at(-1).texts[0],'A different post must stay local.'].sort();
   for(const blank of ['margin','empty div']){
     if(blank==='margin') await page.mouse.move(5,300);
     else await page.locator('#ctrl-gap').hover();
     await tapCtrl();
     await page.waitForFunction(n=>document.querySelectorAll('[data-qy-paragraph]').length===n,expectedCtrlTexts.length);
     const modes=await page.locator('[data-qy-paragraph]').evaluateAll(nodes=>({
       parents:new Set(nodes.map(el=>el.parentNode)).size,
       styled:nodes.every(el=>el.dataset.qyParagraph==='first' && el.parentNode.firstChild===el &&
         !!el.shadowRoot.firstChild.style.background)
     }));
     assert.deepEqual(modes,{parents:expectedCtrlTexts.length,styled:true},'one styled translation per paragraph');
     assert.equal((await probe()).page.count,expectedCtrlTexts.length);
     const translated=(await history()).slice(ctrlCalls).flatMap(c=>c.texts).sort();
     assert.deepEqual(translated,expectedCtrlTexts,'Ctrl on '+blank+' must reuse cached translations');
     await tapCtrl();
     await page.locator('[data-qy-paragraph]').first().waitFor({state:'detached'});
     const restoredCtrl=await probe();
     assert.equal(restoredCtrl.page.state,'off');
     assert.equal(restoredCtrl.prefs.reading,'first');
     assert.equal(restoredCtrl.prefs.style,'tint');
     assert.deepEqual((await history()).slice(ctrlCalls).flatMap(c=>c.texts).sort(),expectedCtrlTexts);
   }
   await command('preferences',{reading:previousCtrlPrefs.reading,style:previousCtrlPrefs.style});
   const ctrlEnd=(await history()).length;
   await toggle('#ctrl','qy-ctrl',false);
   assert.equal(await ctrlOn(),false);
   await page.bringToFront();
   await comet.hover();
   await tapCtrl();
   await noSingle('disabling Ctrl must remove the single-paragraph handler',ctrlEnd);
   await page.mouse.move(5,300);
   await tapCtrl();
   await noSingle('disabling Ctrl must also remove the blank-space handler',ctrlEnd);
   await page.locator('#mock-posts').evaluate(el=>el.remove());
   assert.deepEqual(await worker.evaluate(()=>chrome.scripting.getRegisteredContentScripts()),[]);

   // A fixed-height profile row on a synthetic X timeline must never gain
   // a translation, including quoted posts and recycled timeline entries.
   {
     await page.reload();
     await page.bringToFront();
     const before=(await history()).length;
     const bodies=[
       'The spring workshop opens on Saturday.',
       'Bring a notebook to record the changing light in the garden.',
       'The east gate closes one hour before sunset.',
       'Our next walk starts at the wooden bridge by the pond.'
     ];
     const post=(i,name,testid='')=>`
       <div class="byline" ${testid?'data-testid="'+testid+'"':''}>
         <a role="link" href="/fixture_user_${i}"><div class="display"><span>${name}</span></div></a>
         <svg data-testid="icon-verified" aria-label="Verified" viewBox="0 0 16 16" width="16" height="16">
           <circle cx="8" cy="8" r="8" fill="#2388ce"/><path d="M4 8l3 3 5-6" fill="none" stroke="white" stroke-width="2"/>
         </svg>
         <a href="/fixture_user_${i}">@fixture_user_${i}</a> ·
         <a href="/fixture_user_${i}/status/123"><time datetime="2026-01-01T09:00Z">2h</time></a>
       </div>
       <div data-testid="tweetText" lang="en"><span>${bodies[i]}</span></div>`;
     await page.evaluate(html=>{
       document.querySelector('style').textContent=`
         body{margin:0;background:#f5f7f9;font:16px/1.45 system-ui;color:#192933}
         #timeline{width:600px;margin:24px auto;background:white;border:1px solid #dde3e6}
         article{padding:20px 24px;border-bottom:1px solid #dde3e6}
         .quote{border:1px solid #dde3e6;padding:14px;margin-top:12px;border-radius:12px}
         .byline,.display{height:22px;line-height:22px;white-space:nowrap}
         .byline{display:flex;gap:6px;align-items:center;color:#566974;font-size:14px}
         .display{font-weight:700;color:#192933;font-size:16px}
         a{color:inherit;text-decoration:none}
         [data-testid="tweetText"]{margin-top:6px}`;
       document.body.innerHTML=html;
       window.scrollTo(0,0);
     },`<main id="timeline">
       <article data-testid="tweet">${post(0,'Meadow Workshop','User-Name')}
         <div role="link" class="quote">${post(1,'Amber Garden Notes','UserName')}</div>
       </article>
       <article data-testid="tweet">${post(2,'North Orchard Journal')}</article>
     </main>`);
     const layout=()=>page.locator('.byline').evaluateAll(rows=>rows.map(row=>{
       const box=row.getBoundingClientRect();
       const bottom=Math.max(box.bottom,...[...row.querySelectorAll('*')].map(n=>n.getBoundingClientRect().bottom));
       return {
         height:box.height, name:row.querySelector('.display').getBoundingClientRect().height,
         visible:getComputedStyle(row.querySelector('.display')).visibility==='visible',
         clear:bottom<=row.nextElementSibling.getBoundingClientRect().top
       };
     }));
     const initial=await layout();
     assert.equal(initial.length,3);
     assert.ok(initial.every(r=>r.visible && r.clear && r.height===22 && r.name===22));
     let expected=3;
     await command('page',true);
     for(const reading of ['dual','only','first','dual']){
       await command('preferences',{reading});
       await page.waitForFunction(mode=>[...document.querySelectorAll('[data-testid="tweetText"]')].every(el=>{
         const host=el.querySelector('[data-qy-paragraph="'+mode+'"]');
         return host?.shadowRoot.textContent.trim() && host.getBoundingClientRect().height>0 &&
           getComputedStyle(host).visibility==='visible' && (el.firstChild===host)===(mode==='first');
       }),reading);
       assert.equal(await page.locator('.byline [data-qy-paragraph]').count(),0,'author translated in '+reading);
       assert.equal(await page.locator('#timeline [data-qy-paragraph]').count(),3);
       assert.deepEqual(await layout(),initial,'profile layout changed in '+reading);
       const sent=(await history()).slice(before).flatMap(c=>c.texts);
       assert.deepEqual(sent.sort(),bodies.slice(0,expected).sort(),'only post bodies may be billed');
       if(reading==='first'){
         await page.locator('article:last-child').evaluate((article,html)=>{article.innerHTML=html},post(3,'Willow Pond Fieldnotes'));
         expected++;
       }
     }
     await page.locator('#timeline').screenshot({path:path.join(qa,'x-layout.png')});
     await command('page',false);
     await page.reload();
   }
   await popup.click('#config');
   await popup.selectOption('#model','deepseek-v4-pro');
   await popup.click('#save');
   await popup.waitForFunction(()=>document.querySelector('#engine').textContent.includes('Pro'));
   await worker.evaluate(()=>self.failure=402);
   await command('page');
   await page.waitForTimeout(530);
   const state=await command('status');
   assert.match(state.error,/余额/);
   assert.equal((await history()).at(-1).model,'deepseek-v4-pro');
   assert.equal(state.page.count,0);
   await command('page');
   await worker.evaluate(async()=>{
     self.failure=0;
     await chrome.scripting.registerContentScripts([{id:'site-test',js:[...QY.scripts,'auto.js'],matches:['https://api.deepseek.com/*']}]);
   });
   await page.reload();
   await page.locator('[data-qy-paragraph]').first().waitFor();
   const local=await worker.evaluate(()=>chrome.storage.local.get(null));
   assert.ok(!JSON.stringify(local).includes('sk-0000'));
   console.log('Settings and meter',local,await worker.evaluate(()=>chrome.storage.session.get('meter')));
   await popup.click('#config');
   await popup.click('#forget');
   await popup.waitForFunction(()=>document.querySelector('#forget').hidden);
   await popup.click('#cancel');
   await popup.locator('#options').waitFor();
   assert.equal(await worker.evaluate(()=>DeepSeek.hasKey()),false);
   const count=(await history()).length;
   await page.reload();
   await page.waitForTimeout(470);
   assert.equal((await history()).length,count);
   assert.deepEqual(errors,[]);
   console.log('PASS');
 }finally{await ctx.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
