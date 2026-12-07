import {saveTelegram,telegramStatus,setTelegramNavigation} from '../lib/telegram-settings.js';
import {readFactor,factorVersion,consumeFactor,newEnrollment,verifyEnrollment} from '../lib/admin-totp.js';
import {purgeTransfer} from '../lib/purge-transfer.js';
import {issueAdminSession,isAdmin,setAdminCookie,configuredLimits,validLimits} from '../lib/admin-session.js';
import {createDrive,driveConfigured} from '../lib/drive.js';
const drive=createDrive();
import {MongoClient} from 'mongodb';
import {createBoxAuth,boxConfigured} from '../lib/box-auth.js';
import {createStorage} from '../lib/storage-router.js';
import {CAPS,LABELS,ACTIVE_POOLS,configured,providerOf,usagePipeline} from '../lib/storage-policy.js';
const storage=createStorage(),boxAuth=createBoxAuth();
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
let conn;
async function db(){conn ||= new MongoClient(process.env.MONGODB_URI,{serverSelectionTimeoutMS:8000}).connect().catch(e=>{conn=null;throw e});return (await conn).db('flashdrop')}
const digest=s=>createHash('sha256').update(s).digest();
const equal=(a,b)=>timingSafeEqual(digest(String(a)),digest(String(b)));
export default async function handler(req,res){
res.setHeader('Cache-Control','no-store');
if(req.method!=='POST')return res.status(405).json({error:'Method not allowed'});
if(!process.env.ADMIN_PASSWORD)return res.status(503).json({error:'Admin not configured'});
if(req.headers['sec-fetch-site']==='cross-site')return res.status(403).json({error:'Forbidden'});
try{
const b=req.body||{},d=await db(),c=d.collection('transfers'),action=b.action;
const factor=await readFactor(d),fv=factorVersion(factor);
if(action==='login'){
const minute=Math.floor(Date.now()/60000),ip=digest(String(req.headers['x-real-ip']||req.socket?.remoteAddress||'unknown')).toString('hex');
const r=await d.collection('rate').findOneAndUpdate({_id:'admin:'+ip+':'+minute},{$inc:{count:1},$setOnInsert:{expiresAt:new Date(Date.now()+120000)}},{upsert:true,returnDocument:'after'});
if(r.count>5)return res.status(429).json({error:'Too many attempts; retry in a minute'});
if(typeof b.password!=='string'||b.password.length>128||!equal(b.password,process.env.ADMIN_PASSWORD))return res.status(401).json({error:'Incorrect password'});
if(factor?.enabled&&!await consumeFactor(d,factor,b.otp))return res.status(401).json({error:'Authenticator or unused recovery code required'});
setAdminCookie(res,issueAdminSession(process.env.ADMIN_PASSWORD,Date.now(),fv),3600);return res.json({ok:true});
}
if(!isAdmin(req,process.env.ADMIN_PASSWORD,Date.now(),fv))return res.status(401).json({error:'Sign in required'});
if(action==='logout'){setAdminCookie(res,'',0);return res.json({ok:true})}
if(['totpBegin','totpEnable','totpDisable'].includes(action)){
 const minute=Math.floor(Date.now()/60000),ip=digest(String(req.headers['x-real-ip']||req.socket?.remoteAddress||'unknown')).toString('hex');
 const rate=await d.collection('rate').findOneAndUpdate({_id:'admin-factor:'+ip+':'+minute},{$inc:{count:1},$setOnInsert:{expiresAt:new Date(Date.now()+120000)}},{upsert:true,returnDocument:'after'});
 if(rate.count>5)return res.status(429).json({error:'Too many attempts; retry in a minute'});
 if(typeof b.password!=='string'||b.password.length>128||!equal(b.password,process.env.ADMIN_PASSWORD))return res.status(401).json({error:'Incorrect password'});
 const settings=d.collection('settings');
 if(action==='totpBegin'){
  if(factor?.enabled)return res.status(409).json({error:'Authenticator already enabled'});
  const setup=newEnrollment();
  try{await settings.updateOne({_id:'admin-totp',enabled:{$ne:true}},{$set:{enabled:false,pending:setup.pending}},{upsert:true})}catch(e){if(e.code===11000)return res.status(409).json({error:'Authenticator settings changed; reload'});throw e}
  return res.json({setupKey:setup.key,recoveryCodes:setup.recovery,expiresIn:600});
 }
 if(action==='totpEnable'){
  if(factor?.enabled)return res.status(409).json({error:'Authenticator already enabled'});
  const p=factor?.pending,counter=verifyEnrollment(p,b.otp);
  if(counter===null)return res.status(400).json({error:'Invalid authenticator code or setup expired'});
  const r=await settings.updateOne({_id:'admin-totp',enabled:{$ne:true},'pending.version':p.version,'pending.expiresAt':{$gt:new Date()}},{$set:{enabled:true,version:p.version,wrapped:p.wrapped,recoveryHashes:p.recoveryHashes,lastCounter:counter},$unset:{pending:''}});
  if(!r.modifiedCount)return res.status(409).json({error:'Setup changed or expired'});
  setAdminCookie(res,issueAdminSession(process.env.ADMIN_PASSWORD,Date.now(),p.version),3600);return res.json({ok:true,enabled:true});
 }
 if(!factor?.enabled||!await consumeFactor(d,factor,b.otp))return res.status(400).json({error:'Current authenticator or unused recovery code required'});
 const r=await settings.updateOne({_id:'admin-totp',enabled:true,version:fv},{$set:{enabled:false,version:randomBytes(16).toString('hex')},$unset:{wrapped:'',recoveryHashes:'',lastCounter:'',pending:''}});
 if(!r.modifiedCount)return res.status(409).json({error:'Authenticator settings changed'});
 setAdminCookie(res,'',0);return res.json({ok:true,enabled:false});
}
if(action==='boxConnect'){
 if(!boxConfigured())return res.status(503).json({error:'Box configuration incomplete'});
 const {url,browser}=await boxAuth.begin();
 res.setHeader('Set-Cookie','fd_box_oauth='+browser+'; Path=/api/box-callback; Max-Age=600; HttpOnly; Secure; SameSite=Lax');
 return res.json({url});
}
if(action==='boxUploads'){if(typeof b.enabled!=='boolean')return res.status(400).json({error:'Invalid setting'});if(b.enabled){if(!boxConfigured())return res.status(503).json({error:'Box configuration incomplete'});try{const quota=await storage.boxQuota();if(!Number.isSafeInteger(quota.remaining)||quota.remaining<=1000000000||!await storage.checkProvider('box',{force:true}))throw Error('Health failed')}catch{return res.status(503).json({error:'Box authorization, quota or read/write/delete check failed. Uploads not enabled.'})}}await d.collection('settings').updateOne({_id:'global'},{$set:{boxUploadsEnabled:b.enabled}},{upsert:true});return res.json({ok:true})}
if(action==='health'){
 const enabled=configured(process.env,await d.collection('settings').findOne({_id:'global'})),checks=await Promise.all(ACTIVE_POOLS.map(async p=>({id:p,configured:enabled[p],healthy:enabled[p]?await storage.checkProvider(p,{force:true}):null})));
 return res.json({checks,checkedAt:new Date()});
}
if(action==='analytics'){
 const now=new Date(),week=new Date(now-7*86400000),month=new Date(now-30*86400000);
 const [row]=await c.aggregate([{$group:{_id:null,pending:{$sum:{$cond:[{$and:[{$eq:['$ready',false]},{$gt:['$expiresAt',now]}]},1,0]}},cleanup:{$sum:{$cond:[{$eq:['$deletePending',true]},1,0]}},created7:{$sum:{$cond:[{$gte:['$createdAt',week]},1,0]}},created30:{$sum:{$cond:[{$gte:['$createdAt',month]},1,0]}},bytes7:{$sum:{$cond:[{$gte:['$createdAt',week]},{$ifNull:['$size',0]},0]}},bytes30:{$sum:{$cond:[{$gte:['$createdAt',month]},{$ifNull:['$size',0]},0]}}}}]).toArray();
 return res.json({metrics:row||{pending:0,cleanup:0,created7:0,created30:0,bytes7:0,bytes30:0},asOf:now,scope:'retained records; not lifetime bandwidth'});
}
if(action==='list'){
const now=new Date(),page=Number.isInteger(b.page)?Math.min(Math.max(0,b.page),10000):0,match={};
if(b.provider==='drive')match.version=4;
if(b.provider==='blob'){match.version={$ne:4};match.provider={$in:[null,'blob']};}
if(['r2','supabase','b2','box','neon1','neon2'].includes(b.provider))match.provider=b.provider;
if(typeof b.search==='string'&&b.search.trim()){
 const term=b.search.trim().slice(0,100);
 match.$or=[{_id:term},{$expr:{$gte:[{$indexOfCP:[{$toLower:{$ifNull:['$name','']}},{$literal:term.toLowerCase()}]},0]}}];
}
if(b.filter==='active'){match.ready=true;match.expiresAt={$gt:now}}
if(b.filter==='expired')match.expiresAt={$lte:now};
if(b.filter==='cleanup'){match.expiresAt={$lte:now};match.$and=[{$or:[{deletePending:true},{expiresAt:new Date(0)}]}]}
if(b.filter==='pending'){match.ready=false;match.expiresAt={$gt:now}}
const [rows,total,stats,settings]=await Promise.all([
c.find(match,{projection:{_id:1,name:1,size:1,createdAt:1,expiresAt:1,ready:1,version:1,provider:1,encrypted:1,downloads:1,deletePending:1,deleteError:1,deletedAt:1,lastCleanupAttempt:1}}).sort({createdAt:-1,_id:1}).skip(page*30).limit(30).toArray(),
c.countDocuments(match),
c.aggregate([{$group:{_id:null,total:{$sum:1},active:{$sum:{$cond:[{$and:['$ready',{$gt:['$expiresAt',now]}]},1,0]}},expired:{$sum:{$cond:[{$lte:['$expiresAt',now]},1,0]}},bytes:{$sum:{$ifNull:['$size',0]}},downloads:{$sum:{$ifNull:['$downloads',0]}}}}]).toArray(),
d.collection('settings').findOne({_id:'global'})]);
const providers=await c.aggregate(usagePipeline()).toArray();
const used=Object.fromEntries(providers.map(p=>[p._id,p.bytes]));
const enabled=configured(process.env,settings);
const storagePools=ACTIVE_POOLS.map(id=>({id,label:LABELS[id],enabled:enabled[id],limit:CAPS[id],reserved:used[id]||0,free:enabled[id]?Math.max(0,CAPS[id]-(used[id]||0)):null,files:providers.find(p=>p._id===id)?.files||0}));
const blobReservation=used.blob||0;
let quota=null,driveStatus='retired';
const boxAuthRow=await d.collection('box_auth').findOne({_id:'box-storage-01'},{projection:{_id:1,authError:1,'tokens.v':1}});const boxStatus=!boxConfigured()?'Configuration incomplete':!boxAuthRow?.tokens?'Authorization required':boxAuthRow.authError?'Reauthorization required':enabled.box?'Authorized; health not checked':'Authorized; uploads disabled';
return res.json({providers,storagePools,quota,driveStatus,boxStatus,boxUploadsEnabled:enabled.box,blobLimit:CAPS.blob,blobReservation,blobFree:Math.max(0,CAPS.blob-blobReservation),rows,total,stats:stats[0]||{total:0,active:0,expired:0,bytes:0,downloads:0},paused:!!settings?.paused,...configuredLimits(settings),page,totpEnabled:!!factor?.enabled,recoveryRemaining:factor?.enabled?(factor.recoveryHashes||[]).length:0});
}
if(action==='telegramNavigation'){try{return res.json(await setTelegramNavigation(d,b.enabled))}catch{return res.status(400).json({error:'Telegram webhook setup failed. Check the bot configuration.'})}}
if(action==='telegramStatus')return res.json(await telegramStatus(d));
if(action==='telegramSave'){try{return res.json(await saveTelegram(d,{token:b.token,channelId:b.channelId,adminId:b.adminId}))}catch{return res.status(400).json({error:'Telegram settings could not be saved. Verify the token, private channel and bot permissions.'})}}
if(action==='uploadLimits'){const {publicUploadBytes,adminUploadBytes}=b;if(!validLimits(publicUploadBytes,adminUploadBytes))return res.status(400).json({error:'Use whole MB limits: 1 ≤ public ≤ admin ≤ 500'});await d.collection('settings').updateOne({_id:'global'},{$set:{publicUploadBytes,adminUploadBytes}},{upsert:true});return res.json({ok:true})}
if(action==='pause'){if(typeof b.paused!=='boolean')return res.status(400).json({error:'Invalid setting'});await d.collection('settings').updateOne({_id:'global'},{$set:{paused:b.paused}},{upsert:true});return res.json({ok:true})}
if(action==='delete'){
if(typeof b.code!=='string'||!/^\d{6}$/.test(b.code))return res.status(400).json({error:'Invalid transfer'});
const t=await c.findOneAndUpdate({_id:b.code},{$set:{ready:false,expiresAt:new Date(0),deletePending:true,deletedAt:new Date()},$unset:{wrappedKey:''}},{returnDocument:'before'});
if(!t)return res.status(404).json({error:'Transfer not found'});
const result=await purgeTransfer(c,t,storage,drive);return res.status(result.deleted?200:202).json({ok:result.deleted,cleanupPending:!result.deleted,message:result.message||'Transfer cleanup pending.'});
}
return res.status(400).json({error:'Invalid action'});
}catch(e){console.error('Admin error',e.name);return res.status(503).json({error:'Admin service temporarily unavailable'})}
}
