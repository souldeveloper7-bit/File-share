// Bounded ciphertext buffers. The on-wire FDV5 format is unchanged.
import {newTransferKey,importTransferKey,sealManifest,openManifest,V5_CHUNK,V5_LIMIT} from './e2ee.js';
const MAGIC=Uint8Array.of(70,68,86,53),MAX_OVERHEAD=20000;
export async function createEncryptedSource(file,{cryptoParallel=1,onCrypto=()=>{}}={}){
 const width=Math.max(1,Math.min(4,Math.floor(cryptoParallel)||1));
 const {key,secret}=await newTransferKey(),manifest=await sealManifest(key,{name:file.name,size:file.size}),ctx=await openManifest(key,manifest);
 const head=new Uint8Array(8);head.set(MAGIC);new DataView(head.buffer).setUint32(4,manifest.length);
 const size=8+manifest.length+file.size+28*ctx.metadata.parts;
 async function* generate(){yield head;yield manifest;const pending=new Map();let next=0;
 function fill(){while(next<ctx.metadata.parts&&pending.size<width){const i=next++;pending.set(i,(async()=>{const start=performance.now(),plain=new Uint8Array(await file.slice(i*V5_CHUNK,(i+1)*V5_CHUNK).arrayBuffer());try{const value=await ctx.encryptPart(i,plain);onCrypto(performance.now()-start);return {value}}finally{plain.fill(0)}})().catch(error=>({error})));}}
 try{fill();for(let i=0;i<ctx.metadata.parts;i++){const result=await pending.get(i);pending.delete(i);if(result.error)throw result.error;fill();yield result.value}}finally{await Promise.all(pending.values());pending.clear()}
 }
 const iterator=generate();let buffer=null,offset=0,remaining=size,reading=false;
 return {size,secret,get remaining(){return remaining},async read(n){if(reading)throw Error('Concurrent encryption reads are not supported');if(!Number.isInteger(n)||n<1||n>4000000||n>remaining)throw Error('Invalid transport part size');reading=true;try{const out=new Uint8Array(n);let at=0;while(at<n){if(!buffer||offset===buffer.length){const result=await iterator.next();if(result.done)throw Error('Encrypted stream ended early');buffer=result.value;offset=0}const take=Math.min(n-at,buffer.length-offset);out.set(buffer.subarray(offset,offset+take),at);offset+=take;at+=take}remaining-=n;if(remaining===0){await iterator.return();buffer=null}return new Blob([out],{type:'application/octet-stream'})}finally{reading=false}}};
}
export async function decryptTransport({size,parts,partSize,getPart,secret,onProgress=()=>{},onCrypto=()=>{},sink=null}){
 if(!Number.isSafeInteger(size)||size<8||size>V5_LIMIT+MAX_OVERHEAD||!Number.isInteger(partSize)||partSize<1||partSize>4000000||parts!==Math.ceil(size/partSize))throw Error('Invalid encrypted transport');
 let next=0,buffer=null,offset=0,consumed=0;
 async function read(n){if(!Number.isSafeInteger(n)||n<0||consumed+n>size)throw Error('Invalid encrypted length');const out=new Uint8Array(n);let at=0;while(at<n){if(!buffer||offset===buffer.length){if(next>=parts)throw Error('Missing encrypted part');const data=await getPart(next);buffer=data instanceof Uint8Array?data:new Uint8Array(data);if(buffer.length!==Math.min(partSize,size-next*partSize))throw Error('Incorrect transport part size');next++;offset=0;onProgress(next/parts)}const take=Math.min(n-at,buffer.length-offset);out.set(buffer.subarray(offset,offset+take),at);offset+=take;at+=take}consumed+=n;return out}
 const header=await read(8);if(!MAGIC.every((b,i)=>header[i]===b))throw Error('Invalid encrypted file');const length=new DataView(header.buffer).getUint32(4);if(length<28||length>4096||8+length>size)throw Error('Invalid encrypted manifest');
 const key=await importTransferKey(secret),ctx=await openManifest(key,await read(length));
 if(size!==8+length+ctx.metadata.size+28*ctx.metadata.parts)throw Error('Incomplete or modified encrypted file');
 const output=[];
 for(let i=0;i<ctx.metadata.parts;i++){const encrypted=await read(ctx.partLength(i)+28),cryptoStart=performance.now(),plain=await ctx.decryptPart(i,encrypted);onCrypto(performance.now()-cryptoStart);try{if(sink)await sink.write(plain);else output.push(new Blob([plain]))}finally{plain.fill(0)}}
 if(consumed!==size)throw Error('Encrypted data length mismatch');
 return {name:ctx.metadata.name,file:sink?null:new Blob(output,{type:'application/octet-stream'})};
}

// Limit network concurrency on constrained devices. Never bypass encryption.
export function transferWindow({saveData=false,effectiveType='',deviceMemory=4,hardwareConcurrency=4}={}){
 if(saveData||/^(slow-2g|2g)$/.test(effectiveType))return 1;
 if(effectiveType==='3g'||deviceMemory<=2||hardwareConcurrency<=2)return 4;
 return deviceMemory>=8&&hardwareConcurrency>=8?10:8;
}
// Ordered bounded ciphertext prefetch. A failed read stops new work and drains
// already-started requests. Promise rejections are captured immediately.
export function prefetchParts(count,window,fetchPart){
 const capacity=typeof window==='function'?window:()=>window;
 if(!Number.isInteger(count)||count<1||!Number.isInteger(capacity())||capacity()<1||capacity()>64)throw Error('Invalid prefetch window');
 let next=0,expected=0,closed=false,reading=false;const pending=new Map();
 function fill(){while(!closed&&next<count&&pending.size<Math.max(1,Math.min(64,capacity()))){const i=next++;pending.set(i,Promise.resolve().then(()=>fetchPart(i)).then(value=>({value}),error=>({error,failed:true})));}}
 return {
  async read(i){if(closed||reading||i!==expected||i>=count)throw Error('Invalid prefetch order');reading=true;try{fill();const r=await pending.get(i);pending.delete(i);if(r.failed){closed=true;throw r.error}expected++;fill();return r.value}finally{reading=false}},
  async close(){closed=true;await Promise.all(pending.values());pending.clear()}
 };
}
// Produce at most a window of ciphertext in order, then upload in parallel.
// Unconfirmed ciphertext stays available for same-page retries.
export async function uploadWindow({job,received,window,readPart,sendPart,onAck=()=>{},beforeRead=async()=>{},lookahead=1}){
 const capacity=typeof window==='function'?window:()=>window;
 if(!Number.isInteger(capacity())||capacity()<1||capacity()>64)throw Error('Invalid upload window');
 job.pendingParts ||= new Map();
 // An earlier sequential implementation may have left an encrypted part pending.
 if(job.pending){job.pendingParts.set(job.next,job.pending);job.next++;job.pending=null}
 for(let i=0;i<job.next;i++)if(!received.has(i)&&!job.pendingParts.has(i))throw Error('An acknowledged part is missing; cancel and restart this upload.');
 for(const i of job.pendingParts.keys())if(received.has(i))job.pendingParts.delete(i);
 // Fill a freed slot immediately; never wait for the slowest part of a batch.
 const active=new Map();let failure=null,producer=null;
 const limit=()=>Math.max(1,Math.min(64,capacity()));
 const ahead=Math.max(0,Math.min(2,Number.isInteger(lookahead)?lookahead:1));
 function prepare(){producer=(async()=>{await beforeRead();if(failure)return;const i=job.next,blob=await readPart(i);job.next++;if(!received.has(i))job.pendingParts.set(i,blob)})().catch(e=>{failure??=e}).finally(()=>{producer=null});}
 function launch(i,blob){
  const task=Promise.resolve().then(()=>sendPart(i,blob)).then(()=>{received.add(i);job.pendingParts.delete(i);onAck(i)},e=>{failure??=e}).catch(e=>{failure??=e}).finally(()=>active.delete(i));
  active.set(i,task);
 }
 try{
  while(!failure&&(job.next<job.init.parts||job.pendingParts.size||producer)){
   for(const [i,blob] of job.pendingParts){if(active.size>=limit())break;if(!active.has(i))launch(i,blob)}
   // Produce the next encrypted chunk before a network slot becomes free.
   // Keep at most one additional prepared transport part by default.
   if(!producer&&job.next<job.init.parts&&job.pendingParts.size<limit()+ahead)prepare();
   const tasks=[...active.values(),...(producer?[producer]:[])];
   if(tasks.length)await Promise.race(tasks);else break;
  }
 }catch(e){failure??=e}
 finally{await Promise.all([...active.values(),...(producer?[producer]:[])])}
 if(failure)throw failure;
}

// Per-transfer congestion controller. Decrease after real retryable failures;
// recover slowly, bounded by device/network policy. No protocol changes.
export function adaptiveWindow(limit){
 if(!Number.isInteger(limit)||limit<1||limit>10)throw Error('Invalid adaptive limit');
 let current=limit,success=0,retries=0,peak=0;
 return {get limit(){return current},get retries(){return retries},get peak(){return peak},failure(){retries++;success=0;current=Math.max(1,Math.floor(current/2))},ack(){if(++success>=Math.max(4,current*2)){current=Math.min(limit,current+1);success=0}},measure(n){if(Number.isFinite(n)&&n>=0)peak=Math.max(peak,n)}};
}
