/* Clipboard recognition only. Does not read OS clipboard, execute HTML or mutate documents. */
(function(global){
'use strict';
const Q=typeof module!=='undefined'&&module.exports?require('./content-core.js'):global.ZContent;
const MAX_TEXT=100000,MAX_HTML=1000000;
function escapeCell(value){return String(value??'').replace(/\r\n?/g,'\n').replace(/\\/g,'\\\\').replace(/([`*_[\]<>])/g,'\\$1').replace(/\|/g,'\\|').replace(/\n/g,'<br>').replace(/\t/g,'    ');}
function fromRows(rows,align=[]){if(!rows.length||!rows[0].length)throw Error('剪贴板表格为空。');const cols=rows[0].length;if(cols>Q.LIMITS.tableCols||rows.length>Q.LIMITS.tableRows+1)throw Error('自动粘贴最多 8 列、40 行数据，请拆分表格。');if(rows.some(row=>row.length!==cols))throw Error('表格列数不一致，未自动截断内容。');
 const line=r=>'| '+r.map(escapeCell).join(' | ')+' |';return Q.table({markdown:[line(rows[0]),line(rows[0].map((_,i)=>align[i]==='right'?'---:':align[i]==='center'?':---:':':---')),...rows.slice(1).map(line)].join('\n'),width:Math.min(1000,Math.max(360,cols*130)),fontSize:14});
}
function tsv(text){if(!text.includes('\t'))return null;if(text.length>MAX_TEXT)throw Error('剪贴板行列数据太大，请分批粘贴。');const rows=[];let row=[],field='',quoted=false,ended=false,closed=false;
 for(let i=0;i<text.length;i++){const c=text[i];ended=false;if(quoted){if(c==='"'){if(text[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else field+=c;continue;}
  if(closed&&!['\t','\n','\r'].includes(c))throw Error('表格引号后出现了非分隔字符，请复制完整区域。');
  if(c==='"'&&field===''){quoted=true;continue;}if(c==='\t'){row.push(field);field='';closed=false;}else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(field);rows.push(row);row=[];field='';ended=true;closed=false;}else field+=c;
  if(rows.length>Q.LIMITS.tableRows+1||row.length>Q.LIMITS.tableCols)throw Error('剪贴板表格超出 8 列、40 行数据限制。');
 }
 if(quoted)throw Error('表格里的引号没有闭合，请复制完整单元格区域。');if(!ended||row.length||field)rows.push([...row,field]);
 if(rows.length<2||rows[0].length<2)return null;return {kind:'table',source:'tsv',table:fromRows(rows),note:'',notice:'首行按表头显示'};
}
function markdown(text){let s=String(text||'').replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim();if(!s.includes('|'))return null;if(s.length>MAX_TEXT)throw Error('剪贴板文字过长，请分批粘贴。');const fenced=s.match(/^(`{3,}|~{3,})(?:markdown|md|gfm)?[ \t]*\n([\s\S]*?)\n\1$/i);if(fenced)s=fenced[2];
 const lines=s.split('\n');let found=null,inCode=false;for(let i=0;i<lines.length;i++){if(/^\s*(```|~~~)/.test(lines[i])){inCode=!inCode;continue;}if(inCode)continue;const candidate=Q.readTable(lines,i);if(!candidate)continue;if(found)throw Error('一次请粘贴一张表格，避免多表内容混在一起。');found={start:i,...candidate};i=candidate.end-1;}
 if(!found)return null;const table=Q.table({markdown:lines.slice(found.start,found.end).join('\n')}),note=[...lines.slice(0,found.start),...lines.slice(found.end)].join('\n').trim();return {kind:'table',source:'markdown',table,note,notice:note?'表格前后的说明已保留到节点备注':''};
}
function text(value){const s=String(value||'');if(s.length>MAX_TEXT){if(s.includes('\t')||s.includes('|'))throw Error('剪贴板数据过长，请分批粘贴。');return null;}return markdown(s)||tsv(s);}
function inert(html,doc){if(html.length>MAX_HTML)throw Error('复制的网页内容过大，请只选中需要的表格。');if(!doc?.createElement)throw Error('当前环境不能解析网页表格。');const t=doc.createElement('template');t.innerHTML=html;return t.content;}
const ignored=new Set(['SCRIPT','STYLE','NOSCRIPT','TEMPLATE','IFRAME','OBJECT','SVG','MATH','HEAD','META','LINK','IMG','VIDEO','AUDIO','SOURCE']);
function words(node){if(node.nodeType===3)return node.nodeValue;if(node.nodeType!==1&&node.nodeType!==11)return '';if(ignored.has(node.tagName))return '';if(node.tagName==='BR')return '\n';const content=Array.from(node.childNodes||[]).map(words).join('');return /^(P|DIV|LI|H[1-6])$/.test(node.tagName||'')?content+'\n':content;}
function htmlTable(html,doc){if(!/<table[\s>]/i.test(html))return null;const fragment=inert(html,doc),tables=fragment.querySelectorAll('table');if(tables.length!==1)throw Error('暂不自动粘贴嵌套或多张网页表格，请分开复制。');const table=tables[0],trs=Array.from(table.querySelectorAll('tr'));if(trs.length>Q.LIMITS.tableRows+1)throw Error('表格超出 40 行数据限制。');const grid=[],align=[];let merged=false;
 for(let r=0;r<trs.length;r++){const row=grid[r]||(grid[r]=[]);let c=0;const cells=Array.from(trs[r].children).filter(e=>['TD','TH'].includes(e.tagName));for(const cell of cells){while(row[c]!==undefined)c++;const rs=Number(cell.getAttribute('rowspan')||1),cs=Number(cell.getAttribute('colspan')||1);if(!Number.isInteger(rs)||!Number.isInteger(cs)||rs<1||cs<1||r+rs>Q.LIMITS.tableRows+1||c+cs>Q.LIMITS.tableCols)throw Error('合并单元格超出支持范围，请复制较小的区域。');merged||=rs>1||cs>1;const value=words(cell).replace(/\u00a0/g,' ').trim();for(let dy=0;dy<rs;dy++){const target=grid[r+dy]||(grid[r+dy]=[]);for(let dx=0;dx<cs;dx++){if(target[c+dx]!==undefined)throw Error('网页表格的单元格范围重叠。');target[c+dx]=dy===0&&dx===0?value:'';}}if(r===0){const a=(cell.getAttribute('align')||cell.style.textAlign||'left').toLowerCase();align[c]=['right','center'].includes(a)?a:'left';}c+=cs;}}
 const cols=Math.max(0,...grid.map(row=>row.length));if(!cols||grid.length*cols<2)return null;for(const row of grid){if(row.length!==cols&&!merged)throw Error('网页表格各行列数不一致，未丢弃任何内容。');for(let i=0;i<cols;i++)row[i]??='';}
 const note=Array.from(fragment.childNodes).map(node=>{if(node===table)return '';function outside(n){if(n===table)return '';if(n.nodeType===3)return n.nodeValue;if(ignored.has(n.tagName))return '';return Array.from(n.childNodes||[]).map(outside).join('')+(/^(P|DIV|H[1-6]|CAPTION)$/.test(n.tagName||'')?'\n':'');}return outside(node);}).join('').trim();
 const caption=table.querySelector('caption')?.textContent?.trim()||'';return {kind:'table',source:'html',table:fromRows(grid,align),note:[caption,note].filter(Boolean).join('\n\n'),notice:merged?'已转为普通表格，合并区域用空单元格展开':'首行按表头显示'};
}
function images(transfer){const files=Array.from(transfer?.files||[]).filter(f=>/^image\//.test(f.type)||/\.(png|jpe?g|webp|gif|svg)$/i.test(f.name||''));if(files.length)return files;
 return Array.from(transfer?.items||[]).filter(i=>i.kind==='file').map(i=>i.getAsFile?.()).filter(f=>f&&(/^image\//i.test(f.type)||/\.(png|jpe?g|webp|gif|svg)$/i.test(f.name||'')));
}
function embedded(html,doc){if(!/<img[\s>]/i.test(html))return null;const f=inert(html,doc),imgs=[...f.querySelectorAll('img')];if(!imgs.length)return null;const urls=imgs.map(im=>im.getAttribute('src')||'');if(urls.some(s=>!/^data:image\/(png|jpeg|webp);base64,/i.test(s)))return {kind:'unsupported-image',message:'剪贴板只有图片链接。请复制图片本身或截图后再粘贴；不会自动联网下载。'};return {kind:'embedded-images',urls};}
function recognize(transfer,doc){const html=transfer?.getData?.('text/html')||'',plain=transfer?.getData?.('text/plain')||transfer?.getData?.('text/tab-separated-values')||'';let htmlError;
 if(/<table[\s>]/i.test(html)){try{const r=htmlTable(html,doc);if(r)return r;}catch(e){htmlError=e;}}
 const found=text(plain);if(found)return found;if(htmlError)throw htmlError;const files=images(transfer);if(files.length)return {kind:'images',files};return embedded(html,doc)||{kind:'text',text:plain,html:!!html};
}
const api={MAX_TEXT,MAX_HTML,escapeCell,fromRows,tsv,markdown,text,htmlTable,recognize,images,words};if(typeof module!=='undefined'&&module.exports)module.exports=api;global.ZClipboard=api;
})(typeof globalThis!=='undefined'?globalThis:this);
