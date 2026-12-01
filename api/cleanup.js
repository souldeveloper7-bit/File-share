import {createDrive} from '../lib/drive.js';
const drive=createDrive();
import {MongoClient} from 'mongodb';
import {createStorage} from '../lib/storage-router.js';
import {purgeTransfer} from '../lib/purge-transfer.js';
const storage=createStorage();
export default async function handler(req,res){
if(!process.env.CRON_SECRET||req.headers.authorization!=='Bearer '+process.env.CRON_SECRET)return res.status(401).end();
const client=new MongoClient(process.env.MONGODB_URI);
try{await client.connect();const db=client.db('flashdrop');const c=db.collection('transfers');const now=new Date();await c.updateMany({ready:false,uploadExpiresAt:{$lte:now},expiresAt:{$gt:now}},{$set:{expiresAt:now,deletePending:true},$unset:{wrappedKey:''}});const rows=await c.find({expiresAt:{$lte:now}}).sort({lastCleanupAttempt:1,expiresAt:1}).limit(100).toArray();let removed=0,pending=0;for(const row of rows){try{const result=await purgeTransfer(c,row,storage,drive);if(result.deleted)removed++;else pending++}catch{pending++}}await db.collection('rate').deleteMany({expiresAt:{$lte:new Date()}});return res.json({removed,pending})}finally{await client.close()}
}
