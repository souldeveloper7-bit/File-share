import {mkdirSync,copyFileSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {deflateSync} from 'node:zlib';
mkdirSync('public/lib',{recursive:true});
for(const f of ['index.html','admin.html','app.js','admin.js','sw.js','pwa.js','icon.svg','manifest.webmanifest','nearby.html','nearby.js'])copyFileSync(f,'public/'+f);
for(const f of ['e2ee.js','encrypted-file.js','share-code.js','bundle.js','qr-share.js','stream-transfer.js','pending-store.js','nearby-web.js'])copyFileSync('lib/'+f,'public/lib/'+f);
const require=createRequire(import.meta.url);copyFileSync(require.resolve('qrcode-generator'),'public/lib/qrcode-generator.js');
copyFileSync(require.resolve('jsqr'),'public/lib/jsQR.js');
const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n>>>0);return b};
const crc=buf=>{let c=0xffffffff;for(const b of buf){c^=b;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xedb88320:0)}return(c^0xffffffff)>>>0};
const chunk=(type,data)=>{const body=Buffer.concat([Buffer.from(type),data]);return Buffer.concat([u32(data.length),body,u32(crc(body))])};
const points=[[285,70],[112,280],[237,280],[219,442],[400,212],[270,212]];
function inside(x,y){let yes=false;for(let i=0,j=points.length-1;i<points.length;j=i++){const [xi,yi]=points[i],[xj,yj]=points[j];if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)yes=!yes}return yes}
function png(n){const ih=Buffer.alloc(13);ih.writeUInt32BE(n,0);ih.writeUInt32BE(n,4);ih[8]=8;ih[9]=2;const raw=Buffer.alloc(n*(1+n*3));for(let y=0;y<n;y++)for(let x=0;x<n;x++){let coverage=0;for(const dy of [.25,.75])for(const dx of [.25,.75])if(inside((x+dx)*512/n,(y+dy)*512/n))coverage+=.25;const at=y*(1+3*n)+1+x*3;const bg=[11,17,18],fg=[184,246,111];for(let k=0;k<3;k++)raw[at+k]=Math.round(bg[k]+(fg[k]-bg[k])*coverage)}return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ih),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))])}
for(const [name,n] of [['icon-192.png',192],['icon-512.png',512],['apple-touch-icon.png',180]])writeFileSync('public/'+name,png(n));
