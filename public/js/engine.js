// ===== 시간 경매 엔진 (DOM 없음, 시간은 호출자가 넣는다) =====
// 시간 단위: 남은 시간·입찰은 0.1초(ds) 정수, 시각 t는 ms.
const TA = (() => {
  const RESULT_MS = 4000;

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const clone = (o) => JSON.parse(JSON.stringify(o));

  // settings: {T: 초, R: 라운드, ready: 준비 카운트다운 초}
  // seats: [{name, kind:'h'|'c', level?}]
  function setup(settings, seats) {
    const n = seats.length;
    if (n < 2 || n > 8) throw new Error('인원은 2~8명');
    return {
      settings: { T: settings.T, R: settings.R, ready: settings.ready },
      seats: seats.map((s) => ({ name: s.name, kind: s.kind, level: s.level || null })),
      round: 1, phase: 'ready',
      remaining: Array(n).fill(Math.round(settings.T * 10)),
      scores: Array(n).fill(0),
      holds: Array(n).fill(false),
      absent: Array(n).fill(false),
      reports: Array(n).fill(null), // null=미보고, -1=불참, ds=투입 시간
      cdEnd: 0, bidStart: 0, resEnd: 0,
      history: [], // {round, spent[], abstain[], winners[]}
      over: false, endReason: null,
    };
  }

  function maybeStart(s, t) {
    if (s.phase !== 'ready') return;
    const present = s.seats.map((_, i) => i).filter((i) => !s.absent[i]);
    if (present.length === 0) return;
    if (present.every((i) => s.holds[i])) {
      s.phase = 'countdown';
      s.cdEnd = t + s.settings.ready * 1000;
      s.reports = s.reports.map(() => null);
      s.absent.forEach((a, i) => { if (a) s.reports[i] = -1; });
    }
  }

  function maybeResolve(s, t) {
    if (s.phase !== 'bid' || s.reports.some((r) => r === null)) return;
    const spent = s.reports.map((r) => (r < 0 ? 0 : r));
    const max = Math.max(...spent);
    const winners = max > 0 ? spent.map((v, i) => (v === max ? i : -1)).filter((i) => i >= 0) : [];
    winners.forEach((i) => s.scores[i]++);
    spent.forEach((v, i) => { s.remaining[i] -= v; });
    s.history.push({ round: s.round, spent, abstain: s.reports.map((r) => r < 0), winners });
    s.phase = 'result';
    s.resEnd = t + RESULT_MS;
  }

  function advance(s) {
    if (s.round >= s.settings.R) { s.phase = 'over'; s.over = true; s.endReason = 'rounds'; return; }
    if (s.remaining.every((r) => r <= 0)) { s.phase = 'over'; s.over = true; s.endReason = 'time'; return; }
    s.round++;
    s.phase = 'ready';
    s.reports = s.reports.map(() => null);
  }

  // ev: {type:'hold', seat, on, t} | {type:'report', seat, r, v, t} | {type:'absent', seat, on, t} | {type:'tick', t}
  function step(state, ev) {
    if (state.over) return state;
    const s = clone(state);
    const t = ev.t;
    const okSeat = (i) => Number.isInteger(i) && i >= 0 && i < s.seats.length;
    switch (ev.type) {
      case 'hold':
        if (!okSeat(ev.seat)) return state;
        s.holds[ev.seat] = !!ev.on;
        maybeStart(s, t);
        break;
      case 'absent':
        if (!okSeat(ev.seat)) return state;
        s.absent[ev.seat] = !!ev.on;
        if (ev.on) {
          s.holds[ev.seat] = false;
          if ((s.phase === 'countdown' || s.phase === 'bid') && s.reports[ev.seat] === null) s.reports[ev.seat] = -1;
        }
        maybeStart(s, t);
        maybeResolve(s, t);
        break;
      case 'report': {
        if (!okSeat(ev.seat) || ev.r !== s.round) return state;
        if (s.phase !== 'countdown' && s.phase !== 'bid') return state;
        if (s.reports[ev.seat] !== null) return state;
        let v = Number(ev.v);
        if (!Number.isFinite(v)) return state;
        if (s.phase === 'countdown' && v >= 0) return state; // 카운트다운 중엔 불참만 가능
        if (v < 0 || s.remaining[ev.seat] <= 0) v = -1;
        else v = Math.max(0, Math.min(Math.floor(v), s.remaining[ev.seat]));
        s.reports[ev.seat] = v;
        maybeResolve(s, t);
        break;
      }
      case 'tick':
        if (s.phase === 'countdown' && t >= s.cdEnd) {
          s.phase = 'bid';
          s.bidStart = t;
          s.remaining.forEach((r, i) => { if (r <= 0 && s.reports[i] === null) s.reports[i] = -1; });
          maybeResolve(s, t);
        } else if (s.phase === 'result' && t >= s.resEnd) {
          advance(s);
          maybeStart(s, t);
        }
        break;
      default:
        return state;
    }
    return s;
  }

  // 순위: 승점 높은 순 → 같으면 남은 시간 많은 순 → 둘 다 같으면 같은 순위
  function ranking(scores, remaining) {
    const order = scores.map((_, i) => i).sort((a, b) => scores[b] - scores[a] || remaining[b] - remaining[a] || a - b);
    const rank = [];
    order.forEach((i, k) => {
      const p = order[k - 1];
      rank[i] = k > 0 && scores[p] === scores[i] && remaining[p] === remaining[i] ? rank[p] : k + 1;
    });
    return { order, rank };
  }

  function result(s) {
    const { rank } = ranking(s.scores, s.remaining);
    return {
      winners: rank.map((r, i) => (r === 1 ? i : -1)).filter((i) => i >= 0), rank,
      scores: s.scores.slice(), remaining: s.remaining.slice(), reason: s.endReason,
    };
  }

  // ===== 컴퓨터: 공개 정보 + 자기 남은 시간만 사용 =====
  // pub: {round, R, T(ds), scores[], seat}, rem: 자기 남은 ds
  function aiDecide(pub, rem, level, rng) {
    if (rem <= 0) return -1;
    const clamp = (v) => Math.max(1, Math.min(rem, Math.round(v)));
    const left = pub.R - pub.round + 1;
    const fair = pub.T / pub.R;
    if (level === 'easy') {
      if (rng() < 0.2) return -1;
      return clamp(rng() * Math.min(rem, fair * 1.8));
    }
    if (left === 1) return rem; // 마지막 라운드는 전부
    const per = rem / left;
    if (level === 'normal') {
      if (rng() < 0.15) return -1;
      return clamp(per * (0.5 + rng() * 1.1));
    }
    // hard
    const me = pub.scores[pub.seat];
    const lead = Math.max(...pub.scores.filter((_, i) => i !== pub.seat));
    const behind = lead - me;
    if (behind > left) return rng() < 0.5 ? -1 : clamp(per * 0.4); // 역전 불가: 아껴 둠
    if (left > 2 && rng() < 0.3) return -1; // 아껴서 뒤에 몰아 쓰기
    let f = 1.0 + rng() * 0.9;
    if (behind > 0) f *= 1.2;
    if (behind < 0) f *= 0.9;
    if (left === 2) f = Math.max(f, 1.1);
    return clamp(per * f);
  }

  // ===== 호스트: 엔진 + 컴퓨터 일정 관리 =====
  class Host {
    constructor(state, seed, aiMem) {
      this.s = state;
      this.rng = mulberry32(seed >>> 0);
      this.ai = aiMem || {};
    }
    start(t) { this.onPhase(t); } // 첫 라운드 준비 단계 컴퓨터 일정
    apply(ev) {
      const prev = this.s;
      this.s = step(this.s, ev);
      if (prev.phase !== this.s.phase || prev.round !== this.s.round) this.onPhase(ev.t);
    }
    onPhase(t) {
      const s = this.s;
      s.seats.forEach((seat, i) => {
        if (seat.kind !== 'c') return;
        const m = (this.ai[i] = this.ai[i] || {});
        if (s.phase === 'ready') {
          Object.keys(m).forEach((k) => delete m[k]);
          m.holdAt = t + 300 + this.rng() * 1500;
        } else if (s.phase === 'countdown') {
          const d = aiDecide({ round: s.round, R: s.settings.R, T: s.settings.T * 10, scores: s.scores, seat: i },
            s.remaining[i], seat.level || 'normal', this.rng);
          if (d < 0) m.abstainAt = t + this.rng() * s.settings.ready * 800;
          else m.target = d;
        } else if (s.phase === 'bid') {
          if (m.target != null && s.reports[i] === null) m.releaseAt = t + m.target * 100;
        }
      });
    }
    tick(t) {
      const s = this.s;
      s.seats.forEach((seat, i) => {
        if (seat.kind !== 'c') return;
        const m = this.ai[i]; if (!m) return;
        if (m.holdAt && t >= m.holdAt) { delete m.holdAt; this.apply({ type: 'hold', seat: i, on: true, t }); }
        if (m.abstainAt && t >= m.abstainAt) {
          delete m.abstainAt;
          this.apply({ type: 'report', seat: i, r: this.s.round, v: -1, t });
          this.apply({ type: 'hold', seat: i, on: false, t });
        }
        if (m.releaseAt && t >= m.releaseAt) {
          delete m.releaseAt;
          this.apply({ type: 'report', seat: i, r: this.s.round, v: m.target, t });
          this.apply({ type: 'hold', seat: i, on: false, t });
        }
      });
      this.apply({ type: 'tick', t });
    }
  }

  return { setup, step, result, ranking, aiDecide, Host, mulberry32, RESULT_MS };
})();
if (typeof module !== "undefined") module.exports = TA;
if (typeof window !== "undefined") window.TA = TA;
