import {put,get,del} from '@vercel/blob';
import {createNeon,NEON_POOLS} from './neon-storage.js';
import {createBox} from './box-storage.js';
import {createB2} from './b2.js';
import {randomUUID,randomBytes} from 'node:crypto';
import {S3Client,PutObjectCommand,GetObjectCommand,DeleteObjectsCommand,ListObjectVersionsCommand} from '@aws-sdk/client-s3';
const pathSafe=p=>{if(typeof p!=='string'||!/^v3\/[a-f0-9-]{36}\/\d+$/.test(p))throw Error('Invalid object path');return p};
function supabaseConfig(env){
 const url=new URL(env.SUPABASE_URL);
 if(url.protocol!=='https:'||url.username||url.password||url.port||url.pathname!=='/'||url.search||url.hash||!/^[a-z0-9-]+\.supabase\.co$/.test(url.hostname))throw Error('Invalid Supabase project URL');
 if(!/^[A-Za-z0-9_-]+$/.test(env.SUPABASE_BUCKET||''))throw Error('Invalid bucket');
 if(env.SUPABASE_BUCKET!=='flashdrop-private'||!env.SUPABASE_GATEWAY_TOKEN)throw Error('Private gateway not configured');
 return {base:url.origin+'/functions/v1/flashdrop-storage',headers:{'x-flashdrop-token':env.SUPABASE_GATEWAY_TOKEN}};
}
export function createStorage(env=process.env){
 let r2; const b2=createB2(env),box=createBox(env),neon=createNeon(env); let probeUntil=0,probeOK=false,probePending;const health=new Map(),pendingHealth=new Map();
 async function checkB2(){
 if(Date.now()<probeUntil)return probeOK;
 if(!probePending)probePending=(async()=>{const p='v3/'+randomUUID()+'/0',sample=randomBytes(32);try{await b2.write(p,sample);const bytes=await b2.read(p);probeOK=Boolean(bytes&&sample.equals(bytes));}catch(e){console.warn('B2 health check failed',e.name);probeOK=false}finally{try{await b2.remove([p])}catch(e){console.warn('B2 probe cleanup failed',e.name);probeOK=false}probeUntil=Date.now()+120000;}return probeOK;})().finally(()=>{probePending=null});
 return probePending;
 }
 function s3(){
  if(!/^[a-f0-9]{32}$/i.test(env.R2_ACCOUNT_ID||'')||!env.R2_ACCESS_KEY_ID||!env.R2_SECRET_ACCESS_KEY||!env.R2_BUCKET)throw Error('R2 not configured');
  return r2||=new S3Client({endpoint:'https://'+env.R2_ACCOUNT_ID+'.r2.cloudflarestorage.com',region:'auto',credentials:{accessKeyId:env.R2_ACCESS_KEY_ID,secretAccessKey:env.R2_SECRET_ACCESS_KEY},maxAttempts:2,forcePathStyle:true,requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED'});
 }
 async function sup(path,method,body){
  const c=supabaseConfig(env);
  const url=c.base+(path?'?path='+encodeURIComponent(path):'');
  return fetch(url,{method,headers:{...c.headers,...(method==='POST'?{'content-type':'application/octet-stream','x-upsert':'true'}:method==='DELETE'?{'content-type':'application/json'}:{})},body,redirect:'error',signal:AbortSignal.timeout(25000)});
 }
 async function write(provider,path,data){
  pathSafe(path);
  if(NEON_POOLS.includes(provider)){await neon.write(provider,path,data);return}
  if(provider==='blob'){await put(path,data,{access:'private',contentType:'application/octet-stream',addRandomSuffix:false,allowOverwrite:true});return}
  if(provider==='supabase'){const r=await sup(path,'POST',data);if(!r.ok)throw Error('Supabase upload failed');return}
  if(provider==='b2'){await b2.write(path,data);return}
  if(provider==='box'){await box.write(path,data);return}
  if(provider==='r2'){await s3().send(new PutObjectCommand({Bucket:env.R2_BUCKET,Key:path,Body:data,ContentType:'application/octet-stream'}),{abortSignal:AbortSignal.timeout(25000)});return}
  throw Error('Unknown storage provider');
 }
 async function read(provider,path){
  pathSafe(path);
  if(NEON_POOLS.includes(provider)){return neon.read(provider,path)}
  if(provider==='blob'){const b=await get(path,{access:'private'});if(!b||b.statusCode!==200)return null;return Buffer.from(await new Response(b.stream).arrayBuffer())}
  if(provider==='supabase'){const r=await sup(path,'GET');if(r.status===404)return null;if(!r.ok)throw Error('Supabase read failed');return Buffer.from(await r.arrayBuffer())}
  if(provider==='b2')return b2.read(path);
  if(provider==='box')return box.read(path);
  if(provider==='r2'){const r=await s3().send(new GetObjectCommand({Bucket:env.R2_BUCKET,Key:path}),{abortSignal:AbortSignal.timeout(25000)});return Buffer.from(await r.Body.transformToByteArray())}
  throw Error('Unknown storage provider');
 }
 async function remove(provider,paths){
  if(!paths.length)return;
  if(provider==='blob'){await del(paths);return}
  paths.forEach(pathSafe);
  if(NEON_POOLS.includes(provider)){await neon.remove(provider,paths);return}
  if(provider==='supabase'){for(let i=0;i<paths.length;i+=50){const r=await sup('','DELETE',JSON.stringify({prefixes:paths.slice(i,i+50)}));if(!r.ok)throw Error('Supabase deletion failed')}return}
  if(provider==='b2'){await b2.remove(paths);return}
  if(provider==='box'){await box.remove(paths);return}
  if(provider==='r2'){const r=await s3().send(new DeleteObjectsCommand({Bucket:env.R2_BUCKET,Delete:{Objects:paths.map(Key=>({Key})),Quiet:true}}),{abortSignal:AbortSignal.timeout(25000)});if(r.Errors?.length)throw Error('R2 deletion incomplete');return}
  throw Error('Unknown storage provider');
 }
 async function checkProvider(provider,{force=false}={}){
 if(provider==='b2')return checkB2();
 if(!['blob','supabase','r2','box',...NEON_POOLS].includes(provider))return false;
 const cached=health.get(provider);if(!force&&cached&&cached.until>Date.now())return cached.ok;
 if(pendingHealth.has(provider))return pendingHealth.get(provider);
 const task=(async()=>{const path='v3/'+randomUUID()+'/0',sample=randomBytes(32);let ok=false;try{await write(provider,path,sample);const actual=await read(provider,path);ok=!!actual&&sample.equals(actual)}catch(e){console.warn('Storage health check failed',provider,e.name)}finally{try{await remove(provider,[path])}catch(e){ok=false;console.warn('Storage probe cleanup failed',provider,e.name)}health.set(provider,{ok,until:Date.now()+300000});pendingHealth.delete(provider)}return ok})();
 pendingHealth.set(provider,task);return task;
 }
 return {write,read,remove,checkB2,checkProvider,boxQuota:box.quota};
}
