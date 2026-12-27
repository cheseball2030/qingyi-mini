(() => {
  'use strict';
  if(globalThis.QYCtrl) return;
  const listeners=new AbortController();
  const opts={capture:true,passive:true,signal:listeners.signal};
  const blocked='input,textarea,select,[contenteditable],[role="textbox"],[role="searchbox"],[role="combobox"]';
  let down;
  const cancel=()=>{down=undefined};
  function begin(e){
    if(!e.isTrusted) return;
    cancel();
    if(e.key==='Control' && !e.repeat && !e.altKey && !e.shiftKey && !e.metaKey && !e.isComposing &&
       !e.target.closest?.(blocked) && !e.target.isContentEditable) down=e.timeStamp;
  }
  async function end(e){
    if(!e.isTrusted || down===undefined) return;
    const time=e.timeStamp-down;
    cancel();
    if(e.key!=='Control'||time>450||document.hidden||e.altKey||e.shiftKey||e.metaKey||e.ctrlKey||e.target.closest?.(blocked)) return;
    // Query the hovered element on demand, without following mouse movement.
    const el=Array.from(document.querySelectorAll(':hover')).at(-1);
    if(!el || el.closest(blocked+',a[href],button,[role="button"],[role="link"]:not(:has([data-testid="tweetText"])),[data-qy-ui]:not([data-qy-paragraph])')) return;
    try{
      if(!globalThis.QYOne) await chrome.runtime.sendMessage({qy:'load-one'});
      if(!listeners.signal.aborted && el.isConnected && !document.hidden) await globalThis.QYOne?.(el);
    }catch{}
  }
  function change(data,area){
    if(area!=='local'||!data.ctrlOn||data.ctrlOn.newValue) return;
    listeners.abort();
    chrome.storage.onChanged.removeListener(change);
    delete globalThis.QYCtrl;
  }
  globalThis.QYCtrl=true;
  chrome.storage.onChanged.addListener(change);
  addEventListener('keydown',begin,opts);
  addEventListener('keyup',end,opts);
  for(const event of ['pointerdown','wheel','blur','contextmenu']) addEventListener(event,cancel,opts);
})();
