// 간단 골·도움 기록: 규칙 · 순위표 합산 · API.  실행: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const Q = require('../quick-rules');
const R = require('../match-rules');

const ROSTER = ['가', '나', '다', '라', '마'];
const mk = (over = {}) => R.setMeta(R.blank(), { date: '2026-12-20', label: 1, ...over });

test('간단 기록 규칙: 날짜·명부·개수(0~20 정수)를 검사한다', () => {
  assert.deepEqual(
    Q.cleanDoc({ date: '2026-12-27', players: [{ member: '가', goals: 2, assists: 1 }, { member: '나', goals: 0, assists: 0 }] }, ROSTER),
    { date: '2026-12-27', players: [{ member: '가', goals: 2, assists: 1 }, { member: '나', goals: 0, assists: 0 }] });
  assert.equal(Q.cleanDoc({ date: '2026-12-27', players: [] }, ROSTER).players.length, 0);
  assert.throws(() => Q.cleanDoc({ date: '2026-02-30', players: [] }, ROSTER), /날짜/);
  assert.throws(() => Q.cleanDoc({ date: '2026-12-27', players: [{ member: '없음', goals: 1 }] }, ROSTER), /명부에 없는/);
  assert.throws(() => Q.cleanDoc({ date: '2026-12-27', players: [{ member: '가' }, { member: '가' }] }, ROSTER), /두 번/);
  assert.throws(() => Q.cleanDoc({ date: '2026-12-27', players: [{ member: '가', goals: -1 }] }, ROSTER), /골은/);
  assert.throws(() => Q.cleanDoc({ date: '2026-12-27', players: [{ member: '가', goals: 1.5 }] }, ROSTER), /골은/);
  assert.throws(() => Q.cleanDoc({ date: '2026-12-27', players: [{ member: '가', assists: 99 }] }, ROSTER), /도움은/);
});

test('순위표: 간단 기록이 있는 날은 간단 기록으로 세고, 그 날 자세한 경기 기록은 세지 않는다', () => {
  const m = mk({ date: '2026-12-20' });
  R.setLineup(m, [{ member: '가', team: 0, pos: 'ST' }, { member: '나', team: 1, pos: 'GK' }], ROSTER);
  R.addEvent(m, { team: 0, scorer: '가', assist: '나' }, ROSTER);
  const quick = [
    { date: '2026-12-20', kind: 'scrimmage', players: [{ member: '나', goals: 2, assists: 0 }, { member: '가', goals: 0, assists: 1 }, { member: '다', goals: 0, assists: 0 }] },
    { date: '2026-12-27', kind: 'scrimmage', players: [{ member: '가', goals: 1, assists: 1 }] },
  ];
  const all = [{ ...m, id: 1 }];
  const st = Object.fromEntries(R.playerStats(all, {}, quick).map(x => [x.member, x]));
  assert.deepEqual([st.가.goals, st.가.assists, st.가.points, st.가.apps, st.가.minutes], [1, 2, 3, 2, 0]);
  assert.deepEqual([st.나.goals, st.나.assists, st.나.points, st.나.apps], [2, 0, 2, 1]);
  assert.deepEqual([st.다.apps, st.다.goals], [1, 0]);
  // 연도·종류 거르기
  assert.equal(R.playerStats(all, { year: '2027' }, quick).length, 0);
  assert.equal(R.playerStats(all, { year: '2026' }, quick).find(x => x.member === '나').goals, 2);
  assert.equal(R.playerStats(all, { kind: 'opponent' }, quick).length, 0);
  // 순위는 공격포인트 순 (가 3점 · 나 2점)
  assert.deepEqual(R.playerStats(all, {}, quick).map(x => x.member).slice(0, 2), ['가', '나']);
  // 개인 경기 목록: 간단 기록 날은 한 줄, 그날 자세한 경기 기록은 건너뛴다
  assert.deepEqual(R.playerGames(all, '가', quick).map(x => [x.date, x.goals, x.assists, !!x.quick]),
    [['2026-12-27', 1, 1, true], ['2026-12-20', 0, 1, true]]);
});

// ---------- API ----------
async function serve() {
  const app = express();
  app.use(express.json());
  const cfg = new Map();
  const quickStore = require('../quick-store')(null);
  const eventStore = require('../event-store')(null);
  const matchStore = require('../match-store')(null);
  const boardState = { coaches: ['가', null], delegates: [[], []], teams: [['가', '나'], ['다']], names: ['청', '백'], formation: [] };
  const fails = new Map();
  require('../match-routes')(app, {
    store: matchStore,
    quickStore, eventStore,
    numbers: async () => ({ 가: 7, 나: 10, 다: 3 }),
    settings: { get: async k => cfg.get(k) ?? null, set: async (k, v) => { cfg.set(k, v); } },
    boardStore: { state: async () => structuredClone(boardState) },
    ROSTER, ROSTER_VIEW: ROSTER.map(v => ({ v, label: v })), LABELS: {},
    AUTH: {}, NEED_CODE: false,
    codeOk: () => true,
    guard: (req, res) => (req.query.key === 'K' ? true : (res.status(403).json({ error: 'no' }), false)),
    tooMany: () => false, noteFail: () => {}, fails,
    IS_PROD: false, HL_KEY: 'HL',
  });
  const srv = app.listen(0);
  await new Promise(r => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (method, path, body, headers = {}) => {
    const r = await fetch(base + path, {
      method, headers: { 'content-type': 'application/json', ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json() };
  };
  return { srv, call, eventStore, matchStore };
}

async function seedVote(eventStore, date) {
  const ev = await eventStore.create({ date, time: '07:00', place: '운동장', kind: 'practice', title: '', note: '', status: 'open' });
  await eventStore.reply(ev.id, '나', { s: 'yes', at: '2026-12-20T10:00:00Z' });
  await eventStore.reply(ev.id, '다', { s: 'yes', at: '2026-12-20T10:01:00Z' });
  await eventStore.reply(ev.id, '라', { s: 'no', at: '2026-12-20T10:02:00Z' });
  return ev;
}

test('API: 간단 기록 — 참석 투표자만 등번호 순으로 불러오고, 기록원만 저장한다', async t => {
  const { srv, call, eventStore } = await serve();
  t.after(() => srv.close());
  await seedVote(eventStore, '2026-12-13');

  let r = await call('GET', '/api/match-goals');
  assert.equal(r.status, 200);
  assert.equal(r.body.date, '2026-12-13');                 // 오늘 일정이 없으면 가장 최근 지난 일정
  assert.equal(r.body.kind, 'scrimmage');
  assert.equal(r.body.event.title, '자체전');
  assert.deepEqual(r.body.players.map(p => [p.member, p.number, p.goals, p.assists, p.added]),
    [['다', 3, 0, 0, false], ['나', 10, 0, 0, false]]);       // 참석(나·다)만, 등번호 순. 불참(라)은 빠진다
  assert.equal(r.body.saved, null);
  assert.ok(r.body.members.some(m => m.member === '마'));
  assert.deepEqual(r.body.dates.map(d => [d.date, d.yes, d.saved]), [['2026-12-13', 2, false]]);

  // 기록원이 아니면 저장이 막힌다
  r = await call('POST', '/api/match-goals', { who: { name: '나' }, date: '2026-12-13', players: [{ member: '나', goals: 1, assists: 0 }] });
  assert.equal(r.status, 403);

  // 잘못된 값은 400
  r = await call('POST', '/api/match-goals', { who: { name: '가' }, date: '2026-12-13', players: [{ member: '없는사람', goals: 1 }] });
  assert.equal(r.status, 400);
  r = await call('POST', '/api/match-goals', { who: { name: '가' }, date: '2026-12-13', players: [{ member: '나' }, { member: '나', goals: 1 }] });
  assert.equal(r.status, 400);

  // 기록원(감독)이 저장: 투표에 없던 '마'를 추가해 넣는다
  r = await call('POST', '/api/match-goals', {
    who: { name: '가' }, date: '2026-12-13',
    players: [{ member: '나', goals: 2, assists: 0 }, { member: '다', goals: 0, assists: 1 }, { member: '마', goals: 1, assists: 0 }],
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.ok(r.body.saved && r.body.saved.at);
  assert.equal(r.body.saved.byLabel, '가');
  assert.deepEqual(r.body.players.map(p => [p.member, p.goals, p.assists, p.added]),
    [['다', 0, 1, false], ['나', 2, 0, false], ['마', 1, 0, true]]);

  // 다시 열어도 저장한 값 그대로 (추가한 선수 표시도 남는다)
  r = await call('GET', '/api/match-goals?date=2026-12-13');
  assert.deepEqual(r.body.players.map(p => [p.member, p.goals, p.assists, p.added]),
    [['다', 0, 1, false], ['나', 2, 0, false], ['마', 1, 0, true]]);
  assert.equal(r.body.dates[0].saved, true);

  // 순위표·개인 기록에 바로 반영된다
  r = await call('GET', '/api/match-stats?year=2026');
  const st = Object.fromEntries(r.body.rows.map(x => [x.member, x]));
  assert.deepEqual([st.나.goals, st.나.assists, st.나.points, st.나.apps], [2, 0, 2, 1]);
  assert.deepEqual([st.마.goals, st.마.points, st.마.apps], [1, 1, 1]);
  assert.deepEqual([st.다.assists, st.다.points], [1, 1]);
  assert.equal(r.body.matches, 1);
  r = await call('GET', '/api/match-stats/player?name=' + encodeURIComponent('나'));
  assert.deepEqual([r.body.goals, r.body.assists, r.body.apps], [2, 0, 1]);
  assert.deepEqual(r.body.games.map(g => [g.date, g.quick, g.goals, g.assists]), [['2026-12-13', true, 2, 0]]);

  // 시즌은 해마다 나뉜다. latest 는 기록이 있는 가장 최근 해다
  await call('POST', '/api/match-goals?key=K', { date: '2025-12-14', players: [{ member: '나', goals: 5 }] });
  const mine = async y => (await call('GET', `/api/match-stats/player?year=${y}&name=` + encodeURIComponent('나'))).body;
  assert.deepEqual([(await mine('latest')).year, (await mine('latest')).goals, (await mine('2025')).goals, (await mine('')).goals], ['2026', 2, 5, 7]);
  assert.ok((await mine('latest')).years.includes('2025'));
  r = await call('GET', '/api/matches?year=latest');
  assert.deepEqual([r.body.year, r.body.quick.map(q => q.date)], ['2026', ['2026-12-13']]);
  await call('POST', '/api/match-goals/clear?key=K', { date: '2025-12-14' });

  // 지우기는 저장과 같은 권한 — 일반 회원은 막히고, 기록원(자체전 감독 '가')은 지울 수 있다
  r = await call('POST', '/api/match-goals/clear', { who: { name: '나' }, date: '2026-12-13' });
  assert.equal(r.status, 403);
  r = await call('POST', '/api/match-goals/clear', { who: { name: '가' }, date: '2026-12-13' });
  assert.equal(r.status, 200);
  assert.equal(r.body.saved, null);
  assert.deepEqual(r.body.players.map(p => p.member), ['다', '나']);
  r = await call('GET', '/api/match-stats?year=2026');
  assert.equal(r.body.rows.length, 0);

  // 다시 저장하면 순위표에 오르고, 총무 열쇠로도 지울 수 있다
  r = await call('POST', '/api/match-goals', { who: { name: '가' }, date: '2026-12-13', players: [{ member: '나', goals: 1 }] });
  assert.equal(r.status, 200);
  r = await call('GET', '/api/match-stats?year=2026');
  assert.equal(r.body.rows.length, 1);
  r = await call('POST', '/api/match-goals/clear?key=K', { date: '2026-12-13' });
  assert.equal(r.status, 200);
  r = await call('GET', '/api/match-stats?year=2026');
  assert.equal(r.body.rows.length, 0);

  // 선수 0명짜리 빈 저장은 막는다 — 그 날 자세한 경기 기록이 순위표에서 가려지지 않게
  r = await call('POST', '/api/match-goals', { who: { name: '가' }, date: '2026-12-13', players: [] });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /선수가 없/);
});

test('API: 간단 기록이 없는 날은 자세한 경기 기록의 골을 미리 채우고, 저장하면 간단 기록이 그 날의 기록이 된다', async t => {
  const { srv, call, eventStore } = await serve();
  t.after(() => srv.close());
  await seedVote(eventStore, '2026-12-13');
  const who = { name: '가' };

  // 자세한 경기 기록: 나 골(도움 다), 라 골(투표에 없던 회원)
  let r = await call('POST', '/api/matches', { who, date: '2026-12-13', label: 1, fromBoard: true });
  const id = r.body.match.id;
  await call('POST', `/api/matches/${id}/events`, { who, event: { team: 0, scorer: '나', assist: '다' } });
  await call('POST', `/api/matches/${id}/events`, { who, event: { team: 0, scorer: '라' } });

  r = await call('GET', '/api/match-goals?date=2026-12-13');
  assert.deepEqual(r.body.detailed, { goals: 2, assists: 1 });
  assert.equal(r.body.saved, null);
  assert.deepEqual(r.body.players.map(p => [p.member, p.goals, p.assists, p.added]),
    [['다', 0, 1, false], ['나', 1, 0, false], ['라', 1, 0, true]]);

  // 저장 전에는 자세한 경기 기록이 순위표에 반영된다 (출전시간 25분 포함)
  r = await call('GET', '/api/match-stats?year=2026');
  let st = Object.fromEntries(r.body.rows.map(x => [x.member, x]));
  assert.deepEqual([st.나.goals, st.다.assists, st.라.goals, st.나.minutes], [1, 1, 1, 25]);

  // 간단 기록 저장 → 그 날은 간단 기록만 센다 (자세한 기록의 골과 겹쳐 세지 않는다)
  r = await call('POST', '/api/match-goals', {
    who, date: '2026-12-13',
    players: [{ member: '나', goals: 3, assists: 0 }, { member: '다', goals: 0, assists: 2 }, { member: '라', goals: 1, assists: 0 }],
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.saved.byLabel, '가');
  assert.deepEqual(r.body.detailed, { goals: 2, assists: 1 });
  r = await call('GET', '/api/match-stats?year=2026');
  st = Object.fromEntries(r.body.rows.map(x => [x.member, x]));
  assert.deepEqual([st.나.goals, st.다.assists, st.라.goals, st.나.minutes, st.나.apps], [3, 2, 1, 0, 1]);
  assert.equal(r.body.matches, 1);                          // 경기 수는 겹쳐 세지 않는다

  // 간단 기록을 지우면 자세한 경기 기록이 다시 순위표에 반영된다
  r = await call('POST', '/api/match-goals/clear?key=K', { date: '2026-12-13' });
  assert.equal(r.status, 200);
  r = await call('GET', '/api/match-stats?year=2026');
  st = Object.fromEntries(r.body.rows.map(x => [x.member, x]));
  assert.deepEqual([st.나.goals, st.다.assists, st.라.goals, st.나.minutes], [1, 1, 1, 25]);
});

test('API: 투표가 없는 날도 추가한 선수만으로 기록할 수 있고, 참석자가 나중에 늘어난다', async t => {
  const { srv, call } = await serve();
  t.after(() => srv.close());
  const who = { name: '가' };
  let r = await call('GET', '/api/match-goals?date=2026-12-06');
  assert.equal(r.status, 200);
  assert.equal(r.body.event, null);
  assert.deepEqual(r.body.players, []);
  r = await call('POST', '/api/match-goals', { who, date: '2026-12-06', players: [{ member: '가', goals: 1, assists: 0 }] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.players.map(p => [p.member, p.goals, p.added]), [['가', 1, true]]);
  assert.deepEqual(r.body.dates.map(d => d.date), ['2026-12-06']);
});
