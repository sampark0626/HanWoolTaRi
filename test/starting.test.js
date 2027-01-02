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
  const deps = { settings, eventStore, boardStore, roles, accounts, login, guard, ROSTER, ROSTER_VIEW: ROSTER.map(v => ({ v, label: v })), LABELS: {}, DORMANT: new Set(['휴면님']), KEEPERS: ['운영님', '선수님'], HL_OWNER: '단장님',
    numbers: async () => ({ 회원님: 7 }), AUTH: {}, NEED_CODE: false, IS_PROD: false, HL_KEY: '', codeOk: () => true, tooMany: () => false, noteFail() {}, fails: new Map() };
  require('../starting-routes')(app, { ...deps, now: () => clock.t });
  require('../match-routes')(app, { ...deps, store: require('../match-store')(null), quickStore: require('../quick-store')(null) });
  require('../event-routes')(app, { ...deps, store: eventStore });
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
  assert.deepEqual(['2027-01-03T23:59:00', '2027-01-04T00:00:00', '2027-01-10T20:00:00'].map(d => S.isSoon(e, kst(d))), [false, true, true]);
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
  const early = (await call('/starting', '운영님')).body;                // 작성 전에도 참석한 분은 모두에게 보인다
  assert.deepEqual([early.active, early.soon, early.pool.map(p => p.v)], [false, true, ['회원님']]);
  clock.t = kst('2027-01-09T09:00:00');
  for (const n of ['단장님', '회장님', '운영님', '회원님', null]) assert.equal((await save(n)).status, 403, String(n));
  assert.equal((await save('감독님', {}, 'wait')).status, 403);           // 번호가 확인되지 않은 계정
  assert.equal((await save('감독님')).status, 200);
  const see = async (n, p) => (await call('/starting', n, null, p)).body;
  const boss = await see('단장님'), coach = await see('감독님');
  for (const b of [boss, await see('회장님')]) assert.ok(b.see && !b.edit && b.line.slots[1] === '회원님');
  assert.ok(coach.edit && coach.rev === 1 && !coach.pool.some(p => p.v === '휴면님'));
  assert.deepEqual(coach.pool.find(p => p.v === '회원님'), { v: '회원님', label: '회원님', num: 7, going: true });
  for (const n of ['운영님', '회원님']) { const b = await see(n); assert.ok(!b.line && !b.see && b.rev === 0, n); assert.deepEqual(b.pool.map(p => p.v), ['회원님']); }
  assert.equal((await see('단장님', 'wait')).line, null);
  assert.equal((await save('감독님', { open: true })).status, 409);       // 먼저 저장된 것을 덮지 않는다
  assert.equal((await save('감독님', { rev: 1, open: true })).status, 200);
  const b = await see('회원님');
  assert.equal(b.line.form, '4-3-3'); assert.equal(b.line.by, undefined);
  assert.equal((await save('감독님', { rev: 2 })).status, 200);
  assert.equal((await see('회원님')).line, null);                         // 게시 취소
});

test('참석을 먼저 신청한 순서로 명단을 준다', async t => {
  const { call, eventStore } = await serve(t, { t: kst('2027-01-09T09:00:00') }), { id } = await eventStore.create(ev('2027-01-10'));
  for (const [n, at] of [['감독님', '2027-01-08T03:00:00Z'], ['선수님', '2027-01-07T01:00:00Z'], ['회원님', '2027-01-07T09:00:00Z']]) await eventStore.reply(id, n, { s: 'yes', at });
  assert.deepEqual((await call('/starting', '감독님')).body.pool.filter(p => p.going).map(p => p.v), ['선수님', '회원님', '감독님']);
});

test('골키퍼는 앞에 적은 분부터, 참석한 분으로 정한다', async t => {
  const { call, eventStore } = await serve(t, { t: kst('2027-01-09T09:00:00') }), { id } = await eventStore.create(ev('2027-01-10'));
  const gk = async () => (await call('/starting', '회원님')).body.keeper;
  await eventStore.reply(id, '회원님', { s: 'yes' }); await eventStore.reply(id, '운영님', { s: 'no' });
  assert.equal(await gk(), null);
  await eventStore.reply(id, '선수님', { s: 'yes' }); assert.equal(await gk(), '선수님');
  await eventStore.reply(id, '운영님', { s: 'yes' }); assert.equal(await gk(), '운영님');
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

test('참석을 다시 눌러도 처음 신청한 순서를 지키고, 답을 바꾸면 새로 신청한 것으로 본다', async t => {
  const { call, eventStore } = await serve(t, { t: Date.now() }), { id } = await eventStore.create(ev('2099-01-04'));
  const say = s => call('/events/reply', '회원님', { id, s }), at = async () => (await eventStore.replies()).find(r => r.member === '회원님').at;
  await eventStore.reply(id, '회원님', { s: 'yes', at: '2027-01-01T00:00:00.000Z' });
  assert.equal((await say('yes')).status, 200);
  assert.equal(await at(), '2027-01-01T00:00:00.000Z');
  await say('no');
  assert.notEqual(await at(), '2027-01-01T00:00:00.000Z');
});

test('정해 둔 골키퍼는 늦게 눌러도 GK 에 서고, 다른 골키퍼 희망자는 필드에 선다', async () => {
  const pool = Array.from({ length: 14 }, (_, i) => ({ v: '선수' + i, label: '선수' + i, num: i, going: true }));
  const run = async (keeper, list = pool) => {
    const window = { BoardCore: require('../public/core'), LU: require('../public/lineup'), Frames: { md: d => d } };
    const body = { event: { id: 1, title: '가나FC 경기', date: '2027-01-10' }, soon: true, active: false, edit: false, see: false, rev: 0, line: null, keeper, pool: list };
    require('node:vm').runInNewContext(require('node:fs').readFileSync(require('node:path').join(__dirname, '../public/starting.js'), 'utf8'),
      { window, fetch: async () => ({ ok: true, json: async () => body }), Date, Math, document: {} });
    window.ST.init({ me: () => null, viewAs: () => false, pos: v => (v === '선수0' || v === '선수13' ? ['GK'] : ['CM']), foot: () => null, redraw() {} });
    await window.ST.load();
    return window.ST.picture().cells;
  };
  const first = cs => Array.from(cs, c => c.lines[0] && c.lines[0].name);
  const a = first(await run('선수13'));
  assert.equal(a[0], '선수13');
  assert.deepEqual([...a].sort(), ['선수13', ...Array.from({ length: 10 }, (_, i) => '선수' + i)].sort());   // 11번째로 누른 분이 서브 첫 순서
  assert.equal(first(await run(null))[0], '선수0');                     // 정해 둔 분이 없으면 전처럼 희망 포지션으로
  const few = first(await run('선수13', [pool[0], pool[13]]));
  assert.equal(few[0], '선수13'); assert.equal(few.filter(Boolean).length, 2);
});

// 화면 코드(public/starting.js)를 브라우저 없이 돌린다
test('자동 갱신 직후에 선수를 바꿔도 자동 배치된 나머지 선수가 남는다', async () => {
  const pool = Array.from({ length: 13 }, (_, i) => ({ v: '선수' + i, label: '선수' + i, num: i, going: true }));
  const body = { event: { id: 1, title: '가나FC 경기', date: '2027-01-10' }, soon: true, active: true, edit: true, see: true, rev: 0, line: null, pool };
  const window = { BoardCore: require('../public/core'), LU: require('../public/lineup'), Frames: { md: d => d } };
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require('node:path').join(__dirname, '../public/starting.js'), 'utf8'),
    { window, fetch: async () => ({ ok: true, json: async () => JSON.parse(JSON.stringify(body)) }), Date, Math, document: {} });
  const ST = window.ST, count = () => Number(ST.section().html.match(/<b>(\d+)명<\/b> 배치/)[1]);
  ST.init({ me: () => '선수0', viewAs: () => false, pos: () => [], foot: () => null, redraw() {} });
  await ST.load();
  assert.match(ST.section().html, /<option selected>4-2-3-1/);
  assert.equal((ST.section().html.match(/<span class="stwait/g) || []).length, 2);
  assert.equal(ST.now(), 'match');
  const pic = ST.picture();                                             // 사진에도 화면과 같은 사람이 모두 들어간다
  assert.equal(pic.cells.length, 11);
  assert.equal(pic.cells.reduce((n, c) => n + c.lines.length, 0), 13);
  await ST.load();                                     // 달라진 것이 없어 다시 그리지 않는다
  ST.click({ dataset: { st: 'slot', i: '3' } });
  ST.click({ dataset: { st: 'pick', v: '선수12' } });
  assert.equal(count(), 11);
  assert.equal(pic.list.length, 13);                                    // 전술판 아래에 붙일 참석 명단
  assert.equal(ST.picture().cells[3].lines[0].name, '선수12');
  assert.deepEqual(ST.picture(true).cells, pic.cells);                  // 라커룸에서 만든 사진에는 게시 전 배치가 들어가지 않는다
});
