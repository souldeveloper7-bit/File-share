// Google Drive transport for FlashDrop V4. Server-side only.
export const MAX_DRIVE_BYTES=500000000;
export const DRIVE_PART_BYTES=3*1024*1024;
const API='https://www.googleapis.com/drive/v3';
const UPLOAD='https://www.googleapis.com/upload/drive/v3';
export function driveConfigured(env=process.env){return Boolean(env.GOOGLE_CLIENT_ID&&env.GOOGLE_CLIENT_SECRET&&env.GOOGLE_REFRESH_TOKEN)}
export function partBounds(size,offset){
 if(!Number.isSafeInteger(size)||size<1||size>MAX_DRIVE_BYTES||!Number.isSafeInteger(offset)||offset<0||offset>=size||offset%DRIVE_PART_BYTES!==0)throw Error('Invalid upload range');
 return {start:offset,end:Math.min(size,offset+DRIVE_PART_BYTES)-1};
}
export function safeSessionUrl(value){
 const u=new URL(value);
 if(u.protocol!=='https:'||u.hostname!=='www.googleapis.com'||u.port||u.username||u.password||!u.pathname.startsWith('/upload/drive/v3/files')||!u.searchParams.has('upload_id'))throw Error('Invalid Drive upload session');
 return u.href;
}
export function createDrive({env=process.env,fetcher=fetch}={}){
 let cached=null;
 async function token(){
  if(cached&&cached.until>Date.now())return cached.value;
  if(!driveConfigured(env))throw Error('Google Drive OAuth not configured');
  const r=await fetcher('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET,refresh_token:env.GOOGLE_REFRESH_TOKEN,grant_type:'refresh_token'}),signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error('Drive authorization unavailable');
  const j=await r.json();if(!j.access_token)throw Error('Drive authorization unavailable');cached={value:j.access_token,until:Date.now()+Math.max(0,(Number(j.expires_in)||3600)-60)*1000};return cached.value;
 }
 async function request(url,opts={}){
  return fetcher(url,{...opts,headers:{...opts.headers,authorization:'Bearer '+await token()},redirect:'error',signal:AbortSignal.timeout(30000)});
 }
 async function quota(){
  const r=await request(API+'/about?fields=storageQuota');if(!r.ok)throw Error('Drive quota unavailable');
  const q=(await r.json()).storageQuota||{};const limit=q.limit==null?null:Number(q.limit),used=Number(q.usage||0);
  return {limit,used,remaining:limit===null?null:Math.max(0,limit-used),driveUsed:Number(q.usageInDrive||0),trashUsed:Number(q.usageInDriveTrash||0)};
 }
 async function generateId(){
 const r=await request(API+'/files/generateIds?count=1&space=drive');if(!r.ok)throw Error('Drive ID allocation failed');const id=(await r.json()).ids?.[0];if(!id||!/^[-\w]+$/.test(id))throw Error('Invalid allocated ID');return id;
 }
 async function begin({name,size,fileId,folderId}){
  partBounds(size,0);
  const metadata={name:String(name).slice(0,180),mimeType:'application/octet-stream',appProperties:{flashdrop:'v4'},...(fileId?{id:fileId}:{}),...(folderId?{parents:[folderId]}:{})};
  const r=await request(UPLOAD+'/files?uploadType=resumable&fields=id,size,name,md5Checksum',{method:'POST',headers:{'content-type':'application/json','x-upload-content-type':'application/octet-stream','x-upload-content-length':String(size)},body:JSON.stringify(metadata)});
  if(!r.ok)throw Error('Drive upload initialization failed');return safeSessionUrl(r.headers.get('location'));
 }
 async function writePart(session,size,offset,data){
  const {start,end}=partBounds(size,offset);
  if(data.byteLength!==end-start+1)throw Error('Invalid part length');
  const r=await request(safeSessionUrl(session),{method:'PUT',headers:{'content-type':'application/octet-stream','content-range':'bytes '+start+'-'+end+'/'+size},body:data});
  if(r.status===308){const m=/^bytes=0-(\d+)$/.exec(r.headers.get('range')||'');return {complete:false,next:m?Number(m[1])+1:0}}
  if(!r.ok)throw Error('Drive part upload failed');
  const j=await r.json();if(!j.id||Number(j.size)!==size)throw Error('Drive file verification failed');return {complete:true,id:j.id,size:Number(j.size),md5:j.md5Checksum||null};
 }
 async function readRange(id,start,end){
  if(!/^[\w-]+$/.test(id)||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||end-start+1>DRIVE_PART_BYTES)throw Error('Invalid download range');
  const r=await request(API+'/files/'+encodeURIComponent(id)+'?alt=media',{headers:{range:'bytes='+start+'-'+end}});
  if(r.status!==206)throw Error('Drive range unavailable');const data=Buffer.from(await r.arrayBuffer());if(data.length!==end-start+1)throw Error('Incomplete range');return data;
 }
 async function remove(id){
  if(!/^[\w-]+$/.test(id))throw Error('Invalid Drive file ID');
  const r=await request(API+'/files/'+encodeURIComponent(id),{method:'DELETE'});if(!r.ok&&r.status!==404)throw Error('Drive deletion failed');
 }
 return {quota,generateId,begin,writePart,readRange,remove};
}
