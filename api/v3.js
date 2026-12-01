import {MongoClient} from 'mongodb';
import {createStorage} from '../lib/storage-router.js';
import {CAPS,configured,providerOf,selectProvider,usagePipeline} from '../lib/storage-policy.js';
const storage=createStorage();
import {randomInt,randomBytes,randomUUID,createHash,scryptSync,timingSafeEqual} from 'node:crypto';
import {validCode,expiry,safeName} from '../lib/validation.js';
const PART=2500000,MAX=100020000;
let conn;
async function db(){conn ||= new MongoClient(process.env.MONGODB_URI,{serverSelectionTimeoutMS:8000}).connect().catch(e=>{conn=null;throw e});return (await conn).db('flashdrop')}
const digest=s=>createHash('sha256').update(s).digest('hex');
const hash=(p,s)=>scryptSync(p,s,32).toString('hex');
const authorized=(t,p)=>!t.passwordHash||timingSafeEqual(Buffer.from(t.passwordHash,'hex'),Buffer.from(hash(p,t.salt),'hex'));
export default async function handler(req,res){
res.setHeader('Cache-Control','no-store');if(req.method!=='POST')return res.status(405).json({error:'Method not allowed'});
try{
const b=req.body||{},p=b.password??'',action=b.action;
if(typeof p!=='string'||p.length>128)return res.status(400).json({error:'Invalid password'});
const d=await db(),c=d.collection('transfers'),ip=String(req.headers['x-real-ip']||req.socket?.remoteAddress||'unknown'),min=Math.floor(Date.now()/60000);
const key=digest(ip)+':v3:'+min+':'+(action==='init'?'init':action==='part'?'upload':action==='chunk'?'download':'other');
const rate=await d.collection('rate').findOneAndUpdate({_id:key},{$inc:{count:1},$setOnInsert:{expiresAt:new Date(Date.now()+120000)}},{upsert:true,returnDocument:'after'});
if(rate.count>(action==='init'?5:['part','chunk'].includes(action)?120:30))return res.status(429).json({error:'Too many requests; retry in a minute'});
if(action==='init'){
if(p)return res.status(400).json({error:'New transfers use a secure download code only'});
if(b.encrypted!==true)return res.status(400).json({error:'Use the updated encrypted upload page'});
const settings=await d.collection('settings').findOne({_id:'global'});if(settings?.paused)return res.status(503).json({error:'Uploads are temporarily paused'});
if(!Number.isInteger(b.size)||b.size<1||b.size>MAX)return res.status(400).json({error:'File must be between 1 byte and 100 MB'});
let expiresAt;try{expiresAt=expiry(b.days)}catch(e){return res.status(400).json({error:e.message})}
const available=configured();
if(available.b2)available.b2=await storage.checkB2();
const allocations=d.collection('settings'),owner=randomUUID(),stamp=new Date();
let lock;
try{lock=await allocations.findOneAndUpdate({_id:'storage-allocation',$or:[{leaseUntil:{$lte:stamp}},{leaseUntil:{$exists:false}}]},{$set:{owner,leaseUntil:new Date(Date.now()+30000)}},{upsert:true,returnDocument:'after'})}catch(e){if(e.code===11000)return res.status(503).json({error:'Storage allocation busy; try again'});throw e}
if(lock?.owner!==owner)return res.status(503).json({error:'Storage allocation busy; try again'});
try{
const used=Object.fromEntries((await c.aggregate(usagePipeline()).toArray()).map(x=>[x._id,x.bytes]));
const provider=selectProvider(b.size,used,available);
if(!provider)return res.status(507).json({error:'Connected storage capacity temporarily reached'});
const code=String(randomInt(1000000)).padStart(6,'0'),token=randomBytes(32).toString('hex'),salt=randomUUID(),prefix='v3/'+randomUUID(),parts=Math.ceil(b.size/PART);
try{await c.insertOne({_id:code,version:3,provider,encrypted:true,name:'Encrypted file.fdv5',size:b.size,expiresAt,createdAt:new Date(),prefix,parts,received:[],ready:false,uploadHash:digest(token),salt,passwordHash:p?hash(p,salt):null,downloads:0})}catch(e){if(e.code===11000)return res.status(409).json({error:'Retry transfer creation'});throw e}
return res.status(201).json({code,token,parts,partSize:PART,expiresAt,provider});
}finally{await allocations.updateOne({_id:'storage-allocation',owner},{$unset:{owner:'',leaseUntil:''}})}
}
if(!validCode(b.code))return res.status(400).json({error:'Invalid code'});
if(action==='part'||action==='finish'){
if(typeof b.token!=='string'||b.token.length!==64)return res.status(403).json({error:'Invalid upload authorization'});
const t=await c.findOne({_id:b.code,version:3,ready:false,uploadHash:digest(b.token),expiresAt:{$gt:new Date()}});
if(!t)return res.status(404).json({error:'Upload unavailable'});
if(action==='finish'){
if(t.received.length!==t.parts)return res.status(409).json({error:'Missing file parts'});
const updated=await c.updateOne({_id:t._id,ready:false,uploadHash:digest(b.token)},{$set:{ready:true},$unset:{uploadHash:''}});
if(!updated.modifiedCount)return res.status(409).json({error:'Transfer already finalized'});
return res.json({code:t._id,expiresAt:t.expiresAt});
}
if(!Number.isInteger(b.index)||b.index<0||b.index>=t.parts||typeof b.data!=='string'||b.data.length>3400000||!/^[A-Za-z0-9+/]*={0,2}$/.test(b.data))return res.status(400).json({error:'Invalid file part'});
const data=Buffer.from(b.data,'base64'),expected=Math.min(PART,t.size-b.index*PART);
if(data.length!==expected)return res.status(400).json({error:'Invalid part size'});
await storage.write(providerOf(t),t.prefix+'/'+b.index,data);
await c.updateOne({_id:t._id,ready:false},{$addToSet:{received:b.index}});return res.json({received:b.index});
}
const t=await c.findOne({_id:b.code,ready:true,expiresAt:{$gt:new Date()}});
if(!t||!authorized(t,p))return res.status(404).json({error:'Invalid code, password or expired transfer'});
if(action==='info'){return res.json({name:t.name,size:t.size??null,parts:t.parts??1,legacy:!([3,4].includes(t.version)),provider:providerOf(t),encrypted:t.encrypted===true,expiresAt:t.expiresAt})}
if(action==='chunk'){
if(t.version!==3||!Number.isInteger(b.index)||b.index<0||b.index>=t.parts)return res.status(400).json({error:'Invalid part'});
const blob=await storage.read(providerOf(t),t.prefix+'/'+b.index);if(!blob)return res.status(404).json({error:'File unavailable'});
res.setHeader('Content-Type','application/octet-stream');res.setHeader('X-Content-Type-Options','nosniff');return res.status(200).send(blob);
}
if(action==='complete'){await c.updateOne({_id:t._id},{$inc:{downloads:1}});return res.json({ok:true})}
return res.status(400).json({error:'Invalid action'});
}catch(e){console.error('V3 transfer failure',e.name);return res.status(503).json({error:'Service temporarily unavailable'})}
}
