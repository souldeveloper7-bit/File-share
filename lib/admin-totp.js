import {createHmac,createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {wrapFileKey,unwrapFileKey} from './key-vault.js';
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567',id='admin-totp';
const hash=s=>createHash('sha256').update(s).digest('hex');
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
export function base32(bytes){let bits=0,value=0,out='';for(const b of bytes){value=(value<<8)|b;bits+=8;while(bits>=5){out+=alphabet[(value>>>(bits-5))&31];bits-=5}}if(bits)out+=alphabet[(value<<(5-bits))&31];return out}
export function totpAt(bytes,counter,digits=6){const msg=Buffer.alloc(8);msg.writeBigUInt64BE(BigInt(counter));const h=createHmac('sha1',bytes).update(msg).digest(),offset=h[h.length-1]&15;return String((h.readUInt32BE(offset)&0x7fffffff)%10**digits).padStart(digits,'0')}
export function matchTOTP(bytes,code,now=Date.now()){if(typeof code!=='string'||!/^\d{6}$/.test(code))return null;const n=Math.floor(now/30000);for(const c of [n,n-1,n+1])if(c>=0&&same(code,totpAt(bytes,c)))return c;return null}
export async function readFactor(db){return db.collection('settings').findOne({_id:id})}
export function factorVersion(f){if(!f?.enabled&&!f?.version)return '';if(!/^[a-f0-9]{32}$/.test(f.version||'')||(f.enabled&&!f.wrapped))throw Error('Authenticator configuration invalid');return f.version}
function secret(f){return Buffer.from(unwrapFileKey(f.wrapped,'admin','totp:'+f.version),'base64url')}
function normalizeRecovery(s){return typeof s==='string'?s.trim().toLowerCase().replace(/-/g,''):''}
export function newEnrollment(now=Date.now()){
 const bytes=randomBytes(32),version=randomBytes(16).toString('hex'),recovery=Array.from({length:8},()=>randomBytes(10).toString('hex'));
 const key=base32(bytes),pending={version,wrapped:wrapFileKey(bytes.toString('base64url'),'admin','totp:'+version),recoveryHashes:recovery.map(hash),expiresAt:new Date(now+600000)};
 bytes.fill(0);return {pending,key,recovery:recovery.map(s=>s.match(/.{1,5}/g).join('-'))}
}
export function verifyEnrollment(pending,code,now=Date.now()){if(!pending||new Date(pending.expiresAt).getTime()<=now)return null;const bytes=secret(pending);try{return matchTOTP(bytes,code,now)}finally{bytes.fill(0)}}
export async function consumeFactor(db,f,code,now=Date.now()){
 if(!f?.enabled)return false;const version=factorVersion(f),c=db.collection('settings');
 if(typeof code!=='string'||code.length>64)return false;
 if(/^\d{6}$/.test(code)){const bytes=secret(f);let counter;try{counter=matchTOTP(bytes,code,now)}finally{bytes.fill(0)}
 if(counter===null)return false;
 const r=await c.updateOne({_id:id,enabled:true,version,lastCounter:{$lt:counter}},{$set:{lastCounter:counter}});return r.modifiedCount===1}
 const normalized=normalizeRecovery(code);if(!/^[a-f0-9]{20}$/.test(normalized))return false;const digest=hash(normalized);
 const r=await c.updateOne({_id:id,enabled:true,version,recoveryHashes:digest},{$pull:{recoveryHashes:digest}});return r.modifiedCount===1
}
