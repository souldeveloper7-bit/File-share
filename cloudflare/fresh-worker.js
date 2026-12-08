// Fresh FlashDrop Cloudflare backend. Metadata in D1, ciphertext only in private KV.
// This does not use, delete or migrate the old production database.
import assets from './site-assets.js';
const PART=2500000,MAX=100000000,CAP=750000000,DAY=86400000,enc=new TextEncoder();
const hex=b=>Array.from(new Uint8Array(b),n=>n.toString(16).padStart(2,'0')).join('');
const random=n=>crypto.getRandomValues(new Uint8Array(n));
const b64=b=>btoa(String.fromCharCode(...b)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const un64=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const digest=async s=>hex(await crypto.subtle.digest('SHA-256',enc.encode(s)));
const tokenOK=t=>typeof t==='string'&&/^[a-f0-9]{64}$/.test(t);
const codeOK=c=>typeof c==='string'&&/^\d{6}$/.test(c);
const keyOK=k=>typeof k==='string'&&/^[A-Za-z0-9_-]{43}$/.test(k)&&b64(un64(k))===k;
const validIndex=(i,t)=>Number.isInteger(i)&&i>=0&&i<t.parts;
const iso=n=>new Date(n).toISOString();
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Permissions-Policy':'camera=(), microphone=(), geolocation=()','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"};
const json=(x,status=200,extra={})=>new Response(JSON.stringify(x),{status,headers:{...headers,'Content-Type':'application/json; charset=utf-8',...extra}});
const err=(error,status=400,extra={})=>json({error},status,extra);
const query=(db,sql,...args)=>db.prepare(sql).bind(...args);
async function rate(db,k,max,window,now){const slot=Math.floor(now/window),until=(slot+1)*window;const r=await query(db,'INSERT INTO rate(k,n,expires) VALUES(?,1,?) ON CONFLICT(k) DO UPDATE SET n=n+1 RETURNING n',k+':'+slot,until).first();return r.n<=max}
async function aes(env){return crypto.subtle.importKey('raw',un64(env.MASTER_KEY),'AES-GCM',false,['encrypt','decrypt'])}
async function wrap(env,key,prefix){const iv=random(12),ct=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(prefix)},await aes(env),enc.encode(key)));return b64(iv)+'.'+b64(ct)}
async function unwrap(env,t){const [iv,ct]=t.wrapped.split('.');return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:un64(iv),additionalData:enc.encode(t.prefix)},await aes(env),un64(ct)))}
async function hmac(env){return crypto.subtle.importKey('raw',un64(env.MASTER_KEY),{name:'HMAC',hash:'SHA-256'},false,['sign','verify'])}
async function grant(env,t){const stamp=Math.min(t.expires,Date.now()+3600000),msg=t.prefix+':'+stamp;return stamp+'.'+b64(new Uint8Array(await crypto.subtle.sign('HMAC',await hmac(env),enc.encode(msg))))}
async function verify(env,t,g){if(typeof g!=='string'||!/^\d{13}\.[\w-]{43}$/.test(g))return false;const [stamp,sig]=g.split('.');return Number(stamp)>Date.now()&&crypto.subtle.verify('HMAC',await hmac(env),un64(sig),enc.encode(t.prefix+':'+stamp))}
function reply(t,token){return {code:t.code,token,parts:t.parts,partSize:PART,provider:'cloudflare-kv',shortCode:true,expiresAt:iso(t.expires),ready:t.state==='ready'}}
async function clean(db,now){await db.batch([query(db,'DELETE FROM parts WHERE prefix IN (SELECT prefix FROM transfers WHERE expires<=? LIMIT 100)',now),query(db,'DELETE FROM transfers WHERE code IN (SELECT code FROM transfers WHERE expires<=? AND prefix NOT IN (SELECT prefix FROM parts) LIMIT 100)',now),query(db,'DELETE FROM rate WHERE k IN (SELECT k FROM rate WHERE expires<=? LIMIT 500)',now)])}
async function api(req,env){
 const db=env.DB,now=Date.now();
 if(req.method==='GET')return json({admin:false,maxBytes:MAX,shortCodeEnabled:true,binaryParts:true});
 if(req.method!=='POST')return err('Method not allowed',405);
 if(req.headers.get('sec-fetch-site')==='cross-site')return err('Forbidden',403);
 const type=(req.headers.get('content-type')||'').split(';')[0],binary=type==='application/octet-stream';
 const length=Number(req.headers.get('content-length')||0);
 if(length>(binary?PART:8192))return err('Request too large',413);
 let b;
 if(binary)b={action:'part',code:req.headers.get('x-fd-code'),token:req.headers.get('x-fd-token'),index:Number(req.headers.get('x-fd-index'))};
 else {if(type!=='application/json')return err('Unsupported content type',415);const reader=req.body?.getReader();let size=0,raw='';const dec=new TextDecoder();if(reader){try{while(true){const x=await reader.read();if(x.done)break;size+=x.value.length;if(size>8192){await reader.cancel();return err('Request too large',413)}raw+=dec.decode(x.value,{stream:true})}raw+=dec.decode()}finally{reader.releaseLock()}}try{b=JSON.parse(raw)}catch{return err('Invalid JSON')}}
 if(!b||typeof b!=='object'||Array.isArray(b))return err('Invalid request');
 const action=b.action,ip=await digest(req.headers.get('cf-connecting-ip')||'unknown');
 const category=action==='init'?'init':action==='info'?'info':action==='chunk'?'download':action==='part'?'upload':'other';
 if(!await rate(db,ip+':'+category,action==='init'?5:action==='info'?10:120,action==='info'?600000:60000,now))return err('Rate limit reached',429,{'Retry-After':'60'});
 if(action==='init'){
  if(!Number.isSafeInteger(b.size)||b.size<36||b.size>MAX+20000||![1,3,7].includes(b.days)||b.encrypted!==true||!keyOK(b.fileKey)||!tokenOK(b.uploadToken))return err('Invalid encrypted upload');
  const tokenHash=await digest(b.uploadToken),old=await query(db,'SELECT * FROM transfers WHERE token_hash=?',tokenHash).first();
  if(old){if(old.expires<=now||old.state==='cancelled'||old.size!==b.size||await unwrap(env,old)!==b.fileKey)return err('Upload unavailable',409);return json(reply(old,b.uploadToken),201)}
  const prefix=crypto.randomUUID(),wrapped=await wrap(env,b.fileKey,prefix),parts=Math.ceil(b.size/PART),expires=now+b.days*DAY;
  // Random code and atomic capacity reservation, including cancelled transfers until TTL.
  for(let n=0;n<5;n++){const code=String(new DataView(random(4).buffer).getUint32(0)%1000000).padStart(6,'0');
   const r=await query(db,"INSERT OR IGNORE INTO transfers(code,prefix,token_hash,wrapped,size,parts,created,expires) SELECT ?,?,?,?,?,?,?,? WHERE (SELECT COALESCE(SUM(size),0) FROM transfers WHERE expires>?) + ? <= ?",code,prefix,tokenHash,wrapped,b.size,parts,now,expires,now,b.size,CAP).run();
   if(r.meta.changes)return json(reply({code,parts,expires,state:'pending'},b.uploadToken),201);
   const existing=await query(db,'SELECT * FROM transfers WHERE token_hash=?',tokenHash).first();if(existing&&existing.size===b.size&&existing.state==='pending'&&await unwrap(env,existing)===b.fileKey)return json(reply(existing,b.uploadToken),201);
  }return err('Storage capacity reached or allocation busy',409)
 }
 if(!codeOK(b.code))return err('Invalid code');
 if(['uploadStatus','part','finish','cancel'].includes(action)){
  if(!tokenOK(b.token))return err('Invalid upload authorization',403);
  const t=await query(db,'SELECT * FROM transfers WHERE code=? AND token_hash=?',b.code,await digest(b.token)).first();
  if(!t||t.expires<=now||t.state==='cancelled')return err('Upload unavailable',404);
  if(action==='uploadStatus'){const rows=await query(db,"SELECT idx FROM parts WHERE prefix=? AND state='ready' ORDER BY idx",t.prefix).all();return json({ready:t.state==='ready',received:rows.results.map(x=>x.idx),parts:t.parts,expiresAt:iso(t.expires),provider:'cloudflare-kv'})}
  if(action==='cancel'){if(t.state==='ready')return json({ok:false,ready:true,code:t.code,expiresAt:iso(t.expires)});const r=await query(db,"UPDATE transfers SET state='cancelled',wrapped='' WHERE prefix=? AND state='pending'",t.prefix).run();if(!r.meta.changes)return err('Transfer state changed',409);return json({ok:true,cleanupPending:true,message:'Cancelled; encrypted objects expire automatically.'})}
  if(action==='finish'){const r=await query(db,"UPDATE transfers SET state='ready' WHERE prefix=? AND state='pending' AND expires>? AND parts=(SELECT COUNT(*) FROM parts WHERE prefix=? AND state='ready')",t.prefix,now,t.prefix).run();if(t.state!=='ready'&&!r.meta.changes)return err('Missing file parts',409);return json({code:t.code,expiresAt:iso(t.expires)})}
  if(t.state!=='pending'||!binary||!validIndex(b.index,t)||!/^\d+$/.test(req.headers.get('x-fd-index')||''))return err('Invalid binary part');
  const expected=Math.min(PART,t.size-b.index*PART);
  if(length!==expected)return err('Invalid part size',400);
  const owner=crypto.randomUUID(),lease=now+120000;
  const locked=await query(db,"INSERT INTO parts(prefix,idx,state,lease,owner) SELECT ?,?,'writing',?,? WHERE EXISTS(SELECT 1 FROM transfers WHERE prefix=? AND state='pending' AND expires>?) ON CONFLICT(prefix,idx) DO UPDATE SET owner=excluded.owner,lease=excluded.lease WHERE state='writing' AND lease<=?",t.prefix,b.index,lease,owner,t.prefix,now,now).run();
  if(!locked.meta.changes){const p=await query(db,'SELECT state FROM parts WHERE prefix=? AND idx=?',t.prefix,b.index).first();if(p?.state==='ready')return json({received:b.index});return err('Chunk busy',409,{'Retry-After':'2'})}
  try{
   // Fixed-length body and immutable per-transfer object address.
   const data=await req.arrayBuffer();if(data.byteLength!==expected)return err('Invalid part size');
   if(t.expires-Date.now()<120000)return err('Transfer expired',410);
   await env.FILES.put(t.prefix+'/'+b.index,data,{expiration:Math.floor(t.expires/1000)});
   const saved=await query(db,"UPDATE parts SET state='ready',lease=0 WHERE prefix=? AND idx=? AND owner=? AND EXISTS(SELECT 1 FROM transfers WHERE prefix=? AND state='pending' AND expires>?)",t.prefix,b.index,owner,t.prefix,Date.now()).run();
   if(!saved.meta.changes)return err('Upload cancelled',410);
   return json({received:b.index});
  }finally{await query(db,"DELETE FROM parts WHERE prefix=? AND idx=? AND owner=? AND state='writing'",t.prefix,b.index,owner).run()}
 }
 if(action==='info'){
  if(!await rate(db,'global-lookup',300,3600000,now))return err('Lookup limit reached',429,{'Retry-After':'60'});
 }
 const t=await query(db,"SELECT * FROM transfers WHERE code=? AND state='ready' AND expires>?",b.code,now).first();
 if(!t)return err('Invalid code or expired transfer',404);
 if(action==='info')return json({name:'Encrypted file.fdv5',size:t.size,parts:t.parts,partSize:PART,provider:'cloudflare-kv',legacy:false,encrypted:true,shortCode:true,fileKey:await unwrap(env,t),grant:await grant(env,t),expiresAt:iso(t.expires)});
 if(!await verify(env,t,b.grant))return err('Download authorization expired',403);
 if(action==='chunk'){if(!validIndex(b.index,t))return err('Invalid part');const s=await env.FILES.get(t.prefix+'/'+b.index,{type:'stream'});if(!s)return err('Storage is synchronizing; retry shortly',503);return new Response(s,{headers:{...headers,'Content-Type':'application/octet-stream','Content-Length':String(Math.min(PART,t.size-b.index*PART))}})}
 if(action==='complete'){await query(db,'UPDATE transfers SET downloads=downloads+1 WHERE prefix=?',t.prefix).run();return json({ok:true})}
 return err('Invalid action');
}
export default {async fetch(req,env){try{const p=new URL(req.url).pathname;if(p==='/api/v3')return await api(req,env);if(p==='/api/health'){await env.DB.prepare('SELECT 1').first();return json({ok:true,provider:'cloudflare-kv',maxBytes:MAX,capacityBytes:CAP})}if(p.startsWith('/api/'))return err('Not available in the fresh Cloudflare edition',404);const a=assets[p==='/'?'/index.html':p];if(!a||!Object.hasOwn(assets,p==='/'?'/index.html':p))return new Response('Not found',{status:404,headers});return new Response(a[1],{headers:{...headers,'Content-Type':a[0]}})}catch(e){console.error('FlashDrop service error',e.name);return err('Service temporarily unavailable; retry later',503)}},async scheduled(_event,env){await clean(env.DB,Date.now())}};
