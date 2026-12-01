// Experimental V5 client-side encryption primitives. Not connected to production.
const MAX=500000000, CHUNK=1024*1024, TAG=16, IV=12;
const encoder=new TextEncoder(), decoder=new TextDecoder('utf-8',{fatal:true});
const bytes=v=>v instanceof Uint8Array?v:new Uint8Array(v);
const random=n=>crypto.getRandomValues(new Uint8Array(n));
function join(...arrays){const r=new Uint8Array(arrays.reduce((n,a)=>n+a.length,0));let at=0;for(const a of arrays){r.set(a,at);at+=a.length}return r}
function b64url(data){return btoa(String.fromCharCode(...data)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')}
export const V5_LIMIT=MAX;
export const V5_CHUNK=CHUNK;
export async function newTransferKey(){
 const raw=random(32);
 try{return {key:await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']),secret:b64url(raw)}}finally{raw.fill(0)}
}
export async function importTransferKey(secret){
 if(typeof secret!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(secret))throw Error('Invalid secret key');
 const raw=Uint8Array.from(atob(secret.replace(/-/g,'+').replace(/_/g,'/')+'='),x=>x.charCodeAt(0));
 try{if(raw.length!==32||b64url(raw)!==secret)throw Error('Invalid secret key');return await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt'])}finally{raw.fill(0)}
}
function validate(m){
 if(!m||m.v!==5||typeof m.name!=='string'||!m.name.length||m.name.length>255||/[\u0000-\u001f\u007f/\\]/.test(m.name)||!Number.isSafeInteger(m.size)||m.size<1||m.size>MAX||m.chunk!==CHUNK||m.parts!==Math.ceil(m.size/CHUNK))throw Error('Invalid encrypted manifest');
 return Object.freeze({v:5,name:m.name,size:m.size,chunk:CHUNK,parts:m.parts});
}
async function seal(key,plain,aad){const iv=random(IV);return join(iv,new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad,tagLength:128},key,plain)))}
async function open(key,envelope,aad){const b=bytes(envelope);if(b.length<IV+TAG)throw Error('Invalid encrypted data');return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:b.slice(0,IV),additionalData:aad,tagLength:128},key,b.slice(IV)))}
const manifestAAD=encoder.encode('FlashDrop V5 manifest');
async function binding(envelope){return new Uint8Array(await crypto.subtle.digest('SHA-256',bytes(envelope)))}
export async function sealManifest(key,{name,size}){
 const m=validate({v:5,name,size,chunk:CHUNK,parts:Math.ceil(size/CHUNK)});
 return seal(key,encoder.encode(JSON.stringify(m)),manifestAAD);
}
export async function openManifest(key,envelope){
 const b=bytes(envelope);if(b.length>4096)throw Error('Manifest too large');
 const m=validate(JSON.parse(decoder.decode(await open(key,b,manifestAAD))));
 const bind=await binding(b);
 return Object.freeze({metadata:m,partLength(index){return partLength(m,index)},async encryptPart(index,plain){const n=partLength(m,index),data=bytes(plain);if(data.length!==n)throw Error('Invalid chunk length');return seal(key,data,aad(bind,index,n))},async decryptPart(index,encrypted){const n=partLength(m,index),data=bytes(encrypted);if(data.length!==n+IV+TAG)throw Error('Invalid encrypted chunk length');const p=await open(key,data,aad(bind,index,n));if(p.length!==n)throw Error('Invalid decrypted length');return p}});
}
function partLength(m,index){if(!Number.isSafeInteger(index)||index<0||index>=m.parts)throw Error('Invalid chunk index');return Math.min(CHUNK,m.size-index*CHUNK)}
function aad(bind,index,n){const header=new Uint8Array(8);const view=new DataView(header.buffer);view.setUint32(0,index);view.setUint32(4,n);return join(encoder.encode('FlashDrop V5 chunk'),bind,header)}
