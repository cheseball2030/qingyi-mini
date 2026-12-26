import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../mini-src/paragraphs.js', import.meta.url), 'utf8');

// A small fixture for the public API. Queue timers are advanced explicitly.
function fixture(lines, lang = 'zh') {
  let observer, visibility;
  const timers = new Set(), observers = new Map();
  const rows = lines.map(line => {
    const {text, lang: tag = lang, top = 10, visible = true, style = {}} =
      typeof line === 'string' ? {text:line} : line;
    const firstChild = {nodeType:3, data:text, get length(){return this.data.length}};
    return {
      isConnected:true, get firstChild(){return this.childNodes[0]}, childNodes:[firstChild], style,
      append(node){node.remove(); this.childNodes.push(node); node.parentNode=this},
      prepend(node){node.remove(); this.childNodes.unshift(node); node.parentNode=this},
      matches(s){return s.startsWith('p,h1') || !!this.tweet && s==='[data-testid="tweetText"]'},
      closest(s){
        if(s==='[lang]') return {lang:tag};
        if(s.includes('[data-qy-ui]')) return this.blocked?this:null;
        return this.matches(s)?this:null;
      },
      checkVisibility:()=>visible, querySelector:()=>null,
      getBoundingClientRect:()=>({left:0, right:160, top, bottom:top+20, width:160, height:20})
    };
  });
  const body = {isConnected:true, matches:()=>false, querySelectorAll:()=>rows};
  const document = {
    body, hidden:false, adoptedStyleSheets:[{existing:true}],
    createElement:()=>({
      nodeType:1,dataset:{},style:{},matches:s=>s==='[data-qy-ui]',
      closest(s){return s.includes('[data-qy-ui]')?this:this.parentNode.closest(s)},
      get isConnected(){return !!this.parentNode?.isConnected},
      attachShadow(){
        const host=this;
        return this.shadowRoot={append(node){
          this.firstChild=node; node.getRootNode=()=>({host}); node.parentNode=host;
        }};
      },
      remove(){
        if (!this.parentNode) return;
        const siblings=this.parentNode.childNodes;
        siblings.splice(siblings.indexOf(this),1);
        this.parentNode=null;
      }
    }),
    addEventListener:(_, fn)=>{visibility=fn},
    removeEventListener:()=>{visibility=null}
  };
  const hidden = row => document.adoptedStyleSheets.some(sheet=>!sheet.existing&&!sheet.disabled)
    && row.childNodes.some(node=>node.dataset?.qyParagraph==='only');
  const ctx = {
    document, Node:{TEXT_NODE:3, ELEMENT_NODE:1}, innerHeight:600, innerWidth:900,
    getComputedStyle:el=>({visibility:hidden(el)?'hidden':'visible',fontSize:hidden(el)?'0px':'17px', ...el.style}),
    CSSStyleSheet:class { replaceSync(text){this.text=text} },
    setTimeout:fn=>{ timers.add(fn); return fn; }, clearTimeout:fn=>timers.delete(fn),
    MutationObserver:class {
      constructor(cb){this.cb=cb}
      observe(row){observers.set(this,row)}
      disconnect(){observers.delete(this)}
    },
    IntersectionObserver:class {
      constructor(fn) { observer=fn; }
      observe(){} unobserve(){} disconnect(){}
    }
  };
  runInNewContext(script, ctx);
  const flush = () => {
    for(const fn of [...timers]) { timers.delete(fn); fn(); }
  };
  const intersect = (visible=true) => {
    observer(rows.map(target => ({target, isIntersecting:visible})));
  };
  const hide = flag => { document.hidden=flag; visibility?.(); };
  const mutate = row => { for(const [watch,target] of observers) if(target===row) watch.cb([]) };
  return {page:ctx.QYPage,flush,intersect,hide,rows,hidden,document,mutate};
}

const tick = () => new Promise(resolve=>setImmediate(resolve));

test('foreign paragraphs survive Chinese UI language and target checks', async () => {
  const foreign = [
    'This is an English paragraph.', '这是中文。Here is a second sentence.',
    '今日は良い天気です。', '東京駅', '안녕하세요.', 'İyi akşamlar!',
    'مرحباً بالعالم', 'Привет мир!', 'สวัสดีครับ', 'नमस्ते दुनिया',
    'שלום עולם', '欢迎，مرحبا', '欢迎，안녕하세요', '早上好，Günaydın'
  ];
  const {page,flush,intersect}=fixture([
    ...foreign, {text:'東京大学',lang:'ja-JP'}, {text:'大韓民国',lang:'ko'},
    '这是一段中文。', '这份 API 文档', 'https://example.org/', 'name@example.org',
    '0xabcdef1234567890', '@reader', '$USD', '3000',
    {text:'Hidden information',visible:false}, {text:'Off screen paragraph',top:900},
    {text:'Clipped text',style:{clipPath:'inset(50%)'}}, {text:'Transparent text',style:{opacity:'0'}}
  ]);
  const calls=new Map();
  page.start({translate:async(text,hint)=>{ calls.set(text,hint); return text; }});
  flush();
  intersect();
  flush();
  await tick();
  assert.deepEqual([...calls.keys()], [...foreign,'東京大学','大韓民国']);
  assert.equal(calls.get('東京大学'),'ja');
  assert.equal(calls.get('大韓民国'),'ko');
  assert.equal(calls.get('İyi akşamlar!'),'tr');
  assert.equal(calls.get('Привет мир!'),undefined);
  assert.equal(calls.get('مرحباً بالعالم'),undefined);
  assert.equal(page.status().failed,0);
  page.stop();
});

test('five at a time, hidden tabs and brief intersections do not dispatch', async () => {
  const {page,flush,intersect,hide}=fixture(Array.from({length:8},(_,i)=>'Paragraph '+i));
  const calls=[], releases=[];
  hide(true);
  page.start({translate:text=>new Promise(resolve=>{
    calls.push(text);
    releases.push(()=>resolve(text));
  })});
  flush();
  assert.equal(calls.length,0);
  hide(false);
  flush();
  intersect();
  intersect(false);
  flush();
  assert.equal(calls.length,0);
  intersect();
  flush();
  assert.equal(calls.length,5);
  hide(true);
  releases.splice(0).forEach(fn=>fn());
  await tick();
  assert.equal(calls.length,5);
  hide(false);
  flush();
  assert.equal(calls.length,8);
  releases.forEach(fn=>fn());
  await tick();
  intersect(false);
  intersect();
  flush();
  assert.equal(calls.length,8);
  page.stop();
  assert.equal(page.status().state,'off');
});

test('explicit source and Traditional Chinese target are honored', async () => {
  for (const opts of [{source:'ja', target:'zh'}, {source:'auto',target:'zh-Hant'}]) {
    const {page,flush,intersect}=fixture(['東京大学']);
    const calls=[];
    page.start({...opts, translate:async (text,hint)=>{ calls.push(hint); return text; }});
    flush();
    intersect();
    flush();
    await tick();
    assert.deepEqual(calls,[opts.source==='ja'?'ja':'zh']);
    page.stop();
  }
});

test('reading switches reuse translations and leave the original nodes in place', async () => {
  const {page,flush,intersect,rows:[row],hidden,document}=fixture(['Good morning']);
  const original=row.firstChild;
  let count=0;
  page.start({translate:async()=>{count++;return '早上好'}});
  flush(); intersect(); flush(); await tick();
  const host=row.childNodes[1];
  assert.equal(host.dataset.qyParagraph,'dual');
  page.clearSingle();
  assert.equal(page.status().count,1);
  assert.equal(original,row.firstChild);
  page.setReading('first');
  assert.equal(row.firstChild,host);
  assert.equal(row.childNodes[1],original);
  page.setReading('only');
  assert.equal(hidden(row),true);
  assert.match(host.style.cssText,/font-size:17px!important/);
  page.setStyle('plain');
  assert.equal(host.shadowRoot.firstChild.textContent,'早上好');
  intersect(false); intersect(); flush(); await tick();
  assert.equal(page.status().count,1);
  assert.equal(hidden(row),true);
  page.setReading('dual');
  assert.equal(hidden(row),false);
  assert.equal(row.firstChild,original);
  assert.equal(row.childNodes[1],host);
  page.setReading('only');
  page.stop();
  assert.equal(count,1);
  assert.equal(row.childNodes.length,1);
  assert.equal(row.firstChild,original);
  assert.equal(original.data,'Good morning');
  assert.deepEqual(document.adoptedStyleSheets,[{existing:true}]);
});

function inline(row, localName, data, extra = {}) {
  return {
    nodeType:1,localName,isConnected:true,childNodes:data?[{nodeType:3,data,length:data.length}]:[],
    get firstChild(){return this.childNodes[0]},
    matches:s=>s.startsWith('p,h1')?localName==='div':s.includes('[data-qy-ui]')&&!!extra.blocked,
    closest:s=>row.closest(s),checkVisibility:()=>true,getBoundingClientRect:row.getBoundingClientRect,
    ...extra
  };
}

test('single reads only the pointed tweet with hard breaks and emoji, then toggles from its translation', async () => {
  const {page,rows:[row],document}=fixture([''], 'en');
  document.body.querySelectorAll=()=>assert.fail('scanned the document');
  row.tweet=true;
  const link=inline(row,'a','the post');
  row.childNodes=[
    inline(row,'span','Read '),link,inline(row,'br'),
    inline(row,'span','Second line\n'),inline(row,'span','\n',{checkVisibility:()=>false}),
    inline(row,'span','Fourth line '),inline(row,'img',null,{alt:'🐕‍🦺'}),
    inline(row,'img',null,{alt:'A private description'}),inline(row,'span','PRIVATE',{blocked:true})
  ];
  const calls=[];
  const opts={reading:'only',translate:async(text,hint)=>{calls.push([text,hint]);return '读一读\n第二行\n\n第四行 🐕‍🦺'}};
  assert.equal(await page.single(link,opts),'shown');
  assert.deepEqual(calls,[['Read the post\nSecond line\n\nFourth line 🐕‍🦺','en']]);
  const host=row.childNodes.at(-1);
  assert.equal(host.dataset.qyParagraph,'single');
  assert.equal(host.shadowRoot.firstChild.textContent,'读一读\n第二行\n\n第四行 🐕‍🦺');
  page.setStyle('tint');
  assert.match(host.shadowRoot.firstChild.style.cssText,/background/);
  assert.equal(await page.single(host.shadowRoot.firstChild,opts),'hidden');
  assert.equal(host.isConnected,false);
  assert.equal(calls.length,1);
  assert.equal(await page.single(row,opts),'shown');
  assert.equal(await page.single(link,opts),'hidden');
  assert.equal(calls.length,2);
});

test('a pending single cannot duplicate or survive a reused paragraph, clear or stop', async () => {
  const {page,rows:[row],mutate}=fixture(['First sentence']);
  let release,count=0;
  const opts={translate:()=>new Promise(resolve=>{count++;release=resolve})};
  const first=page.single(row,opts);
  assert.equal(await page.single(row,opts),'pending');
  assert.equal(count,1);
  row.firstChild.data='Replacement sentence';
  mutate(row);
  release('过期');
  assert.equal(await first,'stale');
  const next=page.single(row,opts);
  page.setStyle('plain');
  release('第二句');
  assert.equal(await next,'shown');
  assert.doesNotMatch(row.childNodes[1].shadowRoot.firstChild.style.cssText,/border-inline/);
  row.firstChild.data='Third sentence';
  mutate(row);
  assert.equal(row.childNodes.length,1);
  assert.equal(count,2);
  const last=page.single(row,opts);
  page.clearSingle();
  release('已清空');
  assert.equal(await last,'stale');
  const final=page.single(row,opts);
  release('最后一句');
  assert.equal(await final,'shown');
  page.stop();
  assert.equal(row.childNodes.length,1);
});

test('single skips hidden paragraphs, form controls, large containers and nested blocks',async()=>{
  const {page,rows}=fixture([{text:'hidden words',visible:false},'form words','x'.repeat(2601),'Wrapper']);
  rows[1].blocked=true;
  rows[3].childNodes.push(inline(rows[3],'div','Nested paragraph'));
  for(const row of rows) assert.equal(await page.single(row,{translate:assert.fail}),'skip');
  const short=fixture(['Hi']);
  assert.equal(await short.page.single(short.rows[0],{translate:async()=>{throw Error('offline')}}),'error');
  assert.equal(await short.page.single(short.rows[0],{translate:async()=>'你好'}),'shown');
  short.page.clearSingle();
  assert.equal(short.rows[0].childNodes.length,1);
});

test('only hides successful translations and reveals the source while it changes', async () => {
  const {page,flush,intersect,rows,hidden}=fixture(['New article','Same text','Failure','中文原文']);
  let release;
  page.start({reading:'only',translate:async text=>{
    if(text==='Failure') throw Error('unavailable');
    if(text==='Same text') return text;
    return new Promise(resolve=>{release=resolve});
  }});
  flush(); intersect(); flush(); await tick();
  assert.ok(!rows.some(hidden));
  release('新文章'); await tick();
  assert.deepEqual(rows.map(hidden),[true,false,false,false]);
  rows[0].firstChild.data='Another article';
  intersect(); flush(); await tick();
  assert.ok(!rows.some(hidden));
  page.setReading('first');
  release('另一篇文章'); await tick();
  assert.equal(rows[0].firstChild.shadowRoot.firstChild.textContent,'另一篇文章');
  assert.equal(page.status().failed,1);
  page.stop();
  assert.equal(rows[0].firstChild.data,'Another article');
});
