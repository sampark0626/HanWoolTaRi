// 상대팀 경기 스타팅 라인업: 하루 전부터, 선수단만 작성, 운영단장은 보기만, 게시해야 회원에게 보인다.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const makeGate = require('../login-gate');
const S = require('../starting-rules');
const ER = require('../event-rules');
const kst = s => Date.parse(s + '+09:00');
const ROSTER = ['감독님', '단장님', '운영님', '회장님', '회원님', '선수님', '휴면님'];

async function serve(t, clock) {
  const app = express(); app.use(express.json());
  const m = new Map(), settings = { get: async k => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); } };
  const name = req => (req.headers['x-me'] ? decodeURIComponent(req.headers['x-me']) : null);
  const ok = req => (req.headers['x-phone'] || 'ok') === 'ok';
  const accounts = { enabled: true, extraMembers: async () => [], memberOf: async r => name(r), principal: async r => (name(r) ? { name: name(r), phoneOk: ok(r) } : null), phoneState: async r => (ok(r) ? 'ok' : 'wait') };
  const roles = require('../roles').create({ settings, accounts }), login = makeGate(accounts);
  await roles.save({ president: ['회장님'], ops: ['단장님', '운영님'], coach: ['감독님'], officer: [] });
  app.use(roles.middleware);
  const guard = (req, res) => { const r = require('../roles').check(req, res); if (r !== null) return r; if (req.query.key === 'K') return true; res.status(403).json({ error: 'no' }); return false; };
  const eventStore = require('../event-store')(null), boardStore = require('../board-store')(null);
  const deps = { settings, eventStore, boardStore, roles, accounts, login, guard, ROSTER, ROSTER_VIEW: ROSTER.map(v => ({ v, label: v })), LABELS: {}, DORMANT: new Set(['휴면님']), HL_OWNER: '단장님',
    numbers: async () => ({ 회원님: 7 }), AUTH: {}, NEED_CODE: false, IS_PROD: false, HL_KEY: '', codeOk: () => true, tooMany: () => false, noteFail() {}, fails: new Map() };
  require('../starting-routes')(app, { ...deps, now: () => clock.t });
  require('../match-routes')(app, { ...deps, store: require('../match-store')(null), quickStore: require('../quick-store')(null) });
  const srv = app.listen(0); await new Promise(r => srv.once('listening', r)); t.after(() => srv.close());
  const call = async (path, me, body, phone = 'ok') => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/api${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { 'content-type': 'application/json', 'x-phone': phone, ...(me ? { 'x-me': encodeURIComponent(me) } : {}) } });
    return { status: r.status, body: await r.json() };
  };
  return { call, eventStore };
}
const ev = (date, kind = 'match', title = '가나FC') => ER.cleanEvent({ date, kind, title });
const slots = (...l) => [...l, ...Array(11 - l.length).fill(null)];

test('경기 하루 전 0시부터 열리고, 자체전·취소된 경기는 대상이 아니다', () => {
  const list = [{ id: 1, ...ev('2027-01-03', 'practice') }, { id: 2, ...ev('2027-01-03'), status: 'cancelled' }, { id: 3, ...ev('2027-01-10') }];
  const e = S.nextMatch(list, kst('2027-01-02T12:00:00'));
  assert.equal(e.id, 3);
  assert.equal(S.isActive(e, kst('2027-01-08T23:59:00')), false);
  assert.equal(S.isActive(e, kst('2027-01-09T00:00:00')), true);
  assert.equal(S.nextMatch(list, kst('2027-01-11T00:00:00')), null);
  assert.equal(ER.opponentOf({ title: '가나FC 경기' }), '가나FC');
});

test('작성은 선수단만, 게시 전에는 선수단과 운영단장만 보고, 게시하면 회원이 본다', async t => {
  const clock = { t: kst('2027-01-08T12:00:00') }, { call, eventStore } = await serve(t, clock);
  const { id } = await eventStore.create(ev('2027-01-10'));
  await eventStore.reply(id, '회원님', { s: 'yes' }); await eventStore.reply(id, '선수님', { s: 'no' });
  const doc = { id, rev: 0, form: '4-3-3', slots: slots('선수님', '회원님'), open: false };
  const save = (me, x = {}, phone) => call('/starting/save?key=me', me, { ...doc, ...x }, phone);
  assert.equal((await save('감독님')).status, 403);                       // 아직 하루 전이 아니다
  assert.equal((await call('/starting', '감독님')).body.active, false);
  clock.t = kst('2027-01-09T09:00:00');
  for (const n of ['단장님', '운영님', '회원님', null]) assert.equal((await save(n)).status, 403, String(n));
  assert.equal((await save('감독님', {}, 'wait')).status, 403);           // 번호가 확인되지 않은 계정
  assert.equal((await save('감독님')).status, 200);
  const see = async (n, p) => (await call('/starting', n, null, p)).body;
  const boss = await see('단장님'), coach = await see('감독님');
  assert.ok(boss.see && !boss.edit && boss.line.slots[1] === '회원님');
  assert.ok(coach.edit && coach.rev === 1 && !coach.pool.some(p => p.v === '휴면님'));
  assert.deepEqual(coach.pool.find(p => p.v === '회원님'), { v: '회원님', label: '회원님', num: 7, going: true });
  for (const n of ['운영님', '회원님']) { const b = await see(n); assert.ok(!b.line && !b.see && b.rev === 0, n); assert.deepEqual(b.pool.map(p => p.v), ['회원님']); }
  assert.equal((await see('단장님', 'wait')).line, null);
  assert.equal((await save('감독님', { open: true })).status, 409);       // 먼저 저장된 것을 덮지 않는다
  assert.equal((await save('감독님', { rev: 1, open: true })).status, 200);
  const b = await see('회원님');
  assert.equal(b.line.form, '4-3-3'); assert.equal(b.line.by, undefined);
  assert.equal((await save('회장님', { rev: 2 })).status, 200);
  assert.equal((await see('회원님')).line, null);                         // 게시 취소
});

test('잘못된 라인업은 받지 않는다', () => {
  const known = new Set(ROSTER), bad = x => assert.throws(() => S.clean({ form: '4-4-2', slots: slots('회원님'), ...x }, known), S.StartError);
  bad({ form: '9-9-9' }); bad({ slots: ['회원님'] }); bad({ slots: slots('없는님') }); bad({ slots: slots('회원님', '회원님') }); bad({ slots: slots(), open: true });
});

test('상대팀 경기 날 첫 경기는 상대 이름과 게시한 라인업으로 만들어진다', async t => {
  const today = ER.todayKst(), { call, eventStore } = await serve(t, { t: Date.now() });
  const { id } = await eventStore.create(ev(today, 'match', '가나FC'));
  const make = label => call('/matches?key=K', null, { date: today, label, fromEvent: true, fromBoard: true });
  let m = (await make(1)).body.match;
  assert.equal(m.kind, 'opponent'); assert.equal(m.opponent, '가나FC'); assert.equal(m.lineup.length, 0);
  const s = { id, rev: 0, form: '4-4-2', slots: slots('감독님', '회원님') };
  await call('/starting/save?key=me', '감독님', { ...s, open: false });
  assert.deepEqual((await call('/matches/meta', '회원님')).body.today, { opponent: '가나FC', line: false });
  assert.equal((await make(2)).body.match.lineup.length, 0);              // 게시 전 라인업은 새어 나가지 않는다
  await call('/starting/save?key=me', '감독님', { ...s, rev: 1, open: true });
  m = (await make(3)).body.match;
  assert.deepEqual(m.lineup.map(r => [r.member, r.pos, r.team]), [['감독님', 'GK', 0], ['회원님', 'LB', 0]]);
});
