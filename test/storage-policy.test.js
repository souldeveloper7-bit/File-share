import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
import {CAPS,ACTIVE_POOLS,configured,selectProvider,providerOf,usagePipeline} from '../lib/storage-policy.js';
import {createStorage} from '../lib/storage-router.js';
import {encryptFile,decryptFile} from '../lib/encrypted-file.js';
import {makeCode,parseCode} from '../lib/share-code.js';
test('Blob capacity increased conservatively; disconnected providers not selected',()=>{
 const enabled=configured({BLOB_READ_WRITE_TOKEN:'mock'});
 assert.deepEqual(enabled,{blob:true,supabase:false,r2:false,b2:false,box:false,neon1:false,neon2:false});
 assert.equal(CAPS.blob,1000000000);
 assert.equal(selectProvider(100000000,{blob:900000000},enabled),'blob');
 assert.equal(selectProvider(100000001,{blob:900000000},enabled),null);
});
test('Active pools spill over without exceeding reserved capacity',()=>{
 const enabled={blob:true,supabase:true,box:true,r2:true,b2:true};
 assert.equal(selectProvider(100000000,{supabase:950000000},enabled),'blob');
 assert.equal(selectProvider(100000000,{supabase:950000000,blob:950000000},enabled),'box');
 assert.equal(selectProvider(100000000,{supabase:950000000,blob:950000000,box:8950000000},enabled),null);
 assert.throws(()=>selectProvider(0,{},enabled));
});
test('External providers need explicit activation and complete credentials',()=>{
 const env={SUPABASE_URL:'https://example.supabase.co',SUPABASE_GATEWAY_TOKEN:'mock',SUPABASE_BUCKET:'flashdrop-private',R2_ACCOUNT_ID:'mock',R2_ACCESS_KEY_ID:'mock',R2_SECRET_ACCESS_KEY:'mock',R2_BUCKET:'mock'};
 assert.equal(configured(env).supabase,false);assert.equal(configured(env).r2,false);
 assert.equal(configured({...env,FLASHDROP_SUPABASE_ENABLED:'true'}).supabase,true);
 assert.equal(configured({...env,FLASHDROP_R2_ENABLED:'true',R2_BUCKET:''}).r2,false);
});
test('Provider identities and reserved accounting preserve old transfers',()=>{
 assert.equal(providerOf({version:3}),'blob');assert.equal(providerOf({version:4}),'drive');
 assert.equal(providerOf({version:3,provider:'supabase'}),'supabase');
 assert.equal(usagePipeline().length,1);assert.ok(usagePipeline()[0].$group);
});
test('Supabase private chunk transport mock: write, read, delete and safe path',async()=>{
 const original=globalThis.fetch, calls=[];
 const path='v3/12345678-1234-1234-1234-123456789abc/0';
 try{
 globalThis.fetch=async(url,opts)=>{
  calls.push({url,method:opts.method});
  assert.equal(opts.headers['x-flashdrop-token'],'mock-key');
  if(opts.method==='GET')return new Response(Uint8Array.of(1,2,3));
  if(opts.method==='DELETE')assert.deepEqual(JSON.parse(opts.body),{prefixes:[path]});
  return new Response(null,{status:200});
 };
 const storage=createStorage({SUPABASE_URL:'https://example.supabase.co',SUPABASE_GATEWAY_TOKEN:'mock-key',SUPABASE_BUCKET:'flashdrop-private'});
 await storage.write('supabase',path,Buffer.from([1,2,3]));
 assert.deepEqual(await storage.read('supabase',path),Buffer.from([1,2,3]));
 await storage.remove('supabase',[path]);
 assert.ok(calls[1].url.includes('/functions/v1/flashdrop-storage?path='));
 assert.equal(calls[2].url,'https://example.supabase.co/functions/v1/flashdrop-storage');
 await assert.rejects(storage.write('supabase','../bad',Buffer.from([1])));
 await assert.rejects(createStorage({SUPABASE_URL:'https://other.example',SUPABASE_BUCKET:'flashdrop-private'}).read('supabase',path));
 }finally{globalThis.fetch=original}
});
test('Single-code authenticated encryption round trip and incorrect key rejection',async()=>{
 const data=new Uint8Array(1048583);data[1048582]=99;
 const sealed=await encryptFile(new File([data],'test.bin'));
 const {secret}=parseCode(makeCode('012345',sealed.secret));
 const opened=await decryptFile(sealed.file,secret);
 assert.equal(opened.name,'test.bin');assert.deepEqual(new Uint8Array(await opened.file.arrayBuffer()),data);
 await assert.rejects(decryptFile(sealed.file,'A'.repeat(43)));
});

test('Retired B2 and R2 cannot receive new uploads, legacy identity retained',()=>{
 const env={FLASHDROP_B2_ENABLED:'true',B2_KEY_ID:'mock',B2_APPLICATION_KEY:'mock',B2_BUCKET:'private',B2_REGION:'us-east-005',B2_ENDPOINT:'https://s3.us-east-005.backblazeb2.com',FLASHDROP_R2_ENABLED:'true',R2_ACCOUNT_ID:'mock',R2_ACCESS_KEY_ID:'mock',R2_SECRET_ACCESS_KEY:'mock',R2_BUCKET:'mock'};
 assert.equal(configured(env).b2,false);assert.equal(configured(env).r2,false);assert.deepEqual(ACTIVE_POOLS,['supabase','blob','box','neon1','neon2']);assert.equal(selectProvider(100,{},{b2:true,r2:true}),null);assert.equal(providerOf({version:3,provider:'b2'}),'b2');
});

test('Box is opt-in and preserves existing provider ordering',()=>{const env={BOX_CLIENT_ID:'mock',BOX_CLIENT_SECRET:'mock',BOX_FOLDER_ID:'123',BOX_USER_ID:'456',FLASHDROP_KEY_WRAP_V1:'a'.repeat(64)};assert.equal(configured(env).box,false);assert.equal(configured({...env,FLASHDROP_BOX_ENABLED:'true'}).box,true);assert.equal(selectProvider(100,{},{blob:true,box:true}),'blob');assert.equal(selectProvider(100,{blob:CAPS.blob},{blob:true,box:true}),'box');assert.equal(selectProvider(101,{box:CAPS.box-100},{box:true}),null)});

test('Box admin setting can enable or disable only with complete credentials',()=>{const env={BOX_CLIENT_ID:'mock',BOX_CLIENT_SECRET:'mock',BOX_FOLDER_ID:'123',BOX_USER_ID:'456',FLASHDROP_KEY_WRAP_V1:'a'.repeat(64)};assert.equal(configured(env,{boxUploadsEnabled:true}).box,true);assert.equal(configured({...env,BOX_FOLDER_ID:''},{boxUploadsEnabled:true}).box,false);assert.equal(configured({...env,FLASHDROP_BOX_ENABLED:'true'},{boxUploadsEnabled:false}).box,false)});
