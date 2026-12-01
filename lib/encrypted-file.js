import {newTransferKey,importTransferKey,sealManifest,openManifest,V5_CHUNK,V5_LIMIT} from './e2ee.js';
const magic=new Uint8Array([70,68,86,53]);
export const MAX_OVERHEAD=20000;
export async function encryptFile(file,onProgress=()=>{}){
 const {key,secret}=await newTransferKey();
 const manifest=await sealManifest(key,{name:file.name,size:file.size});
 const ctx=await openManifest(key,manifest);
 const head=new Uint8Array(8);head.set(magic);new DataView(head.buffer).setUint32(4,manifest.length);
 const parts=[head,manifest];
 for(let i=0;i<ctx.metadata.parts;i++){
  const plain=new Uint8Array(await file.slice(i*V5_CHUNK,(i+1)*V5_CHUNK).arrayBuffer());
  try{parts.push(await ctx.encryptPart(i,plain))}finally{plain.fill(0)}
  onProgress((i+1)/ctx.metadata.parts);
 }
 return {file:new Blob(parts,{type:'application/octet-stream'}),secret};
}
export async function decryptFile(file,secret,onProgress=()=>{}){
 if(file.size<8||file.size>V5_LIMIT+MAX_OVERHEAD)throw Error('Invalid encrypted file size');
 const header=new Uint8Array(await file.slice(0,8).arrayBuffer());
 if(!magic.every((x,i)=>header[i]===x))throw Error('Invalid encrypted file');
 const length=new DataView(header.buffer).getUint32(4);
 if(length<28||length>4096||8+length>file.size)throw Error('Invalid encrypted header');
 const key=await importTransferKey(secret);
 const ctx=await openManifest(key,new Uint8Array(await file.slice(8,8+length).arrayBuffer()));
 let offset=8+length;
 if(file.size!==offset+ctx.metadata.size+28*ctx.metadata.parts)throw Error('Incomplete or modified encrypted file');
 const parts=[];
 for(let i=0;i<ctx.metadata.parts;i++){
  const n=ctx.partLength(i)+28;
  parts.push(await ctx.decryptPart(i,new Uint8Array(await file.slice(offset,offset+n).arrayBuffer())));
  offset+=n;onProgress((i+1)/ctx.metadata.parts);
 }
 return {name:ctx.metadata.name,file:new Blob(parts,{type:'application/octet-stream'})};
}
