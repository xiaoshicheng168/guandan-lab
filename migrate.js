'use strict';
const $=id=>document.getElementById(id), originId=location.host;
$('origin').textContent=location.origin;
const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
const done=t=>new Promise((resolve,reject)=>{t.oncomplete=resolve;t.onabort=()=>reject(t.error||Error('事务中止'));t.onerror=()=>{}});
function open(name,version,upgrade){return new Promise((resolve,reject)=>{const r=version?indexedDB.open(name,version):indexedDB.open(name);r.onupgradeneeded=()=>{if(upgrade)upgrade(r.result);else{r.transaction.abort()}};r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error('数据库被其他页面占用，请关闭其他页面'));r.onsuccess=()=>{r.result.onversionchange=()=>r.result.close();resolve(r.result)}})}
function clean(value,path,warnings){
 if(value instanceof Blob||value instanceof ArrayBuffer||ArrayBuffer.isView(value)){warnings.push({[path]:'含 Blob/ArrayBuffer/File，未导出'});return undefined}
 if(value instanceof Date)return {$dplType:'date',value:value.toISOString()};
 if(value===undefined)return {$dplType:'undefined'};
 if(typeof value==='number'&&!Number.isFinite(value))return {$dplType:'number',value:String(value)};
 if(typeof value==='bigint')return {$dplType:'bigint',value:String(value)};
 if(value&&typeof value==='object'){
  if(!(Array.isArray(value)||Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null))throw Error('不支持的数据类型：'+path);
  const out=Array.isArray(value)?[]:Object.create(null);
  for(const k of Object.keys(value)){const v=clean(value[k],path+'.'+k,warnings);if(v!==undefined)out[k]=v}return out;
 }return value;
}
function encode(v,path,w){return clean(v,path,w)}
function decode(v){if(v&&typeof v==='object'){if(v.$dplType==='date')return new Date(v.value);if(v.$dplType==='undefined')return undefined;if(v.$dplType==='number')return Number(v.value);if(v.$dplType==='bigint')return BigInt(v.value);for(const k of Object.keys(v))v[k]=decode(v[k])}return v}
async function snapshot(){
 if(!indexedDB.databases)throw Error('当前浏览器不支持 indexedDB.databases()，无法完整枚举');
 const data={schema:'dpl.migrate/1',originId,exportedAt:new Date().toISOString(),locationHref:location.href,indexedDB:Object.create(null),localStorage:Object.create(null),counts:{indexedDB:Object.create(null),localStorage:Object.create(null)},warnings:[],storeMetadata:Object.create(null)};
 for(const info of await indexedDB.databases()){
  const db=await open(info.name);try{
   const entry={version:db.version};data.indexedDB[info.name]=entry;data.storeMetadata[info.name]=Object.create(null);
   const names=Array.from(db.objectStoreNames);if(!names.length)continue;
   const t=db.transaction(names,'readonly'),finished=done(t);
   await Promise.all(names.map(async name=>{const s=t.objectStore(name);const [rows,keys]=await Promise.all([req(s.getAll()),req(s.getAllKeys())]);entry[name]=rows;data.storeMetadata[info.name][name]={keyPath:s.keyPath,autoIncrement:s.autoIncrement,keys,indexes:Array.from(s.indexNames,n=>{const i=s.index(n);return {name:n,keyPath:i.keyPath,unique:i.unique,multiEntry:i.multiEntry}})};data.counts.indexedDB[info.name+'.'+name]=rows.length}));await finished;
  }finally{db.close()}
 }
 for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);data.localStorage[k]=localStorage.getItem(k);data.counts.localStorage[k]=1}return data;
}
async function apply(data,undo){
 let added=0,skipped=0;
 for(const [name,entry] of Object.entries(data.indexedDB)){
  const names=Object.keys(entry).filter(k=>k!=='version'), existing=(await indexedDB.databases()).find(x=>x.name===name);
  let db=existing?await open(name):null;
  const missing=names.filter(n=>!db||!db.objectStoreNames.contains(n));
  if(missing.length||!db){const version=db?Math.max(db.version+1,entry.version):entry.version;if(db)db.close();db=await open(name,version,d=>{for(const n of missing){const m=data.storeMetadata?.[name]?.[n];const rows=entry[n];const keyPath=m?m.keyPath:(rows.every(r=>r&&r.evId!==undefined)?'evId':'key');const s=d.createObjectStore(n,{keyPath,autoIncrement:m?.autoIncrement||false});for(const i of m?.indexes||[])s.createIndex(i.name,i.keyPath,{unique:i.unique,multiEntry:i.multiEntry})}});}
  try{if(!names.length)continue;const t=db.transaction(names,'readwrite'),finished=done(t);const inserted=[];
   try{for(const n of names){const s=t.objectStore(n),m=data.storeMetadata?.[name]?.[n];for(let i=0;i<entry[n].length;i++){
    const row=entry[n][i];let key=m?.keys?.[i];if(key===undefined&&s.keyPath!==null){const at=p=>p.split('.').reduce((a,k)=>a?.[k],row);key=Array.isArray(s.keyPath)?s.keyPath.map(at):at(s.keyPath)}
    if(key!==undefined&&await req(s.count(key))){skipped++;continue}
    const actual=await req(s.keyPath===null?s.put(row,key):s.put(row));inserted.push([n,actual]);added++;
   }}await finished;undo.push(async()=>{const d=await open(name);try{const x=d.transaction(names,'readwrite'),end=done(x);for(const [n,k] of inserted)x.objectStore(n).delete(k);await end}finally{d.close()}});
   }catch(e){try{t.abort()}catch(_){}await finished.catch(()=>{});throw e}
  }finally{db.close()}
 }
 for(const [k,v] of Object.entries(data.localStorage)){const old=localStorage.getItem(k);if(old===v){skipped++;continue}localStorage.setItem(k,v);undo.push(async()=>{if(old===null)localStorage.removeItem(k);else localStorage.setItem(k,old)});added++}return {新增:added,跳过:skipped,失败:0};
}
function validate(d){if(d?.schema!=='dpl.migrate/1')throw Error('schema 不匹配');if(!d.originId)throw Error('缺少 originId');d.crossOrigin=d.originId!==originId;if(!d.indexedDB||!d.localStorage)throw Error('缺少存储数据');for(const e of Object.values(d.indexedDB)){if(!Number.isInteger(e.version)||e.version<1)throw Error('version 无效');for(const [n,rows] of Object.entries(e))if(n!=='version'&&!Array.isArray(rows))throw Error('store 必须为数组')}for(const v of Object.values(d.localStorage))if(typeof v!=='string')throw Error('localStorage 值必须为字符串')}
async function run(fn){$('export').disabled=$('import').disabled=true;try{await fn()}catch(e){$('result').textContent='失败：'+e.message}finally{$('export').disabled=$('import').disabled=false}}
$('export').onclick=()=>run(async()=>{const d=await snapshot();const safe=encode(d,'export',d.warnings);safe.warnings=d.warnings;const url=URL.createObjectURL(new Blob([JSON.stringify(safe,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='dpl-migrate-'+originId.replace(/[^a-z0-9.-]/gi,'_')+'-'+Date.now()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);$('result').textContent=JSON.stringify({counts:d.counts,warnings:d.warnings},null,2)});
$('import').onclick=()=>run(async()=>{if(!$('file').files[0])throw Error('请选择 JSON');const d=decode(JSON.parse(await $('file').files[0].text()));validate(d);const undo=[];let result;try{result=await apply(d,undo)}catch(e){const errors=[];for(const f of undo.reverse())try{await f()}catch(x){errors.push(x.message)}$('result').textContent=JSON.stringify({新增:0,跳过:0,失败:1,error:e.message,恢复错误:errors,提示:'已尝试恢复已提交的数据；创建的库/store 仍保留'},null,2);return}try{const after=await snapshot();$('result').textContent=JSON.stringify({result,来源origin:d.originId,当前origin:originId,跨origin导入:!!d.crossOrigin,counts:after.counts},null,2)}catch(e){$('result').textContent=JSON.stringify({result,回读失败:e.message},null,2)}});
