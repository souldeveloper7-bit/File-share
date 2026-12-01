import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
import {newTransferKey,importTransferKey,sealManifest,openManifest,V5_CHUNK,V5_LIMIT} from '../lib/e2ee.js';
test('client-side encrypted manifest and chunks round trip',async()=>{
 const sender=await newTransferKey();
 const manifest=await sealManifest(sender.key,{name:'example.txt',size:5});
 assert.equal(sender.secret.length,43);assert.equal(sender.key.extractable,false);
 const receiver=await importTransferKey(sender.secret);
 const source=await openManifest(sender.key,manifest),dest=await openManifest(receiver,manifest);
 const data=new TextEncoder().encode('hello'),cipher=await source.encryptPart(0,data);
 assert.equal(cipher.length,33);
 assert.equal(dest.metadata.name,'example.txt');
 assert.deepEqual(await dest.decryptPart(0,cipher),data);
});
test('wrong key and altered encrypted metadata fail closed',async()=>{
 const a=await newTransferKey(),b=await newTransferKey();
 const manifest=await sealManifest(a.key,{name:'private.bin',size:1});
 await assert.rejects(openManifest(b.key,manifest));manifest[manifest.length-1]^=1;
 await assert.rejects(openManifest(a.key,manifest));
});
test('altered, truncated, reordered and cross-manifest chunks rejected',async()=>{
 const a=await newTransferKey(),m=await sealManifest(a.key,{name:'test.bin',size:V5_CHUNK*2});
 const x=await openManifest(a.key,m),data=new Uint8Array(V5_CHUNK).fill(7),c=await x.encryptPart(0,data);
 await assert.rejects(x.decryptPart(1,c));await assert.rejects(x.decryptPart(0,c.slice(0,-1)));
 const changed=c.slice();changed[50]^=1;await assert.rejects(x.decryptPart(0,changed));
 const y=await openManifest(a.key,await sealManifest(a.key,{name:'other.bin',size:V5_CHUNK*2}));
 await assert.rejects(y.decryptPart(0,c));
});
test('500 MB plaintext boundary, final chunk and invalid filenames',async()=>{
 const {key}=await newTransferKey();
 const x=await openManifest(key,await sealManifest(key,{name:'test.zip',size:V5_LIMIT}));
 assert.equal(x.metadata.parts,Math.ceil(V5_LIMIT/V5_CHUNK));
 assert.equal(x.partLength(x.metadata.parts-1),V5_LIMIT%V5_CHUNK);
 await assert.rejects(sealManifest(key,{name:'test.zip',size:V5_LIMIT+1}));
 await assert.rejects(sealManifest(key,{name:'../bad',size:1}));
 assert.throws(()=>x.partLength(x.metadata.parts));await assert.rejects(importTransferKey('invalid'));
});
