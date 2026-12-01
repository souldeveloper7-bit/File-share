import {MongoClient} from 'mongodb';
import {put,get,del} from '@vercel/blob';
import {randomInt,randomUUID,scryptSync,timingSafeEqual} from 'node:crypto';
import {validCode,expiry,safeName} from '../lib/validation.js';
let connection;
async function db(){if(!process.env.MONGODB_URI||!process.env.BLOB_READ_WRITE_TOKEN)throw Error('Storage not configured');connection ||= new MongoClient(process.env.MONGODB_URI).connect().catch(e=>{connection=null;throw e});return (await connection).db('flashdrop');}
function hash(p,s){return scryptSync(p,s,32).toString('hex')}
export default async function handler(req,res){
res.setHeader('Cache-Control','no-store');
if(req.method!=='POST')return res.status(405).json({error:'Method not allowed'});
try{
const b=req.body||{};const p=b.password??'';
if(typeof p!=='string'||p.length>128)return res.status(400).json({error:'Invalid password'});
const d=await db(),c=d.collection('transfers');
const ip=String(req.headers['x-real-ip']||req.socket.remoteAddress||'unknown');
const minute=Math.floor(Date.now()/60000);
const rate=await d.collection('rate').findOneAndUpdate({_id:ip+':'+minute},{$inc:{count:1},$setOnInsert:{expiresAt:new Date(Date.now()+120000)}},{upsert:true,returnDocument:'after'});
if(rate.count>15)return res.status(429).json({error:'Try again later'});
if(b.action==='upload'){
const settings=await d.collection('settings').findOne({_id:'global'});if(settings?.paused)return res.status(503).json({error:'Uploads are temporarily paused'});
if(typeof b.data!=='string'||b.data.length>4000000||!/^[A-Za-z0-9+/]*={0,2}$/.test(b.data))return res.status(400).json({error:'Invalid file or exceeds 3 MB'});
const data=Buffer.from(b.data,'base64');if(!data.length||data.length>3000000)return res.status(400).json({error:'File limit is 3 MB'});
let expiresAt;try{expiresAt=expiry(b.days)}catch(e){return res.status(400).json({error:e.message})}
const salt=randomUUID(),name=safeName(b.name),code=String(randomInt(1000000)).padStart(6,'0'),pathname='transfers/'+randomUUID();
try{await c.insertOne({_id:code,name,expiresAt,pathname,salt,passwordHash:p?hash(p,salt):null,ready:false,size:data.length,createdAt:new Date(),downloads:0})}catch(e){if(e.code===11000)return res.status(409).json({error:'Retry upload'});throw e}
try{const blob=await put(pathname,data,{access:'private',contentType:'application/octet-stream',addRandomSuffix:false});await c.updateOne({_id:code},{$set:{ready:true,url:blob.url}})}catch(e){await del(pathname).catch(()=>{});await c.deleteOne({_id:code});throw e}
return res.status(201).json({code,expiresAt});
}
if(b.action==='download'){
if(!validCode(b.code))return res.status(400).json({error:'Invalid code'});
const t=await c.findOne({_id:b.code,ready:true,version:{$nin:[3,4]},expiresAt:{$gt:new Date()}});
if(!t|| (t.passwordHash&&!timingSafeEqual(Buffer.from(t.passwordHash,'hex'),Buffer.from(hash(p,t.salt),'hex'))))return res.status(404).json({error:'Code or password invalid, or transfer expired'});
const blob=await get(t.pathname,{access:'private'});if(!blob||blob.statusCode!==200)return res.status(404).json({error:'File unavailable'});
res.setHeader('Content-Type','application/octet-stream');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Disposition','attachment; filename="'+t.name+'"');res.setHeader('X-Filename',t.name);
await c.updateOne({_id:t._id},{$inc:{downloads:1}});return res.status(200).send(Buffer.from(await new Response(blob.stream).arrayBuffer()));
}
return res.status(400).json({error:'Invalid action'});
}catch(e){console.error('Transfer failure',e.name);return res.status(503).json({error:'Service temporarily unavailable'});}
}
