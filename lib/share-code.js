// One bearer code: the public locator followed by the browser-only secret.
export function makeCode(locator,secret){
 if(!/^\d{6}$/.test(locator)||!/^[A-Za-z0-9_-]{43}$/.test(secret))throw Error('Invalid transfer code');
 return locator+'.'+secret;
}
export function parseCode(value){
 const s=String(value).trim();
 const m=/^(\d{6})(?:\.([A-Za-z0-9_-]{43}))?$/.exec(s);
 if(!m)throw Error('Paste the complete download code');
 return {locator:m[1],secret:m[2]||''};
}
export function linkCode(url){
 const u=new URL(url);
 const locator=u.searchParams.get('code')||new URLSearchParams(u.hash.slice(1)).get('code');
 const secret=new URLSearchParams(u.hash.slice(1)).get('key');
 if(!locator)return null;
 return secret?makeCode(locator,secret):parseCode(locator).locator;
}
