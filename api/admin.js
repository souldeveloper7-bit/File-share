import {createDrive,driveConfigured} from '../lib/drive.js';
const drive=createDrive();
import {MongoClient} from 'mongodb';
import {createStorage} from '../lib/storage-router.js';
import {CAPS,LABELS,configured,providerOf,usagePipeline} from '../lib/storage-policy.js';
const storage=createStorage();
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
let conn;
async function db(){conn ||= new MongoClient(process.env.MONGODB_URI,{serverSelectionTimeoutMS:8000}).connect().catch(e=>{conn=null;throw e});return (await conn).db('flashdrop')}
const digest=s=>createHash('sha256').update(s).digest();
const signature=s=>createHmac('sha256',process.env.ADMIN_PASSWORD).update('flashdrop-admin:'+s).digest('hex');
const equal=(a,b)=>timingSafeEqual(digest(String(a)),digest(String(b)));
function cookie(res,value,max){res.setHeader('Set-Cookie','fd_admin='+value+'; Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age='+max)}
function loggedIn(req){const v=String(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('fd_admin='))?.slice(9);if(!v)return false;const [expiry,nonce,mac]=v.split('.');return !!nonce&&!!mac&&Number(expiry)>Date.now()&&equal(mac,signature(expiry+'.'+nonce))}
export default async function handler(req,res){
res.setHeader('Cache-Control','no-store');
if(req.method!=='POST')return res.status(405).json({error:'Method not allowed'});
if(!process.env.ADMIN_PASSWORD)return res.status(503).json({error:'Admin not configured'});
if(req.headers['sec-fetch-site']==='cross-site')return res.status(403).json({error:'Forbidden'});
try{
const b=req.body||{},d=await db(),c=d.collection('transfers'),action=b.action;
if(action==='login'){
const minute=Math.floor(Date.now()/60000),ip=digest(String(req.headers['x-real-ip']||req.socket?.remoteAddress||'unknown')).toString('hex');
const r=await d.collection('rate').findOneAndUpdate({_id:'admin:'+ip+':'+minute},{$inc:{count:1},$setOnInsert:{expiresAt:new Date(Date.now()+120000)}},{upsert:true,returnDocument:'after'});
if(r.count>5)return res.status(429).json({error:'Too many attempts; retry in a minute'});
if(typeof b.password!=='string'||b.password.length>128||!equal(b.password,process.env.ADMIN_PASSWORD))return res.status(401).json({error:'Incorrect password'});
const s=(Date.now()+3600000)+'.'+randomBytes(24).toString('hex');cookie(res,s+'.'+signature(s),3600);return res.json({ok:true});
}
if(!loggedIn(req))return res.status(401).json({error:'Sign in required'});
if(action==='logout'){cookie(res,'',0);return res.json({ok:true})}
if(action==='list'){
const now=new Date(),page=Number.isInteger(b.page)?Math.min(Math.max(0,b.page),10000):0,match={};
if(b.provider==='drive')match.version=4;
if(b.provider==='blob'){match.version={$ne:4};match.provider={$in:[null,'blob']};}
if(['r2','supabase','b2'].includes(b.provider))match.provider=b.provider;
if(typeof b.search==='string'&&b.search.trim()){
 const term=b.search.trim().slice(0,100);
 match.$or=[{_id:term},{$expr:{$gte:[{$indexOfCP:[{$toLower:{$ifNull:['$name','']}},{$literal:term.toLowerCase()}]},0]}}];
}
if(b.filter==='active'){match.ready=true;match.expiresAt={$gt:now}}
if(b.filter==='expired')match.expiresAt={$lte:now};
if(b.filter==='pending'){match.ready=false;match.expiresAt={$gt:now}}
const [rows,total,stats,settings]=await Promise.all([
c.find(match,{projection:{_id:1,name:1,size:1,createdAt:1,expiresAt:1,ready:1,version:1,provider:1,encrypted:1,downloads:1}}).sort({createdAt:-1,_id:1}).skip(page*30).limit(30).toArray(),
c.countDocuments(match),
c.aggregate([{$group:{_id:null,total:{$sum:1},active:{$sum:{$cond:[{$and:['$ready',{$gt:['$expiresAt',now]}]},1,0]}},expired:{$sum:{$cond:[{$lte:['$expiresAt',now]},1,0]}},bytes:{$sum:{$ifNull:['$size',0]}},downloads:{$sum:{$ifNull:['$downloads',0]}}}}]).toArray(),
d.collection('settings').findOne({_id:'global'})]);
const providers=await c.aggregate(usagePipeline()).toArray();
const used=Object.fromEntries(providers.map(p=>[p._id,p.bytes]));
const enabled=configured();
const storagePools=Object.keys(CAPS).map(id=>({id,label:LABELS[id],enabled:enabled[id],limit:CAPS[id],reserved:used[id]||0,free:enabled[id]?Math.max(0,CAPS[id]-(used[id]||0)):null,files:providers.find(p=>p._id===id)?.files||0}));
const blobReservation=used.blob||0;
let quota=null,driveStatus='not configured';if(driveConfigured()){try{quota=await drive.quota();driveStatus=process.env.GOOGLE_DRIVE_ENABLED==='true'?'enabled':'authorized, disabled'}catch{driveStatus='authorization error'}}
return res.json({providers,storagePools,quota,driveStatus,blobLimit:CAPS.blob,blobReservation,blobFree:Math.max(0,CAPS.blob-blobReservation),rows,total,stats:stats[0]||{total:0,active:0,expired:0,bytes:0,downloads:0},paused:!!settings?.paused,page});
}
if(action==='pause'){if(typeof b.paused!=='boolean')return res.status(400).json({error:'Invalid setting'});await d.collection('settings').updateOne({_id:'global'},{$set:{paused:b.paused}},{upsert:true});return res.json({ok:true})}
if(action==='delete'){
if(typeof b.code!=='string'||!/^\d{6}$/.test(b.code))return res.status(400).json({error:'Invalid transfer'});
const t=await c.findOneAndUpdate({_id:b.code},{$set:{ready:false,expiresAt:new Date(0)}},{returnDocument:'before'});
if(!t)return res.status(404).json({error:'Transfer not found'});
const paths=t.version===3?Array.from({length:t.parts},(_,i)=>t.prefix+'/'+i):[t.pathname];
if(t.version===4){await drive.remove(t.driveId)}else{await storage.remove(providerOf(t),paths.filter(Boolean))}await c.deleteOne({_id:t._id});return res.json({ok:true});
}
return res.status(400).json({error:'Invalid action'});
}catch(e){console.error('Admin error',e.name);return res.status(503).json({error:'Admin service temporarily unavailable'})}
}
