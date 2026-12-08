// Bridge Web Request/Response to the existing FlashDrop API contract.
// No new public route is enabled until the migration is verified.
import { Buffer } from 'node:buffer';
const MAX_BODY=4_400_000;
export async function adapt(request,handler){
 const url=new URL(request.url),headers=Object.fromEntries(request.headers);
 // Only Cloudflare's edge-generated client address is accepted.
 headers['x-real-ip']=headers['cf-connecting-ip']||'unknown';
 const h=new Headers({'cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'});let status=200,response;
 const fail=(code,error)=>new Response(JSON.stringify({error}),{status:code,headers:{'content-type':'application/json','cache-control':'no-store'}});
 const req={method:request.method,headers,query:Object.fromEntries(url.searchParams),socket:{remoteAddress:headers['x-real-ip']},body:undefined};
 if(!['GET','HEAD'].includes(request.method)){
  if(Number(headers['content-length'])>MAX_BODY)return fail(413,'Request too large');
  const reader=request.body?.getReader();let n=0;const chunks=[];
  if(reader)try{while(true){const r=await reader.read();if(r.done)break;n+=r.value.byteLength;if(n>MAX_BODY){await reader.cancel();return fail(413,'Request too large')}chunks.push(r.value)}}finally{reader.releaseLock()}
  const raw=Buffer.concat(chunks,n),type=(headers['content-type']||'').split(';')[0].trim().toLowerCase();
  if(type==='application/octet-stream')req.body=raw;
  else if(n===0)req.body={};
  else if(type==='application/json'){try{req.body=JSON.parse(raw.toString('utf8'))}catch{return fail(400,'Invalid JSON')}}
  else return fail(415,'Unsupported content type');
 }
 const res={setHeader(name,value){h.delete(name);for(const v of Array.isArray(value)?value:[value])h.append(name,String(v));return this},status(code){status=code;return this},json(value){h.set('content-type','application/json; charset=utf-8');return this.end(JSON.stringify(value))},send(value){return this.end(value)},end(value=null){response=new Response([204,304].includes(status)?null:value,{status,headers:h});return response},redirect(code,path){if(typeof code!=='number'){path=code;code=302}h.set('location',path);return this.status(code).end()}};
 try{await handler(req,res);return response||fail(503,'Service temporarily unavailable')}catch(e){console.error('FlashDrop API adapter failure',e.name);return fail(503,'Service temporarily unavailable')}
}
