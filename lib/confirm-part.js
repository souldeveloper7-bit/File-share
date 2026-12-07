// Commit a stored chunk and release only its own writer in one atomic update.
// Caller must have acquired the write lease and successfully persisted bytes.
export async function confirmStoredPart(collection,{active,prefix,index,writer,now=new Date(),uploadExpiresAt}){
 const filter={...active,prefix,writers:{$elemMatch:{id:writer,index,until:{$gt:now}}}};
 const mutation={$addToSet:{received:index},$set:{uploadExpiresAt},$pull:{writers:{id:writer}}};
 const result=await collection.updateOne(filter,mutation);
 return result.matchedCount===1;
}
