// Temporary encrypted transport chunks; never store the raw file key or plaintext file.
const NAME='flashdrop.pending.v1';
export function openPendingStore(){
 if(!globalThis.indexedDB)return Promise.reject(Error('Device storage unavailable'));
 return new Promise((resolve,reject)=>{const r=indexedDB.open(NAME,1);r.onupgradeneeded=()=>{const db=r.result;if(!db.objectStoreNames.contains('jobs'))db.createObjectStore('jobs',{keyPath:'id'});if(!db.objectStoreNames.contains('parts'))db.createObjectStore('parts',{keyPath:['id','index']})};r.onsuccess=()=>{r.result.onversionchange=()=>r.result.close();resolve(r.result)};r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error('Device storage is busy'))});
}
function tx(db,names,mode,work){return new Promise((resolve,reject)=>{const t=db.transaction(names,mode);let result;t.oncomplete=()=>resolve(result);t.onerror=()=>reject(t.error||Error('Device storage error'));t.onabort=()=>reject(t.error||Error('Device storage transaction aborted'));try{work(t,v=>{result=v})}catch(e){try{t.abort()}catch{}reject(e)}})}
export const putJob=(db,job)=>tx(db,['jobs'],'readwrite',t=>t.objectStore('jobs').put(job));
export const putPart=(db,id,index,data)=>tx(db,['parts'],'readwrite',t=>t.objectStore('parts').put({id,index,data}));
export const listJobs=db=>tx(db,['jobs'],'readonly',(t,done)=>{const r=t.objectStore('jobs').getAll();r.onsuccess=()=>done(r.result)});
export const getPart=(db,id,index)=>tx(db,['parts'],'readonly',(t,done)=>{const r=t.objectStore('parts').get([id,index]);r.onsuccess=()=>done(r.result?.data)});
export const clearJob=(db,id)=>tx(db,['jobs','parts'],'readwrite',t=>{t.objectStore('jobs').delete(id);const cursor=t.objectStore('parts').openCursor(IDBKeyRange.bound([id,0],[id,Number.MAX_SAFE_INTEGER]));cursor.onsuccess=()=>{const c=cursor.result;if(c){c.delete();c.continue()}}});
export async function enoughDeviceSpace(size){try{const e=await navigator.storage?.estimate?.();return !e||e.quota==null||e.usage==null||e.quota-e.usage>size+10000000}catch{return false}}
