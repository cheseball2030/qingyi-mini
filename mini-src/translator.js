(() => {
  'use strict';
  if (globalThis.QYTranslator) return;

  function split(text) {
    if (text.length <= 2600) return [text];
    const result=[];
    let current='';
    for(const {segment} of new Intl.Segmenter(undefined,{granularity:'sentence'}).segment(text)){
      if (current && current.length+segment.length>2600) { result.push(current); current=''; }
      current+=segment;
      while (current.length>2600) {
        let at=current.lastIndexOf(' ',2600);
        if (at<1400) at=2600;
        if (/[\ud800-\udbff]/.test(current[at-1])) at--;
        result.push(current.slice(0,at));
        current=current.slice(at);
      }
    }
    if(current) result.push(current);
    return result.map(t=>t.trim()).filter(Boolean);
  }

  function create(ui, cache) {

    const groups = new Map();
    const paused = new Set();
    function resume(){
      if(!stopped && document.hidden) return;
      document.removeEventListener('visibilitychange',resume);
      for(const group of paused) void flush(group);
      paused.clear();
    }
    let stopped=false, failure=null;
    const cancelled=()=>new DOMException('已停止翻译','AbortError');
    async function flush(group) {
      clearTimeout(group.timer);
      if(groups.get(group.key)===group) groups.delete(group.key);
      const fail=e=>group.jobs.forEach(job=>job.reject(e));
      if(stopped) return fail(cancelled());
      if(failure) return fail(failure);
      if(document.hidden){
        paused.add(group);
        document.addEventListener('visibilitychange',resume);
        return;
      }
      try {
        const reply=await chrome.runtime.sendMessage({
          qy:'translate', ...group.params, texts:group.jobs.map(j=>j.text)
        });
        if(stopped) return fail(cancelled());
        if(reply?.error || !reply?.translations) throw Error(reply?.error||'扩展已更新，请刷新网页。');
        group.jobs.forEach((job,i)=>job.resolve(reply.translations[i]));
      } catch (e) {
        if (!stopped && !failure) {
          failure=e;
          ui.error(e.message);
        }
        fail(e);
      }
    }
    function request(text,params) {
      if(stopped) return Promise.reject(cancelled());
      if(failure) return Promise.reject(failure);
      const key=JSON.stringify(params);
      const cacheKey=key+'\n'+text;
      if(cache.has(cacheKey)) return cache.get(cacheKey);
      const result=new Promise((resolve,reject)=>{
        let group=groups.get(key);
        if(group && group.length+text.length>4100) { void flush(group); group=null; }
        if(!group){
          group={key,params,length:0,jobs:[]};
          groups.set(key,group);
        }
        group.jobs.push({text,resolve,reject});
        group.length+=text.length;
        if(params.kind!=='page'||group.jobs.length>=5) void flush(group);
        else group.timer??=setTimeout(()=>flush(group),16);
      }).catch(e=>{cache.delete(cacheKey);throw e});
      cache.set(cacheKey,result);
      if(cache.size>80) cache.delete(cache.keys().next().value);
      return result;
    }
    async function translate(text,hint,prefs,kind) {
      if(!/\p{L}/u.test(text)) return text;
      const {source,target,model}=prefs;
      const translated=[];
      for (const fragment of split(text)) {
        translated.push(await request(fragment,{source,target,model,kind}));
      }
      return translated.join(/^(?:zh|ja)/.test(target)?'':' ');
    }
    return {
      translate,
      resetErrors(){failure=null},
      destroy(){
        stopped=true;
        resume();
        for (const group of [...groups.values()]) void flush(group);

      }
    };
  }
  globalThis.QYTranslator={create};
})();
