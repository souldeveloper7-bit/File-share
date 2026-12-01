import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MAX_DRIVE_BYTES,DRIVE_PART_BYTES,partBounds,safeSessionUrl,driveConfigured,createDrive} from '../lib/drive.js';
test('500 MB limit and chunk alignment',()=>{
 assert.equal(MAX_DRIVE_BYTES,500000000);assert.equal(DRIVE_PART_BYTES%(256*1024),0);
 assert.deepEqual(partBounds(MAX_DRIVE_BYTES,0),{start:0,end:DRIVE_PART_BYTES-1});
 const last=Math.floor((MAX_DRIVE_BYTES-1)/DRIVE_PART_BYTES)*DRIVE_PART_BYTES;
 assert.equal(partBounds(MAX_DRIVE_BYTES,last).end,MAX_DRIVE_BYTES-1);
 for(const args of [[MAX_DRIVE_BYTES+1,0],[0,0],[1,1],[10000000,1]])assert.throws(()=>partBounds(...args));
});
test('only Google resumable session URLs are accepted',()=>{
 const url='https://www.googleapis.com/upload/drive/v3/files?upload_id=test';
 assert.equal(safeSessionUrl(url),url);
 for(const u of ['https://example.com/upload/drive/v3/files?upload_id=x','http://www.googleapis.com/upload/drive/v3/files?upload_id=x','https://www.googleapis.com/drive/v3/files?upload_id=x','https://www.googleapis.com/upload/drive/v3/files'])assert.throws(()=>safeSessionUrl(u));
});
test('unconfigured OAuth fails closed',async()=>{
 assert.equal(driveConfigured({}),false);await assert.rejects(createDrive({env:{},fetcher:()=>{throw Error('unexpected network')}}).quota(),/not configured/);
});
test('quota, resumable completion, ranged read and deletion using mocked Drive',async()=>{
 const env={GOOGLE_CLIENT_ID:'mock',GOOGLE_CLIENT_SECRET:'mock',GOOGLE_REFRESH_TOKEN:'mock'};
 const session='https://www.googleapis.com/upload/drive/v3/files?upload_id=test';
 let calls=0;
 const drive=createDrive({env,fetcher:async(url,opts)=>{
  calls++;
  if(url==='https://oauth2.googleapis.com/token')return Response.json({access_token:'mock-token',expires_in:3600});
  assert.equal(opts.headers.authorization,'Bearer mock-token');
  if(url.includes('/about?'))return Response.json({storageQuota:{limit:'15000000000',usage:'1000000000',usageInDrive:'500000000'}});
  if(opts.method==='POST')return new Response(null,{status:200,headers:{location:session}});
  if(opts.method==='PUT'){assert.equal(opts.headers['content-range'],'bytes 0-2/3');return Response.json({id:'file-test',size:'3'});}
  if(opts.method==='DELETE')return new Response(null,{status:204});
  assert.equal(opts.headers.range,'bytes=0-2');return new Response(new Uint8Array([1,2,3]),{status:206});
 }});
 assert.equal((await drive.quota()).remaining,14000000000);
 assert.equal(await drive.begin({name:'test.bin',size:3}),session);
 assert.deepEqual(await drive.writePart(session,3,0,new Uint8Array([1,2,3])),{complete:true,id:'file-test',size:3,md5:null});
 assert.deepEqual(await drive.readRange('file-test',0,2),Buffer.from([1,2,3]));
 await drive.remove('file-test');assert.equal(calls,6);
});
