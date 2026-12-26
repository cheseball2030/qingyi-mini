import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {setTimeout as wait} from 'node:timers/promises';

const src = readFileSync(new URL('../mini-src/translator.js', import.meta.url),'utf8');
const prefs={model:'deepseek-flash',source:'auto',target:'zh'};

function fixture(){
  const document=Object.assign(new EventTarget(),{hidden:false});
  const calls=[];
  const context={document,setTimeout,clearTimeout,DOMException,chrome:{
    runtime:{sendMessage:async req=>{
      calls.push(req.texts);
      if(req.texts[0].length>2000) document.hidden=true;
      return {translations:req.texts.map(()=>'译')};
    }}
  }};
  runInNewContext(src,context);
  const session=context.QYTranslator.create({error:assert.fail},new Map());
  const translate=text=>session.translate(text,undefined,prefs,'page');
  const show=()=>{document.hidden=false;document.dispatchEvent(new Event('visibilitychange'))};
  return {calls,document,session,translate,show};
}
test('a hidden tab pauses a queued batch and deduplicates equal fragments',async()=>{
  const {calls,document,translate,show}=fixture();
  const all=Promise.all([translate('Test word'),translate('Test word'),translate('More text')]);
  document.hidden=true;
  await wait(45);
  assert.equal(calls.length,0);
  show();
  assert.deepEqual(await all,['译','译','译']);
  assert.equal(calls.length,1);
  assert.equal(calls[0].length,2);
});
test('a second fragment waits when the first reply arrives in the background',async()=>{
  const {calls,translate,show}=fixture();
  const result=translate('a'.repeat(2900));
  await wait(90);
  assert.equal(calls.length,1);
  show();
  assert.equal(await result,'译译');
  assert.equal(calls.length,2);
});
test('stopping while hidden drops the waiting batch',async()=>{
  const {calls,session,document,translate,show}=fixture();
  const result=translate('Cancel me');
  document.hidden=true;
  await wait(45);
  session.destroy();
  await assert.rejects(result,{name:'AbortError'});
  show();
  assert.equal(calls.length,0);
});
