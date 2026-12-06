import {deviceLimit,turboController,requestBudget} from '/lib/turbo.js';
import {parseCode,linkCode} from '/lib/share-code.js';
import {createEncryptedSource,decryptTransport,prefetchParts,uploadWindow} from '/lib/stream-transfer.js';
import {openPendingStore,putJob,putPart,listJobs,getPart,clearJob,enoughDeviceSpace} from '/lib/pending-store.js';
import {bundleFiles} from '/lib/bundle.js';
import {transferMatrix,drawShareCard,shareMessage} from '/lib/qr-share.js';
const el=id=>document.getElementById(id);let adminMode=false,neverExpiry=false;let binaryParts=false;let MAX=100000000,uploadPath='/api/v3';
async function refreshLimit(){try{const res=await fetch('/api/v3',{cache:'no-store',credentials:'same-origin'});if(!res.ok)throw Error();const j=await res.json();if(!Number.isSafeInteger(j.maxBytes)||j.maxBytes<1000000||j.maxBytes>500000000)throw Error();MAX=j.maxBytes;adminMode=j.admin===true;binaryParts=j.binaryParts===true;}catch{MAX=0;adminMode=false;binaryParts=false}el('neverexpiry').hidden=!adminMode;if(!adminMode)neverExpiry=false;syncDays();el('uploadlimit').textContent='Up to '+MAX/1000000+' MB total';el('limitmetric').textContent=MAX/1000000+' MB';el('rolelabel').textContent=adminMode?'Admin upload mode':'Public upload mode';return MAX;}
let selected=null,current=null,busy=false,qrFile=null,uploadJob=null,cancelRequested=false,activeDownload=false;const key='flashdrop.history.v2';
const link=(code,secret)=>location.origin+(secret?'/?code='+encodeURIComponent(code)+'#key='+encodeURIComponent(secret):'/#code='+encodeURIComponent(code));
const size=n=>n<1000?n+' B':n<1000000?(n/1000).toFixed(1)+' KB':(n/1000000).toFixed(2)+' MB';
function status(id,msg,type=''){const node=el(id);node.textContent=msg;node.className='status '+type}
function read(){try{const h=JSON.parse(localStorage.getItem(key)||'[]');return Array.isArray(h)?h.filter(x=>x&&/^\d{6}$/.test(x.code)&&Number.isFinite(Date.parse(x.expiresAt))).slice(0,12):[]}catch{return []}}
function save(h){try{localStorage.setItem(key,JSON.stringify(h))}catch{}renderHistory()}
async function copy(value){if(navigator.clipboard){try{await navigator.clipboard.writeText(value);return true}catch{}}window.prompt('Copy this value:',value);return false}
function renderHistory(){const box=el('history');box.replaceChildren();const h=read();if(!h.length){box.textContent='No recent transfers.';return}for(const x of h){const item=document.createElement('div');item.className='history-item';const title=document.createElement('strong');title.textContent=x.name||'File';const info=document.createElement('div');info.className='muted';const expired=Date.parse(x.expiresAt)<=Date.now();info.textContent=x.code+' · '+(expired?'Expired':'Until '+new Date(x.expiresAt).toLocaleString());const actions=document.createElement('div');actions.className='actions';const btn=document.createElement('button');btn.type='button';btn.textContent=x.encrypted?'Code not saved':'Copy link';btn.disabled=expired||x.encrypted;btn.onclick=()=>copy(link(x.code));actions.append(btn);item.append(title,info,actions);box.append(item)}}
function theme(value){document.documentElement.dataset.theme=value;el('theme').textContent=value==='dark'?'Light mode':'Dark mode';try{localStorage.setItem('flashdrop.theme',value)}catch{}}
let initial='dark';try{if(localStorage.getItem('flashdrop.theme')==='light')initial='light'}catch{}theme(initial);el('theme').onclick=()=>theme(document.documentElement.dataset.theme==='dark'?'light':'dark');
let packing=false;
async function chooseFiles(files){if(busy||packing||uploadJob)return;const list=Array.from(files);packing=true;el('upload').disabled=true;el('drop').disabled=true;try{await refreshLimit();if(list.length<=1){select(list[0]);return}status('result','Preparing ZIP on your device…');select(await bundleFiles(list,MAX))}catch(e){select(null);status('result',e.message,'error')}finally{packing=false;syncUploadControls()}}
el('usetext').onclick=()=>{if(busy||packing||uploadJob)return;const value=el('quicktext').value;if(!value.trim()){status('result','Enter text first.','error');return}select(new File([value],'FlashDrop-note.txt',{type:'text/plain'}));el('quicktext').value='';};
function select(f){if(busy||uploadJob)return;if(!f){selected=null;el('file').value='';el('selected').hidden=true;return}if(!f.size||f.size>MAX){select(null);status('result','Choose a non-empty file within the current upload limit.','error');return}selected=f;el('filename').textContent=f.name+' · '+size(f.size);el('selected').hidden=false;status('result','File ready')}
el('drop').onclick=()=>el('file').click();el('file').onchange=()=>chooseFiles(el('file').files);el('remove').onclick=()=>select(null);
for(const type of ['dragover','dragenter'])el('drop').addEventListener(type,e=>{e.preventDefault();el('drop').classList.add('drag')});for(const type of ['dragleave','drop'])el('drop').addEventListener(type,e=>{e.preventDefault();el('drop').classList.remove('drag');if(type==='drop')chooseFiles(e.dataTransfer.files)});
const syncDays=()=>document.querySelectorAll('[data-days]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.days===(neverExpiry?'never':el('days').value))));document.querySelectorAll('[data-days]').forEach(b=>b.onclick=()=>{neverExpiry=b.dataset.days==='never'&&adminMode;if(!neverExpiry)el('days').value=b.dataset.days;syncDays()});el('days').oninput=()=>{neverExpiry=false;syncDays()};
document.querySelectorAll('[data-toggle]').forEach(b=>b.onclick=()=>{const i=el(b.dataset.toggle);i.type=i.type==='password'?'text':'password';b.textContent=i.type==='password'?'Show':'Hide'});

function mode(receive){el('sendpanel').hidden=receive;el('receivepanel').hidden=!receive;el('sendtab').setAttribute('aria-selected',String(!receive));el('receivetab').setAttribute('aria-selected',String(receive))}
el('sendtab').onclick=()=>mode(false);el('receivetab').onclick=()=>mode(true);
try{const incoming=linkCode(location.href);if(incoming){el('code').value=incoming;history.replaceState(null,'',location.pathname);mode(true);}}catch{status('status','Invalid share link','error')}
async function request(body,path='/api/v3'){const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(60000)});if(!r.ok){let m;try{m=(await r.json()).error}catch{}const e=Error(m||'Request failed ('+r.status+')');e.status=r.status;e.retryAfter=Number(r.headers.get('Retry-After'))||60;throw e}return r}
const mobile=Boolean(navigator.userAgentData?.mobile||/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent));
const selectedMode=()=>el('performance-mode').value;
const networkWindow=()=>deviceLimit({mode:selectedMode(),saveData:navigator.connection?.saveData,effectiveType:navigator.connection?.effectiveType,deviceMemory:navigator.deviceMemory,hardwareConcurrency:navigator.hardwareConcurrency,mobile});
const acquireUpload=requestBudget(),acquireDownload=requestBudget();
function showMode(){el('modecap').textContent='Stable device request ceiling: '+networkWindow()+' (global maximum 64). Browser sockets may differ.'}
try{const saved=localStorage.getItem('flashdrop.performance');if(['eco','normal','turbo','hyper','extreme','auto'].includes(saved))el('performance-mode').value=saved}catch{}
el('performance-mode').onchange=()=>{try{localStorage.setItem('flashdrop.performance',selectedMode())}catch{}showMode()};showMode();
// XHR exposes actual in-flight byte progress, including before a chunk is acknowledged.
async function transferXHR(path,body,headers,onProgress,upload=false,controller=null,meter=null,index=null){
 const stop=upload?stopped:()=>false;
 await (upload?acquireUpload:acquireDownload)(stop,{paced:meter?.large===true,ready:()=>!(upload&&paused)&&(!controller||performance.now()>=controller.waitUntil),onWait:on=>controller?.setPacing(on)});
 if(upload)assertRunning(stopped);const started=performance.now();meter?.begin(index);
 return new Promise((resolve,reject)=>{
  const x=new XMLHttpRequest();x.open('POST',path);x.timeout=60000;x.responseType='arraybuffer';
  for(const [k,v] of Object.entries(headers))x.setRequestHeader(k,v);
  (upload?x.upload:x).onprogress=e=>onProgress(e.loaded);
  x.onload=()=>{if(x.status>=200&&x.status<300){const raw=x.getResponseHeader('Server-Timing')||'',m=/storage;dur=([\d.]+)/.exec(raw);controller?.timing({requestMs:performance.now()-started,storageMs:m?Number(m[1]):undefined});return resolve(x.response)}let msg;try{msg=JSON.parse(new TextDecoder().decode(x.response)).error}catch{}const e=Error(msg||'Request failed ('+x.status+')');e.status=x.status;e.retryAfter=Number(x.getResponseHeader('Retry-After'))||60;reject(e)};
  x.onerror=()=>reject(Error('Network interrupted'));x.ontimeout=()=>reject(Error('Transfer timed out'));x.onabort=()=>reject(Error('Transfer interrupted'));x.send(body);
 }).finally(()=>meter?.end(index));
}
// Presentation only. Never synthesize transfer measurements or change protocol settings.
const gaugeState=new Map();const modeName={eco:'ECO',normal:'NORMAL',turbo:'TURBO',hyper:'HYPER',extreme:'EXTREME',auto:'AUTO MAX'};
function renderTelemetry(state){
 gaugeState.set(state.mode,state);
 const wanted=el('receivetab').getAttribute('aria-selected')==='true'?'DOWNLOAD':'UPLOAD';
 const t=gaugeState.get(wanted)||[...gaugeState.values()].at(-1);if(!t)return;
 const mbps=t.speed*8/1000000,pct=Math.min(100,t.bytes/t.total*100),scale=[25,50,100,250,500,1000,2500,5000,10000].find(x=>x>=mbps)||Math.ceil(mbps/10000)*10000;
 const arc=Math.min(100,mbps/scale*100);
 el('gaugemode').textContent=t.mode;el('gaugevalue').textContent=mbps.toFixed(2);el('gaugescale').textContent=scale;
 el('gaugearc').setAttribute('stroke-dasharray',arc+' 100');el('gaugeneedle').setAttribute('transform','rotate('+(arc*1.8)+' 120 126)');
 el('gaugethroughput').textContent=(t.speed/1000000).toFixed(2)+' MB/s';el('gaugeconnections').textContent=t.window+' / '+t.cap;el('gaugeperformance').textContent=t.performanceMode;el('gaugechunksize').textContent=size(t.partSize);el('gaugecrypto').textContent=t.cryptoMs===null?'—':t.cryptoMs.toFixed(1)+' ms';el('gaugestorage').textContent=t.storageMs===null?'—':t.storageMs.toFixed(1)+' ms';el('gaugerequest').textContent=t.requestMs===null?'—':t.requestMs.toFixed(1)+' ms';el('gaugebottleneck').textContent=t.bottleneck;const graph=el('speedgraph'),max=Math.max(1,...t.graph);graph.setAttribute('points',t.graph.map((v,i)=>((i/Math.max(1,t.graph.length-1))*260).toFixed(1)+','+(48-v/max*44).toFixed(1)).join(' '));el('graphscale').textContent='0–'+max.toFixed(1)+' Mbps · last '+t.graph.length+' samples';
 el('gaugeeta').textContent=t.eta===null?'—':t.eta+'s';el('gaugeconfirmed').textContent=(t.average*8/1000000).toFixed(2)+' Mbps';
 el('gaugebytes').textContent=size(t.bytes)+' / '+size(t.total);el('gaugepercent').textContent=pct.toFixed(1)+'%';el('gaugeprogress').value=pct;
 el('gaugepeak').textContent=t.peak.toFixed(2)+' Mbps';el('gaugeretries').textContent=t.retries;el('gaugeactive').textContent=t.active;el('gaugeprovider').textContent=t.provider;el('gaugeelapsed').textContent=t.elapsed+'s';el('gaugestatus').textContent='5-second rolling speed · '+size(t.done)+' confirmed'+(t.bytes>=t.total&&t.done<t.total?' · Awaiting storage confirmation':'');
}
function finishTelemetry(mode){
 gaugeState.delete(mode);if(gaugeState.size){renderTelemetry([...gaugeState.values()].at(-1));return}
 el('gaugeperformance').textContent=modeName[selectedMode()];el('gaugechunksize').textContent='—';el('gaugecrypto').textContent='—';el('gaugestorage').textContent='—';el('gaugerequest').textContent='—';el('gaugebottleneck').textContent='No active transfer';el('speedgraph').setAttribute('points','');el('graphscale').textContent='No active samples';el('gaugepeak').textContent='0.00 Mbps';el('gaugeretries').textContent='0';el('gaugeactive').textContent='0';el('gaugeprovider').textContent='—';el('gaugeelapsed').textContent='0s';el('gaugemode').textContent='STANDBY';el('gaugevalue').textContent='0.00';el('gaugescale').textContent='100';
 el('gaugearc').setAttribute('stroke-dasharray','0 100');el('gaugeneedle').removeAttribute('transform');
 el('gaugethroughput').textContent='0.00 MB/s';el('gaugeconnections').textContent='—';el('gaugeeta').textContent='—';el('gaugeconfirmed').textContent='0.00 Mbps';el('gaugebytes').textContent='No active transfer';el('gaugepercent').textContent='0%';el('gaugeprogress').value=0;el('gaugestatus').textContent='Ready to send or receive. Speed is measured, never simulated.';
}
document.querySelectorAll('[data-deck-mode]').forEach(a=>a.addEventListener('click',()=>{const mode=a.dataset.deckMode;el(mode==='receive'?'receivetab':'sendtab').click();if(mode==='text')el('quickshare').open=true;}));
function liveMeter(id,total,initial=0,controller=turboController(networkWindow()),provider='unknown',partSize=2500000){
 const node=el(id),inflight=new Map(),active=new Set(),graph=[];const performanceMode=modeName[selectedMode()];const dashboardMode=id==='uplive'?'UPLOAD':'DOWNLOAD';let closed=false;let done=initial;const started=performance.now(),samples=[{at:started,bytes:initial}];
 const draw=()=>{const now=performance.now(),n=Math.min(total,done+[...inflight.values()].reduce((a,b)=>a+b,0));
 if(now-samples.at(-1).at>=250){samples.push({at:now,bytes:n});while(samples.length>2&&samples[1].at<=now-5000)samples.shift()}
 const base=samples[0],speed=Math.max(0,(n-base.bytes)/Math.max(.25,(now-base.at)/1000)),average=Math.max(0,(done-initial)/Math.max(.25,(now-started)/1000));
 const eta=speed>1?Math.ceil((total-n)/speed):null;
 controller.measure(speed*8/1000000);graph.push(speed*8/1000000);if(graph.length>60)graph.shift();if(!closed)renderTelemetry({mode:dashboardMode,bytes:n,total,speed,average,eta,done,window:controller.limit,peak:controller.peak,retries:controller.retries,active:active.size,cap:controller.cap,performanceMode,partSize,cryptoMs:controller.cryptoMs,storageMs:controller.storageMs,requestMs:controller.requestMs,bottleneck:controller.bottleneck,graph,provider,elapsed:Math.floor((now-started)/1000)});
 node.textContent=size(n)+' / '+size(total)+' · '+(100*n/total).toFixed(1)+'% | '+(speed*8/1000000).toFixed(2)+' Mbps · '+size(speed)+'/s (5s avg) | Confirmed avg '+(average*8/1000000).toFixed(2)+' Mbps | ETA '+(eta===null?'—':eta+'s')+' · '+Math.floor((now-started)/1000)+'s elapsed';};
 node.hidden=false;draw();const timer=setInterval(draw,350);
 return {large:total>150000000,begin(i){active.add(i)},end(i){active.delete(i)},set(i,n,max){inflight.set(i,Math.min(max,Math.max(0,n)))},clear(i){inflight.delete(i)},ack(i,n){inflight.delete(i);done+=n;controller.ack(n,Math.max(0,total-done))},close(){clearInterval(timer);draw();closed=true;node.hidden=true;const result=el('lasttransfer');result.textContent=dashboardMode+' attempt: '+size(done-initial)+' confirmed in '+((performance.now()-started)/1000).toFixed(2)+'s · '+((done-initial)*8/1000000/Math.max(.001,(performance.now()-started)/1000)).toFixed(2)+' Mbps confirmed avg · '+controller.peak.toFixed(2)+' Mbps peak · '+controller.retries+' retries (excluding setup)';finishTelemetry(dashboardMode)}};
}
let paused=false;
const pauseButton=document.createElement('button');pauseButton.type='button';pauseButton.textContent='Pause transfer';pauseButton.hidden=true;el('progress').after(pauseButton);
pauseButton.onclick=()=>{paused=!paused;pauseButton.textContent=paused?'Resume transfer':'Pause transfer'};
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const stopped=()=>cancelRequested;
function assertRunning(stop=()=>false){if(stop())throw Error('Transfer interrupted')}
async function wait(ms,stop){for(let n=0;n<ms;n+=250){assertRunning(stop);await delay(Math.min(250,ms-n))}}
async function retryPart(work,i,canPause=false,stop=()=>false,retry409=false,controller=null){
 for(let attempt=0;;attempt++){assertRunning(stop);while(canPause&&paused)await wait(250,stop);try{const result=await work(i);return result}catch(e){if(attempt>=3||(e.status>=400&&e.status<500&&e.status!==429&&!(retry409&&e.status===409)))throw e;controller?.failure(e.status===429?Math.min(65,e.retryAfter+1)*1000:0);await wait(e.status===429?Math.min(65,e.retryAfter+1)*1000:e.status===409?1500+Math.random()*500:600*2**attempt+Math.random()*350,stop)}}
}
async function parallelParts(count,concurrency,work,progress,canPause=false,stop=()=>false,controller=null){
 let next=0,done=0,failure=null;const active=new Map();
 const capacity=()=>controller?controller.limit:concurrency;
 function launch(i){const task=retryPart(work,i,canPause,()=>!!failure||stop(),canPause,controller).then(()=>progress(++done,i)).catch(e=>{failure??=e}).finally(()=>active.delete(i));active.set(i,task)}
 while(!failure&&!stop()&&(next<count||active.size)){
  while(!failure&&!stop()&&next<count&&active.size<capacity())launch(next++);
  if(active.size)await Promise.race(active.values());else break;
 }
 await Promise.all(active.values());if(failure)throw failure;assertRunning(stop);
}
async function encode(blob){const bytes=new Uint8Array(await blob.arrayBuffer());let raw='';for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(raw)}
function token(){return Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('')}
function syncUploadControls(){
 el('upload').disabled=busy||packing||uploadJob?.needsRestart===true;
 el('upload').textContent=uploadJob?'Resume upload':'Encrypt & share ↗';
 el('drop').disabled=busy||packing||!!uploadJob;el('remove').disabled=busy||packing||!!uploadJob;
 el('usetext').disabled=busy||packing||!!uploadJob;el('directmode').disabled=busy||!!uploadJob;
 el('cancelupload').hidden=!uploadJob;el('cancelupload').disabled=cancelRequested;
}
function resetJob(){uploadJob=null;selected=null;el('file').value='';el('selected').hidden=true;cancelRequested=false}
async function clearLocal(job){if(job?.db){try{await clearJob(job.db,job.id)}catch{}job.db.close()}}
function showTransfer(j){current={code:j.code,expiresAt:j.expiresAt};el('outcode').textContent=j.code;el('expires').textContent=String(j.expiresAt).startsWith('9999-12-31')?'Never expires':'Expires '+new Date(j.expiresAt).toLocaleString();el('success').hidden=false;try{prepareQR()}catch{el('qrwrap').hidden=true;qrFile=null}status('result','Transfer created. Save your six-digit code or link; anyone with it can download.','success')}
function storedJob(j,state){return {id:j.id,createdAt:j.createdAt,size:j.size,init:j.init,state}}
async function createJob(file){
 const cryptoStats={count:0,sum:0};const source=await createEncryptedSource(file,{cryptoParallel:mobile?(navigator.deviceMemory>=4&&navigator.hardwareConcurrency>=4?2:1):Math.min(4,Math.max(1,Math.floor((navigator.hardwareConcurrency||4)/2))),onCrypto:ms=>{cryptoStats.count++;cryptoStats.sum+=ms;cryptoStats.controller?.timing({cryptoMs:ms})}}),j={id:typeof crypto.randomUUID==='function'?crypto.randomUUID():token(),createdAt:Date.now(),source,size:source.size,secret:source.secret,token:token(),days:neverExpiry&&adminMode?'never':Number(el('days').value),stageIndex:0,next:0,staged:false,db:null,cryptoStats};
 if(!el('directmode').checked&&await enoughDeviceSpace(j.size)){try{j.db=await openPendingStore()}catch{}}
 return j;
}
async function prepareJob(j){
 if(!j.init){
  j.init=await retryPart(async()=> (await request({action:'init',encrypted:true,size:j.size,days:j.days,keyMode:'short',fileKey:j.secret,uploadToken:j.token})).json(),0,false,stopped,true);
  if(j.init.shortCode!==true)throw Error('Short-code service unavailable. Refresh the page.');
  j.secret=null;
 }
 assertRunning(stopped);
 if(!j.db||j.staged)return;
 if(!j.recorded){await putJob(j.db,storedJob(j,'preparing'));j.recorded=true}
 while(j.stageIndex<j.init.parts){assertRunning(stopped);while(paused)await wait(250,stopped);
  if(!j.stagePending)j.stagePending=await j.source.read(Math.min(j.init.partSize,j.size-j.stageIndex*j.init.partSize));
  try{await putPart(j.db,j.id,j.stageIndex,j.stagePending)}catch{throw Error('Temporary device storage is full. Cancel this upload and select Direct streaming to avoid staging.')}
  j.stagePending=null;j.stageIndex++;el('progress').value=Math.round(20*j.stageIndex/j.init.parts);status('result','Encrypting into temporary device storage · '+j.stageIndex+'/'+j.init.parts);
 }
 await putJob(j.db,storedJob(j,'ready'));j.staged=true;j.source=null;selected=null;
}
async function cancelJob(){
 const j=uploadJob;if(!j){resetJob();return}
 if(j.init){
  try{const result=await retryPart(async()=> (await request({action:'cancel',code:j.init.code,token:j.init.token})).json(),0,false,()=>false,true);
   await clearLocal(j);resetJob();if(result.ready){showTransfer(result);return}status('result',result.message||'Upload cancelled.','success');
  }catch(e){if(e.status===404||e.status===410){await clearLocal(j);resetJob();status('result','Expired upload cleared.','success')}else{cancelRequested=false;status('result','Could not confirm cancellation. Retry Cancel upload: '+e.message,'error');throw e}}
 }else{await clearLocal(j);resetJob();status('result','Upload cancelled. Any unconfirmed allocation will expire automatically.','success')}
}
el('cancelupload').onclick=async()=>{cancelRequested=true;paused=false;syncUploadControls();if(busy){status('result','Cancelling after active requests finish…');return}busy=true;try{await cancelJob()}catch{}finally{busy=false;cancelRequested=false;syncUploadControls()}};
async function sendJob(j){
 await prepareJob(j);assertRunning(stopped);
 const info=await retryPart(async()=> (await request({action:'uploadStatus',code:j.init.code,token:j.init.token})).json(),0,true,stopped,true);
 if(info.ready)return {code:j.init.code,expiresAt:info.expiresAt};
 const received=new Set(info.received),partSize=j.init.partSize;
 let sent=[...received].reduce((n,i)=>n+Math.min(partSize,j.size-i*partSize),0),startSent=sent;const started=performance.now();
 const progress=n=>{sent+=n;const speed=(sent-startSent)/Math.max(.1,(performance.now()-started)/1000);el('progress').value=Math.round((j.staged?20:0)+(j.staged?80:100)*sent/j.size);status('result',size(sent)+' / '+size(j.size)+' · '+size(speed)+'/s · ~'+Math.ceil((j.size-sent)/Math.max(1,speed))+' s left')};
 const controller=turboController(networkWindow(),{mode:selectedMode()});if(j.cryptoStats){if(j.cryptoStats.count)controller.timing({cryptoMs:j.cryptoStats.sum/j.cryptoStats.count});j.cryptoStats.controller=controller}const meter=liveMeter('uplive',j.size,sent,controller,j.init.provider||'unknown',partSize);let useBinary=binaryParts;const binaryFailures=new Map();
 const send=async(index,blob)=>{if(!blob)throw Error('Temporary encrypted part missing; cancel and restart');try{
 let uploaded=false;
 if(useBinary&&(binaryFailures.get(index)||0)<2){try{await transferXHR('/api/v3',blob,{'Content-Type':'application/octet-stream','X-FD-Code':j.init.code,'X-FD-Token':j.init.token,'X-FD-Index':String(index)},n=>meter.set(index,n,blob.size),true,controller,meter,index);uploaded=true}catch(e){if(![400,413,415].includes(e.status)){if(!e.status||[500,502,503,504].includes(e.status))binaryFailures.set(index,(binaryFailures.get(index)||0)+1);throw e}useBinary=false;controller.failure();meter.clear(index);}}
 if(!uploaded){const encoded=await encode(blob),body=JSON.stringify({action:'part',code:j.init.code,token:j.init.token,index,data:encoded});await transferXHR('/api/v3',body,{'Content-Type':'application/json'},n=>meter.set(index,n*blob.size/body.length,blob.size),true,controller,meter,index)}
 }catch(e){meter.clear(index);throw e}
 meter.ack(index,blob.size);
 };
 try{
 if(j.staged){
  const missing=Array.from({length:j.init.parts},(_,i)=>i).filter(i=>!received.has(i));
  await parallelParts(missing.length,networkWindow(),async i=>send(missing[i],await getPart(j.db,j.id,missing[i])),(_,i)=>progress(Math.min(partSize,j.size-missing[i]*partSize)),true,stopped,controller);
 }else{
  await uploadWindow({job:j,received,window:()=>controller.limit,lookahead:controller.cap>4?1:0,readPart:i=>j.source.read(Math.min(partSize,j.size-i*partSize)),sendPart:(i,blob)=>retryPart(()=>send(i,blob),i,true,stopped,true,controller),onAck:i=>progress(Math.min(partSize,j.size-i*partSize)),beforeRead:async()=>{assertRunning(stopped);while(paused)await wait(250,stopped)}});
 }
 assertRunning(stopped);return await retryPart(async()=> (await request({action:'finish',code:j.init.code,token:j.init.token})).json(),0,true,stopped,true);
 }finally{meter.close()}
}
el('send').onsubmit=async e=>{
 e.preventDefault();if(busy||packing||uploadJob?.needsRestart)return;if(!selected&&!uploadJob){status('result','Choose a file first.','error');return}
 busy=true;cancelRequested=false;paused=false;pauseButton.hidden=false;pauseButton.textContent='Pause transfer';syncUploadControls();el('progress').hidden=false;el('progress').value=0;el('success').hidden=true;el('qrwrap').hidden=true;current=null;qrFile=null;
 try{
  if(!uploadJob){await refreshLimit();const f=selected;if(!f||f.size>MAX)throw Error('File exceeds current upload limit.');uploadJob=await createJob(f);syncUploadControls();status('result',uploadJob.db?'Preparing encrypted resume storage…':'Direct low-memory streaming…')}
  const result=await sendJob(uploadJob);await clearLocal(uploadJob);resetJob();showTransfer(result);
 }catch(err){if(cancelRequested){try{await cancelJob()}catch{}}else{status('result',err.message+(uploadJob?' — Resume or cancel this upload.':''),'error')}}
 finally{paused=false;cancelRequested=false;busy=false;pauseButton.hidden=true;el('progress').hidden=true;syncUploadControls()}
};
async function restorePending(){
 try{const db=await openPendingStore(),all=await listJobs(db),now=Date.now();
 for(const j of all)if(Date.parse(j.init?.expiresAt)<=now)await clearJob(db,j.id);
 const j=all.filter(x=>x.init&&Date.parse(x.init.expiresAt)>now).sort((a,b)=>b.createdAt-a.createdAt)[0];
 if(!j||busy||packing||uploadJob||selected){db.close();return}
 uploadJob={...j,db,staged:j.state==='ready',needsRestart:j.state!=='ready'};
 el('selected').hidden=false;el('filename').textContent='Interrupted encrypted transfer · '+size(j.size);
 status('result',uploadJob.needsRestart?'Preparation was interrupted. Cancel and select your files again.':'Encrypted transfer recovered from temporary device storage. Tap Resume upload.');
 syncUploadControls();
 }catch{}
}
el('copycode').onclick=async()=>{if(current&&await copy(current.code))status('result','Code copied.','success')};el('copylink').onclick=async()=>{if(current&&await copy(link(current.code,current.secret)))status('result','Link copied.','success')};function prepareQR(){
 const url=link(current.code);
 const canvas=el('qrcanvas');
 drawShareCard(canvas,transferMatrix(globalThis.qrcode,url),current.code,url);
 const bytes=Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]),c=>c.charCodeAt(0));
 qrFile=new File([bytes],'FlashDrop-QR-'+current.code+'.png',{type:'image/png'});
 el('qrurl').href=url;el('qrurl').textContent=url;el('qrwrap').hidden=false;
}
el('saveqr').onclick=()=>{if(!qrFile)return;const a=document.createElement('a'),u=URL.createObjectURL(qrFile);a.href=u;a.download=qrFile.name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),10000)};
el('share').onclick=async()=>{if(!current)return;const url=link(current.code),message=shareMessage(current.code,url);try{
 if(qrFile&&navigator.share&&navigator.canShare?.({files:[qrFile]})){
 await navigator.share({title:'FlashDrop Pro',text:message,files:[qrFile]});status('result','Share request sent. Some apps omit captions; the QR image also contains the code and link.','success');return;
 }
 const plain='FlashDrop Pro\nDownload code: '+current.code+'\nDownload link: '+url;
 if(navigator.share){await navigator.share({title:'FlashDrop Pro',text:plain});status('result','Link shared. Use Save QR image to attach the QR separately.','success')}
 else{await copy(plain);status('result','Use Save QR image and paste the copied link in your messaging app.','success')}
 }catch(e){if(e.name!=='AbortError')status('result','This app may not accept QR and text together. Use Copy link and Save QR image.','error')}
};
el('clear').onclick=()=>save([]);
el('streamsavewrap').hidden=typeof window.showSaveFilePicker!=='function';
el('receive').onsubmit=async e=>{
 e.preventDefault();if(activeDownload)return;activeDownload=true;const b=el('download');b.disabled=true;el('downprogress').hidden=false;el('downprogress').value=0;status('status','Retrieving transfer…');
 let sink=null;
 try{
  const {locator:code,secret:legacySecret}=parseCode(el('code').value),password=el('rpw').value;
  if(!el('streamsavewrap').hidden&&el('streamsave').checked){const handle=await window.showSaveFilePicker({suggestedName:'FlashDrop-download'});sink=await handle.createWritable()}
  const info=await(await request({action:'info',code,password})).json(),secret=info.shortCode?info.fileKey:legacySecret,grant=info.grant;let file,name=info.name;
  if(info.encrypted&&!/^[A-Za-z0-9_-]{43}$/.test(secret))throw Error('For an older transfer, paste its original full code');
  if(!info.encrypted&&secret)throw Error('This is an older, unencrypted transfer. Use its original six-digit code.');
  if(info.legacy){const r=await request({action:'download',code,password},'/api/transfer');file=await r.blob();name=r.headers.get('X-Filename')||name}
  else{
   const route=info.provider==='drive'?'/api/v4':'/api/v3',partSize=info.provider==='drive'?3*1024*1024:2500000;
   let total=0;const started=performance.now();
   const controller=turboController(networkWindow(),{mode:selectedMode()});const meter=liveMeter('downlive',info.size,0,controller,info.provider||'unknown',partSize);
   const fetchPart=async i=>{let data;try{data=await transferXHR(route,JSON.stringify({action:'chunk',code,password,grant,index:i}),{'Content-Type':'application/json'},n=>meter.set(i,n,Math.min(partSize,info.size-i*partSize)),false,controller,meter,i)}catch(e){meter.clear(i);throw e}meter.ack(i,data.byteLength);total+=data.byteLength;el('downprogress').value=Math.round(total/info.size*100);status('status',size(total)+' / '+size(info.size)+' · '+size(total/Math.max(.1,(performance.now()-started)/1000))+'/s');return data};
   try{
   if(info.encrypted){const reader=prefetchParts(info.parts,()=>controller.limit,i=>retryPart(fetchPart,i,false,()=>false,false,controller));try{const opened=await decryptTransport({size:info.size,parts:info.parts,partSize,secret,sink,onCrypto:ms=>controller.timing({cryptoMs:ms}),getPart:i=>reader.read(i)});file=opened.file;name=opened.name}finally{await reader.close()}}
   else{const parts=[];await parallelParts(info.parts,networkWindow(),async i=>{parts[i]=await fetchPart(i)},()=>{},false,()=>false,controller);if(total!==info.size)throw Error('File incomplete. Try again.');file=new Blob(parts,{type:'application/octet-stream'})}
   await request({action:'complete',code,password,grant},route).catch(()=>{})
   }finally{meter.close()}
  }
  if(sink){if(file)await sink.write(file);await sink.close();sink=null;status('status','File saved successfully.','success')}
  else{const u=URL.createObjectURL(file),a=document.createElement('a');a.href=u;a.download=name||'file';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),60000);status('status',info.encrypted?'Decrypted file ready.':'Legacy download ready.','success')}
  el('rpw').value='';el('code').value='';
 }catch(err){if(sink)try{await sink.abort()}catch{}status('status',err.name==='OperationError'?'Encrypted file verification failed. No complete file was saved.':err.name==='AbortError'?'Download cancelled.':err.message,'error')}
 finally{activeDownload=false;b.disabled=false;el('downprogress').hidden=true}
};
renderHistory();
syncUploadControls();restorePending();
refreshLimit();window.addEventListener('pageshow',refreshLimit);el('storagehealth').textContent='Storage: automatic allocation';

