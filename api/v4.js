import {configuredLimits,validUploadSize} from '../lib/admin-session.js';
import {MongoClient} from 'mongodb';
import {randomBytes,randomInt,randomUUID,createHash,scryptSync,timingSafeEqual} from 'node:crypto';
import {createDrive,driveConfigured,MAX_DRIVE_BYTES,DRIVE_PART_BYTES,partBounds} from '../lib/drive.js';
import {validCode,expiry,safeName} from '../lib/validation.js';
const drive=createDrive();let connection;
const enabled=()=>process.env.GOOGLE_DRIVE_ENABLED==='true'&&driveConfigured();
const digest=x=>createHash('sha256').update(x).digest('hex');
const hash=(p,s)=>scryptSync(p,s,32).toString('hex');
async function database(){connection ||= new MongoClient(process.env.MONGODB_URI,{serverSelectionTimeoutMS:8000}).connect().catch(e=>{connection=null;throw e});return (await connection).db('flashdrop')}
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(req.method==='GET')return res.json({enabled:false,maxBytes:100000000});
 if(req.method!=='POST')return res.status(405).json({error:'Method not allowed'});
 if(req.body?.action==='init')return res.status(410).json({error:'Google Drive is retired for new uploads'});if(!driveConfigured())return res.status(503).json({error:'Legacy Drive storage is not configured'});
 try{
 const b=req.body||{},p=b.password??'',action=b.action;
 if(typeof p!=='string'||p.length>128)return res.status(400).json({error:'Invalid password'});
 const db=await database(),c=db.collection('transfers'),now=new Date();
 const ip=digest(String(req.headers['x-real-ip']||req.socket?.remoteAddress||'unknown'));
 const group=['part','chunk'].includes(action)?'data':'control';
 const rate=await db.collection('rate').findOneAndUpdate({_id:'v4:'+ip+':'+group+':'+Math.floor(Date.now()/60000)},{$inc:{count:1},$setOnInsert:{expiresAt:new Date(Date.now()+120000)}},{upsert:true,returnDocument:'after'});
 if(rate.count>(group==='data'?200:15))return res.status(429).json({error:'Rate limit reached; retry later'});
 if(action==='init'){
 if(p)return res.status(400).json({error:'New transfers use a secure download code only'});
if(b.encrypted!==true)return res.status(400).json({error:'Use the updated encrypted upload page'});
 const settings=await db.collection('settings').findOne({_id:'global'});
 if(settings?.paused)return res.status(503).json({error:'Uploads paused'});
 let expiresAt;try{if(!validUploadSize(b.size,Math.min(100000000,configuredLimits(settings).publicUploadBytes)))throw Error('Upload limit exceeded');partBounds(b.size,0);expiresAt=expiry(b.days)}catch(e){return res.status(400).json({error:e.message})}
 const quota=await drive.quota();
 if(quota.remaining===null)return res.status(503).json({error:'Free quota could not be verified'});
 // Leave 1 GB for the account owner and reserve pending transfers.
 const pending=await c.aggregate([{$match:{version:4,ready:false,expiresAt:{$gt:now}}},{$group:{_id:null,bytes:{$sum:'$size'}}}]).toArray();
 if(quota.remaining-(pending[0]?.bytes||0)-b.size<1000000000)return res.status(507).json({error:'Drive storage capacity reached'});
 const code=String(randomInt(1000000)).padStart(6,'0'),token=randomBytes(32).toString('hex'),salt=randomUUID(),name='Encrypted file.fdv5';
 const parts=Math.ceil(b.size/DRIVE_PART_BYTES),fileId=await drive.generateId();
 const record={_id:code,version:4,encrypted:true,provider:'drive',driveId:fileId,name,size:b.size,parts,offset:0,expiresAt,createdAt:now,ready:false,uploadHash:digest(token),salt,passwordHash:p?hash(p,salt):null,downloads:0};
 try{await c.insertOne(record)}catch(e){if(e.code===11000)return res.status(409).json({error:'Retry transfer creation'});throw e}
 const session=await drive.begin({name:'FlashDrop-'+code+'-'+name,size:b.size,fileId});
 await c.updateOne({_id:code},{$set:{session}});
 return res.status(201).json({code,token,parts,partSize:DRIVE_PART_BYTES,expiresAt});
 }
 if(!validCode(b.code))return res.status(400).json({error:'Invalid code'});
 if(action==='part'||action==='finish'){
 if(typeof b.token!=='string'||!/^[a-f0-9]{64}$/.test(b.token))return res.status(403).json({error:'Invalid upload authorization'});
 const filter={_id:b.code,version:4,uploadHash:digest(b.token),expiresAt:{$gt:now}};
 const t=await c.findOne(filter);
 if(!t)return res.status(404).json({error:'Upload unavailable'});
 if(action==='finish'){if(!t.ready)return res.status(409).json({error:'Upload not complete'});return res.json({code:t._id,expiresAt:t.expiresAt})}
 if(t.ready||!t.session||!Number.isInteger(b.index)||b.index*DRIVE_PART_BYTES!==t.offset||typeof b.data!=='string'||b.data.length>4194304||!/^[A-Za-z0-9+/]*={0,2}$/.test(b.data))return res.status(400).json({error:'Invalid or out-of-order chunk'});
 const bounds=partBounds(t.size,t.offset),data=Buffer.from(b.data,'base64');
 if(data.length!==bounds.end-bounds.start+1)return res.status(400).json({error:'Invalid chunk length'});
 const lock=await c.updateOne({...filter,ready:false,offset:t.offset,writing:{$ne:true}},{$set:{writing:true}});
 if(!lock.modifiedCount)return res.status(409).json({error:'Upload busy'});
 try{
 const result=await drive.writePart(t.session,t.size,t.offset,data);
 if(result.complete){if(result.id!==t.driveId)throw Error('Drive ID mismatch');await c.updateOne(filter,{$set:{ready:true,offset:t.size},$unset:{session:'',writing:''}})}
 else{if(result.next!==bounds.end+1)throw Error('Unexpected Drive offset');await c.updateOne(filter,{$set:{offset:result.next},$unset:{writing:''}})}
 }catch(e){await c.updateOne(filter,{$unset:{writing:''}});throw e}
 return res.json({received:b.index});
 }
 const t=await c.findOne({_id:b.code,version:4,ready:true,expiresAt:{$gt:now}});
 if(!t||(t.passwordHash&&!timingSafeEqual(Buffer.from(t.passwordHash,'hex'),Buffer.from(hash(p,t.salt),'hex'))))return res.status(404).json({error:'Invalid code, password or expired transfer'});
 if(action==='info')return res.json({name:t.name,size:t.size,parts:t.parts,expiresAt:t.expiresAt,provider:'drive',encrypted:t.encrypted===true});
 if(action==='chunk'){
 if(!Number.isInteger(b.index)||b.index<0||b.index>=t.parts)return res.status(400).json({error:'Invalid chunk'});
 const {start,end}=partBounds(t.size,b.index*DRIVE_PART_BYTES);
 const data=await drive.readRange(t.driveId,start,end);
 res.setHeader('Content-Type','application/octet-stream');res.setHeader('X-Content-Type-Options','nosniff');return res.status(200).send(data);
 }
 if(action==='complete'){await c.updateOne({_id:t._id},{$inc:{downloads:1}});return res.json({ok:true})}
 return res.status(400).json({error:'Invalid action'});
 }catch(e){console.error('Drive transfer failure',e.name);return res.status(503).json({error:'Drive service temporarily unavailable'})}
}
