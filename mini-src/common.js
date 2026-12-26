(() => {
  'use strict';
  if (globalThis.QY) return;
  const names = new Intl.DisplayNames('zh-CN', {type:'language'});
  const codes = ('zh en ja ko tr es fr de ru pt it ar hi th vi id ms nl pl fa uk he el sv fi da no cs ro bg hu '+
    'sk sr hr sl et lv lt ga is ca eu gl ka hy az kk uz ky tg mn bn ta te ur pa ne si km lo my tl sw af am ha yo zu').split(' ');
  const languages = Object.fromEntries(codes.map(code=>[code,code==='zh'?'简体中文':names.of(code)]));
  languages['zh-Hant']='繁体中文';
  const scripts = ['common.js','page.js'];
  function settings(input={}) {
    const target = Object.hasOwn(languages,input.target) ? input.target : 'zh';
    const source = Object.hasOwn(languages,input.source) && input.source !== target ? input.source : 'auto';
    return {
      source, target,
      reading: ['first','only'].includes(input.reading) ? input.reading : 'dual',
      style: ['line','tint','plain'].includes(input.style) ? input.style : 'line',
      model: input.model === 'deepseek-v4-pro' ? input.model : 'deepseek-flash',
      revision: Number(input.revision) || 0
    };
  }
  async function tabCommand(id, qy, value) {
    if(qy==='translateSelection') return globalThis.translateSelection(id,value);
    const send = () => chrome.tabs.sendMessage(id, {qy, value}, {frameId:0});
    try { return await send(); }
    catch(e) {
      if (!/Receiving end does not exist/.test(e.message)) throw e;

      if(qy==='status'||qy==='preferences'||(qy==='page'&&value===false)){
        const {preferences}=await chrome.storage.local.get('preferences');
        const prefs=settings({...preferences,...(qy==='preferences'?value:{})});
        if(qy==='preferences') await chrome.storage.local.set({preferences:prefs});
        return {prefs,page:{state:'off',count:0}};
      }
      await chrome.scripting.executeScript({target:{tabId:id}, files:scripts});
      return send();
    }
  }
  globalThis.QY = {languages, settings, scripts, tabCommand};
})();
