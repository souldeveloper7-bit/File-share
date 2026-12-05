import {createBoxAuth} from '../lib/box-auth.js';
const auth=createBoxAuth();
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 res.setHeader('Referrer-Policy','no-referrer');
 if(req.method!=='GET')return res.status(405).end();
 const browser=String(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith('fd_box_oauth='))?.slice('fd_box_oauth='.length)||'';
 res.setHeader('Set-Cookie','fd_box_oauth=; Path=/api/box-callback; Max-Age=0; HttpOnly; Secure; SameSite=Lax');
 try{
  await auth.complete({code:req.query?.code,state:req.query?.state,browser});
  return res.redirect(303,'/admin.html?box=connected');
 }catch(e){console.warn('Box OAuth completion failed',e.name);return res.redirect(303,'/admin.html?box=failed')}
}
