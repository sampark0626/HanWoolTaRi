// 실행: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const R = require('../match-rules');
const C = require('../public/core');

const ROSTER = ['가', '나', '다', '라', '마'];
const mk = (over = {}) => R.setMeta(R.blank(), { date: '2026-12-14', label: 1, ...over });

test('라인업: 교체 기록이 없으면 경기 시간 전체를 뛴다', () => {
  const m = mk({ duration: 25 });
  R.setLineup(m, [
    { member: '가', team: 0, pos: 'ST' },
    { member: '나', team: 0, pos: 'CB', out: 10 },
    { member: '다', team: 0, in: 10 },
    { member: '라', team: 1, pos: 'GK' },
  ], ROSTER);
  const mins = Object.fromEntries(m.lineup.map(r => [r.member, R.stintMinutes(m, r)]));
  assert.deepEqual(mins, { 가: 25, 나: 10, 다: 15, 라: 25 });
});

test('라인업: 한 사람이 같은 시간에 두 번 뛸 수 없다 (교체로 다시 들어가면 된다)', () => {
  const m = mk();
  assert.throws(() => R.setLineup(m, [{ member: '가', team: 0 }, { member: '가', team: 1 }], ROSTER), /겹칩니다/);
  R.setLineup(m, [{ member: '가', team: 0, out: 10 }, { member: '가', team: 0, in: 15 }], ROSTER);
  assert.equal(R.playerStats([{ ...m, id: 1 }])[0].minutes, 10 + 10);
  assert.equal(R.playerStats([{ ...m, id: 1 }])[0].apps, 1);
});

test('라인업: 명부에 없는 이름·잘못된 포지션·나온 시간이 앞서는 경우를 막는다', () => {
  const m = mk();
  assert.throws(() => R.setLineup(m, [{ member: '누구', team: 0 }], ROSTER), /명부에 없는/);
  assert.throws(() => R.setLineup(m, [{ member: '가', team: 0, pos: 'XX' }], ROSTER), /포지션/);
  assert.throws(() => R.setLineup(m, [{ member: '가', team: 0, in: 10, out: 5 }], ROSTER), /뒤여야/);
});

test('상대팀 경기: 팀 1(상대)에는 회원을 추가할 수 없고, 상대 골에는 득점자를 적지 않는다', () => {
  const m = mk({ kind: 'opponent', opponent: '성수FC' });
  assert.throws(() => R.setLineup(m, [{ member: '가', team: 1 }], ROSTER), /한울타리 선수만/);
  R.setLineup(m, [{ member: '가', team: 0 }, { member: '나', team: 0 }], ROSTER);
  R.addEvent(m, { team: 0, scorer: '가', assist: '나', minute: 3 }, ROSTER);
  R.addEvent(m, { team: 1, scorer: '다', assist: '라', minute: 7 }, ROSTER);
  assert.equal(m.events[1].scorer, null);
  assert.equal(m.events[1].assist, null);
  assert.deepEqual(R.scoreOf(m), [1, 1]);
  assert.equal(R.teamName(m, 1), '성수FC');
  assert.equal(R.matchTitle(m), '12/14 1경기 · vs 성수FC');
});

test('자책골: 상대 팀 점수가 되고, 넣은 사람 득점에는 들어가지 않는다', () => {
  const m = mk();
  R.setLineup(m, [{ member: '가', team: 0 }, { member: '나', team: 1 }], ROSTER);
  R.addEvent(m, { team: 1, scorer: '가', og: true, assist: '나' }, ROSTER);
  assert.deepEqual(R.scoreOf(m), [0, 1]);
  assert.equal(m.events[0].assist, null);
  const st = Object.fromEntries(R.playerStats([{ ...m, id: 1 }]).map(x => [x.member, x]));
  assert.equal(st.가.goals, 0);
  assert.equal(st.가.og, 1);
  assert.equal(st.가.l, 1);
  assert.equal(st.나.w, 1);
});

test('골 기록: 분 순서로 정렬, 수정·삭제, 득점자와 도움이 같으면 막는다', () => {
  const m = mk();
  R.addEvent(m, { team: 0, scorer: '가', minute: 20 }, ROSTER);
  R.addEvent(m, { team: 0, scorer: '나', minute: 5 }, ROSTER);
  R.addEvent(m, { team: 1, scorer: '다' }, ROSTER);
  assert.deepEqual(m.events.map(e => e.scorer), ['나', '가', '다']);
  assert.throws(() => R.addEvent(m, { team: 0, scorer: '가', assist: '가' }, ROSTER), /같은 사람/);
  R.editEvent(m, 1, { team: 0, scorer: '가', minute: 1 }, ROSTER);
  assert.equal(m.events[0].id, 1);
  R.delEvent(m, 2);
  assert.equal(m.events.length, 2);
  assert.throws(() => R.delEvent(m, 99), /없습니다/);
});

test('직접 입력한 점수가 골 기록보다 이긴다', () => {
  const m = mk();
  R.addEvent(m, { team: 0, scorer: '가' }, ROSTER);
  R.setMeta(m, { score: [3, 2] });
  assert.deepEqual(R.scoreOf(m), [3, 2]);
  R.setMeta(m, { score: null });
  assert.deepEqual(R.scoreOf(m), [1, 0]);
});

test('개인 기록: 연도·종류로 거르고, 공격포인트 순으로 줄 세운다', () => {
  const a = mk({ date: '2026-11-01' });
  R.setLineup(a, [{ member: '가', team: 0, pos: 'ST' }, { member: '나', team: 1, pos: 'GK' }], ROSTER);
  R.addEvent(a, { team: 0, scorer: '가' }, ROSTER);
  const b = mk({ date: '2027-01-03', kind: 'opponent', opponent: 'X' });
  R.setLineup(b, [{ member: '나', team: 0, pos: 'CB' }], ROSTER);
  R.addEvent(b, { team: 0, scorer: '나' }, ROSTER);
  R.addEvent(b, { team: 0, scorer: '나' }, ROSTER);
  const all = [{ ...a, id: 1 }, { ...b, id: 2 }];
  assert.deepEqual(R.playerStats(all).map(x => x.member), ['나', '가']);
  assert.deepEqual(R.playerStats(all, { year: '2026' }).map(x => [x.member, x.goals]), [['가', 1], ['나', 0]]);
  assert.equal(R.playerStats(all, { kind: 'opponent' }).length, 1);
  const g = R.playerGames(all, '나');
  assert.deepEqual(g.map(x => [x.date, x.goals, x.result]), [['2027-01-03', 2, 'W'], ['2026-11-01', 0, 'L']]);
});

test('보드 가져오기: 필드에 놓인 말은 가까운 자리 포지션으로, 벤치는 따로', () => {
  const slots = C.FORMATION_BY_ID['4-2-3-1'].slots;
  const gk = slots.find(s => s.role === 'GK'), st = slots.find(s => s.role === 'ST');
  const board = {
    names: ['청팀', '백팀'], teams: [['가', '나', '다'], ['라', '마']],
    formation: [
      { id: '4-2-3-1', pieces: { 가: { x: gk.x, y: gk.y }, 나: { x: st.x + 0.02, y: st.y } } },
      { id: '4-2-3-1', pieces: {} },
    ],
  };
  const got = R.lineupFromBoard(board, ROSTER, C);
  assert.deepEqual(got.rows.map(r => [r.member, r.team, r.pos]),
    [['가', 0, 'GK'], ['나', 0, 'ST'], ['라', 1, null], ['마', 1, null]]);
  assert.deepEqual(got.bench, [{ member: '다', team: 0 }]);
  assert.deepEqual(got.names, ['청팀', '백팀']);
});

// ---------- API ----------
async function serve(env = {}) {
  const app = express();
  app.use(express.json());
  const cfg = new Map();
  let boardState = { coaches: ['가', null], delegates: [[], []], teams: [['가', '나'], ['다']], names: ['청', '백'], formation: [] };
  const fails = new Map();
  require('../match-routes')(app, {
    store: require('../match-store')(null),
    settings: { get: async k => cfg.get(k) ?? null, set: async (k, v) => { cfg.set(k, v); } },
    boardStore: { state: async () => structuredClone(boardState) },
    ROSTER, ROSTER_VIEW: ROSTER.map(v => ({ v, label: v })), LABELS: {},
    AUTH: {}, NEED_CODE: false,
    codeOk: () => true,
    guard: (req, res) => (req.query.key === 'K' ? true : (res.status(403).json({ error: 'no' }), false)),
    tooMany: () => false, noteFail: () => {}, fails,
    IS_PROD: false, HL_KEY: env.HL_KEY ?? 'HL',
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
  return { srv, call };
}

test('API: 감독은 기록원, 아닌 회원은 막힌다. 보드에서 라인업을 가져와 골을 적는다', async t => {
  const { srv, call } = await serve();
  t.after(() => srv.close());
  let r = await call('POST', '/api/matches', { who: { name: '나' }, date: '2026-12-14', label: 1 });
  assert.equal(r.status, 403);
  r = await call('POST', '/api/matches', { who: { name: '가' }, date: '2026-12-14', label: 1, fromBoard: true });
  assert.equal(r.status, 200);
  const id = r.body.match.id;
  assert.deepEqual(r.body.match.teams, ['청', '백']);
  assert.equal(r.body.match.lineup.length, 3);
  r = await call('POST', `/api/matches/${id}/events`, { who: { name: '가' }, event: { team: 0, scorer: '나', assist: '가', minute: 4 } });
  assert.deepEqual(r.body.match.score, [1, 0]);
  r = await call('GET', '/api/match-stats');
  assert.deepEqual(r.body.rows.map(x => [x.member, x.goals, x.assists, x.minutes]),
    [['나', 1, 0, 25], ['가', 0, 1, 25], ['다', 0, 0, 25]]);
  r = await call('GET', '/api/match-stats/player?name=' + encodeURIComponent('나'));
  assert.equal(r.body.games.length, 1);
  r = await call('POST', '/api/matches', { who: { name: '가' }, date: '2026-12-14', label: 1 });
  assert.equal(r.status, 409);
  r = await call('POST', `/api/matches/${id}/delete`, { who: { name: '가' } });
  assert.equal(r.status, 403);
  r = await call('POST', `/api/matches/${id}/delete?key=K`);
  assert.equal(r.body.deleted, 1);
});

test('API: 다음 경기는 앞 경기의 선발만 물려받고, 기록원은 빈 경기만 삭제한다', async t => {
  const { srv, call } = await serve();
  t.after(() => srv.close());
  const who = { name: '가' };
  const a = (await call('POST', '/api/matches', { who, date: '2026-12-14', label: 1, fromBoard: true })).body.match;
  const rows = a.lineup.map(r => ({ member: r.member, team: r.team, pos: r.pos, in: 0, out: r.member === '나' ? 10 : null }));
  rows.push({ member: '마', team: 0, pos: null, in: 10, out: null });
  await call('POST', `/api/matches/${a.id}/lineup`, { who, rows });
  await call('POST', `/api/matches/${a.id}/events`, { who, event: { team: 0, scorer: '나' } });
  let r = await call('POST', '/api/matches', { who, date: '2026-12-14', label: 2, from: a.id });
  const b = r.body.match;
  assert.deepEqual([b.teams, b.score, b.events.length], [['청', '백'], [0, 0], 0]);
  assert.deepEqual(b.lineup.map(x => [x.member, x.in, x.out]), a.lineup.map(x => [x.member, 0, null]));
  assert.deepEqual((await call('GET', `/api/matches/${b.id}`)).body.day.map(d => d.label), [1, 2]);
  assert.equal((await call('POST', '/api/matches', { who, date: '2026-12-14', label: 2, from: a.id })).status, 409);   // 둘이 동시에 눌러도 하나만
  assert.equal((await call('POST', '/api/matches', { who, date: '2026-12-14', label: 3, from: 999 })).status, 404);
  assert.equal((await call('POST', `/api/matches/${a.id}/delete`, { who })).status, 403);
  assert.equal((await call('POST', `/api/matches/${b.id}/delete`, { who: { name: '나' } })).status, 403);
  assert.equal((await call('POST', `/api/matches/${b.id}/delete`, { who })).body.deleted, 1);
});

test('API: 총무가 기록원을 지정하면 그 회원도 기록할 수 있다', async t => {
  const { srv, call } = await serve();
  t.after(() => srv.close());
  let r = await call('POST', '/api/matches/admin/recorders?key=K', { names: ['마', '없는사람'] });
  assert.deepEqual(r.body.recorders.map(x => x.v), ['마']);
  r = await call('POST', '/api/matches/auth', { who: { name: '마' } });
  assert.equal(r.body.ok, true);
});

test('API: HLEditor 영상 링크 — 키 확인, 없으면 경기를 만들고 있으면 붙인다, 사람이 적은 값은 덮지 않는다', async t => {
  const { srv, call } = await serve();
  t.after(() => srv.close());
  const body = { date: '2026-12-14', label: 2, url: 'https://youtu.be/abc_DEF-1', kind: 'opponent', opponent: '성수FC' };
  let r = await call('POST', '/api/matches/video', body, { 'x-hl-key': 'nope' });
  assert.equal(r.status, 403);
  r = await call('POST', '/api/matches/video', { ...body, url: 'https://evil.example/x' }, { 'x-hl-key': 'HL' });
  assert.equal(r.status, 400);
  r = await call('POST', '/api/matches/video', body, { 'x-hl-key': 'HL' });
  assert.equal(r.body.created, true);
  const id = r.body.id;
  let m = (await call('GET', `/api/matches/${id}`)).body;
  assert.equal(m.kind, 'opponent');
  assert.equal(m.opponent, '성수FC');
  assert.equal(m.video, body.url);
  // 사람이 상대 이름을 고친 뒤 HLEditor가 다시 보내도 사람 값이 남는다
  await call('POST', `/api/matches/${id}/meta`, { who: { name: '가' }, opponent: '성수 유나이티드' });
  r = await call('POST', '/api/matches/video', { ...body, url: 'https://youtu.be/new' }, { 'x-hl-key': 'HL' });
  assert.equal(r.body.created, false);
  m = (await call('GET', `/api/matches/${id}`)).body;
  assert.equal(m.opponent, '성수 유나이티드');
  assert.equal(m.video, 'https://youtu.be/new');
});

test('API: HL_KEY가 없으면 영상 연동은 꺼져 있다', async t => {
  const { srv, call } = await serve({ HL_KEY: '' });
  t.after(() => srv.close());
  const r = await call('POST', '/api/matches/video', { date: '2026-12-14', label: 1, url: 'https://youtu.be/x' }, { 'x-hl-key': '' });
  assert.equal(r.status, 503);
});
