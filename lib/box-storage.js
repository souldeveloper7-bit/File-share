import {createHash} from 'node:crypto';
import {createBoxAuth,boxConfigured} from './box-auth.js';
const API='https://api.box.com/2.0';
const UPLOAD='https://upload.box.com/api/2.0/files/content';
const MAX_PART=2500000;
const idSafe=s=>typeof s==='string'&&/^[1-9][0-9]{0,24}$/.test(s);
const error=name=>Object.assign(new Error('Box storage operation failed'),{name});
export function objectName(path){
 if(typeof path!=='string'||!/^v3\/[a-f0-9-]{36}\/\d+$/.test(path))throw error('BOX_PATH');
 return 'fd-'+path.replaceAll('/','-')+'.bin';
}
const sha1=bytes=>createHash('sha1').update(bytes).digest('hex');
export function createBox(env=process.env,{request=fetch,auth=createBoxAuth(env,{request})}={}){
 const folder=()=>{if(!boxConfigured(env))throw error('BOX_CONFIG');return env.BOX_FOLDER_ID};
 const objects=async()=>(await auth.db()).collection('box_objects');
 async function call(url,opts={}){
  const token=await auth.access();
  return request(url,{...opts,headers:{...opts.headers,authorization:'Bearer '+token},redirect:'manual',signal:AbortSignal.timeout(12000)});
 }
 async function checked(url,opts){const r=await call(url,opts);if(!r.ok)throw error('BOX_HTTP_'+r.status);return r}
 async function metadata(id,trash=false){
  if(!idSafe(id))throw error('BOX_ID');
  const r=await call(API+'/files/'+id+(trash?'/trash':'')+'?fields=id,name,parent,size,sha1,item_status');
  if(r.status===404)return null;
  if(!r.ok)throw error('BOX_HTTP_'+r.status);
  return r.json();
 }
 function verify(file,path){
  if(!file||!idSafe(file.id)||file.name!==objectName(path)||file.parent?.id!==folder())throw error('BOX_OBJECT_MISMATCH');
  return file;
 }
 async function lookup(path){
  const name=objectName(path),c=await objects(),row=await c.findOne({_id:path});
  if(row?.id){const m=await metadata(row.id);if(m)return verify(m,path);return null}
  // Resolve uncertain upload results by exact name in the dedicated private folder.
  let marker;
  for(let page=0;page<100;page++){
   const q=new URLSearchParams({fields:'id,type,name',usemarker:'true',limit:'1000'});
   if(marker)q.set('marker',marker);
   const result=await (await checked(API+'/folders/'+folder()+'/items?'+q)).json();
   if(!Array.isArray(result.entries))throw error('BOX_RESPONSE');
   const found=result.entries.find(x=>x.type==='file'&&x.name===name);
   if(found){const m=verify(await metadata(found.id),path);await c.updateOne({_id:path},{$set:{id:m.id}},{upsert:true});return m}
   marker=result.next_marker;if(!marker)return null;
  }
  throw error('BOX_LIST_LIMIT');
 }
 async function write(path,data){
  const name=objectName(path),bytes=Buffer.from(data);
  if(bytes.length<1||bytes.length>MAX_PART)throw error('BOX_SIZE');
  const c=await objects(),hash=sha1(bytes),existing=await c.findOne({_id:path});
  if(existing?.hash&&(existing.hash!==hash||existing.size!==bytes.length))throw error('BOX_CONTENT_CONFLICT');
  await c.updateOne({_id:path},{$setOnInsert:{hash,size:bytes.length}},{upsert:true});
  // Box file creation is name-unique. A retry is accepted only for identical content.
  const form=new FormData();
  form.append('attributes',JSON.stringify({name,parent:{id:folder()}}));
  form.append('file',new Blob([bytes],{type:'application/octet-stream'}),name);
  const r=await call(UPLOAD,{method:'POST',body:form});
  let m;
  if(r.status===409){m=await lookup(path)}
  else if(r.ok){const j=await r.json();const id=j.entries?.[0]?.id;if(!idSafe(id))throw error('BOX_RESPONSE');await c.updateOne({_id:path},{$set:{id}});m=await metadata(id)}
  else throw error('BOX_HTTP_'+r.status);
  verify(m,path);
  if(m.sha1!==hash||m.size!==bytes.length)throw error('BOX_CONTENT_CONFLICT');
  await c.updateOne({_id:path},{$set:{id:m.id,hash,size:bytes.length}});
 }
 async function read(path){
  const m=await lookup(path);if(!m)return null;
  if(!Number.isSafeInteger(m.size)||m.size<1||m.size>MAX_PART)throw error('BOX_SIZE');
  let r=await call(API+'/files/'+m.id+'/content');
  if(r.status===302||r.status===303||r.status===307||r.status===308){
   const u=new URL(r.headers.get('location')||'');
   if(u.protocol!=='https:'||u.username||u.password||u.port||!/(^|\.)boxcloud\.com$/.test(u.hostname))throw error('BOX_REDIRECT');
   // Signed Box CDN URL must never receive the OAuth bearer token.
   r=await request(u.href,{redirect:'error',signal:AbortSignal.timeout(12000)});
  }
  if(!r.ok)throw error('BOX_HTTP_'+r.status);
  const reader=r.body?.getReader();if(!reader)throw error('BOX_RESPONSE');
  const chunks=[];let total=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>m.size)throw error('BOX_SIZE');chunks.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{})}
  const bytes=Buffer.concat(chunks,total);
  if(total!==m.size||sha1(bytes)!==m.sha1)throw error('BOX_INTEGRITY');
  return bytes;
 }
 async function removeOne(path){
  objectName(path);
  const c=await objects();let row=await c.findOne({_id:path}),m=await lookup(path);
  if(m){
   const r=await call(API+'/files/'+m.id,{method:'DELETE'});
   if(!r.ok&&r.status!==404)throw error('BOX_HTTP_'+r.status);
   row={id:m.id};
  }
  if(row?.id){
   const trash=await metadata(row.id,true);
   if(trash){verify(trash,path);const r=await call(API+'/files/'+row.id+'/trash',{method:'DELETE'});if(!r.ok&&r.status!==404)throw error('BOX_HTTP_'+r.status);}
   if(await metadata(row.id)||await metadata(row.id,true))throw error('BOX_DELETE_PENDING');
  }
  await c.deleteOne({_id:path});
 }
 async function remove(paths){for(const path of paths)await removeOne(path)}
 async function quota(){
  const j=await (await checked(API+'/users/me?fields=id,space_amount,space_used')).json();
  if(j.id!==env.BOX_USER_ID||!Number.isSafeInteger(j.space_amount)||!Number.isSafeInteger(j.space_used)||j.space_used<0||j.space_amount<j.space_used)throw error('BOX_QUOTA');
  return {limit:j.space_amount,used:j.space_used,remaining:j.space_amount-j.space_used};
 }
 return {write,read,remove,quota};
}
