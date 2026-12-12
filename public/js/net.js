// Firebase Realtime Database 연결 계층.
// 구조: rooms/{code}/host = { uid, online, gj(공개 게임 상태 JSON 문자열) }
//       rooms/{code}/players/{uid} = { name, hold, rep }  ← 본인과 방장만 읽을 수 있음
import { firebaseConfig } from '../firebase-config.js';

const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
let fb = null;

export async function initNet() {
  if (!firebaseConfig || !firebaseConfig.databaseURL || /YOUR_/.test(firebaseConfig.apiKey || '')) return null;
  try {
    const [appM, authM, dbM] = await Promise.all([
      import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js'), import(SDK + 'firebase-database.js'),
    ]);
    const app = appM.initializeApp(firebaseConfig);
    const auth = authM.getAuth(app);
    await authM.signInAnonymously(auth);
    fb = { db: dbM.getDatabase(app), uid: auth.currentUser.uid, m: dbM };
    return fb;
  } catch (e) {
    console.warn('Firebase 연결 실패:', e);
    return null;
  }
}

// 연결이 끊겼다 돌아올 때마다 fn 실행 (onDisconnect 재등록용)
function onConnected(fn) {
  const { db, m } = fb;
  return m.onValue(m.ref(db, '.info/connected'), (s) => { if (s.val() === true) fn(); });
}

// 방장: 코드를 선점하고 참가자 입력을 구독한다. 이미 남이 쓰는 코드면 null.
export async function hostRoom(code, onPlayers) {
  const { db, uid, m } = fb;
  const hostRef = m.ref(db, `rooms/${code}/host`);
  const tx = await m.runTransaction(hostRef, (cur) => {
    if (cur && cur.uid !== uid) return; // 다른 사람의 방
    return Object.assign({}, cur || {}, { uid, online: true, at: Date.now() });
  });
  if (!tx.committed) return null;
  const onlineRef = m.ref(db, `rooms/${code}/host/online`);
  const offs = [
    onConnected(() => { m.onDisconnect(onlineRef).set(false); m.set(onlineRef, true); }),
    m.onValue(m.ref(db, `rooms/${code}/players`), (s) => onPlayers(s.val() || {})),
  ];
  return {
    publish(g) { return m.set(m.ref(db, `rooms/${code}/host/gj`), JSON.stringify(g)).catch(() => {}); },
    async close(removeRoom) {
      offs.forEach((f) => f());
      m.onDisconnect(onlineRef).cancel();
      if (removeRoom) await m.remove(m.ref(db, `rooms/${code}`)).catch(() => {});
      else await m.set(onlineRef, false).catch(() => {});
    },
  };
}

// 참가자: 방장 상태를 구독하고 내 입력을 쓴다.
export function joinRoom(code, onHost) {
  const { db, uid, m } = fb;
  const meRef = m.ref(db, `rooms/${code}/players/${uid}`);
  let last = null;
  const offs = [
    onConnected(() => { m.onDisconnect(meRef).remove(); if (last) m.set(meRef, last).catch(() => {}); }),
    m.onValue(m.ref(db, `rooms/${code}/host`), (s) => onHost(s.val()), () => onHost(null)),
  ];
  return {
    send(data) { last = data; return m.set(meRef, data).catch(() => {}); },
    async close() {
      offs.forEach((f) => f());
      m.onDisconnect(meRef).cancel();
      await m.remove(meRef).catch(() => {});
    },
  };
}
