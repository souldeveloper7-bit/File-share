import {createDrive} from '../lib/drive.js';
const drive=createDrive();
import {MongoClient} from 'mongodb';
import {createStorage} from '../lib/storage-router.js';
import {providerOf} from '../lib/storage-policy.js';
const storage=createStorage();
export default async function handler(req,res){
if(!process.env.CRON_SECRET||req.headers.authorization!=='Bearer '+process.env.CRON_SECRET)return res.status(401).end();
const client=new MongoClient(process.env.MONGODB_URI);
try{await client.connect();const db=client.db('flashdrop');const c=db.collection('transfers');const rows=await c.find({expiresAt:{$lte:new Date()}}).limit(100).toArray();let removed=0;for(const row of rows){try{if(row.wrappedKey)await c.updateOne({_id:row._id},{$unset:{wrappedKey:''}});if(row.version===4){await drive.remove(row.driveId)}else{await storage.remove(providerOf(row),row.version===3?Array.from({length:row.parts},(_,i)=>row.prefix+'/'+i):[row.pathname].filter(Boolean))}await c.deleteOne({_id:row._id});removed++}catch{}}await db.collection('rate').deleteMany({expiresAt:{$lte:new Date()}});return res.json({removed})}finally{await client.close()}
}
