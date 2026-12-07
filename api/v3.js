import {purgeTransfer} from '../lib/purge-transfer.js';
import {readFactor,factorVersion} from '../lib/admin-totp.js';
import {keyConfigured,validFileKey,wrapFileKey,unwrapFileKey,accessGrant,validGrant} from '../lib/key-vault.js';
import {isAdmin,validUploadSize,configuredLimits} from '../lib/admin-session.js';
import {MongoClient} from 'mongodb';
import {createStorage} from '../lib/storage-router.js';
import {CAPS,configured,providerOf,selectProvider,usagePipeline} from '../lib/storage-policy.js';
const storage=createStorage();
import {randomInt,randomBytes,randomUUID,createHash,scryptSync,timingSafeEqual} from 'node:crypto';
import {validCode,transferExpiry,safeName} from '../lib/validation.js';
const PART=2500000,IDLE_MS=2*3600000,WRITE_LEASE_MS=120000;
const validToken=t=>typeof t==='string'&&/^[a-f0-9]{64}$/.test(t);
const uploadExpiry=()=>new Date(Date.now()+IDLE_MS);
const activeUpload=(code,token,now=new Date())=>({_id:code,version:3,ready:false,uploadHash:digest(token),expiresAt:{$gt:now},$or:[{uploadExpiresAt:{$exists:false}},{uploadExpiresAt:{$gt:now}}]});
const allocationReply=(t,token)=>({code:t._id,token,parts:t.parts,partSize:PART,expiresAt:t.expiresAt,provider:providerOf(t),shortCode:t.keyMode==='short',ready:t.ready===true});
let conn;
async function db(){conn ||= new MongoClient(process.env.MONGODB_URI,{serverSelectionTimeoutMS:8000}).connect().catch(e=>{conn=null;throw e});return (await conn).db('flashdrop')}
async function roleLimit(req,d,settings){d ||= await db();settings ||= await d.collection('settings').findOne({_id:'global'});const limits=configuredLimits(settings);const admin=String(req.headers?.cookie||'').includes('fd_admin_v2=')&&isAdmin(req,process.env.ADMIN_PASSWORD,Date.now(),factorVersion(await readFactor(d)));return {admin,maxBytes:admin?limits.adminUploadBytes:limits.publicUploadBytes};}
const digest=s=>createHash('sha256').update(s).digest('hex');
const hash=(p,s)=>scryptSync(p,s,32).toString('hex');
const authorized=(t,p)=>!t.passwordHash||timingSafeEqual(Buffer.from(t.passwordHash,'hex'),Buffer.from(hash(p,t.salt),'hex'));
export default async function handler(req,res){
res.setHeader('Cache-Control','no-store');if(req.method==='GET'){try{return res.json({...await roleLimit(req),shortCodeEnabled:keyConfigured(),binaryParts:true})}catch{return res.status(503).json({error:'Upload settings unavailable'})}}if(req.method!=='POST')return res.status(405).json({error:'Method not allowed'});if(req.headers['sec-fetch-site']==='cross-site')return res.status(403).json({error:'Forbidden'});
try{
const binary=String(req.headers['content-type']||'').split(';')[0].trim().toLowerCase()==='application/octet-stream';
const b=binary?{action:'part',code:req.headers['x-fd-code'],token:req.headers['x-fd-token'],index:/^(0|[1-9][0-9]{0,2})$/.test(String(req.headers['x-fd-index']||''))?Number(req.headers['x-fd-index']):NaN}:req.body||{},p=b.password??'',action=b.action;
if(binary&&(!Buffer.isBuffer(req.body)||req.body.length<1||req.body.length>PART))return res.status(400).json({error:'Invalid binary part'});
if(typeof p!=='string'||p.length>128)return res.status(400).json({error:'Invalid password'});
const d=await db(),c=d.collection('transfers'),ip=String(req.headers['x-real-ip']||req.socket?.remoteAddress||'unknown'),min=Math.floor(Date.now()/60000);
const key=digest(ip)+':v3:'+min+':'+(action==='init'?'init':action==='part'?'upload':action==='chunk'?'download':'other');
const rate=await d.collection('rate').findOneAndUpdate({_id:key},{$inc:{count:1},$setOnInsert:{expiresAt:new Date(Date.now()+120000)}},{upsert:true,returnDocument:'after'});
if(rate.count>(action==='init'?5:['part','chunk'].includes(action)?120:30)){res.setHeader('Retry-After',String(Math.ceil((60000-Date.now()%60000)/1000)));return res.status(429).json({error:'Too many requests; retry in a minute'})}
if(action==='init'){
if(b.uploadToken!==undefined&&!validToken(b.uploadToken))return res.status(400).json({error:'Invalid upload token'});
const short=b.keyMode==='short';
if(short&&(!keyConfigured()||!validFileKey(b.fileKey)))return res.status(400).json({error:'Short-code encryption unavailable or invalid key'});
if(!short&&b.fileKey!==undefined)return res.status(400).json({error:'Invalid key mode'});
if(p)return res.status(400).json({error:'New transfers use a secure download code only'});
if(b.encrypted!==true)return res.status(400).json({error:'Use the updated encrypted upload page'});
const settings=await d.collection('settings').findOne({_id:'global'});if(settings?.paused)return res.status(503).json({error:'Uploads are temporarily paused'});
const {maxBytes,admin}=await roleLimit(req,d,settings);if(!validUploadSize(b.size,maxBytes))return res.status(400).json({error:'Upload limit is '+(maxBytes/1000000)+' MB. Admin sign-in is required for larger transfers.'});
let expiresAt;try{expiresAt=transferExpiry(b.days,admin)}catch(e){return res.status(400).json({error:e.message})}
// Resume an existing reservation without requiring new capacity or a fresh probe.
if(b.uploadToken){
 const existing=await c.findOne({version:3,uploadHash:digest(b.uploadToken),expiresAt:{$gt:new Date()},deletePending:{$ne:true}});
 if(existing){if(existing.size!==b.size||((existing.keyMode==='short')!==short)||short&&unwrapFileKey(existing.wrappedKey,existing._id,existing.prefix)!==b.fileKey)return res.status(409).json({error:'Upload token already belongs to another file'});return res.status(201).json(allocationReply(existing,b.uploadToken))}
}
const available=configured(process.env,settings);
// Check only the highest-priority pool with sufficient capacity. A fallback pool
// is probed only if needed; Box quota is queried only for a Box allocation.
const candidateUsage=Object.fromEntries((await c.aggregate(usagePipeline()).toArray()).map(x=>[x._id,x.bytes]));
let boxRemaining=null;
for(;;){
 const candidate=selectProvider(b.size,candidateUsage,available);
 if(!candidate)return res.status(507).json({error:'No healthy storage with sufficient capacity'});
 if(!await storage.checkProvider(candidate)){available[candidate]=false;continue}
 if(candidate==='box'){try{boxRemaining=(await storage.boxQuota()).remaining}catch{available.box=false;continue}
 if(!Number.isSafeInteger(boxRemaining)||boxRemaining-1000000000<(candidateUsage.box||0)+b.size){available.box=false;continue}}
 // Never allocate a provider that was not probed, including after a concurrent reservation.
 for(const key of Object.keys(available))if(key!==candidate)available[key]=false;
 break;
}
const allocations=d.collection('settings'),owner=randomUUID(),stamp=new Date();
let lock;
try{lock=await allocations.findOneAndUpdate({_id:'storage-allocation',$or:[{leaseUntil:{$lte:stamp}},{leaseUntil:{$exists:false}}]},{$set:{owner,leaseUntil:new Date(Date.now()+30000)}},{upsert:true,returnDocument:'after'})}catch(e){if(e.code===11000)return res.status(503).json({error:'Storage allocation busy; try again'});throw e}
if(lock?.owner!==owner)return res.status(503).json({error:'Storage allocation busy; try again'});
try{
if(b.uploadToken){
 const existing=await c.findOne({version:3,uploadHash:digest(b.uploadToken),expiresAt:{$gt:new Date()},deletePending:{$ne:true}});
 if(existing){if(existing.size!==b.size||((existing.keyMode==='short')!==short)||short&&unwrapFileKey(existing.wrappedKey,existing._id,existing.prefix)!==b.fileKey)return res.status(409).json({error:'Upload token already belongs to another file'});return res.status(201).json(allocationReply(existing,b.uploadToken))}
}
const used=Object.fromEntries((await c.aggregate(usagePipeline()).toArray()).map(x=>[x._id,x.bytes]));
// Conservatively retain all Box reservations plus a 1 GB account safety margin.
if(available.box&&(!Number.isSafeInteger(boxRemaining)||boxRemaining-1000000000<(used.box||0)+b.size))available.box=false;
const provider=selectProvider(b.size,used,available);
if(!provider)return res.status(409).json({error:'Storage allocation changed; retry'});
const code=String(randomInt(1000000)).padStart(6,'0'),token=b.uploadToken||randomBytes(32).toString('hex'),salt=randomUUID(),prefix='v3/'+randomUUID(),parts=Math.ceil(b.size/PART);
const wrapped=short?wrapFileKey(b.fileKey,code,prefix):null;
try{await c.insertOne({_id:code,version:3,provider,encrypted:true,...(short?{keyMode:'short',wrappedKey:wrapped}:{}),name:'Encrypted file.fdv5',size:b.size,expiresAt,createdAt:new Date(),uploadExpiresAt:uploadExpiry(),prefix,parts,received:[],ready:false,uploadHash:digest(token),salt,passwordHash:p?hash(p,salt):null,downloads:0})}catch(e){if(e.code===11000)return res.status(409).json({error:'Retry transfer creation'});throw e}
return res.status(201).json({code,token,parts,partSize:PART,expiresAt,provider,shortCode:short});
}finally{await allocations.updateOne({_id:'storage-allocation',owner},{$unset:{owner:'',leaseUntil:''}})}
}
if(!validCode(b.code))return res.status(400).json({error:'Invalid code'});
if(['part','finish','uploadStatus','cancel'].includes(action)){
if(!validToken(b.token))return res.status(403).json({error:'Invalid upload authorization'});
const now=new Date(),base={_id:b.code,version:3,uploadHash:digest(b.token)},t=await c.findOne(base);
if(!t)return res.status(404).json({error:'Upload unavailable'});
if(action==='cancel'){
 if(t.ready&&new Date(t.expiresAt)>now)return res.json({ok:false,ready:true,code:t._id,expiresAt:t.expiresAt});
 const row=await c.findOneAndUpdate({...base,ready:false},{$set:{expiresAt:new Date(0),deletePending:true,ready:false},$unset:{wrappedKey:''}},{returnDocument:'before'});
 if(!row)return res.status(409).json({error:'Upload state changed; retry'});
 const result=await purgeTransfer(c,row,storage,{});
 return res.status(result.deleted?200:202).json({ok:true,cleanupPending:!result.deleted,message:result.deleted?'Upload cancelled and storage removed.':'Upload cancelled. Storage cleanup pending.'});
}
if(new Date(t.expiresAt)<=now||t.deletePending||(!t.ready&&t.uploadExpiresAt&&new Date(t.uploadExpiresAt)<=now))return res.status(410).json({error:'Upload expired'});
if(action==='uploadStatus')return res.json({ready:t.ready===true,received:t.received||[],parts:t.parts,expiresAt:t.expiresAt,provider:providerOf(t)});
if(action==='finish'){
 if(t.ready)return res.json({code:t._id,expiresAt:t.expiresAt});
 if(t.received.length!==t.parts)return res.status(409).json({error:'Missing file parts'});
 const updated=await c.updateOne({...activeUpload(b.code,b.token),prefix:t.prefix},{$set:{ready:true},$unset:{uploadExpiresAt:''}});
 if(!updated.modifiedCount){const latest=await c.findOne({...base,prefix:t.prefix,ready:true,expiresAt:{$gt:new Date()}});if(!latest)return res.status(409).json({error:'Transfer state changed; retry'});}
 return res.json({code:t._id,expiresAt:t.expiresAt});
}
if(t.ready)return res.status(409).json({error:'Transfer already finalized'});
if(!Number.isInteger(b.index)||b.index<0||b.index>=t.parts||(!binary&&(typeof b.data!=='string'||b.data.length>3400000||!/^[A-Za-z0-9+/]*={0,2}$/.test(b.data))))return res.status(400).json({error:'Invalid file part'});
const data=binary?req.body:Buffer.from(b.data,'base64'),expected=Math.min(PART,t.size-b.index*PART);
if(data.length!==expected)return res.status(400).json({error:'Invalid part size'});
if(t.received.includes(b.index))return res.json({received:b.index});
const writer=randomUUID(),filter={...activeUpload(b.code,b.token),prefix:t.prefix,received:{$ne:b.index},writers:{$not:{$elemMatch:{index:b.index,until:{$gt:now}}}}};
const leaseStart=performance.now();const locked=await c.updateOne(filter,{$push:{writers:{id:writer,index:b.index,until:new Date(Date.now()+WRITE_LEASE_MS)}},$set:{uploadExpiresAt:uploadExpiry()}});
if(!locked.modifiedCount){
 const latest=await c.findOne({...base,prefix:t.prefix});
 if(latest?.received?.includes(b.index)&&!latest.deletePending)return res.json({received:b.index});
 res.setHeader('Retry-After','2');return res.status(409).json({error:'Chunk busy or upload cancelled'});
}
let released=false;
try{
 const storageStart=performance.now(),leaseMs=storageStart-leaseStart;
 await storage.write(providerOf(t),t.prefix+'/'+b.index,data);
 const storageMs=performance.now()-storageStart,commitStart=performance.now();
 // Acknowledgement and release are a single atomic mutation. Never acknowledge
 // a cancelled transfer or a writer whose lease has expired.
 const saved=await c.updateOne({...activeUpload(b.code,b.token),prefix:t.prefix,writers:{$elemMatch:{id:writer,index:b.index,until:{$gt:new Date()}}}},{$addToSet:{received:b.index},$set:{uploadExpiresAt:uploadExpiry()},$pull:{writers:{id:writer}}});
 if(!saved.matchedCount)return res.status(410).json({error:'Upload cancelled or expired'});
 released=true;
 res.setHeader('Server-Timing','lease;dur='+leaseMs.toFixed(2)+', storage;dur='+storageMs.toFixed(2)+', commit;dur='+(performance.now()-commitStart).toFixed(2));
 return res.json({received:b.index});
}finally{if(!released)await c.updateOne({...base,prefix:t.prefix},{$pull:{writers:{id:writer}}})}
}
// Limit code redemption across IPs as well as per IP; no key is returned for pending or expired files.
if(action==='info'){
 const now=Date.now(),hour=Math.floor(now/3600000),ten=Math.floor(now/600000);
 const gates=[['short:ip:'+digest(ip)+':'+ten,10,600000],['short:global:'+hour,300,3600000]];
 for(const [id,max,window] of gates){const gate=await d.collection('rate').findOneAndUpdate({_id:id},{$inc:{count:1},$setOnInsert:{expiresAt:new Date(now+window*2)}},{upsert:true,returnDocument:'after'});if(gate.count>max){res.setHeader('Retry-After',String(Math.ceil((window-now%window)/1000)));return res.status(429).json({error:'Code lookup limit reached. Try again later.'})}}
}
const t=await c.findOne({_id:b.code,ready:true,expiresAt:{$gt:new Date()}});
if(!t||!authorized(t,p))return res.status(404).json({error:'Invalid code, password or expired transfer'});
if(action==='info'){
const managed=t.version===3&&t.keyMode==='short';
return res.json({name:t.name,size:t.size??null,parts:t.parts??1,legacy:!([3,4].includes(t.version)),provider:providerOf(t),encrypted:t.encrypted===true,expiresAt:t.expiresAt,...(managed?{shortCode:true,fileKey:unwrapFileKey(t.wrappedKey,t._id,t.prefix),grant:accessGrant(t._id,t.prefix)}:{})})}
if(t.keyMode==='short'&&!validGrant(b.grant,t._id,t.prefix))return res.status(403).json({error:'Retrieve the transfer using its code first'});
if(action==='chunk'){
if(t.version!==3||!Number.isInteger(b.index)||b.index<0||b.index>=t.parts)return res.status(400).json({error:'Invalid part'});
const storageStart=performance.now();const blob=await storage.read(providerOf(t),t.prefix+'/'+b.index);res.setHeader('Server-Timing','storage;dur='+(performance.now()-storageStart).toFixed(2));if(!blob)return res.status(404).json({error:'File unavailable'});
res.setHeader('Content-Type','application/octet-stream');res.setHeader('X-Content-Type-Options','nosniff');return res.status(200).send(blob);
}
if(action==='complete'){await c.updateOne({_id:t._id},{$inc:{downloads:1}});return res.json({ok:true})}
return res.status(400).json({error:'Invalid action'});
}catch(e){console.error('V3 transfer failure',e.name);return res.status(503).json({error:'Service temporarily unavailable'})}
}
