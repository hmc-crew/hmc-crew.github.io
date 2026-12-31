// Firebase 어댑터 — 페이지 본문은 이 파일의 함수만 호출합니다.
// 여러 산악회(크루)를 한 프로젝트에서 운영: 루트 크루(개설 당시의 크루)는 최상위 컬렉션을 그대로 쓰고,
// 그 밖의 크루는 crews/{크루ID}/… 아래에 같은 구조로 저장합니다.
//
// 앱 도구(파이어베이스 파일 세 개, 약 175KB)는 화면을 막지 않고 뒤에서 받는다. 아래 함수들은 도구가 오기 전에 불러도 되고, 도구가 오면 순서대로 실행된다.
// 그동안 화면은 index.html 맨 위에서 먼저 물어 둔 것(window.hmcEarly: 내 회원 정보, 크루 정보, 사진을 뺀 일정)으로 그린다.
const GS="https://www.gstatic.com/firebasejs/11.0.1/firebase-";
let tools=null;const getTools=()=>tools||(tools=Promise.all(['app','auth','firestore'].map(n=>import(GS+n+'.js'))).then(a=>Object.assign({},...a)).catch(e=>{tools=null;throw e}));

// getAuth()는 휴대폰에서 구글·카카오 같은 팝업 로그인 도구(다른 주소의 파일)를 먼저 받은 뒤에야 로그인 여부를 알려 준다.
// 이 앱은 닉네임과 비밀번호만 쓰므로 그 도구 없이 시작한다. 로그인 보관 방식(persistence)은 getAuth()와 같다.
const startAuth=(F,app)=>F.initializeAuth(app,{persistence:[F.indexedDBLocalPersistence,F.browserLocalPersistence,F.browserSessionPersistence]});
// 서버가 글로 주는 값(REST)을 보통 값으로
const val=v=>'stringValue' in v?v.stringValue:'integerValue' in v?Number(v.integerValue):'doubleValue' in v?v.doubleValue:'booleanValue' in v?v.booleanValue:'arrayValue' in v?(v.arrayValue.values||[]).map(val):'mapValue' in v?obj(v.mapValue.fields):'timestampValue' in v?v.timestampValue:null;
const obj=f=>Object.fromEntries(Object.entries(f||{}).map(([k,v])=>[k,val(v)]));
const docOf=d=>d?{id:d.name.split('/').pop(),...obj(d.fields)}:null;

// hold: 이 약속이 끝날 때까지 앱 도구 받기를 미룬다(소개 화면). 로그인처럼 꼭 필요한 일이 생기면 바로 받는다
export function create(cfg,cid,rootCid,hold){
  const isRoot=!!rootCid&&cid===rootCid;
  const pre=c=>isRoot?[]:['crews',c];              // 경로 접두(루트 크루는 없음)
  const preOf=c=>(rootCid&&c===rootCid)?[]:['crews',c];
  const clean=o=>JSON.parse(JSON.stringify(o)); // undefined 제거
  const DOCS=`https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/(default)/documents`,PRE=pre(cid).map(x=>'/'+x).join('');
  let go;const start=new Promise(ok=>{go=ok});if(hold)Promise.resolve(hold).then(go,go);else go();
  let auth=null,ready=null;
  // 도구가 오면 한 번만 준비한다. 받지 못했으면 다음에 부를 때 다시 받는다
  const sdk=()=>ready||(ready=start.then(getTools).then(async F=>{if(typeof window!=='undefined'&&window.hmcTok)await Promise.race([window.hmcTok,new Promise(ok=>setTimeout(ok,4000))]);const app=F.initializeApp(cfg);auth=startAuth(F,app);const db=F.getFirestore(app);
    return {...F,app,db,ref:p=>F.doc(db,...pre(cid),...p.split('/')),col:c=>F.collection(db,...pre(cid),...c.split('/'))}}).catch(e=>{ready=null;throw e})); // ref: 'col/id' 또는 'col/id/sub/id', col: 'col' 또는 'col/id/sub'
  const now=()=>{go();return sdk()};
  // 듣기: 도구가 오고 로그인 여부를 안 뒤에 시작한다(그 전에 시작하면 로그인이 확인될 때 처음부터 다시 받는다). 사진이 든 일정(hikes)은 크므로 같은 때 기다리던 다른 것들보다 나중에 시작한다
  // 맨 위 사진 한 장(part)을 받는 중이면 끝난 뒤에 시작한다. 느린 인터넷에서 둘이 겹치면 도구가 연결이 막힌 줄 알고 일정을 처음부터 다시 받는 일이 있다
  let busy=null;const known=()=>sdk().then(s=>auth.authStateReady().then(()=>busy?Promise.race([busy,new Promise(ok=>setTimeout(ok,5000))]):0).then(()=>s));
  const listen=(open,heavy)=>{let off=false,un=null;const p=known();(heavy?p.then(s=>new Promise(ok=>setTimeout(()=>ok(s),0))):p).then(s=>{if(!off)un=open(s)}).catch(e=>{if(!off&&open.err)open.err(e)});return()=>{off=true;if(un)un()}};
  const col=(make,cb,err,heavy)=>{const open=s=>s.onSnapshot(make(s),x=>cb(x.docs.map(d=>({id:d.id,...d.data()}))),e=>err&&err(e));open.err=err;return listen(open,heavy)};
  // 먼저 물어 둔 것: 로그인한 사람 한 명의 회원 정보, 크루 정보, 일정 글. 처음 한 번씩만 쓰고 그 뒤로는 서버에서 듣는다
  let lite=null;const early=isRoot&&typeof window!=='undefined'&&window.hmcEarly?window.hmcEarly.then(e=>{if(e)lite=e;return e}):Promise.resolve(null);
  let asking=null;const askLite=uid=>{if(lite&&lite.uid===uid)return Promise.resolve(lite);if(asking&&asking.uid===uid)return asking.p;const L=typeof window!=='undefined'&&window.hmcLite,u=auth&&auth.currentUser;if(!L||!u||u.uid!==uid)return Promise.resolve(null);
    const me={uid};me.p=u.getIdToken().then(tk=>L(tk,cfg.projectId,uid,PRE)).then(e=>{if(asking===me){asking=null;lite=e}return e},()=>{if(asking===me)asking=null;return null});asking=me;return me.p};
  let told; // 화면에 이미 알린 로그인 상태. undefined 아직, null 로그인 안 함, 글자 회원 id
  let settled=Promise.resolve();
  return {
    cid, isRoot,
    // o.none: 하루 안에 로그인한 기록이 없음 → '로그인 안 함'으로 먼저 알리고, 남아 있던 로그인은 내보낸 뒤(o.stale) 새 로그인을 받는다
    onAuth(cb,o={}){let real=false,off=false,un=null;const say=u=>{told=u?u.uid:null;cb(u)};
      if(o.none)Promise.resolve().then(()=>{if(!real&&!off&&told===undefined)say(null)});
      else early.then(e=>{if(e&&e.member&&!real&&!off&&told===undefined)say({uid:e.uid,email:null})});
      let done;settled=new Promise(ok=>{done=ok});
      sdk().then(s=>{if(off)return;un=s.onAuthStateChanged(auth,async u=>{const first=!real;real=true;
        if(first&&o.none&&u){try{await s.signOut(auth)}catch(e){}if(o.stale)o.stale();done();return}
        if(first)done();const id=u?u.uid:null;if(first&&told!==undefined&&told===id)return;if(!first&&o.none&&told===null&&!u)return;say(u?{uid:u.uid,email:u.email}:null)})}).catch(e=>{done();if(o.err)o.err(e)});
      return()=>{off=true;if(un)un()}},
    uid(){return auth&&auth.currentUser?auth.currentUser.uid:told||''},
    async signIn(email,pw){const s=await now();await settled;const r=await s.signInWithEmailAndPassword(auth,email,pw);return r.user.uid},
    async signUp(email,pw){const s=await now();await settled;const r=await s.createUserWithEmailAndPassword(auth,email,pw);return r.user.uid},
    async signOut(){const s=await now();lite=asking=null;await s.signOut(auth)},
    // 운영진이 다른 사람 계정을 만들 때: 현재 로그인은 유지하고 보조 앱으로 생성
    async createUserSecondary(email,pw){const s=await now();const app2=s.initializeApp(cfg,'secondary-'+Date.now());try{const a2=startAuth(s,app2);const r=await s.createUserWithEmailAndPassword(a2,email,pw);const uid=r.user.uid;await s.signOut(a2);return uid}finally{try{await s.deleteApp(app2)}catch(e){}}},
    // 개설자가 다른 회원의 비밀번호를 바꿀 때: 현재 로그인은 유지하고 보조 앱으로 그 회원 계정에 들어가 비밀번호만 교체(계정·uid 유지)
    async changePasswordSecondary(email,oldPw,newPw){const s=await now();const app2=s.initializeApp(cfg,'secondary-'+Date.now());try{const a2=startAuth(s,app2);const r=await s.signInWithEmailAndPassword(a2,email,oldPw);await s.updatePassword(r.user,newPw);await s.signOut(a2)}finally{try{await s.deleteApp(app2)}catch(e){}}},
    // 크루 정보는 누구나 읽는 문서라 앱 도구를 기다리지 않고 먼저 한 번 받는다
    listenDoc(path,cb,err){let live=false;if(path==='meta/crew')early.then(e=>e&&e.crew?docOf(e.crew):fetch(`${DOCS}${PRE}/meta/crew?key=${cfg.apiKey}`).then(r=>r.ok?r.json():null).then(docOf)).then(d=>{if(d&&!live)cb(d)}).catch(()=>{});
      const open=s=>s.onSnapshot(s.ref(path),x=>{live=true;cb(x.exists()?{id:x.id,...x.data()}:null)},e=>err&&err(e));open.err=err;const un=listen(open);return()=>{live=true;un()}},
    listenWhere(c,field,value,cb,err){return col(s=>s.query(s.col(c),s.where(field,'==',value)),cb,err)},
    // 한 필드의 범위 조회(복합 색인 불필요) — 채팅 메시지(roomAt = 방ID|시각)에 사용
    listenRange(c,field,from,to,cb,err){return col(s=>s.query(s.col(c),s.where(field,'>=',from),s.where(field,'<',to)),cb,err)},
    deleteField(){return {_methodName:'deleteField'}},
    // 한 컬렉션에서 field가 가장 큰 문서 한 건(채팅 목록의 마지막 대화)
    async last(c,field){const F=await now(),s=await F.getDocs(F.query(F.col(c),F.orderBy(field,'desc'),F.limit(1)));return s.docs.length?{id:s.docs[0].id,...s.docs[0].data()}:null},
    listenCol(c,cb,err){return col(s=>s.col(c),cb,err,c==='hikes')},
    // 컬렉션 전체를 서버에서 한 번 읽기(백업용). 문서 내용(d)을 그대로 돌려준다
    async list(c){const F=await now(),s=await F.getDocsFromServer(F.col(c));return s.docs.map(d=>({id:d.id,d:d.data()}))},
    async get(path){if(path.startsWith('members/')){const uid=path.slice(8);await early;const e=await askLite(uid);if(e&&e.member){const m=e.member;e.member=null;return docOf(m)}}const F=await now(),s=await F.getDoc(F.ref(path));return s.exists()?{id:s.id,...s.data()}:null},
    // 다른 크루의 문서 읽기(크루 ID가 비어 있는지 확인할 때)
    async getAt(c,path){const [cc,id]=path.split('/');const F=await now(),s=await F.getDoc(F.doc(F.db,...preOf(c),cc,id));return s.exists()?{id:s.id,...s.data()}:null},
    // 고른 칸만 미리 읽기(사진처럼 큰 칸은 빼고). 앱 도구로는 칸을 고를 수 없어 같은 규칙이 걸리는 서버 주소로 직접 묻는다. 실패하면 평소처럼 전체를 기다리면 된다
    // _u: 서버가 적어 둔 그 일정의 마지막 수정 시각(기기에 둔 사진을 그대로 써도 되는지 볼 때)
    async peek(c,field,from,fields){await early;const uid=told||(auth&&auth.currentUser&&auth.currentUser.uid);if(!uid||c!=='hikes')return [];const e=await askLite(uid);if(!e||!e.hikes)throw new Error('peek');
      return (await e.hikes).filter(x=>x.document).map(x=>({...docOf(x.document),_u:x.document.updateTime})).filter(x=>!from||x[field]>=from)},
    // 문서 하나에서 고른 칸만 읽기
    part(path,fields){const p=(async()=>{const tk=lite&&lite.tk||await (await now()).ref&&await auth.currentUser.getIdToken();const r=await fetch(`${DOCS}${PRE}/${path}?${fields.map(f=>'mask.fieldPaths='+encodeURIComponent(f)).join('&')}`,{headers:{Authorization:'Bearer '+tk}});if(!r.ok)throw new Error('part '+r.status);return docOf(await r.json())})();const b=busy=p.then(()=>{},()=>{}).then(()=>{if(busy===b)busy=null});return p},
    async set(path,data){const F=await now();await F.setDoc(F.ref(path),clean(data))},
    // 지정한 필드만 바꾼다(문서 전체를 덮어쓰지 않음) — 본인 접속 기록처럼 규칙이 특정 필드만 허용할 때 사용
    async update(path,data){const F=await now(),d={};for(const [k,v] of Object.entries(data)){if(v===undefined)continue;d[k]=(v&&typeof v==='object'&&v._methodName==='deleteField')?F.deleteField():clean(v)}await F.updateDoc(F.ref(path),d)},
    async del(path){const F=await now();await F.deleteDoc(F.ref(path))},
    async batch(ops){const F=await now(),b=F.writeBatch(F.db);for(const o of ops){if(o.type==='del')b.delete(F.ref(o.path));else b.set(F.ref(o.path),clean(o.data))}await b.commit()},
  };
}
