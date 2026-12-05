import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
export const PUBLIC_LIMIT=100000000,ADMIN_LIMIT=500000000,ENCRYPTION_OVERHEAD=20000;
const name='fd_admin_v2';
const hash=s=>createHash('sha256').update(String(s)).digest();
const mac=(s,password,factor='')=>createHmac('sha256',password).update('flashdrop-admin-v2:'+s+(factor?':2fa:'+factor:'')).digest('hex');
export function issueAdminSession(password,now=Date.now(),factor=''){if(!password)throw Error('Admin not configured');const s=(now+3600000)+'.'+randomBytes(24).toString('hex');return s+'.'+mac(s,password,factor)}
export function isAdmin(req,password=process.env.ADMIN_PASSWORD,now=Date.now(),factor=''){
 if(!password||req.headers?.['sec-fetch-site']==='cross-site')return false;
 const raw=String(req.headers?.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(name+'='))?.slice(name.length+1);
 if(!raw||!/^\d{13}\.[a-f0-9]{48}\.[a-f0-9]{64}$/.test(raw))return false;
 const [expiry,nonce,signature]=raw.split('.');
 return Number(expiry)>now&&Number(expiry)<=now+3600000&&timingSafeEqual(hash(signature),hash(mac(expiry+'.'+nonce,password,factor)));
}
export function setAdminCookie(res,value,max){res.setHeader('Set-Cookie',name+'='+value+'; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age='+max)}
export function uploadLimit(req,password=process.env.ADMIN_PASSWORD,factor=''){return isAdmin(req,password,Date.now(),factor)?ADMIN_LIMIT:PUBLIC_LIMIT}
export function validUploadSize(n,limit){return Number.isSafeInteger(n)&&n>=1&&n<=limit+ENCRYPTION_OVERHEAD}

export function configuredLimits(s){const valid=(v,max)=>Number.isSafeInteger(v)&&v>=1000000&&v<=max&&v%1000000===0;const admin=valid(s?.adminUploadBytes,ADMIN_LIMIT)?s.adminUploadBytes:ADMIN_LIMIT;const publicBytes=valid(s?.publicUploadBytes,admin)?s.publicUploadBytes:Math.min(PUBLIC_LIMIT,admin);return {publicUploadBytes:publicBytes,adminUploadBytes:admin}}
export function validLimits(p,a){return Number.isSafeInteger(p)&&Number.isSafeInteger(a)&&p>=1000000&&p<=a&&a<=ADMIN_LIMIT&&p%1000000===0&&a%1000000===0}
