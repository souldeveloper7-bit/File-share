import {MongoClient} from 'mongodb';
import {timingSafeEqual} from 'node:crypto';
import {openTelegram,telegramCall,telegramWebhookHash} from '../lib/telegram-settings.js';
const SITE='https://flashdrop-pro.vercel.app';let connection;
async function db(){connection||=new MongoClient(process.env.MONGODB_URI,{serverSelectionTimeoutMS:8000}).connect().catch(e=>{connection=null;throw e});return (await connection).db('flashdrop')}
export function menuFor(message){const text=String(message.text||'').trim();const code=/^(?:\/download\s+)?(\d{6})$/.exec(text)?.[1];return {chat_id:message.chat.id,text:code?'Open FlashDrop and enter your six-digit download code.':message.document||message.photo||message.video||message.audio?'Direct file handling is not enabled. Open FlashDrop to upload securely; nothing is copied to a backup channel.':'Welcome to FlashDrop PRO. Use the website to upload or download with the shared storage system.',reply_markup:{inline_keyboard:[[{text:'Upload or download files',url:SITE}],[{text:'Open FlashDrop',url:SITE}]]},link_preview_options:{is_disabled:true}}}
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST')return res.status(405).json({error:'Method not allowed'});
 const secret=req.headers['x-telegram-bot-api-secret-token'];
 if(typeof secret!=='string'||!/^[a-f0-9]{64}$/.test(secret))return res.status(403).json({error:'Forbidden'});
 try{const d=await db(),row=await d.collection('settings').findOne({_id:'telegram'});if(!row?.enabled||!/^[a-f0-9]{64}$/.test(row.webhookSecretHash||'')||!timingSafeEqual(Buffer.from(row.webhookSecretHash,'hex'),Buffer.from(telegramWebhookHash(secret),'hex')))return res.status(403).json({error:'Forbidden'});
 const u=req.body||{},m=u.message;if(!Number.isSafeInteger(u.update_id)||m?.chat?.type!=='private'||!Number.isSafeInteger(m.chat.id)||m.from?.is_bot)return res.json({ok:true});
 const now=Date.now(),rate=await d.collection('rate').findOneAndUpdate({_id:'tg:'+m.chat.id+':'+Math.floor(now/60000)},{$inc:{count:1},$setOnInsert:{expiresAt:new Date(now+120000)}},{upsert:true,returnDocument:'after'});
 if(rate.count>8)return res.json({ok:true});
 await telegramCall(openTelegram(row.token),'sendMessage',menuFor(m));return res.json({ok:true});
 }catch{return res.status(503).json({error:'Telegram unavailable'})}
}
