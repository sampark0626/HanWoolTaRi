// 건의함: 본인 것만 보이고, 회장·운영단만 처리하고, AI 비서용 주소는 이름 없이 읽고 답변만 한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const makeGate = require('../login-gate');
const SEC = require('../security');
const ROLES = require('../roles');
const R = require('../idea-rules');
const UI = require('../public/ideas');

const ROSTER = ['김철수', '이영희S', '박민수'];
async function serve(t) {
  const app = express(); app.use(express.json());
  const m = new Map(), settings = { get: async k => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); } };
  const accounts = { enabled: true, extraMembers: async () => ['최신입'],
    memberOf: async req => (req.headers['x-me'] ? decodeURIComponent(req.headers['x-me']) : null),
    principal: async req => (req.headers['x-me'] ? { name: decodeURIComponent(req.headers['x-me']), phoneOk: true } : null), phoneState: async () => 'ok' };
  const login = makeGate(accounts), roles = ROLES.create({ settings, accounts });
  await settings.set('roles', JSON.stringify({ ops: ['박민수'], coach: ['김철수'] }));
  const guard = (req, res) => { const r = ROLES.check(req, res); if (r !== null) return r; if (req.query.key === 'K') return true; res.status(403).json({ error: 'no' }); return false; };
  app.use(roles.middleware);
  app.use('/api', SEC.gate({ login: () => login, guard, prod: true, secret: 's', HL_KEY: 'H' }));
  require('../idea-routes')(app, { store: require('../idea-store')(null), settings, ROSTER, guard, login, accounts, IS_PROD: true });
  const srv = app.listen(0); await new Promise(r => srv.once('listening', r)); t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (path, body, me) => {
    const r = await fetch(base + '/api/ideas' + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(me ? { 'x-me': encodeURIComponent(me) } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  };
  call.page = async p => { const r = await fetch(base + p); return { status: r.status, text: await r.text(), cache: r.headers.get('cache-control') }; };
  call.send = (p, b) => fetch(base + p, { method: 'POST', redirect: 'manual', body: new URLSearchParams(b) });
  call.settings = m;
  return call;
}

test('건의: 로그인한 본인 이름으로만 적고, 남의 건의는 보이지 않는다', async t => {
  const call = await serve(t);
  assert.equal((await call('')).status, 401);
  assert.equal((await call('/add', { text: '화면이 어둡습니다' })).status, 401);
  assert.equal((await call('/add', { text: '짧음' }, '김철수')).status, 400);
  assert.equal((await call('/add', { text: '글자를 키워 주세요', member: '박민수', by: '박민수', state: 'done' }, '김철수')).status, 200);
  const mine = (await call('', null, '김철수')).body.ideas;
  assert.deepEqual(mine.map(x => [x.text, x.state]), [['글자를 키워 주세요', 'new']]);
  assert.deepEqual((await call('?member=' + encodeURIComponent('김철수'), null, '박민수')).body.ideas, []);
  assert.equal((await call('/del', { id: mine[0].id }, '박민수')).status, 409);
  assert.equal((await call('/del', { id: mine[0].id }, '김철수')).status, 200);
  for (let i = 0; i < R.DAY_MAX; i++) assert.equal((await call('/add', { text: '하루 제한 확인 ' + i }, '김철수')).status, 200);
  assert.equal((await call('/add', { text: '하루 제한 확인 끝' }, '김철수')).status, 429);
});

test('처리: 회장·운영단만 전체를 보고, 답변은 건의한 본인에게 간다', async t => {
  const call = await serve(t);
  await call('/add', { text: '일정을 미리 올려 주세요' }, '이영희S');
  for (const me of ['김철수', '이영희S']) for (const p of ['/admin/list', '/admin/decide', '/admin/link'])
    assert.equal((await call(p + '?key=me', p.endsWith('list') ? null : {}, me)).status, 403, me + p);
  const l = (await call('/admin/list?key=me', null, '박민수')).body;
  assert.equal(l.ideas[0].by, '이영희S');
  assert.equal((await call('/admin/decide?key=me', { id: 1, state: 'toString' }, '박민수')).status, 400);
  assert.equal((await call('/admin/decide?key=me', { id: 99, state: 'go' }, '박민수')).status, 404);
  assert.equal((await call('/admin/decide?key=me', { id: 1, state: 'go', reply: '반영하겠습니다', by: '김철수' }, '박민수')).status, 200);
  const mine = (await call('', null, '이영희S')).body.ideas[0];
  assert.deepEqual([mine.state, mine.reply, mine.decidedBy], ['go', '반영하겠습니다', undefined]);
  assert.equal((await call('/del', { id: 1 }, '이영희S')).status, 409);       // 처리를 시작한 것은 지울 수 없다
});

test('AI 비서용 주소: 이름과 번호를 가리고, 새로 만들거나 끊으면 전 주소는 열리지 않는다', async t => {
  const call = await serve(t);
  await call('/add', { text: '이영희 님과 최신입 님 번호 010-1234-5678, 메일 a@b.com <script>x</script>' }, '김철수');
  assert.equal((await call.page('/agent/ideas/none')).status, 404);           // 만들기 전에는 아무것도 열리지 않는다
  const one = (await call('/admin/link?key=me', {}, '박민수')).body.path;
  assert.ok(!call.settings.get('idea_link').includes(one.split('/').pop()));   // 서버에는 열쇠를 그대로 두지 않는다
  const p = await call.page(one);
  assert.equal(p.status, 200); assert.equal(p.cache, 'no-store');
  assert.match(p.text, /○○○ 님과 ○○○ 님 번호 \(번호\), 메일 \(이메일\)/);
  for (const s of ['김철수', '이영희', '최신입', '1234', 'a@b.com', '<script>', '박민수']) assert.ok(!p.text.includes(s), s);
  const two = (await call('/admin/link?key=me', {}, '박민수')).body.path;
  assert.deepEqual([(await call.page(one)).status, (await call.page(two)).status], [404, 200]);
  // 이 열쇠로 다른 것은 열리지 않는다
  const key = two.split('/').pop();
  assert.equal((await call('/admin/list?key=' + key)).status, 403); assert.equal((await call('?key=' + key)).status, 403);
  await call('/admin/link?key=me', { remove: true }, '박민수');
  assert.equal((await call.page(two)).status, 404);
});

test('AI 비서 답변: 처리 중인 것만 적고, 사람이 처리한 건의는 고치지 못한다', async t => {
  const call = await serve(t);
  for (const s of ['글자를 키워 주세요', '화면을 바꿔 주세요']) await call('/add', { text: s }, '김철수');
  const url = (await call('/admin/link?key=me', {}, '박민수')).body.path;
  assert.equal((await call.send('/agent/ideas/none', { id: 1, state: 'done', reply: '네' })).status, 404);
  assert.equal((await call.send(url, { id: 1, state: 'done', reply: '' })).status, 400);
  assert.equal((await call.send(url, { id: 1, state: 'new', reply: '네' })).status, 400);
  assert.equal((await call.send(url, { id: 9, state: 'go', reply: '네' })).status, 404);
  assert.equal((await call.send(url, { id: 1, state: 'go', reply: '검토하고 있습니다', by: '박민수', text: 'x' })).status, 303);
  assert.equal((await call.send(url, { id: 1, state: 'done', reply: '반영했습니다' })).status, 303);     // 본인이 적은 것은 이어서 고친다
  assert.equal((await call.send(url, { id: 1, state: 'go', reply: '다시' })).status, 409);              // 끝난 것
  await call('/admin/decide?key=me', { id: 2, state: 'go', reply: '단장 답변' }, '박민수');
  assert.equal((await call.send(url, { id: 2, state: 'no', reply: '안 됩니다' })).status, 409);
  const mine = (await call('', null, '김철수')).body.ideas;
  assert.deepEqual(mine.map(x => [x.id, x.text, x.state, x.reply, x.ai]).sort((a, b) => a[0] - b[0]),
    [[1, '글자를 키워 주세요', 'done', '반영했습니다', true], [2, '화면을 바꿔 주세요', 'go', '단장 답변', false]]);
  assert.ok(!(await call.page(url)).text.includes('<form'));                                         // 적을 것이 없으면 칸도 없다
});

test('사용 안내: 지금 화면의 메뉴와 버튼 이름을 담고, 답변 페이지에 나온다', async t => {
  const fs = require('node:fs'), path = require('node:path'), read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const guide = read('agent-guide.md'), tabs = require('../public/frames').tabs('', new Set());
  for (const [, name] of tabs.matchAll(/>([가-힣]+)</g)) assert.ok(guide.includes(name), '메뉴 ' + name);
  // 안내에 「 」로 적은 이름은 화면 코드에 그대로 있어야 한다. 버튼 이름을 바꾸면 여기서 걸린다
  const ui = fs.readdirSync(path.join(__dirname, '../public')).filter(f => /\.(js|html)$/.test(f)).map(f => read('public/' + f)).join('\n');
  for (const [, name] of guide.matchAll(/「([^」]+)」/g)) assert.ok(ui.includes(name), '화면에 없는 이름: ' + name);
  const call = await serve(t), url = (await call('/admin/link?key=me', {}, '박민수')).body.path;
  assert.match((await call.page(url)).text, /<h3>골 판독<\/h3>/);
});

test('가리기와 고르기: 날짜는 남기고, 오래전에 끝난 건의는 뺀다', () => {
  assert.equal(R.mask('2026-12-27 경기, 계좌 3333 01 1234567', []), '2026-12-27 경기, 계좌 (번호)');
  const now = Date.parse('2027-02-01T00:00:00Z'), x = (id, state, decidedAt) => ({ id, state, text: 't', by: '김철수', at: '2026-12-01T00:00:00Z', decidedAt });
  assert.deepEqual(R.forAgent([x(1, 'new'), x(2, 'done', '2026-12-05T00:00:00Z'), x(3, 'no', '2027-01-30T00:00:00Z')], ROSTER, now).map(r => r.id), [3, 1]);
  assert.ok(!JSON.stringify(R.forAgent([x(1, 'new')], ROSTER, now)).includes('김철수'));
});

test('건의함 화면: 적은 글은 글자로만 보이고, 대신 보기에서는 나오지 않는다', () => {
  const I = { states: R.STATES, max: 500, ideas: [{ id: 1, text: '<img src=x>', at: '2026-12-31T00:00:00Z', state: 'new', reply: '' }, { id: 2, text: '가', at: '2026-12-31T00:00:00Z', state: 'go', reply: '<b>' }] };
  const h = UI.member(I);
  assert.ok(!h.includes('<img') && h.includes('&lt;b&gt;'));
  assert.equal((h.match(/data-ideadel/g) || []).length, 1);
  assert.equal(UI.member(I, true), ''); assert.equal(UI.member(undefined), '');
  assert.ok(!UI.admin({ ...I, link: null }).includes('주소 차단'));
});
