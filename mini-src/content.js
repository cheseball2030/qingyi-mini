(() => {
  'use strict';
  if (globalThis.QYAuto) return;
  const cache=new Map();
  let engine, manual, prefs, error='', notice, timer, automatic=false;
  const read=async()=>QY.settings((await chrome.storage.local.get('preferences')).preferences);
  function notify(text) {
    if(document.hidden)return;
    notice?.remove();
    clearTimeout(timer);
    notice=document.createElement('div');
    notice.dataset.qyUi='notice';
    notice.style.cssText='all:initial;position:fixed;bottom:8vh;left:50%;transform:translateX(-50%);z-index:2147483647;'+
      'max-width:85vw;background:#153b32;color:white;border-radius:12px;font:14px/1.6 system-ui;padding:10px 16px;pointer-events:none';
    notice.textContent=text;
    document.documentElement.append(notice);
    timer=setTimeout(()=>notice.remove(),3500);
  }
  function stop(){
    engine?.destroy();
    manual?.destroy();
    manual=undefined;
    automatic=false;
    engine=undefined;
    globalThis.QYActive=false;
    globalThis.QYFloat?.(false);
    QYPage.stop();
    chrome.storage.onChanged.removeListener(change);
    clearTimeout(timer);
    notice?.remove();
    error='';
  }
  function apply(next){
    if(!prefs||next.model!==prefs.model||next.target!==prefs.target||next.source!==prefs.source||next.revision!==prefs.revision){
      stop();
      cache.clear();
    }else{
      if(next.style!==prefs.style) QYPage.setStyle(next.style);
      if(next.reading!==prefs.reading) QYPage.setReading(next.reading);
    }
    prefs=next;
  }
  function change(data,area){
    if(area==='local' && data.ctrlOn && !data.ctrlOn.newValue && manual) stop();
    if(area==='local' && data.preferences) apply(QY.settings(data.preferences.newValue));
  }
  async function toggle(on,auto=false) {
    if (on===!!engine) return;
    if(!on) return stop();
    if(!await chrome.runtime.sendMessage({qy:'hasKey'})){
      if(!auto) notify('请先点击青译图标，填写 DeepSeek API Key。');
      return;
    }
    if(engine)return;
    if(manual) stop();
    error='';
    chrome.storage.onChanged.addListener(change);
    const session=engine=QYTranslator.create({error(message){
      error=message;
      notify(message);
    }},cache);
    QYPage.start({...prefs,translate:(text,hint)=>session.translate(text,hint,prefs,'page')});
    globalThis.QYActive=true;
    automatic=auto;
    globalThis.QYFloat?.(true);
  }
  globalThis.QYOne=async el=>{
    if(QYPage.blank(el)) return globalThis.QYToggle();
    apply(await read());
    if(engine) return notify('整页翻译中。在空白处轻按 Ctrl 或按 Alt + Q 还原。');
    if(!manual){
      if(!await chrome.runtime.sendMessage({qy:'hasKey'})) return notify('请先点击青译图标，填写 DeepSeek API Key。');
      if(engine || !globalThis.QYCtrl) return;
      chrome.storage.onChanged.addListener(change);
      manual??=QYTranslator.create({error:notify},cache);
    }
    manual.resetErrors();
    const session=manual;
    const result=await QYPage.single(el,{...prefs,translate:(text,hint)=>session.translate(text,hint,prefs,'page')});
    if(result==='skip') notify('请把鼠标停在一段外语正文上，再轻按 Ctrl。');
  };
  globalThis.QYToggle=()=>handle({qy:'page'});
  async function handle({qy,value}){
    apply(await read());
    if(qy==='page') await toggle(value==='auto'?true:value??!engine,value==='auto');
    if(qy==='preferences'){
      apply(QY.settings({...prefs,...value}));
      await chrome.storage.local.set({preferences:prefs});
    }
    return {prefs,page:QYPage.status(),error};
  }
  globalThis.QYAuto=async()=>{apply(await read());await toggle(true,true)};
  chrome.runtime.onMessage.addListener((r,sender,reply)=>{
    if(sender.id===chrome.runtime.id && r?.qy==='auto-off'){
      if(automatic) stop();
      reply(true);
      return;
    }
    if (sender.id!==chrome.runtime.id || !['status','page','preferences'].includes(r?.qy)) return;
    handle(r).then(reply,()=>reply(null));
    return true;
  });
})();
