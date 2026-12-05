import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {boxConfigured,boxRedirect,sealTokens,openTokens,createBoxAuth} from '../lib/box-auth.js';
import {objectName,createBox} from '../lib/box-storage.js';
const env={BOX_CLIENT_ID:'test',BOX_CLIENT_SECRET:'test',BOX_FOLDER_ID:'123',BOX_USER_ID:'456',FLASHDROP_KEY_WRAP_V1:'a'.repeat(64)};
const path='v3/12345678-1234-1234-1234-123456789abc/0',data=Buffer.from('test chunk');
test('Box token records encrypted and bound to account',()=>{
 assert.ok(boxConfigured(env));assert.equal(boxConfigured({...env,BOX_USER_ID:''}),false);
 const original={access:'access-secret',refresh:'refresh-secret',expiresAt:123};
 const sealed=sealTokens(original,env);
 assert.ok(!JSON.stringify(sealed).includes('refresh-secret'));
 assert.deepEqual(openTokens(sealed,env),original);
 assert.throws(()=>openTokens(sealed,{...env,BOX_USER_ID:'789'}));
 assert.throws(()=>openTokens({...sealed,tag:'0'.repeat(32)},env));
 assert.throws(()=>boxRedirect({...env,BOX_REDIRECT_URI:'http://example.com/api/box-callback'}));
});
test('OAuth state cannot be replayed or used by a different browser',async()=>{
 let stateRow;
 const database=async()=>({collection:()=>({updateOne:async(q,u)=>{stateRow=u.$set;return {matchedCount:1}},findOneAndDelete:async(q)=>{if(stateRow?.stateHash===q.stateHash&&stateRow?.browserHash===q.browserHash){stateRow=null;return {}}return null},findOneAndUpdate:async()=>{throw Error('stop before token exchange')}})});
 const a=createBoxAuth(env,{database,request:async()=>{throw Error('unexpected network')}});
 const {url,browser}=await a.begin();const state=new URL(url).searchParams.get('state');
 await assert.rejects(a.complete({code:'test',state,browser:'b'.repeat(43)}),{name:'BOX_STATE'});
 await assert.rejects(a.complete({code:'test',state,browser}),/stop before token exchange/);
 await assert.rejects(a.complete({code:'test',state,browser}),{name:'BOX_STATE'});
});
test('Private Box object upload, identical retry, verified read and permanent deletion',async()=>{
 let row,active,trash,uploadCount=0;
 const coll={findOne:async()=>row,updateOne:async(q,u)=>{row={...(row||{}),...(row?{}:u.$setOnInsert),...u.$set};return {matchedCount:1}},deleteOne:async()=>{row=null}};
 const hash=createHash('sha1').update(data).digest('hex');
 const meta={id:'789',name:objectName(path),parent:{id:'123'},size:data.length,sha1:hash,item_status:'active'};
 const response=(j,status=200)=>new Response(j==null?null:JSON.stringify(j),{status});
 const auth={access:async()=>'mock-bearer',db:async()=>({collection:()=>coll})};
 const request=async(url,opts)=>{
  const u=new URL(url);
  if(u.hostname==='dl.boxcloud.com'){assert.equal(opts.headers,undefined);return new Response(data)}
  assert.equal(opts.headers.authorization,'Bearer mock-bearer');
  if(u.hostname==='upload.box.com'){
   uploadCount++;
   assert.equal(JSON.parse(opts.body.get('attributes')).parent.id,'123');
   if(active)return response({},409);
   active=meta;return response({entries:[{id:'789'}]},201);
  }
  if(u.pathname.endsWith('/items'))return response({entries:active?[{id:'789',type:'file',name:meta.name}]:[]});
  if(u.pathname.endsWith('/content'))return new Response(null,{status:302,headers:{location:'https://dl.boxcloud.com/signed'}});
  if(u.pathname.endsWith('/trash')){if(opts.method==='DELETE'){trash=null;return response(null,204)}return trash?response(trash):response({},404)}
  if(u.pathname.endsWith('/789')){if(opts.method==='DELETE'){trash=active;active=null;return response(null,204)}return active?response(active):response({},404)}
  if(u.pathname.endsWith('/me'))return response({id:'456',space_amount:10000000000,space_used:0});
  throw Error('Unexpected URL');
 };
 const box=createBox(env,{auth,request});
 await box.write(path,data);await box.write(path,data);
 assert.equal(uploadCount,2);assert.deepEqual(await box.read(path),data);
 await assert.rejects(box.write(path,Buffer.from('different')),{name:'BOX_CONTENT_CONFLICT'});
 await assert.rejects(box.write('../bad',data),{name:'BOX_PATH'});
 assert.equal((await box.quota()).remaining,10000000000);
 await box.remove([path]);assert.equal(active,null);assert.equal(trash,null);assert.equal(row,null);
 assert.equal(await box.read(path),null);
});
