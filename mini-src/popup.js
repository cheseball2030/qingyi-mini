'use strict';
const $ = id => document.getElementById(id);
let tab, state, pending=false, ticket=0, timer, hasKey=false, origin='', registered, previous='main';
const main = document.querySelector('main');
const settings = async () => QY.settings((await chrome.storage.local.get('preferences')).preferences);
async function keyCommand(op,key){
  const reply=await chrome.runtime.sendMessage({qy:'key',op,key});
  if(!reply?.ok) throw Error();
  return reply.saved;
}
function keyProblem(text){
  $('problem').hidden=false;
  $('problem').textContent=text;
}

function panel(name) {
  clearTimeout(timer);
  for(const el of [main,$('setup'),$('guide')]) el.hidden = el!== (name==='main'?main:$(name));
  $('help').setAttribute('aria-expanded',String(name==='guide'));
  $('config').hidden = name==='setup';
  if(name==='main') send('status');
}
function rate(){
  const flash=$('model').value==='deepseek-flash';
  $('rate').textContent='每百万 tokens · '+(flash?'输入 ¥1–2　输出 ¥4–8':'输入 ¥4.5–9　输出 ¥13.5–27');
  $('rate').title='按缓存未命中计价，实际费用以 DeepSeek 账单为准';
}
function setup(prefs){
  $('forget').hidden=!hasKey;
  $('cancel').textContent=hasKey?'返回':'先管理快捷入口';
  $('key').value='';
  $('key').placeholder=hasKey?'本机已记住 · 留空保留原密钥':'粘贴 sk- 开头的密钥';
  $('problem').hidden=true;
  $('model').value=prefs.model;
  $('save').textContent=hasKey?'保存并返回':'保存密钥，开始使用';
  rate();
  panel('setup');
}
$('model').onchange=rate;
$('config').onclick=$('engine').onclick=async()=>setup(await settings());
$('help').onclick=()=>{
  if(!$('guide').hidden) return panel(previous);
  previous=$('setup').hidden?'main':'setup';
  panel('guide');
};
$('back').onclick=()=>panel(previous);
$('cancel').onclick=()=>{ $('key').value=''; panel('main'); };

$('save').onclick=async()=>{
  const key=$('key').value.trim();
  if((key||!hasKey) && !/^sk-[A-Za-z0-9_-]{8,245}$/.test(key)){
    return keyProblem('请输入 DeepSeek 开放平台的完整 API Key。');
  }
  $('save').disabled=$('forget').disabled=true;
  try {
    const prefs=await settings();
    if(key){
      hasKey=await keyCommand('save',key);
      $('key').value='';
      prefs.revision++;
    }
    prefs.model=$('model').value;
    await chrome.storage.local.set({preferences:prefs});
    updateEngine(prefs);
    panel('main');
  } catch {
    keyProblem('保存未完成，请检查浏览器本地存储后重试。');
  } finally { $('save').disabled=$('forget').disabled=false; }
};
$('forget').onclick=async()=>{
  $('save').disabled=$('forget').disabled=true;
  try{
    const prefs=await settings();
    hasKey=await keyCommand('clear');
    prefs.revision++;
    await chrome.storage.local.set({preferences:prefs});
    setup(prefs);
  }catch{
    keyProblem('清除未完成，请重新打开青译检查。');
  }finally{ $('save').disabled=$('forget').disabled=false; }
};
function updateEngine(prefs) {
  $('engine').textContent=prefs.model==='deepseek-flash'?'DeepSeek Flash':'DeepSeek Pro';
}
function updateMeter(meter){
  const n=meter?.calls || 0;
  const cost=meter?.peak || 0;
  const fmt=n=>n<0.0001?'< 0.0001':Number(n.toFixed(4)).toString();
  $('meter').textContent=n ? n+' 次请求 · 约 ¥'+fmt(cost/2)+' – '+fmt(cost)
    : '本次会话 · 0 次请求';
  $('meter').title='输入 '+(meter?.input || 0)+' tokens，输出 '+(meter?.output||0)+' tokens。按已返回的用量估算，金额以官方账单为准。';
}
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area==='session' && changes.meter) updateMeter(changes.meter.newValue);
});
function message(text) {
  $('message').textContent = text;
  $('message').hidden = !text;
}
function disable(value) {
  for (const id of ['page','options','source','swap','target']) $(id).disabled = value;
}
function render(data) {
  state = data;
  const {prefs, page, error} = data;
  const hostname=new URL(tab.url).hostname;
  const on = page.state !== 'off';
  $('source').value = prefs.source;
  $('target').value = prefs.target;
  updateEngine(prefs);
  $('action').textContent = on ? '还原原文' : '翻译本页';
  $('page').classList.toggle('active',on);
  $('site').textContent = hostname;
  $('site').title = hostname;
  $('auto').checked = !!registered;
  for(const key of ['style','reading'])
    for(const b of $(key).children) b.setAttribute('aria-pressed',String(b.dataset[key] === prefs[key]));
  let hint = '';
  if (on) {
    if (page.state === 'translating') hint = '正在翻译 · 已完成 ' + page.count + ' 段';
    else if (page.count) hint = '已译 ' + page.count + ' 段，滚动时会继续翻译。';
    else hint = '暂未找到需要翻译的可见段落。';
  }
  message(error || hint);
  disable(false);
  $('auto').disabled=!origin || origin==='https://api.deepseek.com/*';
  clearTimeout(timer);
  if (on && !main.hidden && (page.state==='translating' || !page.count && !error)) timer=setTimeout(()=>send('status'),900);
}

async function send(action, value) {
  if (pending && action === 'status') return;
  const n = ++ticket;
  if (action !== 'status') pending = true;
  try {
    if (!origin) throw Error('No web tab');
    const data = await QY.tabCommand(tab?.id, action, value);
    if (n !== ticket) return;
    if (!data?.prefs) throw Error('Invalid response');
    render(data);
  } catch {
    if (n !== ticket) return;
    disable(true);
    message('请在普通网页上打开青译。设置页、扩展商店和内置 PDF 阅读器无法使用。');
  } finally {
    if (n === ticket) pending = false;
  }
}
const allWeb=['https://*/*','http://*/*'];
const extras={floating:'float',dot:'dot',ctrl:'ctrl'};
let shortcutState;
const shortcuts=(name,on)=>chrome.runtime.sendMessage({qy:'shortcuts',name,on});
function showShortcuts(data){
  if(!data) throw Error();
  shortcutState=data;
  for(const [id,name] of Object.entries(extras)) $(id).checked=data.enabled.includes(name);
  $('grant').hidden=data.allowed || !data.enabled.length;
}
function restoreButton(hidden){
  $('restore').hidden=!hidden || !$('floating').checked;
  $('drag').textContent=$('restore').hidden?'贴边收起，靠近展开':'本站已隐藏';
}
const hideKey=()=>'hide:'+new URL(tab.url).hostname;
$('restore').onclick=async()=>{
  await chrome.storage.local.remove(hideKey());
  restoreButton(false);
};
async function releaseHosts(){
  // Never revoke a host needed by an independent automatic translation rule.
  const entries=await chrome.scripting.getRegisteredContentScripts();
  if(!entries.length){
    await chrome.permissions.remove({origins:allWeb}).catch(()=>{});
  }else if(entries.every(s=>s.id.startsWith('site-')) && await chrome.permissions.contains({origins:allWeb})){
    message('仍有自动翻译站点，暂时保留网页权限。关闭最后一条规则后会申请收回。');
  }
}
async function stopAuto(pattern){
  const pages=await chrome.tabs.query({url:pattern});
  await Promise.allSettled(pages.map(p=>chrome.tabs.sendMessage(p.id,{qy:'auto-off'},{frameId:0})));
}
async function setShortcuts(name,on=true){
  message('');
  const buttons=['grant',...Object.keys(extras)];
  for(const id of buttons) $(id).disabled=true;
  try{
    const grant=!shortcutState?.allowed;
    if(on && grant && !await chrome.permissions.request({origins:allWeb})){
      if(shortcutState) showShortcuts(shortcutState);
      return message('尚未授权，快捷入口暂未生效。仍可使用面板翻译。');
    }
    showShortcuts(await shortcuts(name,on));
    if(on && shortcutState.allowed){
      const names=grant?shortcutState.enabled:[name];
      if(names.length) await chrome.scripting.executeScript({target:{tabId:tab.id},files:names.map(n=>n+'.js')})
        .catch(()=>message('已开启。请刷新普通网页后使用。'));
    }else if(!shortcutState.enabled.length){
      await releaseHosts();
      showShortcuts(await shortcuts());
    }
    restoreButton((await chrome.storage.local.get(hideKey()))[hideKey()]);
  }catch{
    if(shortcutState) showShortcuts(shortcutState);
    message('切换失败，请检查青译的网站权限。');
  }finally{
    for(const id of buttons) $(id).disabled=false;
  }
}
$('grant').onclick=()=>setShortcuts();
for(const [key,name] of Object.entries(extras)) $(key).onchange=()=>setShortcuts(name,$(key).checked);
$('auto').onchange=async()=>{
  const on=$('auto').checked;
  $('auto').disabled=true;
  try{
    if(on){
      if(!hasKey) throw Error('请先在 API 设置中填写密钥。');
      const granted=await chrome.permissions.request({origins:[origin]});
      if(!granted) throw Error('未开启本站自动翻译。');
      const entry={id:'site-'+crypto.randomUUID(),matches:[origin],js:[...QY.scripts,'auto.js'],runAt:'document_idle'};
      await chrome.scripting.registerContentScripts([entry]);
      registered=entry;
    }else if(registered){
      await chrome.scripting.unregisterContentScripts({ids:[registered.id]});
      registered=null;
      await stopAuto(origin);
      if(!shortcutState?.allowed || !shortcutState.enabled.length){
        await chrome.permissions.remove({origins:[origin]}).catch(()=>{});
        await releaseHosts();
      }
    }
    await send(on?'page':'status','auto');
  }catch(e){
    $('auto').checked=!!registered;
    message(e.message||'无法切换本站权限。');
  }finally{$('auto').disabled=false;}
};
$('source').add(new Option('自动识别','auto'));
for (const [code, name] of Object.entries(QY.languages)) {
  $('source').add(new Option(name, code));
  if (code !== 'auto') $('target').add(new Option(name, code));
}
$('target').value = 'zh';
$('source').onchange = () => {
  const source = $('source').value;
  const target = source === state.prefs.target ? (source === 'zh' ? 'en' : 'zh') : state.prefs.target;
  send('preferences', {source, target});
};
$('target').onchange = () => send('preferences', {target: $('target').value});
$('swap').onclick = () => {
  const {source, target} = state.prefs;
  send('preferences', {source:target, target:source === 'auto' ? (target === 'zh' ? 'en' : 'zh') : source});
};
$('page').onclick = () => hasKey ? send('page') : setup(state.prefs);
for(const key of ['style','reading']) $(key).onclick = e => {
  if (e.target.dataset[key]) send('preferences', {[key]:e.target.dataset[key]});
};

disable(true);
(async()=>{
  const [prefs,session,commands,tabs,sites,saved,entries]=await Promise.all([settings(),chrome.storage.session.get('meter'),chrome.commands.getAll(),chrome.tabs.query({active:true,currentWindow:true}),chrome.scripting.getRegisteredContentScripts(),keyCommand('status').catch(()=>null),shortcuts().catch(()=>null)]);
  tab=tabs[0];
  if (/^https?:\/\//.test(tab?.url||'')) {
    const u=new URL(tab.url);
    origin=u.protocol+'//'+u.hostname+'/*';
    registered=sites.find(e=>e.id.startsWith('site-') && e.matches.includes(origin));
    if(entries) showShortcuts(entries);
    else $('grant').hidden=false;
    restoreButton((await chrome.storage.local.get(hideKey()))[hideKey()]);
  }
  hasKey=!!saved;
  updateEngine(prefs);
  updateMeter(session.meter);
  const shortcut = name => commands.find(cmd => cmd.name === name)?.shortcut || '';
  $('pageKey').textContent = shortcut('page').replaceAll('+',' + ');
  $('pageKey').hidden = !shortcut('page');
  $('auto').parentElement.title = '以后自动翻译本站可见段落，会产生 API 费用。';
  if(!hasKey) setup(prefs);
  else panel('main');
  if(saved===null) keyProblem('无法读取本机密钥，请检查浏览器本地存储。');
})();
