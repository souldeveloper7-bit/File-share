export const CHUNK=16384,BUFFER_LIMIT=1024*1024,BLOB_LIMIT=100000000;
const enc=new TextEncoder(),dec=new TextDecoder();
export function validateDescription(d,type){
 if(!d||d.type!==type||typeof d.sdp!=='string'||d.sdp.length>24000||!d.sdp.startsWith('v=0')||!/^a=fingerprint:sha-256 /mi.test(d.sdp)||!/^m=application /m.test(d.sdp))throw Error('Invalid pairing code');
 if(/^m=(audio|video) /m.test(d.sdp)||/^a=candidate:.*\btyp (?!host\b)/mi.test(d.sdp))throw Error('Only direct data-channel pairing is supported');
 return {type,sdp:d.sdp};
}
function b64(a){let s='';for(let i=0;i<a.length;i+=8192)s+=String.fromCharCode(...a.subarray(i,i+8192));return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')}
function from64(s){return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))}
export async function encodePair(d){const safe=validateDescription(d,d.type);if(!['offer','answer'].includes(safe.type))throw Error('Invalid type');const data=enc.encode(JSON.stringify(safe));if(typeof CompressionStream==='function'){const compressed=await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();return 'FDN1Z.'+b64(new Uint8Array(compressed))}return 'FDN1R.'+b64(data)}
export async function decodePair(code,type){code=String(code).trim();if(!/^FDN1[ZR]\.[A-Za-z0-9_-]{1,40000}$/.test(code))throw Error('Invalid FlashDrop pairing code');let data=from64(code.slice(6));if(code[4]==='Z'){if(typeof DecompressionStream!=='function')throw Error('This browser cannot decode compressed pairing');const r=new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')).getReader(),parts=[];let n=0;try{for(;;){const x=await r.read();if(x.done)break;n+=x.value.length;if(n>26000)throw Error('Pairing code too large');parts.push(x.value)}}finally{await r.cancel().catch(()=>{})}data=new Uint8Array(n);let at=0;for(const p of parts){data.set(p,at);at+=p.length}}if(data.length>26000)throw Error('Pairing code too large');return validateDescription(JSON.parse(dec.decode(data)),type)}
export async function pairCheck(offer,answer){const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode('FlashDrop Nearby V1\n'+offer.sdp+'\n'+answer.sdp)));return String(new DataView(hash.buffer).getUint32(0)%1000000).padStart(6,'0')}
export function fileMeta(name,size){if(typeof name!=='string'||!name||name.length>240||/[\x00-\x1f\x7f/\\\u202a-\u202e\u2066-\u2069]/.test(name)||name==='.'||name==='..'||!Number.isSafeInteger(size)||size<0)throw Error('Invalid file information');return {name,size}}
export function advance(received,n,expected){if(!Number.isSafeInteger(n)||n<1||n>CHUNK||received+n>expected)throw Error('Invalid file chunk');return received+n}
