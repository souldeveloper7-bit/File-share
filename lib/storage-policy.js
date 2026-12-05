import {boxConfigured} from './box-auth.js';
// Storage router. External providers remain disabled until credentials and explicit enable flags are configured.
export const CAPS=Object.freeze({blob:1000000000,supabase:1000000000,r2:9000000000,b2:10000000000,box:9000000000});
export const ACTIVE_POOLS=Object.freeze(['supabase','blob','box']);
export const LABELS=Object.freeze({blob:'Vercel Blob',supabase:'Supabase',r2:'Cloudflare R2',drive:'Google Drive',b2:'Backblaze B2',box:'Box'});
export function providerOf(t){return t.version===4?'drive':t.provider||'blob'}
export function configured(env=process.env,settings={}){
 const supabase=env.FLASHDROP_SUPABASE_ENABLED==='true'&&Boolean(env.SUPABASE_URL&&env.SUPABASE_GATEWAY_TOKEN&&env.SUPABASE_BUCKET==='flashdrop-private');
 return {blob:Boolean(env.BLOB_READ_WRITE_TOKEN),supabase,r2:false,b2:false,box:(settings?.boxUploadsEnabled??(env.FLASHDROP_BOX_ENABLED==='true'))===true&&boxConfigured(env)};
}
export function selectProvider(size,usage,enabled){
 if(!Number.isSafeInteger(size)||size<1)throw Error('Invalid transfer size');
 for(const p of ACTIVE_POOLS){
  if(enabled[p]&&(usage[p]||0)+size<=CAPS[p])return p;
 }
 return null;
}
export function usagePipeline(){
 return [{$group:{_id:{$cond:[{$eq:['$version',4]},'drive',{$ifNull:['$provider','blob']}]},bytes:{$sum:{$ifNull:['$size',3000000]}},files:{$sum:1}}}];
}
