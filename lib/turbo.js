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
export function turboController(cap,{mode='auto',clock=()=>performance.now()}={}){
 if(!Number.isInteger(cap)||cap<1||cap>64)throw Error('Invalid turbo cap');
 const levels=[...new Set([...LEVELS.filter(x=>x<=cap),cap])].sort((a,b)=>a-b);
 let current=Math.min(cap,mode==='eco'?2:mode==='normal'?4:8),retries=0,peak=0,epoch=clock(),bytes=0,acks=0,best=0,bestSpeed=0,baseline=0,trial=false,lockedUntil=0,blocked=0,failures=0,latency=0,storage=0,crypto=0,storageCount=0,cryptoCount=0,requestCount=0;
 const next=()=>levels.find(x=>x>current)||current;
 const lower=()=>levels.filter(x=>x<current).at(-1)||1;
 const reset=()=>{epoch=clock();bytes=0;acks=0};
 function sample(n){if(!Number.isFinite(n)||n<=0)return;bytes+=n;acks++;const dt=clock()-epoch;if(dt<1800||acks<Math.min(current,4))return;const speed=bytes*8000/dt/1000000;
  if(trial){if(speed<baseline*.96){current=best||lower();lockedUntil=clock()+12000;}else if(speed>bestSpeed){bestSpeed=speed;best=current;}trial=false}
  else if(speed>bestSpeed){bestSpeed=speed;best=current}
  if(clock()>=lockedUntil&&next()>current){baseline=speed;best=current;bestSpeed=speed;current=next();trial=true}
  reset();
 }
 return {get limit(){return current},get cap(){return cap},get retries(){return retries},get peak(){return peak},get waitUntil(){return blocked},get requestMs(){return requestCount?latency/requestCount:null},get storageMs(){return storageCount?storage/storageCount:null},get cryptoMs(){return cryptoCount?crypto/cryptoCount:null},get errors(){return failures},
 ack(n=0){sample(n)},failure(retryAfterMs=0){retries++;failures++;current=Math.max(1,...levels.filter(x=>x<=Math.floor(current/2)));trial=false;best=current;bestSpeed=0;lockedUntil=clock()+12000;if(retryAfterMs>0)blocked=Math.max(blocked,clock()+retryAfterMs);reset()},
 measure(n){if(Number.isFinite(n)&&n>=0)peak=Math.max(peak,n)},timing({requestMs,storageMs,cryptoMs}={}){if(Number.isFinite(requestMs)){latency+=requestMs;requestCount++}if(Number.isFinite(storageMs)){storage+=storageMs;storageCount++}if(Number.isFinite(cryptoMs)){crypto+=cryptoMs;cryptoCount++}},
 get bottleneck(){if(clock()<blocked)return 'Rate limit cooldown';if(failures&&clock()<lockedUntil)return 'Recovering from congestion';if(storageCount&&requestCount&&storage/storageCount>latency/requestCount*.65)return 'Storage confirmation dominates';return 'No proven bottleneck'}
 };
}
// Shared rolling request budget preserves the existing server-side 120/minute limit.
// Wait on a rolling window rather than releasing another burst after a 429.
export function requestBudget({max=110,windowMs=60000,clock=()=>performance.now(),sleep=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 const stamps=[];return async function acquire(stop=()=>false){for(;;){if(stop())throw Error('Transfer interrupted');const now=clock();while(stamps.length&&stamps[0]<=now-windowMs)stamps.shift();if(stamps.length<max){stamps.push(now);return}await sleep(Math.min(250,Math.max(1,stamps[0]+windowMs-now)))}}
}
