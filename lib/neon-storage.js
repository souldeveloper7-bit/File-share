import {S3Client,PutObjectCommand,GetObjectCommand,DeleteObjectCommand} from '@aws-sdk/client-s3';
export const NEON_POOLS=Object.freeze(['neon1','neon2']);
export function neonConfig(provider,env=process.env){
 if(!NEON_POOLS.includes(provider))return null;
 const prefix=provider.toUpperCase()+'_';
 const endpoint=env[prefix+'ENDPOINT'],region=env[prefix+'REGION'],accessKeyId=env[prefix+'ACCESS_KEY_ID'],secretAccessKey=env[prefix+'SECRET_ACCESS_KEY'],bucket=env[prefix+'BUCKET'];
 if(!endpoint||!region||!accessKeyId||!secretAccessKey||bucket!=='flashdrop-private')return null;
 try{const u=new URL(endpoint);if(u.protocol!=='https:'||u.username||u.password||u.port||u.pathname!=='/'||u.search||u.hash||!/^br-[a-z0-9-]+\.storage\.c-\d+\.[a-z0-9-]+\.aws\.neon\.tech$/.test(u.hostname)||!u.hostname.endsWith('.'+region+'.aws.neon.tech'))return null;return {endpoint:u.origin,region,accessKeyId,secretAccessKey,bucket}}catch{return null}
}
export function createNeon(env=process.env,makeClient=opts=>new S3Client(opts)){
 const clients=new Map();
 function context(provider){const c=neonConfig(provider,env);if(!c)throw Error('Neon storage not configured');if(!clients.has(provider))clients.set(provider,makeClient({endpoint:c.endpoint,region:c.region,credentials:{accessKeyId:c.accessKeyId,secretAccessKey:c.secretAccessKey},forcePathStyle:true,maxAttempts:2,requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED'}));return {client:clients.get(provider),bucket:c.bucket}}
 const send=(client,command)=>client.send(command,{abortSignal:AbortSignal.timeout(25000)});
 async function write(provider,path,data){const {client,bucket}=context(provider);await send(client,new PutObjectCommand({Bucket:bucket,Key:path,Body:data,ContentType:'application/octet-stream'}))}
 async function read(provider,path){const {client,bucket}=context(provider);try{const r=await send(client,new GetObjectCommand({Bucket:bucket,Key:path}));return Buffer.from(await r.Body.transformToByteArray())}catch(e){if(e.name==='NoSuchKey'||e.$metadata?.httpStatusCode===404)return null;throw e}}
 async function remove(provider,paths){const {client,bucket}=context(provider);for(let i=0;i<paths.length;i+=6){const results=await Promise.allSettled(paths.slice(i,i+6).map(Key=>send(client,new DeleteObjectCommand({Bucket:bucket,Key}))));if(results.some(x=>x.status==='rejected'))throw Error('Neon deletion incomplete')}}
 return {write,read,remove}
}
