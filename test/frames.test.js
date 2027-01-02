// 실행: npm test
// 다섯 화면이 쓰는 것: 게시판 권한, 회비가 본인에게만 가는지, 팀 게시, 매주 일요일, 출석, 영상 원본 링크.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const makeGate = require('../login-gate');
const F = require('../public/frames');
const E = require('../event-rules');
const D = require('../draft');
const { cleanDoc } = require('../dues-routes');

const ROSTER = ['김철수', '이영희', '박민수'];
const kst = s => Date.parse(s + '+09:00');
const memSettings = () => { const m = new Map(); return { get: async k => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); } }; };

async function serve(t, { loginOn = false } = {}) {
  const app = express();
  app.use(express.json());
  const accounts = { enabled: loginOn, extraMembers: async () => [],
    memberOf: async req => (req.headers['x-me'] ? decodeURIComponent(req.headers['x-me']) : null),
    principal: async req => (req.headers['x-me'] ? { name: decodeURIComponent(req.headers['x-me']), phoneOk: (req.headers['x-phone'] || 'ok') === 'ok' } : null),
    phoneState: async req => req.headers['x-phone'] || 'ok' };
  const settings = memSettings(), fails = new Map();
  const roles = require('../roles').create({ settings, accounts });
  const deps = {
    roles,
    settings, ROSTER, ROSTER_VIEW: ROSTER.map(v => ({ v, label: v })), LABELS: {}, DORMANT: new Set(), AGE: {},
    AUTH: { 김철수: 'h', 이영희: 'h' }, NEED_CODE: true, IS_PROD: true, accounts, login: makeGate(accounts), HL_KEY: 'HL',
    codeOk: (n, c) => c === '1234', tooMany: () => false, noteFail: () => {}, fails,
    guard: (req, res) => (req.query.key === 'K' ? true : (res.status(403).json({ error: 'no' }), false)),
  };
  const boardStore = require('../board-store')(null);
  require('../roles').mount(app, { ...deps, accounts, strongKey: req => req.query.key === 'K' });
  require('../post-routes')(app, { ...deps, store: require('../post-store')(null) });
  require('../dues-routes')(app, deps);
  require('../board-routes')(app, { ...deps, store: boardStore });
  require('../match-routes')(app, { ...deps, store: require('../match-store')(null), boardStore });
  require('../event-routes')(app, { ...deps, store: require('../event-store')(null) });
  const srv = app.listen(0);
  await new Promise(r => srv.once('listening', r));
  t.after(() => srv.close());
  return async (path, body, me, headers = {}) => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/api${path}`, {
      method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...headers, ...(me ? { 'x-me': encodeURIComponent(me) } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  };
}

test('게시판: 임원진과 총무만 쓰고, 임원진은 자기 글만 수정한다', async t => {
  const call = await serve(t), who = (name, code = '1234') => ({ who: { name, code } }), post = { kind: 'event', title: '신년회', body: '6시' };
  assert.equal((await call('/posts/save', { ...post, ...who('김철수') })).status, 403);
  assert.equal((await call('/roles', { roles: { officer: ['김철수'] } })).status, 403);
  await call('/roles?key=K', { roles: { officer: ['김철수', '이영희', '없는사람'] } });
  assert.deepEqual((await call('/roles?key=K')).body.roles.officer, ['김철수', '이영희']);
  assert.equal((await call('/posts/save', { ...post, ...who('김철수', '0000') })).status, 403);
  assert.equal((await call('/posts/save', { ...post, title: ' ', ...who('김철수') })).status, 400);
  const { id } = (await call('/posts/save', { ...post, ...who('김철수') })).body;
  assert.equal((await call('/posts/save', { ...post, id, ...who('이영희') })).status, 403);
  assert.equal((await call('/posts/delete', { id, ...who('이영희') })).status, 403);
  await call('/posts/save?key=K', { kind: 'notice', title: '공지', pin: true });
  const j = (await call('/posts?member=' + encodeURIComponent('김철수'))).body;
  assert.deepEqual(j.posts.map(p => [p.title, p.author, p.mine]), [['공지', '총무', false], ['신년회', '김철수', true]]);
  assert.equal(j.canWrite, true);
  assert.equal((await call('/posts?member=' + encodeURIComponent('박민수'))).body.canWrite, false);
  assert.equal((await call('/posts/delete', { id, ...who('김철수') })).body.deleted, 1);
});

test('게시판: 로그인이 켜져 있으면 몸통의 이름을 믿지 않는다', async t => {
  const call = await serve(t, { loginOn: true });
  await call('/roles?key=K', { roles: { officer: ['김철수'] } });
  const b = { title: '글', who: { name: '김철수', code: '1234' } };
  assert.equal((await call('/posts/save', b)).status, 401);
  assert.equal((await call('/posts/save', b, '이영희')).status, 403);
  assert.equal((await call('/posts/save', b, '김철수')).status, 200);
});

test('게시판 사진: 붙이고, 수정해도 남고, 빼거나 글을 삭제하면 사라진다. JPEG가 아니면 받지 않는다', async t => {
  const call = await serve(t), jpg = 'data:image/jpeg;base64,/9j/' + 'A'.repeat(60000);
  const img = async id => { try { return (await call('/posts/' + id + '/image')).status; } catch (e) { return 'jpeg'; } };   // 사진은 JSON이 아니다
  for (const image of ['data:image/svg+xml;base64,PHN2Zz4=', 'data:image/jpeg;base64,PHN2Zz4=', 'x', 'data:image/jpeg;base64,/9j/' + 'A'.repeat(90000) + '"'])
    assert.equal((await call('/posts/save?key=K', { title: '글', image })).status, 400);
  assert.throws(() => require('../post-rules').cleanImage('data:image/jpeg;base64,/9j/' + 'A'.repeat(230000)), /너무 큽니다/);
  assert.equal((await call('/posts/save', { title: '글', image: jpg })).status, 403);
  const { id } = (await call('/posts/save?key=K', { kind: 'event', title: '임원진', image: jpg })).body;
  const list = async () => (await call('/posts')).body.posts;
  assert.ok((await list())[0].img && !JSON.stringify(await list()).includes('/9j/'));
  assert.equal(await img(id), 'jpeg');
  await call('/posts/save?key=K', { id, kind: 'event', title: '임원진 안내' });
  assert.equal(await img(id), 'jpeg');
  await call('/posts/save?key=K', { id, kind: 'event', title: '임원진 안내', image: '' });
  assert.deepEqual([await img(id), (await list())[0].img], [404, null]);
  await call('/posts/save?key=K', { id, title: '글', image: jpg });
  await call('/posts/delete?key=K', { id });
  assert.equal(await img(id), 404);
});

test('게시판 파일: 본인 글에만 붙이고, 수정해도 남고, 떼거나 글을 삭제하면 사라진다', async t => {
  const call = await serve(t), who = n => ({ who: { name: n, code: '1234' } }), pdf = Buffer.from('%PDF-1.7 시험').toString('base64');
  await call('/roles?key=K', { roles: { officer: ['김철수', '이영희'] } });
  const { id } = (await call('/posts/save', { title: '결산', ...who('김철수') })).body;
  const add = (name, data, n = '김철수') => call('/posts/file/add', { id, name, data, ...who(n) });
  const files = async () => (await call('/posts')).body.posts[0].files;
  const got = async fid => { try { return (await call(`/posts/${id}/file/${fid}`)).status; } catch (e) { return 'file'; } };
  assert.equal((await add('a.pdf', pdf, '이영희')).status, 403);
  assert.equal((await add('a.pdf', pdf, '박민수')).status, 403);
  for (const [n, d] of [['a.html', pdf], ['a.svg', pdf], ['a.pdf', Buffer.from('<script>').toString('base64')], ['a.pdf', 'x"y'], ['a.pdf', ''], ['a', pdf], ['a.constructor', pdf]])
    assert.equal((await add(n, d)).status, 400, n);
  const one = (await add('../폴더/결산 "보고".pdf', pdf)).body.id;
  assert.deepEqual((await files()).map(f => [f.name, f.size]), [['결산 보고.pdf', Buffer.from(pdf, 'base64').length]]);
  assert.equal(await got(one), 'file');
  await call('/posts/save', { id, title: '결산 수정', ...who('김철수') });
  assert.equal((await files()).length, 1);
  await add('b.pdf', pdf); await add('c.pdf', pdf);
  assert.equal((await add('d.pdf', pdf)).status, 400);
  assert.equal((await call('/posts/file/del', { id, fid: one, ...who('이영희') })).status, 403);
  assert.equal((await call('/posts/file/del', { id, fid: one, ...who('김철수') })).status, 200);
  assert.deepEqual([await got(one), (await files()).length], [404, 2]);
  const two = (await files())[0].id;
  await call('/posts/delete', { id, ...who('김철수') });
  assert.equal(await got(two), 404);
  assert.throws(() => require('../post-rules').cleanFile({ name: 'a.pdf', data: 'A'.repeat(4194308) }), /너무 큽니다/);
});

test('회비 안내: 기본 글이 있고 총무가 수정하면 바뀐다', async t => {
  const call = await serve(t);
  assert.match((await call('/posts')).body.rules.lines[0], /36만원/);
  assert.equal((await call('/posts/admin/rules', { text: '바꿈' })).status, 403);
  await call('/posts/admin/rules?key=K', { text: '한 줄\n\n두 줄 ' });
  assert.deepEqual((await call('/posts')).body.rules.lines, ['한 줄', '두 줄']);
});

const DUES = { year: '2026', asOf: '2026-12-06', members: {
  김철수: { target: 360000, paid: 90000, unpaid: 270000, state: '부분납', rows: [{ date: '2026-02-01', amount: 90000, desc: '통장 메모' }] },
  이영희: { target: 320000, paid: 320000, unpaid: 0, state: '완납', rows: [{ date: null, amount: 320000 }] } } };

test('회비: 로그인한 본인 것만, 정해진 칸만 내려간다', async t => {
  const call = await serve(t, { loginOn: true });
  assert.equal((await call('/dues/admin/upload', DUES)).status, 403);
  assert.equal((await call('/dues', null, '김철수')).body.state, 'empty');
  assert.equal((await call('/dues/admin/upload?key=K', DUES)).body.count, 2);
  assert.equal((await call('/dues')).status, 401);
  const r = await call('/dues?member=' + encodeURIComponent('이영희'), null, '김철수');      // 남의 이름을 붙여도 내 것
  assert.equal(r.body.me.paid, 90000);
  assert.deepEqual(r.body.me.rows, [{ date: '2026-02-01', amount: 90000 }]);
  assert.ok(!JSON.stringify(r.body).includes('320000'));
  assert.equal((await call('/dues', null, '박민수')).body.state, 'none');
  assert.equal((await call('/dues?key=X&member=' + encodeURIComponent('김철수'))).status, 403);
});

test('회비: 연도마다 따로 두고, 새해 것을 올려도 지난해 내역이 남는다', async t => {
  const call = await serve(t, { loginOn: true }), y27 = structuredClone(DUES);
  Object.assign(y27, { year: '2027', asOf: '2027-01-05' });
  y27.members = { 김철수: { target: 360000, paid: 0, unpaid: 360000, state: '미납', rows: [] }, 박민수: { target: 0, paid: 0, unpaid: 0, state: '면제', rows: [] } };
  await call('/dues/admin/upload?key=K', y27);
  await call('/dues/admin/upload?key=K', DUES);                                      // 지난해 것을 나중에 올려도 새해가 먼저
  let r = (await call('/dues', null, '김철수')).body;
  assert.deepEqual([r.year, r.me.unpaid, r.past.map(p => [p.year, p.me.unpaid])], ['2027', 360000, [['2026', 270000]]]);
  assert.match(F.dues(r), /2027년 회비[\s\S]*360,000원 남았습니다[\s\S]*2026년 회비[\s\S]*270,000원 남았습니다/);
  assert.deepEqual([...F.duesLine(r).matchAll(/<summary><span>(\d+)년/g)].map(m => m[1]), ['2027', '2026']);
  for (const html of [F.dues({ ...r, pay: {} }), F.duesLine({ ...r, pay: {} })]) assert.deepEqual([...html.matchAll(/data-pay="(\d+)"/g)].map(m => m[1]), ['2027', '2026']);
  r = (await call('/dues', null, '이영희')).body;                                     // 새해 명단에 없는 분도 지난해 내역은 본다
  assert.deepEqual([r.state, r.past.length, F.duesLine(r)], ['none', 1, '']);
  assert.deepEqual((await call('/dues', null, '박민수')).body.past, []);
  assert.deepEqual((await call('/dues/admin/info?key=K')).body.years.map(x => [x.year, x.count]), [['2027', 2], ['2026', 2]]);
  assert.equal((await call('/dues/admin/clear?key=K', {})).status, 400);
  await call('/dues/admin/clear?key=K', { year: '2027' });
  r = (await call('/dues', null, '김철수')).body;
  assert.deepEqual([r.year, r.past], ['2026', []]);
});

test('회비: 연도를 나누기 전에 저장한 한 해치도 그대로 읽는다', async () => {
  const settings = memSettings(), app = express(); await settings.set('dues_doc', JSON.stringify(DUES));
  require('../dues-routes')(app, { settings, ROSTER, guard: () => true });
  const srv = app.listen(0); await new Promise(r => srv.once('listening', r));
  const r = await (await fetch(`http://127.0.0.1:${srv.address().port}/api/dues?key=K&member=` + encodeURIComponent('김철수'))).json();
  srv.close();
  assert.deepEqual([r.year, r.me.paid, r.past], ['2026', 90000, []]);
});

test('하이라이트: 연도를 고르면 그 해 영상만, 고르지 않으면 영상이 있는 최근 해', () => {
  const clips = [{ date: '2026-12-27', part: '1경기', yt: 'aaaaaaaaaaa' }], one = { date: '2027-01-03', label: 1, video: 'https://youtu.be/bbbbbbbbbbb', teams: [], score: [] };
  assert.ok(F.videos([], clips, 6, '', '2027').includes('aaaaaaaaaaa'));               // 새해 첫 영상 전에는 지난해가 보인다
  assert.match(F.videos([], clips, 6, '2027', '2027'), /2027년에 등록된 하이라이트가 없습니다/);
  const h = F.videos([one], clips, 6, '', '2027');
  assert.ok(h.includes('bbbbbbbbbbb') && !h.includes('aaaaaaaaaaa') && h.includes('data-y="2026"'));
  assert.ok(!F.videos([], clips, 6, '', '2026').includes('data-season'));               // 한 해뿐이면 버튼이 없다
});

test('이체 계좌: 총무만 정하고, 남은 돈이 있는 본인에게만 간다', async t => {
  const call = await serve(t, { loginOn: true }), acc = { bank: '카카오뱅크', account: '0000-00-0000000', holder: '홍길동' };
  await call('/dues/admin/upload?key=K', DUES);
  assert.equal((await call('/dues', null, '김철수')).body.pay, undefined);
  assert.equal((await call('/dues/admin/pay', acc, '김철수')).status, 403);
  for (const bad of [{ bank: '없는은행' }, { account: '12' }, { account: '12345678901<b>' }, { holder: '' }]) assert.equal((await call('/dues/admin/pay?key=K', { ...acc, ...bad })).status, 400);
  assert.equal((await call('/dues/admin/pay?key=K', acc)).status, 200);
  const r = await call('/dues', null, '김철수');
  assert.deepEqual(r.body.pay, { bank: '카카오뱅크', code: '090', account: '0000000000000', show: '0000-00-0000000', holder: '홍길동' });
  assert.match(F.dues(r.body), /data-pay="2026"/);
  assert.equal((await call('/dues', null, '이영희')).body.pay, undefined);       // 다 낸 분
  assert.equal((await call('/dues', null, '박민수')).body.pay, undefined);       // 장부에 없는 분
  assert.equal((await call('/dues', null, '김철수', { 'x-phone': 'wait' })).body.pay, undefined);
  assert.equal((await call('/dues')).status, 401);
  await call('/dues/admin/pay?key=K', { remove: true });
  assert.equal((await call('/dues', null, '김철수')).body.pay, undefined);
});

test('이체 주소와 금액', () => {
  const l = F.payLinks({ bank: '카카오뱅크', code: '090', account: '0000000000000' }, 120000);
  assert.equal(l.kakao, 'kakaotalk://kakaopay/money/to/bank?bank_code=090&bank_account_number=0000000000000&amount=120000');
  assert.equal(new URL(l.toss).searchParams.get('bank'), '카카오뱅크');
  assert.deepEqual(['120,000', '30,000', '120,001', '0', '', '999'].map(s => F.payAmount(s, 120000)), [120000, 30000, 0, 0, 0, 0]);
});

test('깨어 있기: 아침 6시 30분부터 자정까지만, Render 에서만', async () => {
  const K = require('../keepalive');
  assert.deepEqual(['00:00', '06:29', '06:30', '12:00', '23:59'].map(h => K.awake(kst('2026-12-27T' + h + ':00'))), [false, false, true, true, true]);
  assert.equal(K.start({}), null);
  for (const [h, want] of [['12:00', true], ['03:00', false]]) {
    const hit = [];
    const tm = K.start({ url: 'http://x', every: 5, now: () => kst('2026-12-27T' + h + ':00'), get: async u => { hit.push(u); return { arrayBuffer: async () => {} }; } });
    await new Promise(r => setTimeout(r, 40)); clearInterval(tm);
    assert.equal(hit.length > 0, want);
  }
});

test('회비: 구글 로그인이 꺼져 있으면 이름만으로는 열리지 않는다', async t => {
  const call = await serve(t);
  await call('/dues/admin/upload?key=K', DUES);
  assert.deepEqual((await call('/dues?member=' + encodeURIComponent('김철수'))).body, { state: 'login-off' });
});

test('회비 파일: 합계가 안 맞거나 모르는 이름이 있으면 통째로 받지 않는다', () => {
  const edit = f => { const d = structuredClone(DUES); f(d); return () => cleanDoc(d, ROSTER); };
  assert.throws(edit(d => { d.members.김철수.paid = 100000; }), /합계/);
  assert.throws(edit(d => { d.members.모르는이 = d.members.김철수; }), /명부에 없는/);
  assert.throws(edit(d => { d.members.김철수.rows[0].amount = -1; }), /값이 맞지/);
  assert.throws(edit(d => { delete d.asOf; }), /회비 파일이 아닙니다/);
});

test('회비 화면: 남은 돈과 내역을 말로 보여준다', () => {
  const show = n => F.dues({ state: 'ok', year: '2026', asOf: '2026-12-06', me: cleanDoc(DUES, ROSTER).members[n] });
  assert.match(show('김철수'), /270,000원 남았습니다/);
  assert.match(show('김철수'), /납부 내역<span>12월 6일 기준[\s\S]*2월 1일/);
  assert.match(show('이영희'), /납부 내역/);
  assert.doesNotMatch(show('이영희'), /연말까지/);
  assert.match(show('이영희'), /납부 완료/);
  assert.match(show('이영희'), /전년도 선납/);
  assert.match(F.dues({ state: 'ok', year: '2026', asOf: '2026-12-06', me: { target: 0, paid: 0, unpaid: 0, state: '면제', rows: [] } }), /면제입니다/);
  assert.equal(F.duesLine({ state: 'login-off' }), '');
});

const ctx = { roster: ROSTER, isActive: () => true, label: n => n, ageOn: false };
const drafted = () => { const s = D.initial(); D.setup(s, { coaches: ['김철수', '이영희'] }, ctx); D.start(s, ctx, 0); D.pick(s, 0, '박민수', ctx); return s; };
const at = (x, y) => ({ 박민수: { x, y } });

test('팀 게시: 게시한 모습만 보이고, 수정한 것은 다시 게시해야 보인다', () => {
  const s = drafted();
  assert.throws(() => D.publish(s, 0, ctx), /한 명 이상/);
  D.setFormation(s, 0, { pieces: at(.5, .2) }, ctx);
  assert.equal(D.publishedOf(s)[0], null);
  D.publish(s, 0, ctx);
  assert.equal(D.publishState(s, 0).changed, false);
  D.setFormation(s, 0, { pieces: at(.1, .2) }, ctx);
  assert.equal(D.publishedOf(s)[0].pieces.박민수.x, .5);
  assert.equal(D.publishState(s, 0).changed, true);
  D.release(s, '박민수', ctx);                                    // 팀에서 빠지면 게시된 것에서도 빠진다
  assert.deepEqual(D.publishedOf(s)[0].pieces, {});
});

test('팀 게시: 이 기능 전에 짜 둔 포메이션은 계속 보인다', () => {
  const s = drafted();
  D.setFormation(s, 0, { pieces: at(.5, .2) }, ctx);
  delete s.published;
  assert.equal(D.publishedOf(s)[0].pieces.박민수.x, .5);
  assert.equal(D.publishedOf(s)[1], null);
  D.setFormation(s, 0, { pieces: at(.9, .2) }, ctx);
  assert.equal(D.publishedOf(s)[0].pieces.박민수.x, .5);
});

test('팀 게시 API: 짜는 중인 포메이션은 그 팀 감독과 총무에게만', async t => {
  const call = await serve(t), who = n => ({ name: n, code: '1234' });
  await call('/board/admin/setup?key=K', { coaches: ['김철수', '이영희'] });
  await call('/board/admin/start?key=K', { first: 0 });
  await call('/board/pick', { ...who('김철수'), player: '박민수' });
  await call('/board/formation', { ...who('김철수'), pieces: at(.5, .2) });
  assert.deepEqual((await call('/board')).body.formation[0].pieces, {});
  const mine = async n => (await call('/board/mine', who(n))).body.drafts;
  assert.equal((await mine('김철수'))[0].pieces.박민수.x, .5);
  assert.equal((await mine('이영희'))[0], null);
  assert.ok((await call('/board/mine?key=K', {})).body.drafts.every(Boolean));
  assert.equal((await call('/board/publish', who('박민수'))).status, 403);
  assert.ok((await call('/board/publish', who('김철수'))).body.pub.at);
  assert.equal((await call('/board')).body.formation[0].pieces.박민수.x, .5);
});

test('매주 일요일: 4주치를 만들고, 이미 있는 날과 삭제한 날은 다시 만들지 않는다', async t => {
  const now = kst('2026-12-24T10:00:00');
  const list = E.sundaysToMake(E.WEEKLY_DEFAULT, [{ date: '2027-01-03', kind: 'match' }, { date: '2027-01-10', kind: 'event' }], now);
  assert.deepEqual(list.map(x => [x.date, x.make]), [['2026-12-27', true], ['2027-01-03', false], ['2027-01-10', true], ['2027-01-17', true]]);
  assert.deepEqual(E.sundaysToMake({ on: true, until: '2027-01-17' }, [], now), []);
  assert.deepEqual(E.sundaysToMake({ on: false }, [], now), []);

  const call = await serve(t);
  const got = await Promise.all([1, 2, 3].map(() => call('/events')));            // 여럿이 한꺼번에 열어도 한 번만
  const up = got[2].body.upcoming;
  assert.equal(up.length, 4);
  assert.equal(new Set(up.map(e => e.date)).size, 4);
  await call('/events/admin/delete?key=K', { id: up[1].id });
  assert.equal((await call('/events')).body.upcoming.length, 3);
  await call('/events/admin/save?key=K', { id: up[2].id, date: up[2].date, time: '09:00', kind: 'practice' });
  assert.equal((await call('/events/admin/weekly', { on: true })).status, 403);
  await call('/events/admin/weekly?key=K', { on: true, time: '07:00', place: '운동장' });
  const after = (await call('/events')).body.upcoming.filter(e => e.date > up[0].date);
  assert.deepEqual(after.map(e => e.time), ['09:00', '07:00']);                    // 손댄 일정은 그대로
});

test('출석: 시작한 자체전·경기의 참석만 센다', () => {
  const now = kst('2026-12-24T10:00:00');
  const ev = (id, date, x = {}) => ({ id, date, time: '07:00', kind: 'practice', status: 'open', ...x });
  const events = [ev(1, '2026-12-20'), ev(2, '2026-12-13'), ev(3, '2026-11-29'), ev(4, '2026-12-27'),
    ev(5, '2026-12-06', { status: 'cancelled' }), ev(6, '2026-12-19', { kind: 'event' }), ev(7, '2025-12-28')];
  const yes = events.filter(e => e.id !== 2).map(e => ({ id: e.id, member: '김철수', s: 'yes' }));
  assert.deepEqual(E.attendance(events, yes, '김철수', now), { month: { yes: 1, held: 2 }, year: { yes: 2, held: 3 } });
  assert.deepEqual(E.attendance(events, yes, '이영희', now).year, { yes: 0, held: 3 });
});

test('하이라이트: 원본 링크를 같이 붙이고, 로그인이 켜지면 회원에게만 준다', async t => {
  const call = await serve(t, { loginOn: true }), hl = { 'x-hl-key': 'HL' };
  const v = { date: '2026-12-20', label: 1, url: 'https://youtu.be/abcdefghijk', drive: 'https://drive.google.com/file/d/x1/view?usp=sharing' };
  assert.equal((await call('/matches/video', { ...v, drive: 'https://evil.example/x' }, null, hl)).status, 400);
  assert.equal((await call('/matches/video', v, null, hl)).status, 200);
  assert.equal((await call('/matches/video', { ...v, drive: undefined }, null, hl)).status, 200);        // 빠뜨려도 지우지 않는다
  assert.equal((await call('/matches')).body.matches[0].drive, null);
  const seen = (await call('/matches', null, '김철수')).body.matches[0];
  assert.equal(seen.drive, v.drive);
  const one = (await call('/matches/' + seen.id)).body;
  assert.ok(!JSON.stringify(one).includes('drive.google'));
  // 나뉜 원본은 전부 받고, 로그인한 회원에게만 전부 준다
  const two = [v.drive, 'https://drive.google.com/file/d/x2/view?usp=sharing'];
  assert.equal((await call('/matches/video', { ...v, drives: [two[0], 'https://evil.example/x'] }, null, hl)).status, 400);
  assert.equal((await call('/matches/video', { ...v, drives: two }, null, hl)).status, 200);
  assert.equal((await call('/matches/video', { ...v, drive: undefined }, null, hl)).status, 200);
  const both = (await call('/matches', null, '김철수')).body.matches[0];
  assert.deepEqual([both.drive, both.drives], [two[0], two]);
  for (const p of ['/matches', '/matches/' + seen.id]) assert.ok(!JSON.stringify((await call(p)).body).includes('drive.google'));
  const page = F.videos([both], []);
  assert.ok(page.includes('원본 영상 1 (구글 드라이브)') && page.includes('원본 영상 2 (구글 드라이브)'));
  assert.ok(F.videos([seen], []).includes('원본 영상 (구글 드라이브)'));
  assert.equal((await call('/matches/video', { ...v, who: {} }, '박민수')).status, 403);
  assert.equal((await call('/matches/video?key=K', { ...v, label: 2 })).status, 200);
  assert.equal((await call('/matches/video', v)).status, 403);
});

test('화면: 글과 이름에 든 태그는 그대로 글자로 나온다', () => {
  const P = { kinds: { notice: '공지' }, canWrite: false, rules: { lines: ['<b>x'] },
    posts: [{ id: 1, kind: 'notice', title: '<img src=x>', body: '<script>1</script> https://a.example/?q="x', author: '<i>', at: '2026-12-23T16:00:00Z', mine: false }] };
  const html = F.titles(P) + F.rules(P) + F.posts(P, 1, false);
  assert.ok(!/<img|<script|<i>|<b>x/.test(html));
  assert.match(html, /12월 24일/);                                  // 한국 날짜
  assert.match(html, /href="https:\/\/a\.example\/\?q=&quot;x"/);
});

test('달력: 답한 날과 투표할 날이 다르게 보인다', () => {
  const j = { today: '2026-12-24', past: [], upcoming: [{ id: 1, date: '2026-12-27', title: '자체전', status: 'open', mine: 'yes' }, { id: 2, date: '2027-01-03', title: '자체전', status: 'open', mine: null }] };
  const dec = F.calendar(j, { ym: '2026-12', sel: '' });
  assert.match(dec, /data-date="2026-12-27"[^>]*참석/);
  assert.match(dec, /data-ym="2027-01"/);
  assert.equal((dec.match(/<i><\/i>/g) || []).length, 2);             // 12월 1일은 화요일
  assert.match(F.calendar(j, { ym: '2027-01', sel: '' }), /s-ask/);
});

test('회비: 전화번호가 확인되지 않은 계정에는 금액을 보내지 않는다', async t => {
  const call = await serve(t, { loginOn: true });
  for (const [p, state] of [['no', 'phone-wait'], ['wait', 'phone-wait']]) {
    const r = await call('/dues', null, '김철수', { 'x-phone': p });
    assert.deepEqual(r.body, { state });
  }
});

test('하이라이트: 주마다 묶고, 경기 기록에 붙은 영상과 겹치면 하나만 보인다', () => {
  const m = (date, label, yt) => ({ date, label, video: yt && 'https://youtu.be/' + yt, kind: 'practice', teams: ['A', 'B'], goals: 0, score: [0, 0], title: 't' });
  const c = (date, part, yt, vs = '') => ({ date, part, yt, vs });
  const clips = [c('2026-08-02', '10경기', 'c1010101010'), c('2026-08-02', '2경기', 'c0202020202'), c('2026-08-01', '영상 1', 'c0101010101'),
    c('2026-12-13', '1경기', 'xxxxxxxxxxx'), c('2025-12-07', '1경기', 'yyyyyyyyyyy', '<b>')];
  const w = F.weeks([m('2026-12-13', 1, 'aaaaaaaaaaa'), m('2026-12-13', 2, null)], clips);
  assert.deepEqual(w.map(x => [x.key, x.items.map(i => i.yt[0] + i.part)]), [
    ['2026-12-13', ['a1경기']], ['2026-08-02', ['c영상 1', 'c2경기', 'c10경기']], ['2025-12-07', ['y1경기']]]);
  const html = F.videos([], clips, 9, '2026');
  assert.match(html, /8월 1일 · 8월 2일</);
  assert.ok(!html.includes('12월 7일'));                     // 다른 해는 섞이지 않는다
  assert.match(F.videos([], clips, 9, '2025'), /12월 7일 &lt;b&gt;전/);
  assert.match(F.videos([], clips, 1, '2026'), /data-weeks="7"/);
  assert.ok(!F.videos([], clips, 3, '2026').includes('data-weeks'));
});

test('하이라이트 목록 파일: 날짜·주소가 맞고 겹치지 않는다', () => {
  const list = require('../highlights.json');
  for (const x of list) { assert.match(x.date, /^2026-\d\d-\d\d$/); assert.match(x.yt, /^[\w-]{11}$/); assert.ok(x.part); }
  assert.equal(new Set(list.map(x => x.yt)).size, list.length);
  assert.equal(new Set(list.map(x => x.date + x.part)).size, list.length);
});

test('하단 탭 빨간 점: 할 일이 있는 탭에만 붙는다', () => {
  const dots = html => html.split('</button>').map(b => [(b.match(/data-tab="([^"]*)"/) || [])[1], b.includes('할 일 있음')]);
  assert.deepEqual(dots(F.tabs('me', new Set())).filter(x => x[1]), []);
  assert.deepEqual(dots(F.tabs('me', new Set(['', 'event']))).filter(x => x[1]).map(x => x[0]), ['', 'event']);
  assert.deepEqual(dots(F.tabs('', new Set(['me']))).filter(x => x[1]).map(x => x[0]), ['me']);
});

test('팀정보: 팀 구성을 시작하기 전에도 감독과 고정 선수가 보인다', () => {
  const b = { phase: 'setup', names: ['청', '백'], coaches: [{ v: '가', label: '가' }, null], teams: [[], []], fixed: [['나', '가'], ['다']], pool: ['라', '마'] };
  assert.deepEqual(F.withFixed(b).teams, [['가', '나'], ['다']]);
  assert.match(F.teamStatus(b), /나머지 2명은 감독이 선발합니다/);
  // 아무것도 정하지 않았으면 비어 있고, 시작한 뒤에는 서버가 준 명단 그대로다
  assert.deepEqual(F.withFixed({ phase: 'setup', coaches: [null, null], teams: [[], []], fixed: [[], []] }).teams, [[], []]);
  const d = { ...b, phase: 'draft', turn: 1, teams: [['가', '라'], ['다']], pool: ['마'], log: [{ kind: 'pick', text: '1번째 · 청: <라>' }] };
  assert.equal(F.withFixed(d), d);
  assert.match(F.teamStatus(d), /<b>백<\/b> 차례이며 1명/);
  assert.match(F.teamStatus(d), /최근 선발: 1번째 · 청: &lt;라&gt;/);
  assert.equal(F.teamStatus({ ...d, phase: 'done' }), '');
  assert.equal(F.withFixed(null), null);
});

test('접기: 최근 주만 펼치고, 지난 주·달력·회비 안내는 접어 둔다', () => {
  const clip = (date, yt) => ({ date, part: '1경기', yt });
  const html = F.videos([], [clip('2026-12-27', 'aaaaaaaaaaa'), clip('2026-12-13', 'bbbbbbbbbbb')], 6, '2026');
  assert.deepEqual([...html.matchAll(/<details class="frweek frfold" data-fold="(w[\d-]+)"( open)?>/g)].map(m => [m[1], !!m[2]]), [['w2026-12-27', true], ['w2026-12-13', false]]);
  assert.match(F.rules({ rules: { lines: ['가'] } }), /<details class="frcard frfold" data-fold="rules"><summary>/);
  // 처리가 중단되면 접지 않는다
  const f = stage => F.flow({ state: { stage, videos: 1, at: '2026-12-27T03:00:00Z' } }, Date.parse('2026-12-27T03:10:00Z'));
  assert.match(f('error'), /data-fold="flow" open>/); assert.match(f('error'), /처리 중단/);
  assert.match(f('idle'), /data-fold="flow"><summary>/);
});

// ---------- 연간 계획 (단장 요청 2027-01-02) ----------
const RULE = [['match', '가나FC'], ['match', '다라FC'], ['practice', '훈련 및 자체전'], ['match', '가나FC'], ['practice', '자체전 또는 초대 매치']].map(([kind, title]) => ({ kind, title }));

test('연간 계획: 주차는 그 달의 몇 번째 일요일이고, 날짜별로 정한 것이 먼저다', () => {
  const p = { rule: E.cleanRule(RULE), days: {} };
  assert.deepEqual(['2027-01-03', '2027-01-10', '2027-01-17', '2027-01-24', '2027-01-31', '2027-02-07'].map(d => E.titleOf(E.planAt(p, d))),
    ['가나FC 경기', '다라FC 경기', '훈련 및 자체전', '가나FC 경기', '자체전 또는 초대 매치', '가나FC 경기']);
  p.days['2027-02-07'] = { kind: 'off', title: '' };
  assert.equal(E.planAt(p, '2027-02-07').kind, 'off');
  assert.equal(E.titleOf({ kind: 'match', title: '초대 매치' }), '초대 매치');
  const now = kst('2027-01-02T10:00:00');
  for (const d of [{ '2027-01-04': RULE[0] }, { '2026-12-27': RULE[0] }, { '2029-01-07': RULE[0] }, { '2027-01-03': { kind: 'event', title: '' } }, { '2027-01-03': { kind: 'x' } }])
    assert.throws(() => E.cleanDays(d, now), E.EventError);
  assert.throws(() => E.cleanRule(RULE.slice(1)), E.EventError);
  const plan = E.planned(p, [], { on: true, until: '2027-01-24' }, now);
  assert.deepEqual(plan.slice(0, 2).map(x => x.date), ['2027-01-31', '2027-02-14']);
  assert.deepEqual(E.planned(p, [], { on: false, until: '' }, now), []);
  assert.equal(E.planRows(p, [], '', now).at(-1).date, '2028-12-31');
});

test('연간 계획 API: 이미 열린 투표의 이름이 바뀌고 응답은 남는다. 따로 고친 일정은 그대로', async t => {
  const call = await serve(t), up = async () => (await call('/events')).body.upcoming;
  const wk = d => Math.ceil(+d.slice(8) / 7) - 1, want = d => E.titleOf(RULE[wk(d)]);
  const first = await up();
  const [a, b, c] = first.slice(-3);                                // 오늘이 일요일이어도 아직 시작하지 않은 날들
  await call('/events/reply?key=K', { id: a.id, member: '김철수', s: 'yes' });
  await call('/events/admin/save?key=K', { id: b.id, date: b.date, kind: 'event', title: '야유회' });
  assert.equal((await call('/events/admin/plan', { rule: RULE })).status, 403);
  assert.equal((await call('/events/admin/plan?key=K', { rule: RULE })).status, 200);
  let now = await up(), at = d => now.find(e => e.date === d);
  assert.deepEqual([at(a.date).title, at(a.date).yes, at(a.date).id], [want(a.date), 1, a.id]);
  assert.equal(at(b.date).title, '야유회');
  assert.equal(at(c.date).title, want(c.date));
  // 날짜 하나만 바꾸고, 쉬는 주로 바꾸면 취소로 보인다
  const later = (await call('/events')).body.plan[0];
  assert.equal(later.title, want(later.date));
  await call('/events/admin/plan?key=K', { days: { [a.date]: { kind: 'practice', title: '체력 훈련' }, [c.date]: { kind: 'off' }, [later.date]: { kind: 'event', title: '총회' } } });
  now = await up();
  assert.deepEqual([at(a.date).title, at(a.date).yes, at(c.date).status], ['체력 훈련', 1, 'cancelled']);
  assert.equal((await call('/events')).body.plan[0].title, '총회');
  // 기본을 다시 바꿔도 따로 정한 날은 그대로, 쉬던 주를 되살리면 다시 열린다
  await call('/events/admin/plan?key=K', { rule: RULE.map(() => ({ kind: 'practice', title: '' })), days: { [c.date]: { kind: 'practice', title: '' } } });
  now = await up();
  assert.deepEqual([at(a.date).title, at(c.date).title, at(c.date).status], ['체력 훈련', '자체전', 'open']);
  // 삭제한 주는 쉬는 주로 보이고, 다시 정하면 만들어진다
  await call('/events/admin/delete?key=K', { id: c.id });
  const row = async () => (await call('/events/admin/list?key=K')).body.plan.rows.find(r => r.date === c.date);
  assert.equal((await row()).kind, 'off');
  await call('/events/admin/plan?key=K', { days: { [c.date]: RULE[0] } });
  assert.deepEqual([(await row()).title, (await row()).made], ['가나FC', true]);
});

test('연간 계획 화면: 달력에 「예정」과 그 달 일정이 보인다', () => {
  const j = { today: '2027-01-02', past: [], upcoming: [{ id: 1, date: '2027-01-03', title: '가나FC 경기', status: 'open' }], plan: [{ date: '2027-01-31', kind: 'practice', title: '<b>초대' }] };
  const html = F.calendar(j, { ym: '2027-01', sel: '' });
  assert.match(html, /s-plan" data-date="2027-01-31"/);
  assert.match(html, /<ul class="frmonth">.*가나FC 경기.*&lt;b&gt;초대/);
  assert.equal(F.onDate(j, '2027-01-31')[0].planned, true);
});
