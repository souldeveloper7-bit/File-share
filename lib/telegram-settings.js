import {createCipheriv,createDecipheriv,createHmac,randomBytes} from 'node:crypto';
function key(env){if(!/^[a-f0-9]{64}$/.test(env.FLASHDROP_KEY_WRAP_V1||''))throw Error('Telegram encryption key unavailable');return createHmac('sha256',Buffer.from(env.FLASHDROP_KEY_WRAP_V1,'hex')).update('flashdrop-telegram-settings-v1').digest()}
export function sealTelegram(token,env=process.env){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key(env),iv);c.setAAD(Buffer.from('telegram-token-v1'));return {iv:iv.toString('hex'),data:Buffer.concat([c.update(token,'utf8'),c.final()]).toString('base64'),tag:c.getAuthTag().toString('hex')}}
export function openTelegram(s,env=process.env){const d=createDecipheriv('aes-256-gcm',key(env),Buffer.from(s.iv,'hex'));d.setAAD(Buffer.from('telegram-token-v1'));d.setAuthTag(Buffer.from(s.tag,'hex'));return Buffer.concat([d.update(Buffer.from(s.data,'base64')),d.final()]).toString('utf8')}
export function validTelegram({token,channelId,adminId}){return typeof token==='string'&&/^[0-9]{5,20}:[A-Za-z0-9_-]{20,100}$/.test(token)&&typeof channelId==='string'&&/^-100[0-9]{5,20}$/.test(channelId)&&typeof adminId==='string'&&/^[1-9][0-9]{4,19}$/.test(adminId)}
export async function telegramCall(token,method,body={},request=fetch){if(!['getMe','getChat','getChatMember','sendMessage','setWebhook','deleteWebhook'].includes(method))throw Error('Unsupported Telegram method');const r=await request('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(10000)});const j=await r.json();if(!r.ok||!j.ok)throw Error('Telegram verification failed');return j.result}
export async function saveTelegram(db,input,{env=process.env,request=fetch}={}){if(!validTelegram(input))throw Error('Invalid Telegram configuration');const {token,channelId,adminId}=input;const bot=await telegramCall(token,'getMe',{},request);const chat=await telegramCall(token,'getChat',{chat_id:channelId},request);if(chat.type!=='channel'||chat.username||String(chat.id)!==channelId)throw Error('Private channel required');const member=await telegramCall(token,'getChatMember',{chat_id:channelId,user_id:bot.id},request);if(member.status!=='administrator'||!member.can_post_messages||!member.can_delete_messages)throw Error('Bot needs channel posting and deletion permissions');await db.collection('settings').updateOne({_id:'telegram'},{$set:{token:sealTelegram(token,env),channelId,adminId,botUsername:bot.username,enabled:false,backupEnabled:false,updatedAt:new Date()}},{upsert:true});return {configured:true,botUsername:bot.username,channelId,adminId,enabled:false,backupEnabled:false}}
export async function telegramStatus(db){const r=await db.collection('settings').findOne({_id:'telegram'},{projection:{token:0}});return r?{configured:true,botUsername:r.botUsername,channelId:r.channelId,adminId:r.adminId,enabled:!!r.enabled,backupEnabled:!!r.backupEnabled}:{configured:false,enabled:false,backupEnabled:false}}

export async function setTelegramNavigation(db,enabled,{env=process.env,request=fetch}={}){
 if(typeof enabled!=='boolean')throw Error('Invalid setting');
 const c=db.collection('settings'),row=await c.findOne({_id:'telegram'});
 if(!row?.token)throw Error('Configure Telegram first');
 const token=openTelegram(row.token,env);
 if(!enabled){await c.updateOne({_id:'telegram'},{$set:{enabled:false,backupEnabled:false},$unset:{webhookSecretHash:''}});await telegramCall(token,'deleteWebhook',{drop_pending_updates:true},request);return {enabled:false}}
 const secret=randomBytes(32).toString('hex');
 const hash=createHmac('sha256',key(env)).update(secret).digest('hex');
 await c.updateOne({_id:'telegram'},{$set:{enabled:false,backupEnabled:false,webhookSecretHash:hash}});
 await telegramCall(token,'setWebhook',{url:'https://flashdrop-pro.vercel.app/api/telegram',secret_token:secret,allowed_updates:['message'],drop_pending_updates:true},request);
 await c.updateOne({_id:'telegram',webhookSecretHash:hash},{$set:{enabled:true}});
 return {enabled:true};
}
export function telegramWebhookHash(secret,env=process.env){return createHmac('sha256',key(env)).update(secret).digest('hex')}
