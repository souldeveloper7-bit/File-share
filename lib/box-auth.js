import {MongoClient} from 'mongodb';
import {createCipheriv,createDecipheriv,createHash,createHmac,randomBytes,randomUUID} from 'node:crypto';

const TOKEN_URL='https://api.box.com/oauth2/token';
const API='https://api.box.com/2.0';
const AUTH_ID='box-storage-01';
const LEASE_MS=90000;
const digest=s=>createHash('sha256').update(s).digest('hex');
const fail=name=>Object.assign(new Error('Box storage unavailable'),{name});
const safeId=s=>typeof s==='string'&&/^[1-9][0-9]{0,24}$/.test(s);
export function boxConfigured(env=process.env){
 return Boolean(env.BOX_CLIENT_ID&&env.BOX_CLIENT_SECRET&&safeId(env.BOX_FOLDER_ID)&&safeId(env.BOX_USER_ID)&&/^[a-f0-9]{64}$/.test(env.FLASHDROP_KEY_WRAP_V1||''));
}
export function boxRedirect(env=process.env){
 const u=new URL(env.BOX_REDIRECT_URI||'https://flashdrop-pro.vercel.app/api/box-callback');
 if(u.protocol!=='https:'||u.username||u.password||u.port||u.pathname!=='/api/box-callback'||u.search||u.hash)throw fail('BOX_CONFIG');
 return u.href;
}
function key(env){
 if(!boxConfigured(env))throw fail('BOX_CONFIG');
 return createHmac('sha256',Buffer.from(env.FLASHDROP_KEY_WRAP_V1,'hex')).update('flashdrop-box-token-v1').digest();
}
export function sealTokens(tokens,env=process.env){
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(env),iv);
 cipher.setAAD(Buffer.from(AUTH_ID+':'+env.BOX_CLIENT_ID+':'+env.BOX_FOLDER_ID+':'+env.BOX_USER_ID));
 return {v:1,iv:iv.toString('hex'),data:Buffer.concat([cipher.update(JSON.stringify(tokens),'utf8'),cipher.final()]).toString('base64'),tag:cipher.getAuthTag().toString('hex')};
}
export function openTokens(s,env=process.env){
 if(s?.v!==1||!/^[a-f0-9]{24}$/.test(s.iv)||!/^[a-f0-9]{32}$/.test(s.tag))throw fail('BOX_CONFIG');
 const d=createDecipheriv('aes-256-gcm',key(env),Buffer.from(s.iv,'hex'));
 d.setAAD(Buffer.from(AUTH_ID+':'+env.BOX_CLIENT_ID+':'+env.BOX_FOLDER_ID+':'+env.BOX_USER_ID));d.setAuthTag(Buffer.from(s.tag,'hex'));
 return JSON.parse(Buffer.concat([d.update(Buffer.from(s.data,'base64')),d.final()]).toString('utf8'));
}
export function createBoxAuth(env=process.env,{request=fetch,database}={}){
 let conn;
 const db=database||(async()=>{conn||=new MongoClient(env.MONGODB_URI,{serverSelectionTimeoutMS:8000}).connect().catch(e=>{conn=null;throw e});return (await conn).db('flashdrop')});
 const collection=async()=>(await db()).collection('box_auth');
 async function exchange(params){
  if(!boxConfigured(env))throw fail('BOX_CONFIG');
  const r=await request(TOKEN_URL,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({...params,client_id:env.BOX_CLIENT_ID,client_secret:env.BOX_CLIENT_SECRET}),redirect:'error',signal:AbortSignal.timeout(12000)});
  if(!r.ok)throw fail('BOX_AUTH_'+r.status);
  const j=await r.json();
  if(typeof j.access_token!=='string'||!j.access_token||typeof j.refresh_token!=='string'||!j.refresh_token||!Number.isFinite(j.expires_in)||j.expires_in<120)throw fail('BOX_AUTH_RESPONSE');
  return {access:j.access_token,refresh:j.refresh_token,expiresAt:Date.now()+Math.min(j.expires_in,3600)*1000};
 }
 async function begin(){
  if(!boxConfigured(env))throw fail('BOX_CONFIG');
  const state=randomBytes(32).toString('base64url'),browser=randomBytes(32).toString('base64url');
  await (await collection()).updateOne({_id:'oauth-state'},{$set:{stateHash:digest(state),browserHash:digest(browser),expiresAt:new Date(Date.now()+600000)}},{upsert:true});
  const u=new URL('https://account.box.com/api/oauth2/authorize');
  u.search=new URLSearchParams({response_type:'code',client_id:env.BOX_CLIENT_ID,redirect_uri:boxRedirect(env),state}).toString();
  return {url:u.href,browser};
 }
 async function lock(c,owner){
  const now=new Date();
  try{
   const r=await c.findOneAndUpdate({_id:AUTH_ID,$or:[{leaseUntil:{$lte:now}},{leaseUntil:{$exists:false}}]},{$set:{owner,leaseUntil:new Date(Date.now()+LEASE_MS)}},{upsert:true,returnDocument:'after'});
   if(r?.owner!==owner)throw fail('BOX_BUSY');return r;
  }catch(e){if(e.code===11000)throw fail('BOX_BUSY');throw e}
 }
 async function unlock(c,owner){await c.updateOne({_id:AUTH_ID,owner},{$unset:{owner:'',leaseUntil:''}})}
 async function jsonGet(path,token){
  const r=await request(API+path,{headers:{authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(12000)});
  if(!r.ok)throw fail('BOX_HTTP_'+r.status);return r.json();
 }
 async function complete({code,state,browser}){
  if(!boxConfigured(env)||typeof code!=='string'||code.length>2048||!code||!(/^[A-Za-z0-9_-]{43}$/).test(state||'')||!(/^[A-Za-z0-9_-]{43}$/).test(browser||''))throw fail('BOX_STATE');
  const c=await collection();
  const consumed=await c.findOneAndDelete({_id:'oauth-state',stateHash:digest(state),browserHash:digest(browser),expiresAt:{$gt:new Date()}});
  if(!consumed)throw fail('BOX_STATE');
  const owner=randomUUID();await lock(c,owner);
  try{
   const t=await exchange({grant_type:'authorization_code',code,redirect_uri:boxRedirect(env)});
   const user=await jsonGet('/users/me?fields=id',t.access);
   const folder=await jsonGet('/folders/'+env.BOX_FOLDER_ID+'?fields=id,owned_by,item_status',t.access);
   if(user.id!==env.BOX_USER_ID||folder.id!==env.BOX_FOLDER_ID||folder.owned_by?.id!==user.id||folder.item_status!=='active')throw fail('BOX_ACCOUNT_MISMATCH');
   const saved=await c.updateOne({_id:AUTH_ID,owner},{$set:{tokens:sealTokens(t,env),updatedAt:new Date()},$unset:{authError:''}});
   if(!saved.matchedCount)throw fail('BOX_BUSY');
  }finally{await unlock(c,owner)}
 }
 async function access(){
  if(!boxConfigured(env))throw fail('BOX_CONFIG');
  const c=await collection(),row=await c.findOne({_id:AUTH_ID});
  if(!row?.tokens)throw fail('BOX_CONNECT_REQUIRED');
  const current=openTokens(row.tokens,env);
  if(current.expiresAt>Date.now()+120000&&!row.authError)return current.access;
  const owner=randomUUID(),locked=await lock(c,owner);
  try{
   if(!locked.tokens||locked.authError)throw fail('BOX_CONNECT_REQUIRED');
   const previous=openTokens(locked.tokens,env);
   if(previous.expiresAt>Date.now()+120000)return previous.access;
   // Refresh tokens rotate on use. Never retry an uncertain refresh automatically.
   let next;try{next=await exchange({grant_type:'refresh_token',refresh_token:previous.refresh})}catch(e){await c.updateOne({_id:AUTH_ID,owner},{$set:{authError:'reauthorize'}});throw e}
   const saved=await c.updateOne({_id:AUTH_ID,owner},{$set:{tokens:sealTokens(next,env),updatedAt:new Date()}});
   if(!saved.matchedCount)throw fail('BOX_BUSY');
   return next.access;
  }finally{await unlock(c,owner)}
 }
 return {begin,complete,access,db};
}
