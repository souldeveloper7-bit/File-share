// Remove obsolete Nearby-only caches. No cloud transfer data is cached.
self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 for(const name of await caches.keys())if(name.startsWith('flashdrop-nearby-'))await caches.delete(name);
 await self.clients.claim();
})()));
