import {put,get,del} from '@vercel/blob';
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
 let r2,b2;
 function b2client(){
 if(!/^us-east-005$/.test(env.B2_REGION||'')||env.B2_ENDPOINT!=='https://s3.'+env.B2_REGION+'.backblazeb2.com'||!env.B2_KEY_ID||!env.B2_APPLICATION_KEY||!env.B2_BUCKET)throw Error('B2 not configured');
 return b2||=new S3Client({endpoint:env.B2_ENDPOINT,region:env.B2_REGION,credentials:{accessKeyId:env.B2_KEY_ID,secretAccessKey:env.B2_APPLICATION_KEY},maxAttempts:2,forcePathStyle:true,requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED'});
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
  if(provider==='blob'){await put(path,data,{access:'private',contentType:'application/octet-stream',addRandomSuffix:false,allowOverwrite:true});return}
  if(provider==='supabase'){const r=await sup(path,'POST',data);if(!r.ok)throw Error('Supabase upload failed');return}
  if(provider==='b2'){await b2client().send(new PutObjectCommand({Bucket:env.B2_BUCKET,Key:path,Body:data,ContentLength:data.byteLength,ContentType:'application/octet-stream'}),{abortSignal:AbortSignal.timeout(25000)});return}
  if(provider==='r2'){await s3().send(new PutObjectCommand({Bucket:env.R2_BUCKET,Key:path,Body:data,ContentType:'application/octet-stream'}),{abortSignal:AbortSignal.timeout(25000)});return}
  throw Error('Unknown storage provider');
 }
 async function read(provider,path){
  pathSafe(path);
  if(provider==='blob'){const b=await get(path,{access:'private'});if(!b||b.statusCode!==200)return null;return Buffer.from(await new Response(b.stream).arrayBuffer())}
  if(provider==='supabase'){const r=await sup(path,'GET');if(r.status===404)return null;if(!r.ok)throw Error('Supabase read failed');return Buffer.from(await r.arrayBuffer())}
  if(provider==='b2'){const r=await b2client().send(new GetObjectCommand({Bucket:env.B2_BUCKET,Key:path}),{abortSignal:AbortSignal.timeout(25000)});return Buffer.from(await r.Body.transformToByteArray())}
  if(provider==='r2'){const r=await s3().send(new GetObjectCommand({Bucket:env.R2_BUCKET,Key:path}),{abortSignal:AbortSignal.timeout(25000)});return Buffer.from(await r.Body.transformToByteArray())}
  throw Error('Unknown storage provider');
 }
 async function remove(provider,paths){
  if(!paths.length)return;
  if(provider==='blob'){await del(paths);return}
  paths.forEach(pathSafe);
  if(provider==='supabase'){const r=await sup('','DELETE',JSON.stringify({prefixes:paths}));if(!r.ok)throw Error('Supabase deletion failed');return}
  if(provider==='b2'){
   const client=b2client(),wanted=new Set(paths),prefix=paths[0].slice(0,paths[0].lastIndexOf('/')+1);let keyMarker,versionMarker;
   do{const page=await client.send(new ListObjectVersionsCommand({Bucket:env.B2_BUCKET,Prefix:prefix,KeyMarker:keyMarker,VersionIdMarker:versionMarker}),{abortSignal:AbortSignal.timeout(25000)});
   const Objects=[...(page.Versions||[]),...(page.DeleteMarkers||[])].filter(x=>wanted.has(x.Key)&&x.VersionId).map(x=>({Key:x.Key,VersionId:x.VersionId}));
   if(Objects.length){const r=await client.send(new DeleteObjectsCommand({Bucket:env.B2_BUCKET,Delete:{Objects,Quiet:true}}),{abortSignal:AbortSignal.timeout(25000)});if(r.Errors?.length)throw Error('B2 version deletion incomplete')}
   if(!page.IsTruncated)break;keyMarker=page.NextKeyMarker;versionMarker=page.NextVersionIdMarker;if(!keyMarker)throw Error('B2 pagination incomplete');
   }while(true);return;
  }
  if(provider==='r2'){const r=await s3().send(new DeleteObjectsCommand({Bucket:env.R2_BUCKET,Delete:{Objects:paths.map(Key=>({Key})),Quiet:true}}),{abortSignal:AbortSignal.timeout(25000)});if(r.Errors?.length)throw Error('R2 deletion incomplete');return}
  throw Error('Unknown storage provider');
 }
 return {write,read,remove};
}
