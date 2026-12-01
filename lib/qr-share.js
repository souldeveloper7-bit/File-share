// QR generation stays on the device; no external service receives the code.
export function transferMatrix(factory,url){
 const u=new URL(url);
 if(u.protocol!=='https:'||!/^#code=\d{6}$/.test(u.hash)||u.search)throw Error('Invalid share URL');
 const qr=factory(0,'M');qr.addData(u.href,'Byte');qr.make();const n=qr.getModuleCount();
 return Array.from({length:n},(_,r)=>Array.from({length:n},(_,c)=>qr.isDark(r,c)));
}
export function drawShareCard(canvas,matrix,code,url){
 const n=matrix.length,scale=12,quiet=4,qrWidth=(n+2*quiet)*scale;
 canvas.width=Math.max(640,qrWidth+48);canvas.height=qrWidth+176;
 const ctx=canvas.getContext('2d');if(!ctx)throw Error('QR canvas unavailable');
 const center=canvas.width/2,x=Math.floor((canvas.width-qrWidth)/2)+quiet*scale,y=68+quiet*scale;
 ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
 ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#14251e';ctx.font='bold 28px system-ui,sans-serif';ctx.fillText('FlashDrop Pro',center,28);
 ctx.font='16px system-ui,sans-serif';ctx.fillText('Scan to open the download page',center,52);
 ctx.fillStyle='#000';for(let r=0;r<n;r++)for(let c=0;c<n;c++)if(matrix[r][c])ctx.fillRect(x+c*scale,y+r*scale,scale,scale);
 ctx.fillStyle='#14251e';ctx.font='bold 32px monospace';ctx.fillText(code,center,qrWidth+88);
 ctx.font='16px system-ui,sans-serif';ctx.fillText(url,center,qrWidth+120,canvas.width-36);
 ctx.font='14px system-ui,sans-serif';ctx.fillText('Keep private • expires with transfer',center,qrWidth+146);
}
export function shareMessage(code,url){return 'FlashDrop Pro\nDownload code: '+code+'\nDownload link: '+url+'\nScan the attached QR or open the link before expiry. Keep this code private.'}
