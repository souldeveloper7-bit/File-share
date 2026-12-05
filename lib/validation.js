export const MAX_BYTES = 3000000;
export function validCode(code) { return typeof code === 'string' && /^\d{6}$/.test(code); }
export const NEVER_EXPIRY = '9999-12-31T23:59:59.999Z';
export function transferExpiry(days, admin, now=Date.now()) { if(days==='never'){if(!admin)throw new Error('Admin sign-in required for Never Expire');return new Date(NEVER_EXPIRY)}return expiry(days,now); }
export function expiry(days, now = Date.now()) {
 if (!Number.isInteger(days) || days < 1 || days > 7) throw new Error('Expiry must be 1–7 days');
 return new Date(now + days * 86400000);
}
export function safeName(name) {
 return String(name || 'file').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'file';
}
