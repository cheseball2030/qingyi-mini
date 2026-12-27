'use strict';
importScripts('common.js');

const web=['https://*/*','http://*/*'];
const shortcuts=['float','dot','ctrl'];
let syncing=Promise.resolve();
// Missing settings default to on. Preserve deliberate opt-outs and keep the
// per-site auto-translation registrations entirely separate.
function syncShortcuts(name,on){
  async function sync(){
    const [data,scripts,allowed]=await Promise.all([
      chrome.storage.local.get(shortcuts.map(n=>n+'On')),
      chrome.scripting.getRegisteredContentScripts(),
      chrome.permissions.contains({origins:web})
    ]);
    const enabled=[], add=[], remove=[], changes={};
    for(const n of shortcuts){
      const flag=n+'On', id='qy-'+n;
      const want=n===name && typeof on==='boolean'?on:data[flag]!==false;
      if(want) enabled.push(n);
      if(data[flag]!==want) changes[flag]=want;
      const installed=scripts.some(script=>script.id===id);
      if(allowed && want && !installed) add.push({id,matches:web,js:[n+'.js'],runAt:'document_idle'});
      if((!want || !allowed) && installed) remove.push(id);
    }
    if(remove.length) await chrome.scripting.unregisterContentScripts({ids:remove});
    if(add.length) await chrome.scripting.registerContentScripts(add);
    if(Object.keys(changes).length) await chrome.storage.local.set(changes);
    return {enabled,allowed};
  }
  syncing=syncing.then(sync,sync);
  return syncing;
}
const refresh=()=>{syncShortcuts().catch(()=>{});};
chrome.runtime.onStartup.addListener(refresh);
chrome.permissions.onAdded.addListener(refresh);
chrome.permissions.onRemoved.addListener(refresh);
chrome.runtime.onInstalled.addListener(() => {
  refresh();
  chrome.contextMenus.removeAll(() => chrome.contextMenus.create({
    id: 'selection', title: '用青译翻译选中文字', contexts: ['selection'],
    documentUrlPatterns:['https://*/*','http://*/*']
  }));
});
async function invoke(tab, action, value) {
  if (!tab?.id) return;
  try { await QY.tabCommand(tab.id,action,value); }
  catch { /* Browser settings and the Web Store cannot receive scripts. */ }
}
chrome.contextMenus.onClicked.addListener((info,tab) => {
  if (info.menuItemId==='selection' && info.selectionText) invoke(tab,'translateSelection',info.selectionText);
});
chrome.commands.onCommand.addListener((name,tab)=>{
  if (name==='page') invoke(tab,name);
});

chrome.runtime.onMessage.addListener((req, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  if(sender.url===chrome.runtime.getURL('popup.html') && req?.qy==='shortcuts'){
    syncShortcuts(req.name,req.on).then(respond,()=>respond(null));
    return true;
  }
  // Only the packaged settings panel can save or erase a key. No message
  // handler returns the key itself, including to the popup.
  if (sender.url===chrome.runtime.getURL('popup.html') && req?.qy==='key') {
    const task=req.op==='save'?DeepSeek.saveKey(req.key):
      req.op==='clear'?DeepSeek.clearKey():DeepSeek.hasKey();
    task.then(result=>respond({ok:true,saved:req.op==='status'?result:req.op==='save'}),
      ()=>respond({ok:false}));
    return true;
  }
  if (!sender.tab || sender.frameId !== 0 ||
      !/^https?:\/\//.test(sender.url || '')) return;
  const tabId=sender.tab.id, documentId=sender.documentId;
  if(req?.qy==='float-page' || req?.qy==='load-one'){
    chrome.scripting.executeScript({target:{tabId,documentIds:[documentId]},files:QY.scripts})
      .then(()=>req.qy==='load-one'?true:chrome.tabs.sendMessage(tabId,{qy:'page'},{documentId}))
      .then(respond,()=>respond(null));
    return true;
  }
  if(req?.qy==='dot' && typeof req.text==='string' && req.text.length<=3000){
    translateSelection(tabId,req.text,documentId).then(()=>respond(true),()=>respond(false));
    return true;
  }
  if (req?.qy === 'hasKey') {
    DeepSeek.hasKey().then(respond,()=>respond(false));
    return true;
  }
  if (req?.qy !== 'translate') return;
  DeepSeek.translate(req).then(respond,()=>respond({error:'请求未完成，请检查网络连接。'}));
  return true;
});
