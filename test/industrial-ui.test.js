import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
for(const [html,js] of [['index.html','app.js'],['admin.html','admin.js']]){
 test(html+' retains unique DOM controls and valid client syntax',()=>{
  const h=read(html),s=read(js),ids=[...h.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(ids).size,ids.length);
  for(const m of s.matchAll(/\bel\('([\w-]+)'\)/g))assert.ok(ids.includes(m[1]),'Missing control: '+m[1]);
  execFileSync(process.execPath,['--check',new URL('../'+js,import.meta.url).pathname]);
 });
}
test('industrial public page keeps real six-digit transfer and private receipt',()=>{const h=read('index.html');assert.match(h,/YOUR 6-DIGIT CODE/);assert.match(h,/id="success" class="result" hidden/);assert.match(h,/id="gaugevalue">0\.00/);assert.match(h,/server-managed encryption, not true end-to-end encryption/);assert.match(h,/id="directmode" checked/);assert.match(h,/id="neverexpiry"[^>]+hidden/);assert.match(h,/id="gaugeprogress" max="100" value="0"/)});
test('admin control panel remains hidden before authentication',()=>{const h=read('admin.html');assert.match(h,/id="dashboard" hidden/);assert.match(h,/id="loginform"/);assert.match(h,/id="password" required/);assert.match(h,/id="loginotp"/);assert.match(h,/id="telegramtoken" type="password"/);assert.match(h,/id="factorrecovery" rows="8" readonly/)});
