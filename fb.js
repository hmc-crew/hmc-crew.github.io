// Firebase 어댑터 — 페이지 본문은 이 파일의 함수만 호출합니다.
// 여러 산악회(크루)를 한 프로젝트에서 운영: 루트 크루(개설 당시의 크루)는 최상위 컬렉션을 그대로 쓰고,
// 그 밖의 크루는 crews/{크루ID}/… 아래에 같은 구조로 저장합니다.
import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-app.js";
import { initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence, signInWithEmailAndPassword, createUserWithEmailAndPassword, updatePassword, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-auth.js";
import { getFirestore, collection, doc, onSnapshot, getDoc, getDocs, getDocsFromServer, setDoc, updateDoc, deleteDoc, writeBatch, query, where, orderBy, limit, deleteField } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";

// getAuth()는 휴대폰에서 구글·카카오 같은 팝업 로그인 도구(다른 주소의 파일)를 먼저 받은 뒤에야 로그인 여부를 알려 준다.
// 이 앱은 닉네임과 비밀번호만 쓰므로 그 도구 없이 시작한다. 로그인 보관 방식(persistence)은 getAuth()와 같다.
const startAuth=app=>initializeAuth(app,{persistence:[indexedDBLocalPersistence,browserLocalPersistence,browserSessionPersistence]});

export function create(cfg,cid,rootCid){
  const app=initializeApp(cfg);
  const auth=startAuth(app);
  const db=getFirestore(app);
  const isRoot=!!rootCid&&cid===rootCid;
  const pre=c=>isRoot?[]:['crews',c];              // 경로 접두(루트 크루는 없음)
  const preOf=c=>(rootCid&&c===rootCid)?[]:['crews',c];
  const ref=p=>doc(db,...pre(cid),...p.split('/'));          // 'col/id' 또는 'col/id/sub/id'
  const col=c=>collection(db,...pre(cid),...c.split('/')); // 'col' 또는 'col/id/sub'
  const clean=o=>JSON.parse(JSON.stringify(o)); // undefined 제거
  return {
    cid, isRoot,
    onAuth(cb){return onAuthStateChanged(auth,u=>cb(u?{uid:u.uid,email:u.email}:null))},
    uid(){return auth.currentUser?auth.currentUser.uid:''},
    async signIn(email,pw){const r=await signInWithEmailAndPassword(auth,email,pw);return r.user.uid},
    async signUp(email,pw){const r=await createUserWithEmailAndPassword(auth,email,pw);return r.user.uid},
    async signOut(){await signOut(auth)},
    // 운영진이 다른 사람 계정을 만들 때: 현재 로그인은 유지하고 보조 앱으로 생성
    async createUserSecondary(email,pw){const app2=initializeApp(cfg,'secondary-'+Date.now());try{const a2=startAuth(app2);const r=await createUserWithEmailAndPassword(a2,email,pw);const uid=r.user.uid;await signOut(a2);return uid}finally{try{await deleteApp(app2)}catch(e){}}},
    // 개설자가 다른 회원의 비밀번호를 바꿀 때: 현재 로그인은 유지하고 보조 앱으로 그 회원 계정에 들어가 비밀번호만 교체(계정·uid 유지)
    async changePasswordSecondary(email,oldPw,newPw){const app2=initializeApp(cfg,'secondary-'+Date.now());try{const a2=startAuth(app2);const r=await signInWithEmailAndPassword(a2,email,oldPw);await updatePassword(r.user,newPw);await signOut(a2)}finally{try{await deleteApp(app2)}catch(e){}}},
    listenDoc(path,cb,err){return onSnapshot(ref(path),s=>cb(s.exists()?{id:s.id,...s.data()}:null),e=>err&&err(e))},
    listenWhere(c,field,value,cb,err){return onSnapshot(query(col(c),where(field,'==',value)),s=>cb(s.docs.map(d=>({id:d.id,...d.data()}))),e=>err&&err(e))},
    // 한 필드의 범위 조회(복합 색인 불필요) — 채팅 메시지(roomAt = 방ID|시각)에 사용
    listenRange(c,field,from,to,cb,err){return onSnapshot(query(col(c),where(field,'>=',from),where(field,'<',to)),s=>cb(s.docs.map(d=>({id:d.id,...d.data()}))),e=>err&&err(e))},
    deleteField(){return deleteField()},
    // 한 컬렉션에서 field가 가장 큰 문서 한 건(채팅 목록의 마지막 대화)
    async last(c,field){const s=await getDocs(query(col(c),orderBy(field,'desc'),limit(1)));return s.docs.length?{id:s.docs[0].id,...s.docs[0].data()}:null},
    listenCol(c,cb,err){return onSnapshot(col(c),s=>cb(s.docs.map(d=>({id:d.id,...d.data()}))),e=>err&&err(e))},
    // 컬렉션 전체를 서버에서 한 번 읽기(백업용). 문서 내용(d)을 그대로 돌려준다
    async list(c){const s=await getDocsFromServer(col(c));return s.docs.map(d=>({id:d.id,d:d.data()}))},
    async get(path){const s=await getDoc(ref(path));return s.exists()?{id:s.id,...s.data()}:null},
    // 다른 크루의 문서 읽기(크루 ID가 비어 있는지 확인할 때)
    async getAt(c,path){const [cc,id]=path.split('/');const s=await getDoc(doc(db,...preOf(c),cc,id));return s.exists()?{id:s.id,...s.data()}:null},
    // 다가오는 것만, 고른 칸만 미리 읽기(사진처럼 큰 칸은 빼고). 앱 도구로는 칸을 고를 수 없어 같은 규칙이 걸리는 서버 주소로 직접 묻는다. 실패하면 평소처럼 전체를 기다리면 된다
    async peek(c,field,from,fields){const u=auth.currentUser;if(!u)return [];const t=await u.getIdToken();
      const r=await fetch(`https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/(default)/documents${pre(cid).map(x=>'/'+x).join('')}:runQuery`,{method:'POST',headers:{Authorization:'Bearer '+t,'Content-Type':'application/json'},body:JSON.stringify({structuredQuery:{from:[{collectionId:c}],select:{fields:fields.map(f=>({fieldPath:f}))},where:{fieldFilter:{field:{fieldPath:field},op:'GREATER_THAN_OR_EQUAL',value:{stringValue:from}}},limit:20}})});
      if(!r.ok)throw new Error('peek '+r.status);const val=v=>'stringValue' in v?v.stringValue:'integerValue' in v?Number(v.integerValue):'doubleValue' in v?v.doubleValue:'booleanValue' in v?v.booleanValue:'arrayValue' in v?(v.arrayValue.values||[]).map(val):'mapValue' in v?obj(v.mapValue.fields):'timestampValue' in v?v.timestampValue:null;
      const obj=f=>Object.fromEntries(Object.entries(f||{}).map(([k,v])=>[k,val(v)]));return (await r.json()).filter(x=>x.document).map(x=>({id:x.document.name.split('/').pop(),...obj(x.document.fields)}))},
    async set(path,data){await setDoc(ref(path),clean(data))},
    // 지정한 필드만 바꾼다(문서 전체를 덮어쓰지 않음) — 본인 접속 기록처럼 규칙이 특정 필드만 허용할 때 사용
    async update(path,data){const d={};for(const [k,v] of Object.entries(data)){if(v===undefined)continue;d[k]=(v&&typeof v==='object'&&typeof v._methodName==='string')?v:clean(v)}await updateDoc(ref(path),d)},
    async del(path){await deleteDoc(ref(path))},
    async batch(ops){const b=writeBatch(db);for(const o of ops){if(o.type==='del')b.delete(ref(o.path));else b.set(ref(o.path),clean(o.data))}await b.commit()},
  };
}
