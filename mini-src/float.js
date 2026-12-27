(() => {
  'use strict';
  // This small launcher is registered separately from the translation engine.
  // Registering it does not read page text or request a translation.
  if (globalThis.QYFloat) return;
  const hiddenKey='hide:'+location.hostname;
  const host=document.createElement('div');
  host.dataset.qyUi='float';
  host.translate=false;
  host.style.cssText='all:initial!important;display:block!important;position:fixed!important;'+
    'z-index:2147483646!important;width:40px!important;height:40px!important;'+
    'transform:translateY(-50%)!important;direction:ltr!important;';
  const root=host.attachShadow({mode:'closed'});
  const button=document.createElement('button');
  button.type='button';
  const face=document.createElement('span');
  button.append(face);
  const style=document.createElement('style');
  // Keep the hit area still while the circle slides, including during a quick drag.
  style.textContent='button{position:relative;display:block;width:40px;height:40px;padding:0;border:0;background:none;'+
    'cursor:pointer;user-select:none;touch-action:none}'+
    'span{position:relative;display:grid;place-items:center;box-sizing:border-box;width:100%;height:100%;pointer-events:none;'+
    'border:3px solid #fffff8;border-radius:50%;background:linear-gradient(140deg,#e0f9b1,#afe3a0);color:#184827;'+
    'font:700 18px/1 system-ui,"Microsoft YaHei";box-shadow:0 2px 12px #173d2b30,0 0 0 1px #34583312;'+
    'opacity:.86}button:is(:hover,:focus-visible,.drag) span{opacity:1}'+
    'button:focus-visible{outline:none}button:focus-visible span{outline:2px solid #569559;outline-offset:2px}'+
    'button[aria-pressed=true] span{background:#21573a;color:#fff}'+
    ':host([data-dock]) span{transition:transform .16s ease-out}'+
    ':host([data-dock]) button:not(:hover,:focus-visible,:active,.drag) span{font-size:0;transform:translateX(23px);transition-delay:.06s}'+
    ':host([data-dock=left]) button:not(:hover,:focus-visible,:active,.drag) span{transform:translateX(-23px)}'+
    ':host([data-dock]) button:not(:hover,:focus-visible,:active,.drag) span:after{content:"";position:absolute;left:5px;'+
    'width:5px;height:5px;border:solid currentColor;border-width:0 0 2px 2px;rotate:45deg}'+
    ':host([data-dock=left]) span:after{left:auto!important;right:5px;rotate:225deg!important}'+
    '@media(prefers-reduced-motion:reduce){span{transition:none!important}}'+
    'button:is(:hover,:focus-visible):not(.drag):before{content:attr(aria-label);position:absolute;right:48px;'+
    'top:50%;transform:translateY(-50%);'+
    'padding:7px 11px;background:#173d2bf5;color:white;border-radius:10px;font:500 12px/1.6 system-ui;'+
    'width:max-content;max-width:calc(50vw - 38px);pointer-events:none}'+
    'button.left:before{right:auto!important;left:48px}button.drag{cursor:grabbing;opacity:1}';
  root.append(style,button);
  let press, moved=false, busy=false, visible=false, hidden=false;
  function status(active){
    const name=(active?'还原原文':'翻译本页')+'  ·  拖到边缘吸附  ·  右键隐藏本站';
    face.textContent=active?'原':'译';
    button.setAttribute('aria-pressed',String(active));
    button.setAttribute('aria-label',name);
    host.setAttribute('aria-label',name);
  }
  // Store 0 and 1 for docked edges. Other values are fractions of the viewport.
  function snap({x,y},width){
    return {x:Math.min(x,1-x)*width<=42 ? +(x>=.5) : x,y};
  }
  function position({x=1,y=.55}={},moving=false){
    const dock=!moving && (x===0 || x===1);
    if(dock) host.dataset.dock=x?'right':'left';
    else delete host.dataset.dock;
    button.classList.toggle('left',x<.5);
    const left=dock?(x?'calc(100% - 40px)':'0'):'clamp(6px,'+(100*x).toFixed(3)+'% - 20px,100% - 46px)';
    host.style.setProperty('left',left,'important');
    host.style.setProperty('top','clamp(26px,'+(100*y).toFixed(3)+'%,100% - 26px)','important');
  }
  function show(){
    if (!visible || hidden) host.remove();
    else if(!host.isConnected) document.documentElement.append(host);
  }
  button.onpointerdown=e=>{
    if(!e.isTrusted || !e.isPrimary || e.button!==0) return;
    e.stopPropagation();
    const r=host.getBoundingClientRect();
    press={id:e.pointerId,x:e.clientX,y:e.clientY,left:r.left+20,top:r.top+20,
      width:document.documentElement.clientWidth||innerWidth,height:document.documentElement.clientHeight||innerHeight};
    moved=false;
    button.setPointerCapture(e.pointerId);
  };
  button.onpointermove=e=>{
    if(!press || press.id!==e.pointerId || !e.isTrusted) return;
    const dx=e.clientX-press.x,dy=e.clientY-press.y;
    if(!moved && Math.hypot(dx,dy)<5) return;
    moved=true;
    button.classList.add('drag');
    press.pos={x:Math.min(1,Math.max(0,(press.left+dx)/press.width)),y:Math.min(1,Math.max(0,(press.top+dy)/press.height))};
    position(press.pos,true);
  };
  button.onlostpointercapture=button.onpointerup=button.onpointercancel=e=>{
    if(!e.isTrusted || e.pointerId!==press?.id) return;
    if(press.pos){
      const floatPos=snap(press.pos,press.width);
      position(floatPos);
      chrome.storage.local.set({floatPos});
    }
    press=null;
    button.classList.remove('drag');
  };
  button.oncontextmenu=e=>{
    if(!e.isTrusted) return;
    e.preventDefault();
    e.stopPropagation();
    chrome.storage.local.set({[hiddenKey]:true});
  };
  button.onclick=async e=>{
    e.stopPropagation();
    if(!e.isTrusted || busy || (e.detail && moved)) return;
    busy=true;
    try {
      const reply=globalThis.QYToggle ? await QYToggle() : await chrome.runtime.sendMessage({qy:'float-page'});
      if(!reply?.page) throw Error();
      status(reply.page.state!=='off');
    } catch {
      face.textContent='!';
      button.setAttribute('aria-label','请刷新网页并检查青译权限');
    } finally {busy=false;}
  };
  function change(changes,area) {
    if(area!=='local') return;
    if(changes.floatPos && !press) position(changes.floatPos.newValue);
    if(changes[hiddenKey]) hidden=!!changes[hiddenKey].newValue;
    if(changes.floatOn?.newValue) visible=true;
    if(changes.floatOn && !changes.floatOn.newValue){
      visible=false;
      host.remove();
      delete globalThis.QYFloat;
      chrome.storage.onChanged.removeListener(change);
      return;
    }
    show();
  }
  globalThis.QYFloat=status;
  chrome.storage.onChanged.addListener(change);
  chrome.storage.local.get(['floatOn','floatPos',hiddenKey]).then(data=>{
    if(globalThis.QYFloat!==status) return;
    visible=data.floatOn!==false;
    hidden=!!data[hiddenKey];
    position(data.floatPos && snap(data.floatPos,document.documentElement.clientWidth||innerWidth));
    status(!!globalThis.QYActive);
    show();
  });
})();
