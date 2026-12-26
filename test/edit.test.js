// 경기 편집·삭제: 정보 고치기, 지우기, 간단 기록 지우기 권한, 목록의 간단 기록 요약.  실행: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const makeGate = require('../login-gate');

const ROSTER = ['가', '나', '다', '라', '마'];
const memSettings = () => { const m = new Map(); return { get: async k => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); } }; };

async function serve(t, { loginOn = false, rolesDoc = null } = {}) {
  const app = express();
  app.use(express.json());
  const settings = memSettings();
  const accounts = {
    enabled: loginOn, extraMembers: async () => [],
    memberOf: async req => (req.headers['x-me'] ? decodeURIComponent(req.headers['x-me']) : null),
    principal: async req => (req.headers['x-me'] ? { name: decodeURIComponent(req.headers['x-me']), phoneOk: true } : null),
    phoneState: async () => 'ok',
  };
  const roles = require('../roles').create({ settings, accounts });
  if (rolesDoc) await roles.save(rolesDoc);
  const quickStore = require('../quick-store')(null);
  const eventStore = require('../event-store')(null);
  const matchStore = require('../match-store')(null);
  const boardState = { coaches: ['가', null], delegates: [[], []], teams: [['가', '나'], ['다']], names: ['청', '백'], formation: [] };
  require('../match-routes')(app, {
    store: matchStore, quickStore, eventStore,
    numbers: async () => ({ 가: 7, 나: 10, 다: 3 }),
    settings, boardStore: { state: async () => structuredClone(boardState) },
    roles, accounts, login: makeGate(accounts),
    ROSTER, ROSTER_VIEW: ROSTER.map(v => ({ v, label: v })), LABELS: {},
    AUTH: {}, NEED_CODE: false, IS_PROD: false, HL_KEY: 'HL',
    codeOk: () => true,
    guard: (req, res) => (req.query.key === 'K' ? true : (res.status(403).json({ error: 'no' }), false)),
    tooMany: () => false, noteFail: () => {}, fails: new Map(),
  });
  const srv = app.listen(0);
  await new Promise(r => srv.once('listening', r));
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (method, path, body, headers = {}) => {
    const r = await fetch(base + path, {
      method, headers: { 'content-type': 'application/json', ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json() };
  };
  return { call, eventStore, matchStore, quickStore };
}

async function seedVote(eventStore, date) {
  const ev = await eventStore.create({ date, time: '07:00', place: '운동장', kind: 'practice', title: '', note: '', status: 'open' });
  await eventStore.reply(ev.id, '나', { s: 'yes', at: '2026-12-20T10:00:00Z' });
  await eventStore.reply(ev.id, '다', { s: 'yes', at: '2026-12-20T10:01:00Z' });
  await eventStore.reply(ev.id, '라', { s: 'no', at: '2026-12-20T10:02:00Z' });
  return ev;
}

test('API: 경기 정보 고치기 — 날짜·종류·상대·메모를 고치면 남고, 겹치면 409, 없으면 404', async t => {
  const { call } = await serve(t);
  const who = { name: '가' };
  let r = await call('POST', '/api/matches', { who, date: '2026-12-20', label: 1, fromBoard: true });
  const a = r.body.match;
  r = await call('POST', '/api/matches', { who, date: '2026-12-20', label: 2 });
  const b = r.body.match;

  r = await call('POST', `/api/matches/${a.id}/meta`, {
    who, date: '2026-12-21', label: 1, kind: 'opponent', opponent: '성수FC',
    names: ['한울타리', '상대'], duration: 30, note: '비 옴',
  });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.match.teams, ['한울타리', '성수FC']);
  assert.equal(r.body.match.title, '12/21 1경기 · vs 성수FC');
  assert.equal(r.body.match.duration, 30);
  assert.equal(r.body.match.note, '비 옴');
  assert.equal(r.body.match.lineup.every(x => x.team === 0), true);      // 상대팀 경기로 바꾸면 상대 라인업은 빠진다

  // 다시 읽어도 고친 값 그대로
  const got = (await call('GET', `/api/matches/${a.id}`)).body;
  assert.deepEqual([got.date, got.kind, got.opponent, got.note, got.duration], ['2026-12-21', 'opponent', '성수FC', '비 옴', 30]);
  const list = (await call('GET', '/api/matches?year=2026')).body;
  assert.deepEqual(list.matches.map(m => [m.id, m.date]), [[a.id, '2026-12-21'], [b.id, '2026-12-20']]);

  // 같은 날 같은 번호로는 옮길 수 없다
  r = await call('POST', `/api/matches/${b.id}/meta`, { who, date: '2026-12-21', label: 1 });
  assert.equal(r.status, 409);

  // 없는 경기
  assert.equal((await call('GET', '/api/matches/99999')).status, 404);
  assert.equal((await call('POST', '/api/matches/99999/meta', { who, note: 'x' })).status, 404);
  assert.equal((await call('POST', '/api/matches/99999/delete?key=K')).status, 404);
});

test('API: 경기 지우기 — 총무는 골이 있어도 지우고 순위표·목록에서 빠진다, 기록원은 빈 경기만, 다시 지우면 404', async t => {
  const { call } = await serve(t);
  const who = { name: '가' };
  const m = (await call('POST', '/api/matches', { who, date: '2026-12-20', label: 1, fromBoard: true })).body.match;
  await call('POST', `/api/matches/${m.id}/events`, { who, event: { team: 0, scorer: '나', assist: '가' } });
  let r = await call('GET', '/api/match-stats?year=2026');
  assert.equal(r.body.rows.length, 3);

  r = await call('POST', `/api/matches/${m.id}/delete`, { who });
  assert.equal(r.status, 403);
  assert.match(r.body.error, /총무·회장·운영단만/);

  r = await call('POST', `/api/matches/${m.id}/delete?key=K`);
  assert.equal(r.status, 200);
  assert.equal(r.body.deleted, 1);
  assert.equal((await call('GET', '/api/match-stats?year=2026')).body.rows.length, 0);
  assert.equal((await call('GET', '/api/matches')).body.matches.length, 0);
  assert.equal((await call('POST', `/api/matches/${m.id}/delete?key=K`)).status, 404);

  // 기록원도 잘못 만든 빈 경기는 지운다
  const blank = (await call('POST', '/api/matches', { who, date: '2026-12-20', label: 3 })).body.match;
  r = await call('POST', `/api/matches/${blank.id}/delete`, { who });
  assert.equal(r.status, 200);
  assert.equal(r.body.deleted, 1);
});

test('API: 경기 지우기 권한(로그인 모드) — 회장·운영단은 골·점수·영상이 있어도 지우고, 기록원은 빈 경기만, 감독·임원 직책과 일반 회원은 막힌다', async t => {
  const { call } = await serve(t, {
    loginOn: true,
    // 보드 감독 '가' = 기록원, '라' = 운영단, '마' = 회장, '다' = 감독(직책), '나' = 임원(직책)
    rolesDoc: { president: ['마'], ops: ['라'], coach: ['다'], officer: ['나'] },
  });
  const as = me => ({ 'x-me': encodeURIComponent(me) });
  const meta = async me => (await call('GET', '/api/matches/meta', null, me ? as(me) : {})).body;
  const del = (id, me) => call('POST', `/api/matches/${id}/delete`, {}, me ? as(me) : {});

  // 화면이 쓸 수 있게 /api/matches/meta 가 「골·점수·영상이 있어도 지울 수 있는지」를 내려준다
  assert.deepEqual([(await meta('라')).canDeleteAll, (await meta('마')).canDeleteAll], [true, true]);
  assert.deepEqual([(await meta('가')).canDeleteAll, (await meta('가')).can], [false, true]);   // 기록원은 기록만
  assert.deepEqual([(await meta('다')).canDeleteAll, (await meta('다')).can], [false, false]);
  assert.deepEqual([(await meta('나')).canDeleteAll, (await meta('나')).can], [false, false]);
  assert.equal((await meta(null)).canDeleteAll, false);

  // 1) 골 기록이 있는 경기
  const m1 = (await call('POST', '/api/matches?key=K', { date: '2026-12-20', label: 1, fromBoard: true })).body.match;
  await call('POST', `/api/matches/${m1.id}/events?key=K`, { event: { team: 0, scorer: '나', assist: '가' } });
  assert.equal((await del(m1.id, null)).status, 401);                                  // 로그인 안 함
  assert.equal((await del(m1.id, '나')).status, 403);                                  // 일반 회원(임원 직책만)
  assert.equal((await del(m1.id, '다')).status, 403);                                  // 감독 직책은 지우기 권한 없다
  let r = await del(m1.id, '가');
  assert.equal(r.status, 403);                                                         // 일반 기록원
  assert.match(r.body.error, /총무·회장·운영단만/);
  r = await del(m1.id, '라');
  assert.equal(r.status, 200);                                                         // 운영단
  assert.equal(r.body.deleted, 1);
  assert.equal((await call('GET', `/api/matches/${m1.id}`)).status, 404);

  // 2) 직접 넣은 점수만 있는 경기 — 회장
  const m2 = (await call('POST', '/api/matches?key=K', { date: '2026-12-20', label: 2 })).body.match;
  await call('POST', `/api/matches/${m2.id}/meta?key=K`, { score: [2, 1] });
  assert.equal((await del(m2.id, '가')).status, 403);
  assert.equal((await del(m2.id, '마')).status, 200);                                  // 회장

  // 3) 하이라이트 영상만 연결된 경기 — 운영단
  const m3 = (await call('POST', '/api/matches?key=K', { date: '2026-12-20', label: 3 })).body.match;
  r = await call('POST', '/api/matches/video?key=K', { date: '2026-12-20', label: 3, url: 'https://www.youtube.com/watch?v=abc12345678' });
  assert.equal(r.status, 200);
  assert.equal((await del(m3.id, '가')).status, 403);
  assert.equal((await del(m3.id, '라')).status, 200);

  // 4) 빈 경기는 일반 기록원도 지운다 (권한 확대 뒤에도 그대로)
  const m4 = (await call('POST', '/api/matches?key=K', { date: '2026-12-20', label: 4 })).body.match;
  r = await del(m4.id, '가');
  assert.equal(r.status, 200);
  assert.equal(r.body.deleted, 1);
});

test('API: 경기 목록에 간단 기록 요약이 함께 온다 (연도·종류 거르기, 지우면 사라짐)', async t => {
  const { call, eventStore } = await serve(t);
  const who = { name: '가' };
  await seedVote(eventStore, '2026-12-13');

  // 자세한 경기 기록이 있는 날: detailed=true
  const m = (await call('POST', '/api/matches', { who, date: '2026-12-13', label: 1, fromBoard: true })).body.match;
  await call('POST', `/api/matches/${m.id}/events`, { who, event: { team: 0, scorer: '나' } });
  let r = await call('POST', '/api/match-goals', {
    who, date: '2026-12-13',
    players: [{ member: '나', goals: 2, assists: 0 }, { member: '다', goals: 0, assists: 1 }],
  });
  assert.equal(r.status, 200);
  // 다음 해 간단 기록만 있는 날
  await call('POST', '/api/match-goals', { who, date: '2027-01-03', players: [{ member: '나', goals: 1 }] });

  r = await call('GET', '/api/matches');
  assert.deepEqual(r.body.quick.map(q => [q.date, q.kind, q.players, q.goals, q.assists, q.byLabel, q.detailed]), [
    ['2027-01-03', 'scrimmage', 1, 1, 0, '가', false],
    ['2026-12-13', 'scrimmage', 2, 2, 1, '가', true],
  ]);
  assert.deepEqual(r.body.years, ['2027', '2026']);                    // 간단 기록만 있는 해도 기간으로 고를 수 있다
  assert.deepEqual((await call('GET', '/api/matches?year=2026')).body.quick.map(q => q.date), ['2026-12-13']);
  assert.deepEqual((await call('GET', '/api/matches?kind=opponent')).body.quick, []);

  // 지우면 목록에서 빠진다
  await call('POST', '/api/match-goals/clear?key=K', { date: '2026-12-13' });
  assert.deepEqual((await call('GET', '/api/matches?year=2026')).body.quick, []);
});

test('API: 로그인 모드 — 운영단·회장·감독은 간단 기록을 저장·삭제하고, 일반 회원은 막힌다', async t => {
  const { call } = await serve(t, {
    loginOn: true,
    rolesDoc: { president: ['마'], ops: ['라'], coach: [], officer: [] },
  });
  const as = me => ({ 'x-me': encodeURIComponent(me) });
  const date = '2026-12-13';
  const save = (me, goals = 1) => call('POST', '/api/match-goals',
    { date, players: [{ member: '나', goals }] }, me ? as(me) : {});
  const clear = me => call('POST', '/api/match-goals/clear', { date }, me ? as(me) : {});

  assert.equal((await save(null)).status, 401);
  assert.equal((await save('나')).status, 403);                        // 일반 회원
  assert.equal((await save('라')).status, 200);                        // 운영단
  assert.equal((await clear('나')).status, 403);
  assert.equal((await clear('라')).status, 200);                       // 운영단이 자기 기록을 지운다
  assert.equal((await save('가')).status, 200);                        // 자체전 보드 감독
  assert.equal((await clear('가')).status, 200);
  assert.equal((await save('마')).status, 200);                        // 회장
  assert.equal((await clear('마')).status, 200);
  assert.equal((await call('GET', `/api/match-goals?date=${date}`)).body.saved, null);
});
