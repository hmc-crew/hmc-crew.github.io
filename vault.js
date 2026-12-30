// 비밀번호 잠금 보관 + 자료 백업·되살리기 (개설자 전용)
// - 회원 비밀번호 4자리는 그대로 저장하지 않고 공개키로 잠가 pins/{uid} 에 둔다. 여는 열쇠(개인키)는 개설자의 '관리 암호'로 다시 잠가 pins/_key 에 둔다.
//   관리 암호 자체는 어디에도 저장하지 않으므로, 잊으면 아무도 열 수 없다.
// - 백업 파일도 같은 열쇠로 잠근다(파일만으로는 내용을 볼 수 없음). 파일 안에 잠긴 열쇠가 함께 들어 있어 관리 암호만 있으면 열린다.
const te=new TextEncoder(),td=new TextDecoder();
const b64=buf=>{const u=new Uint8Array(buf);let s='';for(let i=0;i<u.length;i+=0x8000)s+=String.fromCharCode.apply(null,u.subarray(i,i+0x8000));return btoa(s)};
const unb64=s=>{const b=atob(s);const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u};
const rnd=n=>crypto.getRandomValues(new Uint8Array(n));
const RSA={name:'RSA-OAEP',hash:'SHA-256'};
const ITER=600000;
export const PASS_MIN=8;

async function passKey(pass,salt,iter){const k=await crypto.subtle.importKey('raw',te.encode(String(pass).normalize('NFC')),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:iter},k,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])}
async function wrapPriv(pkcs8,pass){const salt=rnd(16),iv=rnd(12);const k=await passKey(pass,salt,ITER);
  return {salt:b64(salt),iv:b64(iv),iter:ITER,wrapped:b64(await crypto.subtle.encrypt({name:'AES-GCM',iv},k,pkcs8))}}
async function unwrapPriv(w,pass){let raw;
  try{const k=await passKey(pass,unb64(w.salt),Number(w.iter)||ITER);raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(w.iv)},k,unb64(w.wrapped))}
  catch(e){const x=new Error('관리 암호가 맞지 않아요');x.code='bad-pass';throw x}
  return {raw,key:await crypto.subtle.importKey('pkcs8',raw,RSA,false,['decrypt'])}}
const importPub=spki=>crypto.subtle.importKey('spki',unb64(spki),RSA,false,['encrypt']);
async function pipe(bytes,stream){return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer())}

const sortJson=o=>JSON.stringify(o,(k,v)=>(v&&typeof v==='object'&&!Array.isArray(v))?Object.keys(v).sort().reduce((a,x)=>{if(v[x]!==undefined)a[x]=v[x];return a},{}):v);
const loginIn=(crew,key)=>{const a=((crew&&crew.alias)||{})[key];if(a&&a.key)return {key:a.key,g:Number(a.g)||0};return {key,g:Number((((crew&&crew.gen)||{})[key])||0)}};

// 백업에 담는 자료(채팅 메시지는 방마다 따로 읽음). 모르는 자료가 생기면 여기에 추가
export const COLS=['meta','media','hikes','members','mtx','rooms','comments','photos','dms','logs','tracks'];
const VOLATILE=['loginCount','lastLoginAt','rulesAck','rulesAckAt'];
const strip=(o,ks)=>{const c={...o};for(const k of ks)delete c[k];return c};

export function createVault(FB){
  let pub=null,priv=null,privRaw=null,info=null; // pub:{kv,key,spki}
  const V={
    hasKey:()=>!!pub, unlocked:()=>!!priv, kv:()=>pub?pub.kv:'', info:()=>info,
    setInfo(d){info=d||null},
    async loadPub(){try{const d=await FB.get('meta/pinkey');pub=(d&&d.spki)?{kv:d.kv,spki:d.spki,key:await importPub(d.spki)}:null}catch(e){}return !!pub},
    // 처음 정하기(또는 잊어서 새로 정하기): 새 열쇠 쌍을 만든다
    async setup(pass,hint){if(String(pass||'').length<PASS_MIN)throw new Error(`관리 암호는 ${PASS_MIN}글자 이상으로 정해 주세요`);
      const kp=await crypto.subtle.generateKey({name:'RSA-OAEP',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['encrypt','decrypt']);
      const spki=b64(await crypto.subtle.exportKey('spki',kp.publicKey));const raw=await crypto.subtle.exportKey('pkcs8',kp.privateKey);
      const kv='k'+Date.now().toString(36);const w=await wrapPriv(raw,pass);const doc={kv,spki,...w,hint:String(hint||'').slice(0,60),at:new Date().toISOString(),backupOk:(info&&info.backupOk)||''};
      await unwrapPriv(doc,pass); // 저장 전에 실제로 열리는지 확인
      await FB.set('pins/_key',doc);await FB.set('meta/pinkey',{kv,spki});
      info=doc;pub={kv,spki,key:await importPub(spki)};privRaw=raw;priv=await crypto.subtle.importKey('pkcs8',raw,RSA,false,['decrypt'])},
    async unlock(pass){if(!info)info=await FB.get('pins/_key');if(!info)throw new Error('관리 암호를 아직 정하지 않았어요');const r=await unwrapPriv(info,pass);priv=r.key;privRaw=r.raw},
    lock(){priv=null;privRaw=null},
    reset(){priv=null;privRaw=null;pub=null;info=null},
    async changePass(oldPass,pass,hint){if(String(pass||'').length<PASS_MIN)throw new Error(`관리 암호는 ${PASS_MIN}글자 이상으로 정해 주세요`);
      const r=await unwrapPriv(info,oldPass);const w=await wrapPriv(r.raw,pass);const doc={...strip(info,['id']),...w,hint:String(hint||'').slice(0,60),at:new Date().toISOString()};await unwrapPriv(doc,pass);await FB.set('pins/_key',doc);info=doc;priv=r.key;privRaw=r.raw},
    // 비밀번호 잠그기·열기. uid 를 함께 잠가 다른 회원 기록과 바꿔치기하지 못하게 한다
    async sealPin(uid,pin){if(!pub)return null;return {enc:b64(await crypto.subtle.encrypt({name:'RSA-OAEP'},pub.key,te.encode(JSON.stringify({u:uid,p:String(pin)})))),kv:pub.kv,at:new Date().toISOString()}},
    async openPin(uid,d){if(!priv||!d||!d.enc||!pub||d.kv!==pub.kv)return '';try{const o=JSON.parse(td.decode(await crypto.subtle.decrypt({name:'RSA-OAEP'},priv,unb64(d.enc))));return o.u===uid?o.p:''}catch(e){return ''}},

    // ---------- 백업 ----------
    // extra: 방 문서는 지워졌어도 대화가 남아 있을 수 있는 방 ID(되살리기 전 비교용)
    async collect(step,extra){const out={};
      for(const c of COLS){step&&step(c);out[c]=await FB.list(c)}
      out.msgs=[];for(const r of new Set([...out.rooms.map(x=>x.id),...(extra||[])])){step&&step('msgs');for(const m of await FB.list('rooms/'+r+'/msgs'))out.msgs.push({id:r+'/'+m.id,d:m.d})}
      step&&step('pins');out.pins=(await FB.list('pins')).filter(p=>p.id!=='_key'&&p.d.enc&&p.d.pin===undefined); // 잠기지 않은 비밀번호는 파일에 넣지 않는다
      return out},
    async makeBackup(step){if(!pub||!info)throw new Error('관리 암호를 먼저 정해 주세요');
      const data=await V.collect(step);step&&step('seal');
      const counts=Object.fromEntries(Object.entries(data).map(([k,v])=>[k,k==='msgs'?v.filter(m=>m.d.at).length:v.length]));
      let bytes=te.encode(JSON.stringify(data)),z='';
      if(typeof CompressionStream!=='undefined'){bytes=await pipe(bytes,new CompressionStream('gzip'));z='gzip'}
      const ak=await crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt']);const iv=rnd(12);
      const body=b64(await crypto.subtle.encrypt({name:'AES-GCM',iv},ak,bytes));
      const ek=b64(await crypto.subtle.encrypt({name:'RSA-OAEP'},pub.key,await crypto.subtle.exportKey('raw',ak)));
      const {salt,iter,iv:kiv,wrapped,hint}=info;
      return {app:'hmc-backup',v:1,crew:FB.cid,at:new Date().toISOString(),counts,z,key:{salt,iter,iv:kiv,wrapped,hint:hint||''},ek,iv:b64(iv),data:body}},
    parse(text){let f;try{f=JSON.parse(text)}catch(e){f=null}if(!f||f.app!=='hmc-backup')throw new Error('이 앱에서 만든 백업 파일이 아니에요');if(f.v!==1)throw new Error('이 앱 버전에서는 열 수 없는 백업 파일이에요');if(f.crew!==FB.cid)throw new Error('다른 크루의 백업 파일이에요');return f},
    async openBackup(f,pass){const r=await unwrapPriv(f.key,pass);
      try{const raw=await crypto.subtle.decrypt({name:'RSA-OAEP'},r.key,unb64(f.ek));const ak=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['decrypt']);
        let bytes=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(f.iv)},ak,unb64(f.data)));if(f.z==='gzip')bytes=await pipe(bytes,new DecompressionStream('gzip'));return JSON.parse(td.decode(bytes))}
      catch(e){throw new Error('파일이 손상돼 열 수 없어요')}},
    // 저장된 파일을 확인한 뒤에만 부른다(2.8.0 의 lastBackup 은 저장 여부와 상관없이 적혀서 쓰지 않음)
    async markBackup(at){if(!info)return;await FB.update('pins/_key',{backupOk:at});info={...info,backupOk:at}},

    // ---------- 되살리기 ----------
    // 지금 자료와 견줘 '없어진 것'과 '달라진 것'을 찾는다. 아무것도 쓰지 않는다
    compare(bk,cur){const idx=a=>Object.fromEntries((a||[]).map(x=>[x.id,x.d]));const C={},items=[];
      for(const k of [...COLS,'msgs','pins'])C[k]=idx(cur[k]);
      const crew=C.meta.crew||{},bcrew=idx(bk.meta).crew||{};const curNames=new Set(Object.values(C.members).map(m=>m.nameKey));
      const add=(kind,col,x,extra)=>items.push({kind,col,id:x.id,d:x.d,...extra});
      for(const x of bk.members||[]){const c=C.members[x.id];
        if(!c){if(x.d.role==='owner')continue;add('missing','members',x,{conflict:curNames.has(x.d.nameKey)?'같은 닉네임을 쓰는 회원이 있어 되살릴 수 없어요':''})}
        else{const ig=[...VOLATILE,'role','name','nameKey','id'];if(sortJson(strip(x.d,ig))!==sortJson(strip(c,ig)))add('changed','members',x)}}
      for(const x of bk.hikes||[]){const c=C.hikes[x.id];if(!c)add('missing','hikes',x);else if(sortJson(x.d)!==sortJson(c))add('changed','hikes',x)}
      for(const x of bk.mtx||[]){const c=C.mtx[x.id];if(!c)add('missing','mtx',x);else if(sortJson(x.d)!==sortJson(c))add('changed','mtx',x)}
      const ig=['ownerUid','alias','gen','authNs'];if(bcrew.name&&sortJson(strip(bcrew,ig))!==sortJson(strip(crew,ig)))add('changed','meta',{id:'crew',d:bcrew});
      for(const c of ['rooms','comments','photos','dms','logs','tracks','msgs','media'])for(const x of bk[c]||[])if(!C[c][x.id])add('missing',c,x);
      for(const x of bk.meta||[])if(!['crew','pinkey','peaks'].includes(x.id)&&!C.meta[x.id])add('missing','meta',x);
      return {items,crew,bcrew}},
    // 고른 항목만 쓴다. 이미 있는 자료는 '달라진 것'으로 고른 경우에만 바꾼다
    async restore(sel,plan,bk,cur,step){const now=Object.fromEntries((cur.members||[]).map(m=>[m.id,m.d]));const okH=new Set([...(cur.hikes||[]).map(h=>h.id),...sel.filter(i=>i.col==='hikes').map(i=>i.id)]);
      const okR=new Set((cur.rooms||[]).map(r=>r.id));const res={done:0,skipped:0,failed:[]};const mark=d=>({...d,restored:true});
      const run=async(list,fn)=>{let i=0;const w=async()=>{while(i<list.length){const it=list[i++];try{const r=await fn(it);if(r===false)res.skipped++;else res.done++}catch(e){res.failed.push({col:it.col,id:it.id,code:(e&&e.code)||String(e&&e.message||e)})}step&&step(res.done+res.skipped+res.failed.length,sel.length)}};await Promise.all(Array.from({length:6},w))};
      const by=c=>sel.filter(i=>i.col===c);const alias={...((plan.crew||{}).alias||{})};let aliasCh=false;
      // 회원: 운영진이었던 회원도 규칙상 '회원'으로 먼저 만들고 구분을 되돌린다. 로그인 연결(별칭·세대)도 백업 때로 잇는다
      await run(by('members'),async i=>{if(i.conflict)return false;
        if(i.kind==='changed'){const c=now[i.id];const d={...i.d,role:c.role,name:c.name,nameKey:c.nameKey};for(const k of VOLATILE){if(c[k]!==undefined)d[k]=c[k];else delete d[k]}await FB.set('members/'+i.id,d);return}
        const t=loginIn(plan.bcrew,i.d.nameKey),n=loginIn({alias,gen:(plan.crew||{}).gen},i.d.nameKey);
        await FB.set('members/'+i.id,{...i.d,role:'member'});if(i.d.role==='staff')await FB.update('members/'+i.id,{role:'staff'});
        if(t.key!==n.key||t.g!==n.g){alias[i.d.nameKey]={key:t.key,g:t.g};aliasCh=true}
        const p=(bk.pins||[]).find(x=>x.id===i.id);if(p&&pub&&p.d.kv===pub.kv){try{await FB.set('pins/'+i.id,p.d)}catch(e){}}});
      if(aliasCh)await FB.update('meta/crew',{alias});
      await run(by('hikes'),i=>FB.set('hikes/'+i.id,i.d));
      await run(by('rooms'),async i=>{if(i.d.type==='hike'&&!okH.has(i.d.hikeId))return false;await FB.set('rooms/'+i.id,i.d);okR.add(i.id)});
      await run(by('msgs'),async i=>{const [r,m]=[i.id.slice(0,i.id.indexOf('/')),i.id.slice(i.id.indexOf('/')+1)];if(!okR.has(r))return false;await FB.set('rooms/'+r+'/msgs/'+m,mark(i.d))});
      for(const c of ['comments','photos'])await run(by(c),async i=>{if(i.d.hikeId&&!okH.has(i.d.hikeId))return false;await FB.set(c+'/'+i.id,mark(i.d))});
      for(const c of ['dms','logs','tracks'])await run(by(c),i=>FB.set(c+'/'+i.id,mark(i.d)));
      for(const c of ['mtx','media'])await run(by(c),i=>FB.set(c+'/'+i.id,i.d));
      const peaks={};await run(by('meta'),async i=>{if(i.id==='crew'){const c=(await FB.get('meta/crew'))||{};const d={...i.d};for(const k of ['ownerUid','alias','gen','authNs']){if(c[k]!==undefined)d[k]=c[k];else delete d[k]}await FB.set('meta/crew',d);return}
        await FB.set('meta/'+i.id,i.d);if(i.id.startsWith('peak_'))peaks[i.id.slice(5)]=1});
      if(Object.keys(peaks).length){const bp=((bk.meta||[]).find(x=>x.id==='peaks')||{d:{}}).d.v||{};const cp=await FB.get('meta/peaks');const v={...((cp&&cp.v)||{})};for(const k in peaks)if(bp[k])v[k]=bp[k];await FB.set('meta/peaks',{v})}
      return res},
  };
  return V}
