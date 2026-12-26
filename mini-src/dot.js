(() => {
  'use strict';
  if(globalThis.QYDot) return;
  const skip='[data-qy-ui],input,textarea,select,[contenteditable],[role="textbox"],[role="searchbox"],[translate="no" i],.notranslate';
  let current, timer;
  function clear(){
    clearTimeout(timer);
    if(!current) return;
    current.abort();
    current=null;
  }
  function check(e){
    if(!e.isTrusted || !e.isPrimary || e.button!==0 || e.target.closest?.(skip)) return;
    const sel=getSelection();
    if(!sel?.rangeCount || sel.isCollapsed || document.activeElement?.closest(skip)) return;
    const range=sel.getRangeAt(0);
    const blocked=n=>(n.nodeType===1?n:n.parentElement)?.closest(skip);
    if(blocked(range.startContainer) || blocked(range.endContainer)) return;
    const text=sel.toString().trim();
    if(!text || text.length>3000 || !/\p{L}/u.test(text)) return;
    const rect=Array.from(range.getClientRects()).at(-1);
    if(!rect?.width || rect.bottom<0 || rect.top>innerHeight) return;
    clear();
    const dot=document.createElement('button');
    dot.type='button';
    dot.dataset.qyUi='dot';
    dot.setAttribute('aria-label','悬停翻译选区');
    let x=Math.min(innerWidth-24,Math.max(2,rect.right-2));
    const y=rect.bottom+26<innerHeight ? rect.bottom+1 : Math.max(2,rect.top-24);
    // The newly inserted target must not start a hover under a stationary pointer.
    if(Math.abs(e.clientX-x-11)<14 && Math.abs(e.clientY-y-11)<14)
      x+=x+54<innerWidth?28:-28;
    dot.style.cssText='all:initial!important;position:fixed!important;z-index:2147483647!important;'+
      'width:22px!important;height:22px!important;cursor:pointer!important;border-radius:50%!important;'+
      'background:radial-gradient(circle,#429456 5px,#fff 6px,#edf8dd 7px,transparent 8px)!important;'+
      'left:'+x+'px!important;top:'+y+'px!important';
    const owner=current=new AbortController();
    const opts={capture:true,signal:owner.signal};
    owner.signal.onabort=()=>dot.remove();
    const send=()=>{
      if(current!==owner) return;
      clear();
      if(!document.hidden && !sel.isCollapsed && sel.toString().trim()===text)
        chrome.runtime.sendMessage({qy:'dot',text}).catch(()=>{});
    };
    dot.onpointerenter=e=>{
      if(e.isTrusted && !e.buttons) timer=setTimeout(()=>{
        if(dot.isConnected && dot.matches(':hover')) send();
      },300);
    };
    dot.onpointerleave=()=>clearTimeout(timer);
    dot.onpointerdown=e=>{e.preventDefault();e.stopPropagation()};
    dot.onclick=e=>{if(e.isTrusted) send()};
    addEventListener('pointerdown',e=>{if(e.target!==dot) clear()},opts);
    addEventListener('scroll',clear,opts);
    addEventListener('resize',clear,opts);
    addEventListener('blur',clear,{signal:owner.signal});
    addEventListener('keydown',clear,opts);
    document.addEventListener('selectionchange',()=>{if(sel.isCollapsed || sel.getRangeAt(0)!==range) clear()},opts);
    document.documentElement.append(dot);
  }
  function change(data,area){
    if(area!=='local'||!data.dotOn||data.dotOn.newValue) return;
    clear();
    removeEventListener('pointerup',check,true);
    chrome.storage.onChanged.removeListener(change);
    delete globalThis.QYDot;
  }
  globalThis.QYDot=true;
  chrome.storage.onChanged.addListener(change);
  addEventListener('pointerup',check,true);
})();
