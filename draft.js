// 자체전 팀 구성 상태 기계.
//
// 입출력이 없고 상태 객체만 바꾼다 — 서버는 저장·권한만 맡고, 규칙은 여기 모은다.
//
// 방식 (총무 확정 2026-10-16): 일요일 경기에서 두 감독이 감독 모드로 들어와
//   · 한 명씩 **번갈아** 고른다. 선공은 추첨(또는 총무 지정).
//   · **연령대 비율을 맞춘다.** 활동 회원 전체의 연령대 비율을 두 팀이 똑같이 나눠 갖도록,
//     한 팀은 어떤 연령대든 정원(그 연령대 활동 회원의 절반, 홀수면 올림)을 넘겨 가져갈 수 없다.
//   · 고를 수 있는 선수가 없는 쪽은 차례를 건너뛴다.
//   · 다 고르면(review) 두 감독이 각각 **최종 확정**을 누른다. 둘 다 확정하면 잠긴다(done).
//
//   phase:  setup → draft → review → done
const crypto = require('crypto');
const { FORMATION_BY_ID, cleanPieces } = require('./public/core');

const LOG_MAX = 150;
const COLOR_RE = /^#[0-9a-f]{6}$/i;
const UNKNOWN_BAND = '미상';

class RuleError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const fail = (m, s) => { throw new RuleError(m, s); };

const blankForm = () => ({ id: '4-2-3-1', pieces: {}, note: '', at: null });   // 기본은 4-2-3-1 (총무 확인 2026-10-24)

function initial() {
  return {
    v: 2,
    phase: 'setup',
    coaches: [null, null],
    names: ['A팀', 'B팀'],
    colors: ['#e4572e', '#2e86de'],
    teams: [[], []],                      // 팀원 (지명 순서). 감독이 맨 앞
    fixed: [[], []],                      // 고정팀 — 시작할 때 감독 다음에 미리 들어간다. 처음으로 되돌려도 남는다
    first: null,                          // 선공 팀
    turn: null,                           // 지금 고를 차례인 팀
    picks: [],                            // [{t, p, at}] — 되돌리기용
    confirmed: [false, false],            // 최종 확정
    balance: true,                        // 연령대 비율 맞춤 (연령대 정보가 있을 때만 작동)
    window: { from: null, to: null },     // 회원 포지션 입력 기간 (ISO). 둘 다 null이면 항상 열림
    formation: [blankForm(), blankForm()],   // 감독이 짜는 중인 것 (그 팀 감독·총무만 본다)
    published: [null, null],              // 감독이 게시한 것 — 회원에게는 이것만 보인다
    active: {},                           // 총무가 바꾼 활동/휴면 {이름: true|false}
    delegates: [[], []],                  // 감독이 위임한 사람들 — 팀마다 이름 배열 (감독과 같은 권한)
    log: [],
  };
}

function note(st, kind, text, ctx) {
  const t = (ctx && ctx.now ? ctx.now() : new Date()).toISOString();
  st.log.push({ t, n: st.picks.length, kind, text });
  if (st.log.length > LOG_MAX) st.log.splice(0, st.log.length - LOG_MAX);
}
const lab = (ctx, n) => (ctx && ctx.label ? ctx.label(n) : n);
const nowMs = ctx => (ctx && ctx.now ? ctx.now() : new Date()).getTime();

// ---------- 포지션 입력 기간 ----------
function windowState(st, ctx) {
  const w = st.window || {};
  const t = nowMs(ctx);
  if (w.from && t < Date.parse(w.from)) return 'before';
  if (w.to && t >= Date.parse(w.to)) return 'after';
  return 'open';
}
function setWindow(st, body, ctx) {
  const norm = v => {
    if (v == null || v === '') return null;
    const ms = Date.parse(String(v));
    if (!Number.isFinite(ms)) fail('날짜 형식이 올바르지 않습니다.');
    return new Date(ms).toISOString();
  };
  const from = norm(body && body.from), to = norm(body && body.to);
  if (from && to && Date.parse(from) >= Date.parse(to)) fail('시작이 마감보다 늦습니다.');
  st.window = { from, to };
  note(st, 'window', from || to ? '포지션 입력 기간을 변경했습니다.' : '포지션 입력 기간 제한을 해제했습니다 (항상 열림).', ctx);
  return st;
}

// ---------- 풀·연령대 ----------
// 아직 팀이 없는 활동 회원. 감독은 이미 자기 팀에 들어 있다. 시작 전에는 고정팀도 미리 뺀다.
function poolOf(st, ctx) {
  const taken = new Set([...st.teams[0], ...st.teams[1], ...st.coaches.filter(Boolean),
    ...(st.phase === 'setup' ? fixedOf(st).flat() : [])]);
  return ctx.roster.filter(n => !taken.has(n) && ctx.isActive(st, n));
}

const bandOf = (ctx, n) => (ctx.band && ctx.band(n)) || UNKNOWN_BAND;
const balanceOn = (st, ctx) => !!(ctx.ageOn && st.balance);

// 연령대별 전체 인원(활동 회원 = 두 팀 + 풀), 정원(절반 올림), 각 팀 현재 인원.
//
// 인원 균형: 홀수 연령대는 한 팀이 한 명 더 가져간다(정원까지 채운 팀 = "한 명 더" 쪽).
// 한 팀이 "한 명 더"를 가져가는 연령대는 홀수 연령대 수의 절반(올림)까지만 허용한다.
// 그래야 연령대마다 차이가 1명 이하이면서 팀 인원도 1명 이하로 맞는다.
function balanceInfo(st, ctx) {
  const rows = new Map();
  const row = b => { if (!rows.has(b)) rows.set(b, { band: b, total: 0, counts: [0, 0] }); return rows.get(b); };
  for (const n of [...st.teams[0], ...st.teams[1], ...poolOf(st, ctx)]) row(bandOf(ctx, n)).total++;
  for (const t of [0, 1]) for (const n of st.teams[t]) row(bandOf(ctx, n)).counts[t]++;
  const list = [...rows.values()]
    .map(r => ({ ...r, cap: Math.ceil(r.total / 2), odd: r.total % 2 === 1 }))
    .sort((a, b) => a.band.localeCompare(b.band, 'ko'));
  const k = list.filter(r => r.odd).length;
  const used = [0, 1].map(t => list.filter(r => r.odd && r.counts[t] === r.cap).length);
  return { rows: list, extraMax: Math.ceil(k / 2), used };
}
const balanceTable = (st, ctx) => balanceInfo(st, ctx).rows;

// 이 팀이 이 선수를 데려갈 수 없는 이유. 가능하면 null.
//   'band'  이 연령대 정원이 찼다
//   'extra' 이 선수를 데려가면 팀 인원이 상대보다 한 명 넘게 많아질 수 있다
function whyNot(st, ctx, team, name, info) {
  if (!balanceOn(st, ctx)) return null;
  const inf = info || balanceInfo(st, ctx);
  const r = inf.rows.find(x => x.band === bandOf(ctx, name));
  if (!r) return null;
  if (r.counts[team] >= r.cap) return 'band';
  if (r.odd && r.counts[team] + 1 === r.cap && inf.used[team] >= inf.extraMax) return 'extra';
  return null;
}
const canTake = (st, ctx, team, name, info) => whyNot(st, ctx, team, name, info) === null;
function hasChoice(st, ctx, team) {
  const info = balanceInfo(st, ctx);
  return poolOf(st, ctx).some(n => canTake(st, ctx, team, n, info));
}

// ---------- 고정팀 ----------
// 한 해 동안 팀이 정해진 회원. 감독은 나머지 활동 회원만 번갈아 선택한다 (단장 요청 2026-12-29).
// 이 필드가 생기기 전에 저장된 상태에는 없다.
const fixedOf = st => st.fixed || [[], []];
function setFixed(st, teams, ctx) {
  if (st.phase !== 'setup') fail('팀 구성이 시작된 뒤에는 고정팀을 변경할 수 없습니다. 먼저 처음으로 되돌려 주세요.', 409);
  if (!Array.isArray(teams) || teams.length !== 2 || teams.some(l => !Array.isArray(l) || l.some(n => typeof n !== 'string')))
    fail('두 팀의 명단을 입력해 주세요.');
  if (!st.coaches[0] || !st.coaches[1]) fail('먼저 감독 두 명을 정해 주세요.');
  // 감독은 시작할 때 저절로 들어가므로 명단에 함께 적었으면 뺀다.
  const next = teams.map((l, t) => [...new Set(l)].filter(n => n !== st.coaches[t]));
  checkFixed(st, next, ctx);
  st.fixed = next;
  note(st, 'fixed', next.flat().length
    ? `고정팀 저장: ${st.names[0]} ${next[0].length}명 · ${st.names[1]} ${next[1].length}명` : '고정팀을 비웠습니다.', ctx);
  return st;
}
function checkFixed(st, fixed, ctx) {
  const say = l => l.map(n => lab(ctx, n)).join(', ');
  const all = fixed.flat();
  const gone = all.filter(n => !ctx.roster.includes(n));
  if (gone.length) fail(`명부에 없는 이름입니다: ${gone.join(', ')}`);
  const twice = fixed[0].filter(n => fixed[1].includes(n));
  if (twice.length) fail(`두 팀에 모두 있는 이름입니다: ${say(twice)}`);
  const cross = [0, 1].flatMap(t => fixed[t].filter(n => n === st.coaches[1 - t]));
  if (cross.length) fail(`상대 팀 감독입니다: ${say(cross)}`);
  const off = all.filter(n => !ctx.isActive(st, n));
  if (off.length) fail(`휴면 회원입니다: ${say(off)}. 활동으로 변경한 뒤 저장해 주세요.`);
}

// ---------- 진행 ----------
function setup(st, body, ctx) {
  if (st.phase !== 'setup')
    fail('팀 구성이 시작된 뒤에는 감독을 변경할 수 없습니다. 먼저 처음으로 되돌려 주세요.', 409);
  const c = body && body.coaches;
  if (!Array.isArray(c) || c.length !== 2) fail('감독 두 명을 선택해 주세요.');
  if (c.some(n => !ctx.roster.includes(n))) fail('명부에 없는 이름입니다.');
  if (c[0] === c[1]) fail('감독 두 명은 서로 다른 사람이어야 합니다.');
  st.coaches = c.slice();
  st.delegates = [[], []];
  if (body.names != null) {
    const n = body.names;
    if (!Array.isArray(n) || n.length !== 2 ||
        n.some(s => typeof s !== 'string' || !s.trim() || s.trim().length > 12))
      fail('팀 이름은 1~12자로 두 개를 입력해 주세요.');
    if (n[0].trim() === n[1].trim()) fail('두 팀 이름이 같습니다.');
    st.names = n.map(s => s.trim());
  }
  if (body.colors != null) {
    const k = body.colors;
    if (!Array.isArray(k) || k.length !== 2 || k.some(s => !COLOR_RE.test(String(s))))
      fail('팀 색은 #RRGGBB 형식이어야 합니다.');
    st.colors = k.map(s => s.toLowerCase());
  }
  note(st, 'setup', `감독 지정: ${st.names[0]} ${lab(ctx, c[0])} · ${st.names[1]} ${lab(ctx, c[1])}`, ctx);
  return st;
}

function setBalance(st, on, ctx) {
  st.balance = !!on;
  note(st, 'balance', st.balance ? '연령대 비율 맞춤을 켰습니다.' : '연령대 비율 맞춤을 껐습니다.', ctx);
  return st;
}

// first: 0 | 1 | undefined(추첨)
function start(st, ctx, first) {
  if (st.phase !== 'setup') fail('이미 시작했습니다.', 409);
  if (!st.coaches[0] || !st.coaches[1]) fail('먼저 감독 두 명을 정해 주세요.');
  if (first != null && first !== 0 && first !== 1) fail('선공 값이 올바르지 않습니다.');
  const fixed = fixedOf(st).map((l, t) => l.filter(n => n !== st.coaches[t]));
  checkFixed(st, fixed, ctx);                 // 저장한 뒤에 감독이나 휴면이 바뀌었을 수 있다
  st.teams = [0, 1].map(t => [st.coaches[t], ...fixed[t]]);
  st.picks = [];
  st.confirmed = [false, false];
  st.formation = [blankForm(), blankForm()];
  st.published = [null, null];
  const drawn = first == null;
  st.first = drawn ? (ctx.rng ? ctx.rng() : crypto.randomInt(2)) : first;
  st.turn = st.first;
  st.phase = 'draft';
  note(st, 'start',
    `팀 구성을 시작합니다. 지명 가능한 선수 ${poolOf(st, ctx).length}명 · ` +
    `선공 ${st.names[st.first]} (${drawn ? '추첨' : '총무 지정'})`, ctx);
  if (!poolOf(st, ctx).length) toReview(st, ctx, '지명할 선수가 없어 바로 확정 단계로 넘어갑니다.');
  return st;
}

function toReview(st, ctx, why) {
  st.phase = 'review';
  st.turn = null;
  st.confirmed = [false, false];
  note(st, 'review', why || '모든 선수를 정했습니다. 두 감독이 최종 확정을 눌러 주세요.', ctx);
  return st;
}

// 마지막으로 고른 팀이 last. 차례를 다음 팀으로 넘긴다.
function advance(st, ctx, last) {
  if (!poolOf(st, ctx).length) return toReview(st, ctx);
  let next = 1 - last;
  if (!hasChoice(st, ctx, next)) {
    if (!hasChoice(st, ctx, last)) return toReview(st, ctx, '더 선택할 수 있는 선수가 없어 확정 단계로 넘어갑니다.');
    note(st, 'skip', `${st.names[next]}: 연령대 정원 때문에 선택할 수 있는 선수가 없어 차례를 건너뜁니다.`, ctx);
    next = last;
  }
  st.turn = next;
  return st;
}

function pick(st, team, player, ctx) {
  if (st.phase !== 'draft') fail('현재 선수를 선택할 수 없습니다.', 409);
  if (st.turn !== team) fail('상대 감독 차례입니다.', 409);
  if (!poolOf(st, ctx).includes(player))
    fail('선택할 수 없는 선수입니다. (이미 팀이 정해졌거나 휴면 회원입니다)');
  const why = whyNot(st, ctx, team, player);
  if (why === 'band')
    fail(`${bandOf(ctx, player)}는 이미 정원을 모두 채웠습니다. 연령대 비율을 맞추기 위해 이 선수는 상대 팀에서 선택합니다.`);
  if (why === 'extra')
    fail(`${bandOf(ctx, player)}를 더 선택하면 팀 인원이 상대보다 한 명 넘게 많아질 수 있어 선택할 수 없습니다. 다른 연령대를 선택해 주세요.`);
  st.teams[team].push(player);
  st.picks.push({ t: team, p: player, at: (ctx.now ? ctx.now() : new Date()).toISOString() });
  note(st, 'pick', `${st.picks.length}번째 · ${st.names[team]}: ${lab(ctx, player)}`, ctx);
  return advance(st, ctx, team);
}

// 방금 한 지명을 되돌린다. team이 있으면 그 팀이 마지막으로 지명한 경우에만(상대가 고르기 전).
// team이 null이면 총무.
function undo(st, team, ctx) {
  if (st.phase !== 'draft' && st.phase !== 'review') fail('되돌릴 수 없는 단계입니다.', 409);
  const last = st.picks[st.picks.length - 1];
  if (!last) fail('되돌릴 지명이 없습니다.');
  if (team != null && last.t !== team)
    fail('방금 지명은 상대 감독이 한 것입니다. 본인이 마지막으로 선택한 경우에만 되돌릴 수 있습니다.', 409);
  st.picks.pop();
  st.teams[last.t] = st.teams[last.t].filter(n => n !== last.p);
  dropPiece(st, last.t, last.p);
  st.phase = 'draft';
  st.confirmed = [false, false];
  st.turn = last.t;
  note(st, 'undo', `${st.names[last.t]}: ${lab(ctx, last.p)} 지명을 되돌렸습니다.`, ctx);
  return st;
}

function confirm(st, team, value, ctx) {
  if (st.phase !== 'review') fail('모든 선수를 정한 뒤에 확정할 수 있습니다.', 409);
  st.confirmed[team] = !!value;
  note(st, 'confirm', `${st.names[team]}: 최종 확정${value ? '' : ' 취소'}`, ctx);
  if (st.confirmed[0] && st.confirmed[1]) {
    st.phase = 'done';
    note(st, 'done', '두 감독이 최종 확정했습니다. 팀이 확정되었습니다.', ctx);
  }
  return st;
}

// 총무: 남은 선수가 있어도 여기서 마감하고 확정 단계로 간다 (불참자가 있을 때).
function finish(st, ctx) {
  if (st.phase !== 'draft') fail('진행 중일 때만 마감할 수 있습니다.', 409);
  return toReview(st, ctx, '총무가 선택을 마감했습니다. 두 감독이 최종 확정을 눌러 주세요.');
}

// 총무: 한 단계 되돌린다. done → review → draft.
function reopen(st, ctx) {
  if (st.phase === 'done') {
    st.phase = 'review';
    st.confirmed = [false, false];
    note(st, 'reopen', '확정을 취소했습니다.', ctx);
    return st;
  }
  if (st.phase === 'review') {
    if (!poolOf(st, ctx).length) fail('남은 선수가 없어 선택 단계로 돌아갈 수 없습니다. 지명을 되돌리거나 팀원을 제외해 주세요.');
    st.phase = 'draft';
    st.confirmed = [false, false];
    const a = st.teams[0].length, b = st.teams[1].length;
    st.turn = a === b ? (st.picks.length ? 1 - st.picks[st.picks.length - 1].t : st.first || 0) : (a < b ? 0 : 1);
    note(st, 'reopen', `선택 단계로 돌아갑니다. ${st.names[st.turn]} 차례.`, ctx);
    return st;
  }
  return fail('되돌릴 단계가 없습니다.', 409);
}

// 총무: 팀원 한 명을 풀로 돌려보낸다 (잘못 지명했거나 불참 통보).
function release(st, player, ctx) {
  for (const t of [0, 1]) {
    const i = st.teams[t].indexOf(player);
    if (i < 0) continue;
    if (st.coaches[t] === player) fail('감독은 팀에서 제외할 수 없습니다.');
    st.teams[t].splice(i, 1);
    st.picks = st.picks.filter(p => p.p !== player);
    dropPiece(st, t, player);
    note(st, 'release', `${st.names[t]}에서 ${lab(ctx, player)} 제외 (선수 목록으로 이동)`, ctx);
    if (st.phase === 'review' || st.phase === 'done') {
      st.phase = 'draft';
      st.confirmed = [false, false];
      st.turn = t;
    } else if (st.phase === 'draft' && !hasChoice(st, ctx, st.turn)) {
      st.turn = 1 - st.turn;
    }
    return st;
  }
  return fail('팀에 없는 선수입니다.');
}

// 감독(직책)·회장·총무: 선수 명단을 직접 고친다 (총무 요청 2026-12-24).
// to 가 0·1 이면 그 팀으로, null 이면 팀에서 뺀다. 확정한 뒤에도 되고, 확정이 풀리거나 다시 뽑기로 돌아가지 않는다.
// 뽑는 순서(picks)는 건드리지 않는다 — 다만 옮긴 선수의 지명 기록은 지워서 「되돌리기」가 엉뚱한 팀을 고치지 않게 한다.
function move(st, player, to, ctx) {
  if (st.phase === 'setup') fail('팀 나누기를 시작한 뒤에 명단을 수정할 수 있습니다.', 409);
  if (to !== null && to !== 0 && to !== 1) fail('팀을 알 수 없습니다.');
  const from = [0, 1].find(t => st.teams[t].includes(player));
  if (from === to || (from === undefined && to === null)) return st;         // 이미 그 자리다
  if (st.coaches.includes(player)) fail('감독은 팀을 옮기거나 제외할 수 없습니다.');
  if (from === undefined && !poolOf(st, ctx).includes(player)) fail('활동 회원만 팀에 추가할 수 있습니다.');
  if (from !== undefined) {
    st.teams[from] = st.teams[from].filter(n => n !== player);
    st.picks = st.picks.filter(p => p.p !== player);
    dropPiece(st, from, player);
    if (st.delegates) st.delegates[from] = st.delegates[from].filter(n => n !== player);
  }
  if (to !== null) st.teams[to].push(player);
  note(st, 'move', to === null ? `${st.names[from]}에서 ${lab(ctx, player)} 제외`
    : `${lab(ctx, player)}: ${from === undefined ? '팀 없음' : st.names[from]} → ${st.names[to]}`, ctx);
  if (st.phase === 'draft') {
    if (!poolOf(st, ctx).length) return toReview(st, ctx);
    if (!hasChoice(st, ctx, st.turn) && hasChoice(st, ctx, 1 - st.turn)) st.turn = 1 - st.turn;
  }
  return st;
}

function reset(st, ctx) {
  st.phase = 'setup';
  st.teams = [[], []];
  st.first = null;
  st.turn = null;
  st.picks = [];
  st.confirmed = [false, false];
  st.formation = [blankForm(), blankForm()];
  st.published = [null, null];
  note(st, 'reset', '팀 구성을 처음으로 되돌렸습니다.', ctx);
  return st;
}

function setActive(st, member, value, ctx) {
  if (!ctx.roster.includes(member)) fail('명부에 없는 이름입니다.');
  if (value === null) delete st.active[member];
  else if (typeof value === 'boolean') st.active[member] = value;
  else fail('활동/휴면 값이 올바르지 않습니다.');
  return st;
}

// 감독 위임 — 감독이 오지 못하거나 도움이 필요할 때 팀원에게 감독 기능을 넘긴다 (총무 확인 2026-10-24).
// 위임받은 사람은 그 팀의 감독과 같은 일을 한다: 선수 고르기·되돌리기·최종 확정·포메이션·팀 이름.
// 위임·해제는 그 팀 감독과 총무만 한다 — 위임받은 사람이 다시 넘기지는 못한다(board-routes.js).
// 이 필드가 생기기 전에 저장된 상태에는 없으니 항상 없을 수 있다고 보고 읽는다.
const DELEGATE_MAX = 3;
const delegatesOf = st => st.delegates || [[], []];

// 이 이름이 감독이거나 위임받은 팀. 아니면 -1.
function coachTeam(st, name) {
  if (!name) return -1;
  const c = st.coaches.indexOf(name);
  if (c >= 0) return c;
  const d = delegatesOf(st);
  return d[0].includes(name) ? 0 : d[1].includes(name) ? 1 : -1;
}

function delegate(st, team, name, on, ctx) {
  if (team !== 0 && team !== 1) fail('팀을 알 수 없습니다.');
  if (!st.coaches[team]) fail('감독이 정해진 뒤에 위임할 수 있습니다.', 409);
  if (!ctx.roster.includes(name)) fail('명부에 없는 이름입니다.');
  if (!st.delegates) st.delegates = [[], []];
  const list = st.delegates[team];
  if (on) {
    if (name === st.coaches[team]) fail('본인에게는 위임할 수 없습니다.');
    if (st.coaches.includes(name)) fail('상대 팀 감독에게는 위임할 수 없습니다.');
    if (st.delegates[1 - team].includes(name) || st.teams[1 - team].includes(name))
      fail('상대 팀 선수입니다. 우리 팀 팀원에게 위임해 주세요.');
    if (list.includes(name)) return st;                        // 이미 위임했다
    if (list.length >= DELEGATE_MAX) fail(`위임은 팀마다 ${DELEGATE_MAX}명까지입니다.`);
    list.push(name);
    note(st, 'delegate', `${st.names[team]}: ${lab(ctx, name)} 님에게 감독 기능을 위임했습니다.`, ctx);
  } else {
    const i = list.indexOf(name);
    if (i < 0) return st;
    list.splice(i, 1);
    note(st, 'delegate', `${st.names[team]}: ${lab(ctx, name)} 님의 위임을 해제했습니다.`, ctx);
  }
  return st;
}

// 팀 이름 바꾸기 — 각 감독이 자기 팀 이름을 정한다 (총무 확인 2026-10-24).
// 팀 구성이 시작된 뒤에도 된다(setup 은 시작 전에만 이름을 받는다). 상대 팀과 같으면 안 된다.
function rename(st, team, name, ctx) {
  if (team !== 0 && team !== 1) fail('팀을 알 수 없습니다.');
  const s = typeof name === 'string' ? name.trim() : '';
  if (!s || s.length > 12) fail('팀 이름은 1~12자로 입력해 주세요.');
  if (s === st.names[1 - team]) fail('상대 팀과 이름이 같습니다.');
  if (s === st.names[team]) return st;                       // 바뀐 것이 없다
  const before = st.names[team];
  st.names[team] = s;
  note(st, 'rename', `팀 이름: ${before} → ${s}`, ctx);
  return st;
}

// ---------- 게시 ----------
// 감독이 짜는 동안은 회원에게 보이지 않고, 「게시」를 눌러야 그때 모습이 보인다 (총무 요청 2026-12-24).
// 게시한 뒤에 고치면 회원은 전에 게시한 것을 계속 보고, 다시 게시하면 바뀐다.
//
// published 가 아예 없는 상태는 이 기능이 생기기 전에 저장된 것이다. 그때는 저장이 곧 공개였으니
// 이미 짜 둔 포메이션은 게시된 것으로 본다 — 안 그러면 회원이 보던 팀이 갑자기 사라진다.
const copyForm = f => ({ id: f.id, pieces: { ...f.pieces }, note: f.note || '', at: f.at || null });
const publishedOf = st => st.published
  || st.formation.map(f => (Object.keys(f.pieces || {}).length ? copyForm(f) : null));
function dropPiece(st, t, name) {
  st.published = publishedOf(st);
  delete st.formation[t].pieces[name];
  if (st.published[t]) delete st.published[t].pieces[name];
}
function publish(st, team, ctx) {
  const f = st.formation[team];
  if (st.phase === 'setup') fail('팀이 정해진 뒤에 게시할 수 있습니다.', 409);
  if (!Object.keys(f.pieces).length) fail('선수를 한 명 이상 필드에 배치한 뒤 게시해 주세요.');
  st.published = publishedOf(st);
  st.published[team] = { ...copyForm(f), at: (ctx.now ? ctx.now() : new Date()).toISOString() };
  note(st, 'publish', `${st.names[team]}: 포메이션을 게시했습니다.`, ctx);
  return st;
}
// 게시한 뒤에 바뀐 것이 있는지. 말 순서는 따지지 않는다.
const shape = f => JSON.stringify([f.id, f.note || '', Object.entries(f.pieces).map(([n, p]) => [n, p.x, p.y]).sort()]);
function publishState(st, team) {
  const p = publishedOf(st)[team];
  return { at: p ? p.at : null, changed: !!p && shape(p) !== shape(st.formation[team]) };
}

// 포메이션·말 위치·작전 메모 저장. 팀 구성 중에도 미리 짜 둘 수 있다.
function setFormation(st, team, body, ctx) {
  if (st.phase === 'setup') fail('팀이 정해진 뒤에 포메이션을 구성할 수 있습니다.', 409);
  const cur = st.formation[team];
  const id = body.formation == null ? cur.id : String(body.formation);
  if (!FORMATION_BY_ID[id]) fail('없는 포메이션입니다.');
  let pieces;
  try {
    pieces = cleanPieces(body.pieces == null ? cur.pieces : body.pieces, st.teams[team]);
  } catch (e) { fail(e.message); }
  const memo = body.note == null ? cur.note : String(body.note).slice(0, 300);
  st.published = publishedOf(st);              // 게시 전 시절의 상태면, 덮기 전에 보이던 것을 붙잡아 둔다
  st.formation[team] = { id, pieces, note: memo, at: (ctx.now ? ctx.now() : new Date()).toISOString() };
  return st;
}

module.exports = {
  RuleError, UNKNOWN_BAND, initial, poolOf, balanceInfo, balanceTable, balanceOn, whyNot, canTake, bandOf,
  windowState, setWindow, setBalance, setup, start, pick, undo, confirm, finish, reopen,
  setFixed, fixedOf, release, move, reset, setActive, setFormation, publish, publishedOf, publishState, rename, coachTeam, delegate, DELEGATE_MAX,
};
