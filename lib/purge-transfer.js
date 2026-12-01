// Keep an expired transfer's storage reservation until remote removal is confirmed.
import {providerOf,LABELS} from './storage-policy.js';
export function removalFailure(error,provider){
 const auth=provider==='b2'&&['B2HTTP401','B2HTTP403'].includes(error?.name);
 return {code:auth?'B2_AUTH':'STORAGE_UNAVAILABLE',message:auth?'Backblaze B2 rejected authorization (401/403). Transfer disabled; storage deletion pending. Update the B2 application key permissions, then retry.':(LABELS[provider]||'Cloud storage')+' could not confirm deletion. Transfer disabled; cleanup pending. Retry later.'};
}
export function isCleanupPending(row){return row.deletePending===true||Number(new Date(row.expiresAt))===0}
export async function purgeTransfer(c,row,storage,drive){
 const now=new Date(),filter={_id:row._id,expiresAt:{$lte:now},...(row.prefix?{prefix:row.prefix}:row.createdAt?{createdAt:row.createdAt}:{}),writers:{$not:{$elemMatch:{until:{$gt:now}}}}};
 // Invalidate download access and discard managed keys before contacting storage.
 const disabled=await c.updateOne(filter,{$set:{ready:false,deletePending:true},$unset:{wrappedKey:''}});
 if(!disabled.matchedCount)return {deleted:false,skipped:true,message:'Transfer disabled or changed; an in-flight write may still be finishing. Cleanup will retry.'};
 try{
  if(row.version===4){if(!row.driveId)throw Error('Missing Drive object');await drive.remove(row.driveId)}
  else {
   const paths=row.version===3?Array.from({length:row.parts},(_,i)=>row.prefix+'/'+i):[row.pathname].filter(Boolean);
   if(row.version===3&&(!row.prefix||!Number.isInteger(row.parts)||row.parts<1||row.parts>201))throw Error('Invalid transfer metadata');
   await storage.remove(providerOf(row),paths);
  }
  await c.deleteOne(filter);
  return {deleted:true};
 }catch(error){
  const failure=removalFailure(error,providerOf(row));
  await c.updateOne(filter,{$set:{deletePending:true,deleteError:failure.code,lastCleanupAttempt:new Date()}});
  console.warn('Transfer cleanup pending',providerOf(row),failure.code);
  return {deleted:false,...failure};
 }
}
