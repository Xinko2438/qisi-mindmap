/* Disk bindings: detect external edits before replacing a user-selected file. */
(function(global){
'use strict';
class FileSession{
 constructor(){this.handle=null;this.lastText=null;this.blocked=false;this.busy=false;}
 async bind(handle){if(this.busy)throw Error('文件仍在写入，请稍后操作。');if(!handle||typeof handle.getFile!=='function')throw Error('无效的文件句柄。');const text=await (await handle.getFile()).text();this.handle=handle;this.lastText=text;this.blocked=false;}
 detach(){if(this.busy)throw Error('文件仍在写入，请稍后操作。');this.handle=null;this.lastText=null;this.blocked=false;}
 async write(text){
  if(this.busy)throw Error('已有文件写入正在进行。');if(!this.handle)throw Error('没有绑定文件。');if(this.blocked)throw Error('文件在外部被修改，同步已暂停。请先下载备份，再另存或解绑。');
  const handle=this.handle;this.busy=true;let stream;
  try{
   if(await (await handle.getFile()).text()!==this.lastText){this.blocked=true;throw Error('文件在外部被修改，本次没有覆盖。请先下载备份，再另存或解绑。');}
   stream=await handle.createWritable({mode:'exclusive'});
   // Check again after acquiring a writer, narrowing the conflict window.
   if(await (await handle.getFile()).text()!==this.lastText){this.blocked=true;throw Error('写入前检测到文件变化，已停止覆盖。');}
   await stream.write(text);await stream.close();stream=null;this.lastText=text;
  }catch(error){if(stream)try{await stream.abort();}catch(_){}throw error;}
  finally{this.busy=false;}
 }
}
if(typeof module!=='undefined'&&module.exports)module.exports={FileSession};global.ZFiles={FileSession};
})(typeof globalThis!=='undefined'?globalThis:this);
