import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
const root=resolve('public'),mime={'.html':'text/html','.js':'text/javascript','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
const server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost'),path=resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));if(!path.startsWith(root+'/')||req.method!=='GET')throw Error();const data=await readFile(path);res.setHeader('Content-Type',mime[extname(path)]||'application/octet-stream');res.end(data)}catch{res.statusCode=404;res.end('not found')}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
let serverClosed=false;
try{
 const a=await browser.newContext({acceptDownloads:true}),b=await browser.newContext({acceptDownloads:true}),sender=await a.newPage(),receiver=await b.newPage();
 for(const p of [sender,receiver])p.on('pageerror',e=>console.log('Browser error: '+e.message));
 await Promise.all([sender.goto(url+'/nearby.html'),receiver.goto(url+'/nearby.html')]);
 for(const p of [sender,receiver]){await p.waitForFunction(()=>document.querySelector('#offline').textContent.includes('Offline ready'));await p.waitForFunction(()=>!!navigator.serviceWorker.controller)}
 server.closeAllConnections();await new Promise(r=>server.close(r));serverClosed=true;
 await Promise.all([sender.reload(),receiver.reload()]);
 for(const p of [sender,receiver])await p.waitForFunction(()=>document.querySelector('#offline').textContent.includes('Offline ready'));
 console.log('PASS: both pages reload with web server stopped');
 await sender.click('#sendmode');await sender.waitForFunction(()=>document.querySelector('#local').value.startsWith('FDN1'));
 async function scan(from,to){const qr=await from.locator('#qr').evaluate(c=>c.toDataURL('image/png').split(',')[1]);const code=await from.inputValue('#local');await to.locator('#scan').setInputFiles({name:'pair.png',mimeType:'image/png',buffer:Buffer.from(qr,'base64')});await to.waitForFunction(expected=>document.querySelector('#remote').value===expected,code)}
 await scan(sender,receiver);await receiver.click('#recvmode');await receiver.waitForFunction(()=>document.querySelector('#local').value.startsWith('FDN1'));await scan(receiver,sender);await sender.click('#apply');
 await Promise.all([sender.locator('#confirm').waitFor({state:'visible'}),receiver.locator('#confirm').waitFor({state:'visible'})]);
 const [s,r]=await Promise.all([sender.locator('#verifycode').textContent(),receiver.locator('#verifycode').textContent()]);assert.match(s,/^\d{6}$/);assert.equal(s,r);
 await Promise.all([sender.click('#confirm'),receiver.click('#confirm')]);await Promise.all([sender.locator('#transfer').waitFor({state:'visible'}),receiver.locator('#transfer').waitFor({state:'visible'})]);
 console.log('PASS: two isolated browser contexts pair by actual QR images and matching verification code');
 const samples=[{name:'synthetic.bin',buffer:randomBytes(1048601)},{name:'empty.txt',buffer:Buffer.alloc(0)}];
 await sender.locator('#files').setInputFiles(samples.map(f=>({...f,mimeType:'application/octet-stream'})));await sender.click('#sendfiles');
 for(const sample of samples){await receiver.locator('#accept').waitFor({state:'visible'});await receiver.click('#accept');await receiver.locator('#save').waitFor({state:'visible'});const event=receiver.waitForEvent('download');await receiver.click('#save');const download=await event;assert.equal(download.suggestedFilename(),sample.name);assert.deepEqual(await readFile(await download.path()),sample.buffer)}
 await sender.waitForFunction(()=>document.querySelector('#status').textContent.includes('All files received'));console.log('PASS: original file bytes and empty file transferred offline');
 await sender.locator('#files').setInputFiles({name:'decline.txt',mimeType:'text/plain',buffer:Buffer.from('synthetic')});await sender.click('#sendfiles');await receiver.locator('#reject').waitFor({state:'visible'});await receiver.click('#reject');await sender.waitForFunction(()=>document.querySelector('#status').textContent.includes('declined'));console.log('PASS: receiver refusal');
 await sender.click('#reset');await receiver.waitForFunction(()=>document.querySelector('#transfer').hidden);console.log('PASS: disconnect');
}finally{await browser.close();if(!serverClosed){server.closeAllConnections();await new Promise(r=>server.close(r))}}
