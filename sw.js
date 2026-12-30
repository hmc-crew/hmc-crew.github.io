// 하이마운틴크루 — 서비스 워커. 화면(index.html)은 늘 서버의 최신 것을 먼저 쓰고, 버전이 붙은 파일은 저장해 둔 것을 바로 쓴다.
const C='hmc-v2';
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
const keep=(k,r)=>{if(r&&r.status===200&&!r.redirected){const cp=r.clone();return caches.open(C).then(c=>c.put(k,cp)).catch(()=>{})}};
self.addEventListener('fetch',e=>{const q=e.request,u=new URL(q.url);if(q.method!=='GET'||u.origin!==location.origin||q.headers.has('range'))return;
  if(u.searchParams.has('chk')||/\/fuel\.json$/.test(u.pathname)||/\.(mp3|mp4)$/.test(u.pathname))return; // 늘 새로 받는 것, 큰 파일은 저장하지 않는다
  // 화면: 서버에 새 버전이 있는지 꼭 물어보고 쓴다(예전 화면이 잠깐 보이지 않게). 인터넷이 없을 때만 저장본
  if(q.mode==='navigate'){const k=u.origin+u.pathname;e.respondWith(fetch(q,{cache:'no-cache'}).then(r=>{e.waitUntil(Promise.resolve(keep(k,r)));return r}).catch(()=>caches.match(k).then(r=>r||Response.error())));return}
  // 버전이 붙은 파일(?v=): 저장본을 바로 쓰고 뒤에서 새로 고친다. 같은 파일의 예전 버전은 지운다
  if(u.searchParams.has('v')){const net=()=>fetch(q.url,{cache:'no-cache'}).then(async r=>{if(r.status===200){const c=await caches.open(C);for(const o of await c.keys()){const w=new URL(o.url);if(w.pathname===u.pathname&&w.search!==u.search)await c.delete(o)}await keep(q.url,r)}return r});
    e.respondWith(caches.match(q.url).then(hit=>{if(hit){e.waitUntil(net().catch(()=>{}));return hit}return net()}));return}
  e.respondWith(fetch(q).then(r=>{e.waitUntil(Promise.resolve(keep(q.url,r)));return r}).catch(()=>caches.match(q.url).then(r=>r||Response.error())))});
