// 인터넷이 없을 때 보여줄 안내 페이지만 보관합니다. 지도/검색/GPS를 오프라인에서 동작시키는 코드가 아닙니다.
// 요청에 위치가 담길 수 있으므로 API·지도·앱 파일은 여기에 저장하지 않습니다.
const CACHE='gilbit-offline-v1';
self.addEventListener('install',event=>{event.waitUntil(caches.open(CACHE).then(cache=>cache.add('/offline.html')));});
self.addEventListener('activate',event=>{event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('gilbit-offline-')&&key!==CACHE).map(key=>caches.delete(key)))));});
self.addEventListener('fetch',event=>{
 if(event.request.method!=='GET'||event.request.mode!=='navigate'||new URL(event.request.url).origin!==self.location.origin)return;
 event.respondWith(fetch(event.request).catch(async()=>await caches.match('/offline.html')||Response.error()));
});
