import {createHash} from 'node:crypto';
// Restrict outbound credentials to Backblaze-owned HTTPS endpoints.
const safe=(value)=>{const u=new URL(value);if(u.protocol!=='https:'||!/(^|\.)(backblazeb2\.com|backblaze\.com)$/.test(u.hostname)||u.username||u.password||u.port)throw Error('Invalid B2 endpoint');return u};
export function createB2(env=process.env,send=fetch){
 let cached,pending;
 async function checked(url,opts={}){const r=await send(safe(url),{...opts,redirect:'error',signal:AbortSignal.timeout(12000)});if(!r.ok){const e=Error('B2 request failed '+r.status);e.name='B2HTTP'+r.status;throw e}return r}
 async function auth(){
  if(cached&&cached.until>Date.now())return cached;
  if(!pending)pending=(async()=>{const r=await checked('https://api.backblazeb2.com/b2api/v3/b2_authorize_account',{headers:{authorization:'Basic '+Buffer.from(env.B2_KEY_ID+':'+env.B2_APPLICATION_KEY).toString('base64')}});const j=await r.json(),s=j.apiInfo?.storageApi||j; if(!j.authorizationToken||!s.apiUrl||!s.downloadUrl)throw Error('Invalid B2 auth response');const bucketId=s.bucketId||s.allowed?.buckets?.find(b=>b.name===env.B2_BUCKET)?.id;if(!bucketId||(s.bucketName&&s.bucketName!==env.B2_BUCKET))throw Error('B2 key must be restricted to the configured bucket');return cached={token:j.authorizationToken,api:safe(s.apiUrl).origin,download:safe(s.downloadUrl).origin,bucketId,until:Date.now()+600000}})().finally(()=>{pending=null});
  return pending;
 }
 async function api(a,method,data){return (await checked(a.api+'/b2api/v3/'+method,{method:'POST',headers:{authorization:a.token,'content-type':'application/json'},body:JSON.stringify(data)})).json()}
 async function write(path,data){const a=await auth(),u=await api(a,'b2_get_upload_url',{bucketId:a.bucketId});const bytes=Buffer.from(data),sha=createHash('sha1').update(bytes).digest('hex');const r=await checked(u.uploadUrl,{method:'POST',headers:{authorization:u.authorizationToken,'X-Bz-File-Name':encodeURIComponent(path),'Content-Type':'application/octet-stream','Content-Length':String(bytes.length),'X-Bz-Content-Sha1':sha},body:bytes});const j=await r.json();if(j.fileName!==path||Number(j.contentLength)!==bytes.length||j.contentSha1!==sha)throw Error('B2 upload verification failed');}
 async function read(path){const a=await auth();try{const r=await checked(a.download+'/file/'+encodeURIComponent(env.B2_BUCKET)+'/'+path.split('/').map(encodeURIComponent).join('/'),{headers:{authorization:a.token}});return Buffer.from(await r.arrayBuffer())}catch(e){if(e.name==='B2HTTP404')return null;throw e}}
 async function remove(paths){if(!paths.length)return;const a=await auth(),wanted=new Set(paths),prefix=paths[0].slice(0,paths[0].lastIndexOf('/')+1);let startFileName,startFileId;const matches=[];do{const j=await api(a,'b2_list_file_versions',{bucketId:a.bucketId,prefix,maxFileCount:100,startFileName,startFileId});for(const f of j.files||[])if(wanted.has(f.fileName)&&f.fileId)matches.push({fileName:f.fileName,fileId:f.fileId});startFileName=j.nextFileName;startFileId=j.nextFileId}while(startFileName);for(const f of matches)await api(a,'b2_delete_file_version',f)}
 return {write,read,remove};
}
