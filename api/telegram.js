import {MongoClient} from 'mongodb';
import {timingSafeEqual} from 'node:crypto';
import {openTelegram,telegramCall,telegramWebhookHash} from '../lib/telegram-settings.js';
const SITE='https://flashdrop-pro.vercel.app';let connection;
async function db(){connection||=new MongoClient(process.env.MONGODB_URI,{serverSelectionTimeoutMS:8000}).connect().catch(e=>{connection=null;throw e});return (await connection).db('flashdrop')}
export function menuFor(message){const text=String(message.text||'').trim();const code=/^(?:\/download\s+)?(\d{6})$/.exec(text)?.[1];const file=message.document||message.photo||message.video||message.audio;const keyboard=[[{text:'Upload files securely',url:SITE}],[{text:'Download by code',url:code?SITE+'/#code='+code:SITE}],[{text:'Local file tools',url:SITE+'/tools.html'}]];
return {chat_id:message.chat.id,text:code?'Open the download page. Keep your code private.':file?'For device-side encryption, select your original file on FlashDrop. This bot does not retrieve or copy your attachment.':text==='/help'?'Commands: /start, /help, /upload, /download CODE, /tools. Authorized admin: /stats. Files are processed through the website.':'FlashDrop PRO · secure website transfers and local file tools. Send a six-digit code to open its download page.',reply_markup:{inline_keyboard:keyboard},link_preview_options:{is_disabled:true}}}
export function canReadStats(message,row){return message?.chat?.type==='private'&&Number.isSafeInteger(message?.from?.id)&&message.from.id===message.chat.id&&String(message.from.id)===String(row?.adminId)&&String(message.text||'').trim()==='/stats'}
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST')return res.status(405).json({error:'Method not allowed'});
 const secret=req.headers['x-telegram-bot-api-secret-token'];
 if(typeof secret!=='string'||!/^[a-f0-9]{64}$/.test(secret))return res.status(403).json({error:'Forbidden'});
 try{const d=await db(),row=await d.collection('settings').findOne({_id:'telegram'});if(!row?.enabled||!/^[a-f0-9]{64}$/.test(row.webhookSecretHash||'')||!timingSafeEqual(Buffer.from(row.webhookSecretHash,'hex'),Buffer.from(telegramWebhookHash(secret),'hex')))return res.status(403).json({error:'Forbidden'});
 const u=req.body||{},m=u.message;if(!Number.isSafeInteger(u.update_id)||m?.chat?.type!=='private'||!Number.isSafeInteger(m.chat.id)||m.from?.is_bot)return res.json({ok:true});
 const now=Date.now(),rate=await d.collection('rate').findOneAndUpdate({_id:'tg:'+m.chat.id+':'+Math.floor(now/60000)},{$inc:{count:1},$setOnInsert:{expiresAt:new Date(now+120000)}},{upsert:true,returnDocument:'after'});
 if(rate.count>8)return res.json({ok:true});
 let reply=menuFor(m);if(canReadStats(m,row)){const now=new Date(),c=d.collection('transfers');const [active,pending,cleanup]=await Promise.all([c.countDocuments({ready:true,expiresAt:{$gt:now}}),c.countDocuments({ready:false,expiresAt:{$gt:now}}),c.countDocuments({deletePending:true})]);reply={chat_id:m.chat.id,text:'FlashDrop aggregate status\nActive: '+active+'\nPending: '+pending+'\nCleanup pending: '+cleanup+'\nSnapshot of retained records. No transfer codes or files included.'};}await telegramCall(openTelegram(row.token),'sendMessage',reply);return res.json({ok:true});
 }catch{return res.status(503).json({error:'Telegram unavailable'})}
}
