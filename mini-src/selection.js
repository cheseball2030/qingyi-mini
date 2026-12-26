'use strict';
// Inject just this function for context-menu requests. No page scanner, pointer
// listeners or tab-wide polling are needed for a selection.
globalThis.translateSelection = async (tabId,text,documentId) => {
  const {source,target,model}=QY.settings((await chrome.storage.local.get('preferences')).preferences);
  const dest=documentId?{tabId,documentIds:[documentId]}:{tabId};
  return chrome.scripting.executeScript({target:dest,args:[text,source,target,model],
    func: async (text,source,target,model)=>{
      const selection=getSelection();
      const rect=selection?.rangeCount?Array.from(selection.getRangeAt(0).getClientRects()).at(-1):null;
      const lang=selection?.anchorNode?.parentElement?.closest('[lang]')?.lang;
      if (source==='auto' && target==='zh' && /\p{Script=Han}/u.test(text) && !/[\p{L}--\p{Script=Han}]/v.test(text)
          && !/^(ja|ko)/i.test(lang||'')) target='en';
      const host=document.createElement('div');
      host.dataset.qyUi='selection';
      host.popover='auto';
      host.translate=false;
      host.style.cssText='position:fixed;inset:auto;margin:0;padding:15px 17px;border:1px solid #dceace;border-radius:18px;'+
        'background:linear-gradient(165deg,#edf9d9,#fffffa 80%);color:#183d29;font:15px/1.65 system-ui;width:min(335px,85vw);box-sizing:border-box;'+
        'box-shadow:0 5px 28px #133a2722;max-height:48vh;overflow:auto;overflow-wrap:anywhere;';
      const shadow=host.attachShadow({mode:'closed'});
      const heading=document.createElement('strong');
      heading.textContent='青译 · DeepSeek';
      heading.style.cssText='display:block;color:#3b6a43;font-size:13px;margin-bottom:9px';
      const result=document.createElement('div');
      result.dir='auto';
      result.textContent='翻译中…';
      const copy=document.createElement('button');
      copy.textContent='复制';
      copy.hidden=true;
      copy.style.cssText='float:right;border:0;background:#d9f2b8;color:#254e32;cursor:pointer;border-radius:9px;padding:4px 12px';
      copy.onclick=async()=>{
        try { await navigator.clipboard.writeText(result.textContent);copy.textContent='已复制'; }
        catch { copy.textContent='请手动复制'; }
      };
      shadow.append(copy,heading,result);
      document.documentElement.append(host);
      host.addEventListener('toggle',e=>{if(e.newState==='closed')host.remove()});
      host.showPopover();
      const place=()=>{
        host.style.left=Math.max(8,Math.min(rect?.left||innerWidth/2-160,innerWidth-host.offsetWidth-10))+'px';
        host.style.top=Math.max(8,Math.min((rect?.bottom||50)+9,innerHeight-host.offsetHeight-10))+'px';
      };
      place();
      if(text.length>3000){result.textContent='选区过长，请分段选择或用 Alt + Q 翻译网页。';return}
      const data=await chrome.runtime.sendMessage({qy:'translate',kind:'selection',texts:[text],source,target,model});
      if(!host.isConnected) return;
      result.textContent=data.error||data.translations[0];
      copy.hidden=!!data.error;
      place();
    }
  });
};
