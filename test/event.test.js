// 실행: npm test
// 일정·참석: 날짜·마감 규칙, 누가 무엇을 할 수 있는지, 이름이 어디까지 보이는지.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const R = require('../event-rules');
const S = require('../public/schedule');
const makeGate = require('../login-gate');

const kst = s => Date.parse(s + '+09:00');
const ROSTER = ['김철수', '이영희', '박민수', '홍길동S'];
const iso = days => new Date(Date.now() + 9 * 3600000 + days * 86400000).toISOString().slice(0, 10);

async function serve(t, { loginOn = false } = {}) {
  const app = express();
  app.use(express.json());
  const accounts = {
    enabled: loginOn, extraMembers: async () => ['새회원'],
    memberOf: async req => (req.headers['x-me'] ? decodeURIComponent(req.headers['x-me']) : null),
  };
  require('../event-routes')(app, {
    store: require('../event-store')(null),
    ROSTER, ROSTER_VIEW: ROSTER.map(v => ({ v, label: v === '홍길동S' ? '홍길동 (동생)' : v })),
    LABELS: { 홍길동S: '홍길동 (동생)' }, DORMANT: new Set(['박민수']),
    AUTH: { 김철수: 'h', 이영희: 'h' }, NEED_CODE: true,
    codeOk: (n, c) => !['김철수', '이영희'].includes(n) || c === '1234',
    guard: (req, res) => (req.query.key === 'K' ? true : (res.status(403).json({ error: 'no' }), false)),
    tooMany: () => false, noteFail: () => {}, fails: new Map(),
    login: makeGate(accounts), accounts,
  });
  const srv = app.listen(0);
  await new Promise(r => srv.once('listening', r));
  t.after(() => srv.close());
  return async (method, path, body, me) => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/events${path}`, {
      method, headers: { 'content-type': 'application/json', ...(me ? { 'x-me': encodeURIComponent(me) } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  };
}
const make = async (call, o = {}) => (await call('POST', '/admin/save?key=K',
  { kind: 'practice', date: iso(3), time: '07:00', place: '운동장', ...o })).body.id;

test('일정 값: 없는 날짜·이상한 시간·이름 없는 행사는 받지 않는다', () => {
  const ok = { kind: 'practice', date: '2027-01-03', time: '07:00' };
  assert.equal(R.cleanEvent(ok).status, 'open');
  for (const x of [{ date: '2027-02-30' }, { date: '' }, { time: '25:00' }, { kind: 'x' }, { kind: 'toString' },
    { kind: 'event', title: ' ' }, { place: 'ㄱ'.repeat(41) }]) assert.throws(() => R.cleanEvent({ ...ok, ...x }), R.EventError);
  assert.equal(R.titleOf({ kind: 'practice', title: '' }), '자체전');
  assert.equal(R.titleOf({ kind: 'match', title: '무지개FC' }), '무지개FC 경기');
});

test('마감: 한국 시간 시작 시각까지, 시간이 없으면 그날 밤까지', () => {
  const e = { date: '2027-01-03', time: '07:00', status: 'open' };
  assert.equal(R.isOpen(e, kst('2027-01-03T06:59:59')), true);
  assert.equal(R.isOpen(e, kst('2027-01-03T07:00:00')), false);
  assert.equal(R.isOpen({ ...e, time: '' }, kst('2027-01-03T23:59:59')), true);
  assert.equal(R.isOpen({ ...e, time: '' }, kst('2027-01-04T00:00:00')), false);
  assert.equal(R.isOpen({ ...e, status: 'cancelled' }, kst('2027-01-01T00:00:00')), false);
});

test('오늘은 한국 날짜다 — 일요일 아침이 UTC로는 토요일이어도', () => {
  const now = kst('2027-01-03T06:30:00');
  assert.equal(R.todayKst(now), '2027-01-03');
  const ev = [['2027-01-10', 1], ['2027-01-03', 2], ['2027-01-02', 3], ['2026-12-27', 4]].map(([date, id]) => ({ id, date, time: '' }));
  const s = R.split(ev, now);
  assert.deepEqual([s.upcoming.map(e => e.id), s.past.map(e => e.id)], [[2, 1], [3, 4]]);
});

test('화면: 다음 일요일, 요일, 남은 날', () => {
  assert.equal(S.nextSunday('2026-12-24'), '2026-12-27');
  assert.equal(S.nextSunday('2026-12-27'), '2026-12-27');
  assert.equal(S.when({ date: '2027-01-03', time: '07:00' }), '1월 3일 (일) 07:00');
  assert.deepEqual(['2026-12-31', '2027-01-01', '2027-01-03'].map(date => S.left({ date }, '2026-12-31')), ['오늘', '내일', '3일 뒤']);
});

test('화면: 입력한 글은 이스케이프한다', () => {
  const e = { id: 1, date: '2027-01-03', time: '', title: '<img src=x>', place: '"><s>', note: '<i>', status: 'open', open: true, yes: 1, no: 0, mine: null, going: [{ label: '<u>' }] };
  const j = { today: '2027-01-01', upcoming: [e], past: [] };
  const html = S.homeCard(j) + S.list(j).join('');
  for (const x of ['<img', '"><s>', '<i>', '<u>']) assert.ok(!html.includes(x), x);
});

test('참석·불참: 바꾸고 삭제할 수 있고, 불참한 이름은 공개하지 않는다', async t => {
  const call = await serve(t), id = await make(call);
  const say = (member, s, x = {}) => call('POST', '/reply', { id, member, s, code: '1234', ...x });
  await say('김철수', 'yes'); await say('홍길동S', 'yes'); await say('이영희', 'no');
  let r = await call('GET', '?member=' + encodeURIComponent('김철수')), e = r.body.upcoming[0];
  assert.deepEqual([e.yes, e.no, e.mine], [2, 1, 'yes']);
  assert.deepEqual(e.going, [{ label: '김철수', me: true }, { label: '홍길동 (동생)', me: false }]);
  assert.ok(!JSON.stringify(r.body).includes('이영희'));
  await say('김철수', 'no');
  await say('홍길동S', null);
  e = (await call('GET', '')).body.upcoming[0];
  assert.deepEqual([e.yes, e.no, e.mine], [0, 2, null]);
  assert.equal((await say('김철수', 'maybe')).status, 400);
  assert.equal((await say('모르는분', 'yes')).status, 400);
  assert.equal((await say('김철수', 'yes', { id: 99 })).status, 404);
});

test('번호가 다르면 한 번 되묻고, 그래도 하면 받되 총무에게만 표시한다', async t => {
  const call = await serve(t), id = await make(call);
  let r = await call('POST', '/reply', { id, member: '김철수', s: 'yes', code: '0000' });
  assert.deepEqual(r.body, { saved: false, mismatch: true });
  assert.equal((await call('GET', '')).body.upcoming[0].yes, 0);
  await call('POST', '/reply', { id, member: '김철수', s: 'yes', code: '0000', confirm: true });
  await call('POST', '/reply', { id, member: '박민수', s: 'yes', code: '0000', confirm: true });   // 연락처가 없는 회원
  r = await call('GET', '/admin/list?key=K');
  assert.equal(r.body.upcoming[0].replies.김철수.flagged, true);
  assert.equal(r.body.upcoming[0].replies.박민수.flagged, false);
  assert.ok(!JSON.stringify((await call('GET', '')).body).includes('flagged'));
});

test('시작했거나 취소된 일정은 회원이 못 바꾸고 총무는 바꾼다', async t => {
  const call = await serve(t);
  const started = await make(call, { date: iso(0), time: '00:00' });
  const off = await make(call, { status: 'cancelled' });
  for (const id of [started, off]) {
    assert.equal((await call('POST', '/reply', { id, member: '김철수', s: 'yes', code: '1234' })).status, 403);
    assert.equal((await call('POST', '/reply?key=K', { id, member: '김철수', s: 'yes' })).status, 200);
  }
});

test('총무 일은 열쇠가 있어야 하고, 수정해도 받은 답은 남고, 삭제하면 함께 사라진다', async t => {
  const call = await serve(t), id = await make(call);
  for (const [m, p] of [['POST', '/admin/save'], ['POST', '/admin/delete'], ['GET', '/admin/list']])
    assert.equal((await call(m, p, m === 'POST' ? { id } : undefined)).status, 403);
  assert.equal((await call('POST', '/reply?key=X', { id, member: '김철수', s: 'yes' })).status, 403);
  await call('POST', '/reply', { id, member: '김철수', s: 'yes', code: '1234' });
  await call('POST', '/admin/save?key=K', { id, kind: 'match', title: '무지개FC', date: iso(4), time: '08:00' });
  const e = (await call('GET', '')).body.upcoming[0];
  assert.deepEqual([e.title, e.yes], ['무지개FC 경기', 1]);
  assert.equal((await call('POST', '/admin/save?key=K', { id: 99, kind: 'practice', date: iso(4) })).status, 404);
  await call('POST', '/admin/delete?key=K', { id });
  assert.deepEqual((await call('GET', '')).body.upcoming, []);
});

test('구글 로그인이 켜져 있으면 로그인한 본인 답으로만 들어간다', async t => {
  const call = await serve(t, { loginOn: true }), id = await make(call);
  assert.equal((await call('POST', '/reply', { id, member: '이영희', s: 'yes' })).status, 401);
  await call('POST', '/reply', { id, member: '이영희', s: 'yes' }, '새회원');
  assert.deepEqual((await call('GET', '', undefined, '새회원')).body.upcoming[0].going, [{ label: '새회원', me: true }]);
});
