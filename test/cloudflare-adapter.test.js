import test from 'node:test';
import assert from 'node:assert/strict';
import {adapt} from '../cloudflare/adapter.js';
test('Worker adapter preserves raw encrypted chunks and trusted IP',async()=>{
 const bytes=Uint8Array.of(0,255,17,88);
 const request=new Request('https://example.com/api/v3',{method:'POST',headers:{'Content-Type':'application/octet-stream','cf-connecting-ip':'203.0.113.1','x-real-ip':'spoof','x-fd-index':'0'},body:bytes});
 const out=await adapt(request,async(req,res)=>{assert.ok(Buffer.isBuffer(req.body));assert.deepEqual([...req.body],[...bytes]);assert.equal(req.headers['x-real-ip'],'203.0.113.1');assert.equal(req.headers['x-fd-index'],'0');return res.status(200).send(req.body)});
 assert.equal(out.status,200);assert.deepEqual(new Uint8Array(await out.arrayBuffer()),bytes);
});
test('Worker adapter preserves JSON and Set-Cookie',async()=>{
 const r=await adapt(new Request('https://example.com/api/admin',{method:'POST',headers:{'content-type':'application/json'},body:'{"action":"login"}'}),async(req,res)=>{assert.equal(req.body.action,'login');res.setHeader('Set-Cookie','fixture=1; Secure; HttpOnly');return res.json({ok:true})});
 assert.deepEqual(await r.json(),{ok:true});assert.match(r.headers.get('set-cookie'),/HttpOnly/);
});
test('Worker adapter rejects invalid JSON and oversized requests without calling handler',async()=>{
 const handler=()=>{assert.fail('Rejected request reached handler')};
 assert.equal((await adapt(new Request('https://example.com/api/v3',{method:'POST',headers:{'content-type':'application/json'},body:'invalid'}),handler)).status,400);
 assert.equal((await adapt(new Request('https://example.com/api/v3',{method:'POST',headers:{'content-type':'application/octet-stream'},body:new Uint8Array(4400001)}),handler)).status,413);
});
test('Worker adapter preserves callback query, redirects and unauthorized empty response',async()=>{
 const r=await adapt(new Request('https://example.com/api/box-callback?state=fixture'),async(req,res)=>{assert.equal(req.query.state,'fixture');return res.redirect(303,'/admin.html?box=connected')});assert.equal(r.status,303);assert.equal(r.headers.get('location'),'/admin.html?box=connected');
 const n=await adapt(new Request('https://example.com/api/cleanup'),async(req,res)=>res.status(401).end());assert.equal(n.status,401);assert.equal(await n.text(),'');
});
