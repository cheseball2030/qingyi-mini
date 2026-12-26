'use strict';
// For maintainers. No build tools are required to install the packaged extension.
// Dependencies for rebuilding only: esbuild CLI 0.25.12, sharp.
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const sharp=require('sharp');
const root=path.resolve(__dirname,'..');
const exe=process.env.ESBUILD_BINARY_PATH || path.join(root,'.qa/esbuild/package/esbuild.exe');
const src=n=>fs.readFileSync(path.join(root,'mini-src',n),'utf8');
const out=n=>path.join(root,'mini',n);
fs.mkdirSync(out('.'),{recursive:true});
function compile(output,...input){
  const css=output.endsWith('.css');
  const body=input.map(src).join('\n');
  const result=fs.existsSync(exe) ?
    execFileSync(exe,['--target=chrome120','--charset=utf8','--minify','--legal-comments=none',
     css?'--loader=css':'--loader=js',...(css?[]:['--format=iife'])],{input:body,windowsHide:true}) :
    require('esbuild').transformSync(body,{target:'chrome120',charset:'utf8',minify:true,legalComments:'none',
      loader:css?'css':'js',...(css?{}:{format:'iife'})}).code;
  fs.writeFileSync(out(output),result);
}
compile('common.js','common.js');
compile('page.js','paragraphs.js','translator.js','content.js');
compile('background.js','background.js','selection.js','deepseek.js');
for(const file of ['popup.js','popup.css','auto.js','float.js','dot.js','ctrl.js']) compile(file,file);
fs.writeFileSync(out('manifest.json'),JSON.stringify(JSON.parse(src('manifest.json'))));
fs.writeFileSync(out('popup.html'),src('popup.html').replace(/>\s+</g,'><').trim());
sharp(Buffer.from(src('mark.svg'))).resize(48).png({palette:true,colors:16,quality:66,compressionLevel:9,dither:0})
  .toFile(out('icon.png')).then(()=>console.log('Built',out('.')));
