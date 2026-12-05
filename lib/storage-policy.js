import {boxConfigured} from './box-auth.js';
// Storage router. External providers remain disabled until credentials and explicit enable flags are configured.
export const CAPS=Object.freeze({blob:1000000000,supabase:1000000000,r2:9000000000,b2:10000000000,box:9000000000});
export const LABELS=Object.freeze({blob:'Vercel Blob',supabase:'Supabase',r2:'Cloudflare R2',drive:'Google Drive',b2:'Backblaze B2',box:'Box'});
export function providerOf(t){return t.version===4?'drive':t.provider||'blob'}
export function configured(env=process.env){
 const supabase=env.FLASHDROP_SUPABASE_ENABLED==='true'&&Boolean(env.SUPABASE_URL&&env.SUPABASE_GATEWAY_TOKEN&&env.SUPABASE_BUCKET==='flashdrop-private');
 const r2=env.FLASHDROP_R2_ENABLED==='true'&&Boolean(env.R2_ACCOUNT_ID&&env.R2_ACCESS_KEY_ID&&env.R2_SECRET_ACCESS_KEY&&env.R2_BUCKET);
 const b2=env.FLASHDROP_B2_ENABLED==='true'&&Boolean(env.B2_KEY_ID&&env.B2_APPLICATION_KEY&&env.B2_BUCKET&&env.B2_REGION&&env.B2_ENDPOINT==='https://s3.'+env.B2_REGION+'.backblazeb2.com');
 return {blob:Boolean(env.BLOB_READ_WRITE_TOKEN),supabase,r2,b2,box:env.FLASHDROP_BOX_ENABLED==='true'&&boxConfigured(env)};
}
export function selectProvider(size,usage,enabled){
 if(!Number.isSafeInteger(size)||size<1)throw Error('Invalid transfer size');
 for(const p of ['b2','supabase','r2','blob','box']){
  if(enabled[p]&&(usage[p]||0)+size<=CAPS[p])return p;
 }
 return null;
}
export function usagePipeline(){
 return [{$group:{_id:{$cond:[{$eq:['$version',4]},'drive',{$ifNull:['$provider','blob']}]},bytes:{$sum:{$ifNull:['$size',3000000]}},files:{$sum:1}}}];
}
