// Limits apply to concurrent requests, not physical TCP sockets.
export const LEVELS=Object.freeze([1,2,3,4,8,12,16,20,24,32,40,48,64]);
export const MODES=Object.freeze({eco:4,normal:8,turbo:16,hyper:32,extreme:64,auto:64});
export function deviceLimit({mode='auto',saveData=false,effectiveType='',deviceMemory,hardwareConcurrency=4,mobile=false,partSize=2500000}={}){
 const memory=Number.isFinite(deviceMemory)&&deviceMemory>0?deviceMemory:mobile?2:4;
 const cores=Number.isFinite(hardwareConcurrency)&&hardwareConcurrency>0?hardwareConcurrency:4;
 const budget=Math.min(mobile?120000000:768000000,memory*(mobile?30:100)*1000000);
 const copies=4*partSize+2000000;
 const raw=Math.max(1,Math.min(MODES[mode]||MODES.auto,Math.floor(budget/copies),mobile?12:64,cores<=2?4:cores<=4?16:64));
 if(saveData||/^(slow-2g|2g)$/.test(effectiveType))return 1;
 return Math.max(1,...LEVELS.filter(x=>x<=Math.min(raw,effectiveType==='3g'?4:64)));
}
// Keep a stable operating point. Probe only after a settled, sufficiently long
// measurement interval; a single slow completion is not a congestion signal.
export function turboController(cap,{mode='auto',clock=()=>performance.now()}={}){
 if(!Number.isInteger(cap)||cap<1||cap>64)throw Error('Invalid turbo cap');
 const levels=[...new Set([...LEVELS.filter(x=>x<=cap),cap])].sort((a,b)=>a-b);
 let current=Math.min(cap,mode==='eco'?4:8),retries=0,peak=0,epoch=clock(),bytes=0,acks=0,baseline=0,trial=null,lockedUntil=0,blocked=0,failures=0,lastReduction=-Infinity,settled=0,latency=0,storage=0,crypto=0,storageCount=0,cryptoCount=0,requestCount=0,pacing=0;
 const next=()=>levels.find(x=>x>current)||current;
 const lower=()=>levels.filter(x=>x<current).at(-1)||1;
 const reset=()=>{epoch=clock();bytes=0;acks=0;settled=0};
 function sample(n,remaining=Infinity){
  if(!Number.isFinite(n)||n<=0)return;
  const now=clock();
  if(pacing||now<blocked||now<lockedUntil){reset();return}
  bytes+=n;acks++;
  const dt=now-epoch;
  if(dt<6000||acks<Math.max(8,current))return;
  const speed=bytes*8000/dt/1000000;
  epoch=now;bytes=0;acks=0;
  if(trial){
   // Discard the first interval after changing a window; it contains old work.
   if(!trial.warmed){trial.warmed=true;return}
   trial.samples.push(speed);
   if(trial.samples.length<2)return;
   const measured=trial.samples.reduce((a,b)=>a+b,0)/trial.samples.length;
   if(measured<trial.baseline*1.08){current=trial.previous;lockedUntil=now+45000;baseline=trial.baseline}
   else{baseline=measured;lockedUntil=now+12000}
   trial=null;reset();return;
  }
  baseline=settled?baseline*.65+speed*.35:speed;settled++;
  // Small transfers and the tail of a transfer should not be used as experiments.
  if(settled>=2&&next()>current&&remaining>Math.max(40000000,next()*5000000)){
   trial={previous:current,baseline,warmed:false,samples:[]};current=next();reset();
  }
 }
 return {get limit(){return current},get cap(){return cap},get retries(){return retries},get peak(){return peak},get waitUntil(){return blocked},get requestMs(){return requestCount?latency/requestCount:null},get storageMs(){return storageCount?storage/storageCount:null},get cryptoMs(){return cryptoCount?crypto/cryptoCount:null},get errors(){return failures},
 ack(n=0,remaining=Infinity){sample(n,remaining)},
 failure(retryAfterMs=0){
  const now=clock();retries++;failures++;
  // A burst of errors from one incident must not halve the window repeatedly.
  if(now-lastReduction>=5000){current=trial?Math.min(trial.previous,lower()):lower();lastReduction=now}
  trial=null;lockedUntil=now+20000;if(retryAfterMs>0)blocked=Math.max(blocked,now+retryAfterMs);reset();
 },
 setPacing(on){pacing=Math.max(0,pacing+(on?1:-1));if(on)reset()},
 measure(n){if(Number.isFinite(n)&&n>=0)peak=Math.max(peak,n)},timing({requestMs,storageMs,cryptoMs}={}){if(Number.isFinite(requestMs)){latency+=requestMs;requestCount++}if(Number.isFinite(storageMs)){storage+=storageMs;storageCount++}if(Number.isFinite(cryptoMs)){crypto+=cryptoMs;cryptoCount++}},
 get bottleneck(){if(clock()<blocked)return 'Rate limit cooldown';if(pacing)return 'Provider request pacing';if(failures&&clock()<lockedUntil)return 'Recovering from congestion';if(storageCount&&requestCount&&storage/storageCount>latency/requestCount*.65)return 'Storage confirmation dominates';return 'No proven bottleneck'}
 };
}
// Upload and download have independent server limits. A small initial burst
// is allowed, then large jobs are paced below 120 requests/minute. The hard
// rolling limit also protects repeat transfers; no server security limit is raised.
export function requestBudget({max=110,windowMs=60000,clock=()=>performance.now(),sleep=ms=>new Promise(r=>setTimeout(r,ms)),burst=6,intervalMs=550}={}){
 const stamps=[];let credits=burst,last=clock();
 return async function acquire(stop=()=>false,{paced=false,onWait=()=>{},ready=()=>true}={}){
  let waiting=false;
  try{for(;;){
   if(stop())throw Error('Transfer interrupted');
   const now=clock();credits=Math.min(burst,credits+Math.max(0,now-last)/intervalMs);last=now;
   while(stamps.length&&stamps[0]<=now-windowMs)stamps.shift();
   if(ready()&&stamps.length<max&&(!paced||credits>=1)){stamps.push(now);credits=Math.max(0,credits-1);return}
   if(!waiting){waiting=true;onWait(true)}
   const rateWait=stamps.length>=max?stamps[0]+windowMs-now:0;
   const paceWait=paced&&credits<1?(1-credits)*intervalMs:0;
   await sleep(Math.min(250,Math.max(1,rateWait,paceWait,!ready()?100:0)));
  }}finally{if(waiting)onWait(false)}
 }
}
