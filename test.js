const TA = require('./public/js/engine.js');
const assert = (c, m) => { if (!c) throw new Error(m); };

function checkInv(s, T) {
  s.remaining.forEach((r, i) => {
    assert(r >= 0, 'remaining<0');
    const spent = s.history.reduce((a, h) => a + h.spent[i], 0);
    assert(spent + r === T * 10, `시간 보존 실패 seat ${i}`);
  });
  const wins = s.history.reduce((a, h) => a + h.winners.length, 0);
  assert(wins === s.scores.reduce((a, b) => a + b, 0), '점수 합 불일치');
  s.history.forEach((h) => {
    if (h.winners.length) {
      const mx = Math.max(...h.spent);
      h.winners.forEach((w) => assert(h.spent[w] === mx && !h.abstain[w], '승자 판정 오류'));
    } else assert(Math.max(...h.spent) === 0, '승자 없음 오류');
  });
  assert(s.round <= s.settings.R, '라운드 초과');
}

// 1) 무작위 퍼징: 사람 좌석에 무작위 이벤트 (지연·중복·잘못된 보고 포함)
let games = 0;
for (let n = 2; n <= 8; n++) {
  for (let g = 0; g < 200; g++) {
    const rng = TA.mulberry32(n * 1000 + g);
    const T = 5 + Math.floor(rng() * 60), R = 1 + Math.floor(rng() * 12);
    const nc = Math.floor(rng() * n);
    const seats = Array.from({ length: n }, (_, i) => ({ name: 'P' + i, kind: i < n - nc ? 'h' : 'c', level: ['easy', 'normal', 'hard'][i % 3] }));
    const host = new TA.Host(TA.setup({ T, R, ready: 1 + Math.floor(rng() * 5) }, seats), g); host.start(1_000_000);
    let t = 1_000_000, steps = 0;
    const humanRem = Array(n).fill(T * 10);
    while (!host.s.over) {
      if (++steps > 200000) throw new Error(`종료되지 않음 n=${n} g=${g} phase=${host.s.phase}`);
      t += 20 + Math.floor(rng() * 300);
      const s = host.s;
      for (let i = 0; i < n - nc; i++) {
        const x = rng();
        if (s.phase === 'ready' && x < 0.3) host.apply({ type: 'hold', seat: i, on: true, t });
        else if (s.phase === 'ready' && x < 0.33) host.apply({ type: 'hold', seat: i, on: false, t });
        else if (s.phase === 'countdown' && x < 0.05) host.apply({ type: 'report', seat: i, r: s.round, v: -1, t });
        else if (s.phase === 'bid' && x < 0.08) host.apply({ type: 'report', seat: i, r: s.round, v: Math.floor(rng() * 400) - 20, t });
        else if (x > 0.995) host.apply({ type: 'report', seat: i, r: s.round + 1, v: 5, t }); // 엉뚱한 라운드
        else if (x > 0.993) host.apply({ type: 'absent', seat: i, on: true, t });
        else if (x > 0.990) host.apply({ type: 'absent', seat: i, on: false, t });
      }
      host.tick(t);
      checkInv(host.s, T);
    }
    games++;
  }
}
console.log('퍼징 통과:', games, '판');

// 2) 시나리오: 동시 해제 → 모두 1점, 불참·시간 소진
{
  let s = TA.setup({ T: 10, R: 3, ready: 3 }, [{ name: 'A', kind: 'h' }, { name: 'B', kind: 'h' }, { name: 'C', kind: 'h' }]);
  const ev = (e) => (s = TA.step(s, e));
  [0, 1].forEach((i) => ev({ type: 'hold', seat: i, on: true, t: 0 }));
  assert(s.phase === 'ready', '전원 누르기 전엔 시작 안 함');
  ev({ type: 'hold', seat: 2, on: true, t: 100 });
  assert(s.phase === 'countdown' && s.cdEnd === 3100, '카운트다운 시작');
  ev({ type: 'report', seat: 2, r: 1, v: 30, t: 200 });
  assert(s.reports[2] === null, '카운트다운 중 입찰 무시');
  ev({ type: 'report', seat: 2, r: 1, v: -1, t: 200 }); // C 불참
  ev({ type: 'tick', t: 3100 });
  assert(s.phase === 'bid', '입찰 시작');
  ev({ type: 'report', seat: 0, r: 1, v: 42, t: 7300 });
  ev({ type: 'report', seat: 1, r: 1, v: 42, t: 7300 });
  assert(s.phase === 'result', '결과');
  [0, 1, 2].forEach((i) => ev({ type: 'hold', seat: i, on: false, t: 7300 }));
  assert(s.scores.join() === '1,1,0', '동시 해제 → 둘 다 1점: ' + s.scores);
  assert(s.remaining.join() === '58,58,100', '시간 차감: ' + s.remaining);
  ev({ type: 'tick', t: 7300 + TA.RESULT_MS });
  assert(s.phase === 'ready' && s.round === 2, '다음 라운드');
  // 2라운드: A가 시간 초과 입찰 → 남은 시간으로 잘림, B 0초
  [0, 1, 2].forEach((i) => ev({ type: 'hold', seat: i, on: true, t: 20000 }));
  ev({ type: 'tick', t: 23000 });
  ev({ type: 'report', seat: 0, r: 2, v: 999, t: 24000 });
  ev({ type: 'report', seat: 1, r: 2, v: 0, t: 24000 });
  ev({ type: 'report', seat: 2, r: 2, v: 10, t: 24000 });
  [0, 1, 2].forEach((i) => ev({ type: 'hold', seat: i, on: false, t: 24000 }));
  assert(s.remaining[0] === 0 && s.scores[0] === 2, '잘림 + 승리');
  ev({ type: 'tick', t: 40000 });
  // 3라운드: A 소진 → 자동 불참
  [0, 1, 2].forEach((i) => ev({ type: 'hold', seat: i, on: true, t: 41000 }));
  ev({ type: 'tick', t: 44000 });
  assert(s.reports[0] === -1, '소진 플레이어 자동 불참');
  ev({ type: 'report', seat: 0, r: 3, v: 50, t: 44100 });
  assert(s.reports[0] === -1, '소진 후 입찰 불가');
  ev({ type: 'absent', seat: 1, on: true, t: 44200 });
  ev({ type: 'report', seat: 2, r: 3, v: 0, t: 44300 });
  assert(s.history[2].winners.length === 0, '전원 0초 → 승자 없음');
  ev({ type: 'tick', t: 60000 });
  assert(s.over && s.endReason === 'rounds', '종료');
  assert(TA.result(s).winners.join() === '0', '최종 승자 A');
  console.log('시나리오 통과');
}

// 3) 결정성
{
  const run = () => {
    const seats = [0, 1, 2, 3].map((i) => ({ name: 'C' + i, kind: 'c', level: 'hard' }));
    const h = new TA.Host(TA.setup({ T: 60, R: 6, ready: 2 }, seats), 7); h.start(0);
    let t = 0; while (!h.s.over) { t += 50; h.tick(t); }
    return JSON.stringify(h.s);
  };
  assert(run() === run(), '결정성 실패');
  console.log('결정성 통과');
}

// 4) AI 대 AI 승률 (전부 컴퓨터, 4인)
for (const [a, b] of [['hard', 'easy'], ['hard', 'normal'], ['normal', 'easy']]) {
  let wa = 0, wb = 0;
  for (let g = 0; g < 400; g++) {
    const seats = [0, 1, 2, 3].map((i) => ({ name: 'C' + i, kind: 'c', level: (i + g) % 2 ? a : b }));
    const h = new TA.Host(TA.setup({ T: 120, R: 8, ready: 1 }, seats), g + 99); h.start(0);
    let t = 0; while (!h.s.over) { t += 100; h.tick(t); }
    const w = TA.result(h.s).winners;
    w.forEach((i) => (seats[i].level === a ? wa++ : wb++));
  }
  console.log(`${a} vs ${b}: ${wa} : ${wb}`);
}

// 5) 순위: 승점 → 남은 시간 → 같으면 같은 순위
{
  const { order, rank } = TA.ranking([2, 3, 2, 0, 2], [50, 0, 120, 300, 50]);
  assert(order.join() === '1,2,0,4,3', '순위 순서: ' + order);
  assert(rank.join() === '3,1,2,5,3', '순위 번호: ' + rank);
  let s = TA.setup({ T: 10, R: 1, ready: 2 }, [{ name: 'A', kind: 'h' }, { name: 'B', kind: 'h' }, { name: 'C', kind: 'h' }]);
  s.scores = [1, 1, 0]; s.remaining = [20, 70, 100]; s.over = true;
  assert(TA.result(s).winners.join() === '1', '동점 → 남은 시간 많은 B 우승');
  s.remaining = [70, 70, 100];
  assert(TA.result(s).winners.join() === '0,1', '승점·시간 모두 같으면 공동 우승');
  console.log('순위 규칙 통과');
}
