const table=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xedb88320:0);return c>>>0});
async function crc(file){let c=0xffffffff;for(let i=0;i<file.size;i+=1048576){const a=new Uint8Array(await file.slice(i,i+1048576).arrayBuffer());for(const b of a)c=(c>>>8)^table[(c^b)&255]}return(c^0xffffffff)>>>0}
const make=n=>{const b=new Uint8Array(n);return [b,new DataView(b.buffer)]};
export async function bundleFiles(files,max=100000000){
if(files.length<2||files.length>100)throw Error('Choose 2–100 files');
const enc=new TextEncoder(),seen=new Set(),entries=[];let total=22;
for(const file of files){let base=String(file.name||'file').replace(/[\x00-\x1f\\/:*?"<>|]/g,'_').slice(0,120);if(!base||base==='.'||base==='..')base='file';let name=base,i=1;while(seen.has(name.toLowerCase()))name=(i++)+'-'+base;seen.add(name.toLowerCase());const n=enc.encode(name);total+=file.size+76+2*n.length;entries.push({file,n})}
if(total>max)throw Error('Combined ZIP must fit within the '+max/1000000+' MB cloud limit');
const local=[],central=[];let offset=0,centralSize=0;
for(const {file,n} of entries){const sum=await crc(file),[h,v]=make(30);v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x800,true);v.setUint16(12,33,true);v.setUint32(14,sum,true);v.setUint32(18,file.size,true);v.setUint32(22,file.size,true);v.setUint16(26,n.length,true);local.push(h,n,file);
const [ch,cv]=make(46);cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,0x800,true);cv.setUint16(14,33,true);cv.setUint32(16,sum,true);cv.setUint32(20,file.size,true);cv.setUint32(24,file.size,true);cv.setUint16(28,n.length,true);cv.setUint32(42,offset,true);central.push(ch,n);centralSize+=46+n.length;offset+=30+n.length+file.size;}
const [end,ev]=make(22);ev.setUint32(0,0x06054b50,true);ev.setUint16(8,entries.length,true);ev.setUint16(10,entries.length,true);ev.setUint32(12,centralSize,true);ev.setUint32(16,offset,true);return new File([...local,...central,end],'FlashDrop-files.zip',{type:'application/zip'});}