export const MAX_BYTES = 4 * 1024 * 1024;
export function validCode(code) { return typeof code === 'string' && /^\d{6}$/.test(code); }
export function expiry(days, now = Date.now()) {
 if (!Number.isInteger(days) || days < 1 || days > 7) throw new Error('Expiry must be 1–7 days');
 return new Date(now + days * 86400000);
}
export function safeName(name) {
 return String(name || 'file').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'file';
}
