'use strict';
importScripts('common.js');

chrome.runtime.onInstalled.addListener(() => {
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
  if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0 ||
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
    chrome.storage.session.get('dsKey').then(data=>respond(!!data.dsKey),()=>respond(false));
    return true;
  }
  if (req?.qy !== 'translate') return;
  DeepSeek.translate(req).then(respond,()=>respond({error:'请求未完成，请检查网络连接。'}));
  return true;
});
