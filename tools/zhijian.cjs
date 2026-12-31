#!/usr/bin/env node
'use strict';
// One editor, independent content. No npm runtime dependencies or remote assets.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const C=require('../src/core.js'),R=require('../src/reuse.js');const ROOT=path.resolve(__dirname,'..');
function render(library){
 const data=C.validateLibrary(library),sources={PREVIEWCORE:'preview-core.js',CANVASINTERACTIONS:'canvas-interactions.js',VISUALCHOICES:'visual-choices.js',INTERACTIONSTYLE:'interaction.css',INLINECORE:'inline-core.js',INLINEEDITOR:'inline-editor.js',INLINESTYLE:'inline-editor.css',SELECTCORE:'selection-core.js',SELECTUI:'selection-ui.js',SELECTIONSTYLE:'selection.css',INSPECTOR:'inspector-ui.js',INSPECTORSTYLE:'inspector.css',CLIPCORE:'clipboard-core.js',CLIPUI:'clipboard-ui.js',CONTENTSTYLE:'content.css',CONTENTCORE:'content-core.js',CONTENTUI:'content-ui.js',RELSTYLE:'relations.css',RELCORE:'relations-core.js',RELUI:'relations-ui.js',STYLE:'style.css',WORKSTYLE:'workspace-ui.css',VISUAL:'visual-core.js',GRAPHICS:'graphics.js',APPEARANCE:'appearance.js',DRAG:'drag-preview.js',CORE:'core.js',REUSE:'reuse.js',FILES:'file-session.js',FEATURES:'features.js',WORKSPACE:'workspace-ui.js',PORTABLE:'portable-map.js',APP:'app.js'},values={SEED:C.serializeLibrary(data).replace(/</g,'\\u003c')};
 for(const [key,file]of Object.entries(sources)){let value=fs.readFileSync(path.join(ROOT,'src',file),'utf8');if(file.endsWith('.js')){new vm.Script(value,{filename:file});value=value.replace(/<\/script/gi,'<\\/script');}values[key]=value;}
 let html=fs.readFileSync(path.join(ROOT,'src/shell.html'),'utf8');html=html.replace(/\/\*__(\w+)__\*\//g,(_,key)=>{if(!(key in values))throw Error('未知构建插槽：'+key);return values[key];});
 if(/\/\*__\w+__\*\//.test(html)||/<script[^>]+src=/i.test(html))throw Error('构建未完成或包含外部运行时。');
 const active=data.maps.find(m=>m.id===data.activeId)||data.maps[0];
 return html.replace(/<title>[\s\S]*?<\/title>/i,()=>'<title>'+C.esc(active.title+' · 思维导图工作台')+'</title>');
}
function load(file){const stat=fs.statSync(file);if(!stat.isFile()||stat.size>C.LIMITS.file)throw Error('输入需为 24 MB 以内的文件。');const text=fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'');
 if(/\.(md|markdown|txt)$/i.test(file))return R.library(C.importMarkdown(text,path.basename(file)));
 const raw=JSON.parse(text);if(raw.format==='zhijian')return C.validateLibrary(raw);if(raw.format==='zhijian-template')return R.library(R.instantiate(R.parseTemplate(text)));
 if(raw.format)throw Error('未知的 JSON 格式：'+String(raw.format));
 if(raw.nodes&&raw.rootId)return R.library(C.validateMap(raw));return R.library(R.fromSpec(raw));
}
function cli(args){
 const [command,...rest]=args,opts={};for(let i=0;i<rest.length;i++){const k=rest[i];if(!['--input','--out','--template','--title'].includes(k)||i+1>=rest.length||rest[i+1].startsWith('--')||opts[k]!==undefined)throw Error('无效或重复参数：'+k);opts[k]=rest[++i];}
 if(!command||command==='help'||command==='--help'){console.log('枝间 0.15.2\n  templates\n  create --input 内容.md|内容.json --out 导图.html\n  create --template study|project|compare|ecosystem|blank --title 新主题 --out 导图.html\n  validate --input 内容.json\n输出独立 HTML 或 .json；不覆盖已有文件。');return;}
 if(command==='templates'){console.log(R.BUILTINS.map(t=>t.id+'\t'+t.name+'\t'+t.description).join('\n'));return;}
 if(!['create','validate'].includes(command))throw Error('未知命令：'+command);
 if(opts['--input']&&opts['--template'])throw Error('--input 和 --template 不能同时使用。');
 let lib;if(opts['--input'])lib=load(path.resolve(opts['--input']));else{if(command==='validate')throw Error('validate 需要 --input。');const t=R.BUILTINS.find(t=>t.id===(opts['--template']||'blank'));if(!t)throw Error('不存在的内置模板。使用 templates 查看。');lib=R.library(R.instantiate(t,opts['--title']));}
 if(opts['--title']&&opts['--input']){const m=lib.maps.find(m=>m.id===lib.activeId);C.assignTitle(m.nodes[m.rootId],opts['--title']);m.title=opts['--title'];lib=C.validateLibrary(lib);}
 if(command==='validate'){console.log(JSON.stringify({valid:true,maps:lib.maps.length,nodes:lib.maps.reduce((s,m)=>s+Object.keys(m.nodes).length,0),templates:lib.templates.length}));return;}
 if(!opts['--out'])throw Error('create 需要 --out，拒绝猜测写入位置。');const out=path.resolve(opts['--out']);if(!/\.(html|json)$/i.test(out))throw Error('输出扩展名必须是 .html 或 .json。');
 lib.libraryId=C.uid('lib');lib.revision='';lib.writer='';lib.updatedAt='';const content=/\.json$/i.test(out)?C.serializeLibrary(lib,2):render(lib);
 // Exclusive creation avoids silently destroying an existing user's file.
 fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,content,{encoding:'utf8',flag:'wx'});
 console.log(JSON.stringify({output:out,bytes:Buffer.byteLength(content),sha256:crypto.createHash('sha256').update(content).digest('hex'),libraryId:lib.libraryId}));
}
module.exports={render,load,cli};
if(require.main===module){try{cli(process.argv.slice(2));}catch(e){console.error('枝间：'+e.message);process.exitCode=1;}}
