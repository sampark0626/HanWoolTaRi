// 직책별 권한: 회장 = 전부, 운영단 = 명부, 감독 = 두 팀, 임원 모두 = 가입 승인.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const R = require('../roles');
const D = require('../draft');

test('환경변수로 처음 직책을 읽고, 모르는 직책은 버린다', () => {
  const d = R.parseEnv('회장:가나다; 운영단:라마바,사아자;감독:차카타;없는직책:홍길동');
  assert.deepEqual(d, { president: ['가나다'], ops: ['라마바', '사아자'], coach: ['차카타'], officer: [] });
  assert.equal(R.parseEnv(''), null);
});

test('직책마다 열리는 주소가 다르다', () => {
  const d = R.clean({ president: ['회'], ops: ['운'], coach: ['감'], officer: ['임'] });
  const ok = (n, p) => R.capAllows(R.capsOf(d, n), p);
  for (const n of ['회', '운', '감', '임']) assert.ok(ok(n, '/api/auth/admin/accounts'), n + ' 승인');
  assert.ok(ok('운', '/api/roster/save') && !ok('감', '/api/roster') && ok('임', '/api/roster') && !ok('임', '/api/roster/save'));
  for (const p of ['/api/events/admin/save', '/api/kit/admin/round', '/api/dues/admin/upload']) assert.ok(ok('운', p) && !ok('감', p) && !ok('임', p), p);
  assert.ok(ok('감', '/api/board/admin/move') && ok('감', '/api/board/formation'));
  assert.ok(!ok('감', '/api/board/admin/reset') && !ok('감', '/api/board/pick') && !ok('운', '/api/board/formation'));
  for (const p of ['/api/roles', '/api/results', '/api/board/admin/reset']) {
    assert.ok(ok('회', p)); for (const n of ['운', '감', '임', '남']) assert.ok(!ok(n, p), n + p);
  }
});

test('선수 명단 수정: 확정 뒤에도 옮기고, 말과 게시본에서 빠지고, 감독은 못 옮긴다', () => {
  const roster = ['A', 'B', 'c', 'd', 'e', 'f'], ctx = { roster, isActive: (s, n) => n !== 'f', label: n => n };
  const st = D.initial();
  assert.throws(() => D.move(st, 'c', 0, ctx), /시작한 뒤/);
  D.setup(st, { coaches: ['A', 'B'] }, ctx); D.start(st, ctx, 0);
  D.pick(st, 0, 'c', ctx); D.pick(st, 1, 'd', ctx); D.pick(st, 0, 'e', ctx);
  D.setFormation(st, 0, { pieces: { c: { x: .5, y: .5 } } }, ctx); D.publish(st, 0, ctx);
  D.confirm(st, 0, true, ctx); D.confirm(st, 1, true, ctx);
  D.move(st, 'c', 1, ctx);
  assert.equal(st.phase, 'done');
  assert.deepEqual(st.teams, [['A', 'e'], ['B', 'd', 'c']]);
  assert.ok(!('c' in st.formation[0].pieces) && !('c' in st.published[0].pieces));
  assert.throws(() => D.move(st, 'A', 1, ctx), /감독/);
  assert.throws(() => D.move(st, 'f', 1, ctx), /활동/);
  assert.throws(() => D.move(st, 'c', undefined, ctx), /팀을 알 수/);
  D.move(st, 'c', null, ctx); D.move(st, 'c', 0, ctx);
  assert.deepEqual(st.teams[0], ['A', 'e', 'c']);
});

// 진짜 서버를 띄운다. 구글 확인만 「번호|이름」을 믿는 것으로 바꾼다.
const N = ['회장님', '운영님', '감독님', '임원님', '회원님', '상대님', '휴면님', '대기님'];
async function boot(t) {
  const PC = require('../phone-box').makeKeys(), port = 33000 + Math.floor(Math.random() * 2000);
  const p = spawn(process.execPath, ['-e', `const g=require('./google-auth');g.verifyIdToken=async t=>({sub:t,email:t+'@e.com'});require('./server.js')`], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATABASE_URL: '', PORT: String(port), ROSTER: N.join(','), DORMANT: '휴면님', ADMIN_KEY: 'K', ADMIN_PIN: '',
      GOOGLE_CLIENT_ID: 'x', JOIN_PC: PC.env, AUTH: '', ACCOUNT_ADMINS: '임원님',
      NUMBERS: N.map((n, i) => `${n}:${i + 1}`).join(','), SIZES: N.map(n => n + ':L').join(','), AGE: N.map(n => n + ':30대').join(','),
      ROLES: '회장:회장님;운영단:운영님,대기님;감독:감독님;임원:임원님' },
  });
  t.after(() => p.kill());
  await new Promise((ok, no) => { p.stdout.on('data', d => /서버 :/.test(d) && ok()); p.on('exit', () => no(new Error('서버가 꺼졌습니다'))); });
  const cookies = {};
  const call = async (url, me, body, pc) => {
    const r = await fetch(`http://127.0.0.1:${port}/api${url}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { 'content-type': 'application/json', ...(pc ? { 'x-join-key': PC.token } : {}), ...(cookies[me] ? { cookie: cookies[me] } : {}) } });
    const c = r.headers.get('set-cookie'); if (c && me) cookies[me] = c.split(';')[0];
    return { status: r.status, body: await r.json() };
  };
  for (const n of N) {
    await call('/auth/google', n, { credential: 'sub' + N.indexOf(n) });
    await call('/auth/name', n, { name: n, phone: '010-0000-1234' });
  }
  for (const it of (await call('/join/pull', '', null, true)).body.items) await call('/join/done', '', { sub: it.sub, id: it.id, result: it.name === '대기님' ? 'differs' : 'same' }, true);
  return call;
}

test('서버: 직책대로 열리고, 번호가 확인되지 않은 사람과 일반 회원은 막힌다', async t => {
  const call = await boot(t), st = async (...a) => (await call(...a)).status;
  const me = async n => (await call('/auth/me', n)).body.me;
  // 구글 로그인 응답에도 /auth/me 와 같은 직책·권한이 실린다 — 계정 화면은 이 응답만으로 바로 그린다
  const go = await call('/auth/google', '운영님', { credential: 'sub1' });
  assert.deepEqual(go.body.me.roles, ['운영단']);
  assert.ok(go.body.me.caps.includes('approve') && go.body.me.admin);
  assert.deepEqual((await call('/auth/google', '회원님', { credential: 'sub4' })).body.me.roles, []);
  assert.deepEqual((await me('회장님')).roles, ['회장']);
  assert.ok((await me('회장님')).caps.includes('all'));
  assert.deepEqual([(await me('대기님')).status, (await me('대기님')).caps], ['approved', []]);
  assert.deepEqual((await me('회원님')).caps, []);

  // 가입 승인: 임원 모두
  for (const n of ['회장님', '운영님', '감독님', '임원님']) assert.equal(await st('/auth/admin/accounts', n), 200, n);
  for (const [n, code] of [['회원님', 403], ['대기님', 403]]) assert.equal(await st('/auth/admin/accounts', n), code, n);
  assert.equal(await st('/auth/admin/accounts', ''), 401);
  // 직책이 있는 분의 본인 확인은 회장·총무만
  assert.equal(await st('/auth/admin/decide', '임원님', { sub: 'sub7', action: 'filed' }), 403);
  assert.equal(await st('/roster?key=me', '대기님'), 403);
  assert.equal(await st('/auth/admin/decide', '회장님', { sub: 'sub7', action: 'filed' }), 200);
  assert.equal(await st('/roster?key=me', '대기님'), 200);

  // 명부: 운영단과 회장
  assert.equal(await st('/roster?key=me', '운영님'), 200);
  for (const n of ['감독님', '회원님']) assert.equal(await st('/roster?key=me', n), 403, n);
  assert.equal(await st('/roster?key=me', ''), 401);
  assert.equal(await st('/roster?key=me', '임원님'), 200);                       // 임원은 보기만
  assert.equal(await st('/roster/save?key=me', '임원님', { member: '회원님' }), 403);
  assert.equal(await st('/roster', '운영님'), 403);
  const save = (n, b) => call('/roster/save?key=me', n, b);
  assert.equal((await save('운영님', { member: '회원님', number: 6, size: 'L', age: '30대', active: true })).status, 409);   // 상대님 번호
  const r = await save('운영님', { member: '회원님', number: 77, size: 'XL', age: '40대', active: true });
  assert.deepEqual(r.body.members.find(m => m.v === '회원님').diff, ['number', 'size', 'age']);
  assert.equal(r.body.log[0].by, '운영님');
  assert.deepEqual((await call('/kit?member=' + encodeURIComponent('회원님'), '회원님')).body.base, { number: 77, size: 'XL' });
  // 되돌리면 달라진 표시도 사라진다
  const back = await save('운영님', { member: '회원님', number: 5, size: 'L', age: '30대', active: true });
  assert.deepEqual(back.body.members.find(m => m.v === '회원님').diff, []);
  // 등번호를 이미 신청한 회원도 고친 값이 보인다
  await call('/kit/save', '회원님', { number: 88, size: 'M' });
  const o = await save('운영님', { member: '회원님', number: 89, size: 'M', age: '30대', active: true });
  assert.equal(o.body.members.find(m => m.v === '회원님').number, 89);
  // 휴면 → 활동은 보드에도 바로
  await save('운영님', { member: '휴면님', number: 7, size: 'L', age: '30대', active: true });
  assert.equal((await call('/board', '회원님')).body.members.find(m => m.v === '휴면님').active, true);
  // 새 회원
  assert.equal((await call('/roster/add?key=me', '운영님', { name: '새회원', number: 50, active: true })).status, 200);
  assert.equal(await st('/roster/add?key=me', '운영님', { name: '새회원' }), 409);
  assert.ok((await call('/config', '회원님')).body.roster.some(x => x.v === '새회원'));

  // 감독: 두 팀의 명단과 포메이션. 시작·초기화는 못 한다
  assert.equal(await st('/board/admin/setup?key=me', '감독님', { coaches: ['회원님', '상대님'] }), 403);
  assert.equal(await st('/board/admin/setup?key=me', '회장님', { coaches: ['회원님', '상대님'] }), 200);
  assert.equal(await st('/board/admin/start?key=me', '회장님', { first: 0 }), 200);
  for (const [p, to] of [['임원님', 0], ['운영님', 1]]) assert.equal(await st('/board/admin/move?key=me', '감독님', { player: p, to }), 200);
  for (const team of [0, 1]) {
    const f = await call('/board/formation?key=me', '감독님', { team, formation: '4-4-2', pieces: { [team ? '운영님' : '임원님']: { x: .513, y: .427 } } });
    assert.deepEqual([f.status, f.body.formation.pieces[team ? '운영님' : '임원님']], [200, { x: .513, y: .427 }]);
  }
  for (const n of ['운영님', '회원님']) assert.equal(await st('/board/admin/move?key=me', n, { player: '임원님', to: 1 }), 403, n);
  assert.equal(await st('/board/admin/reset?key=me&confirm=yes', '감독님', {}), 403);

  // 경기 기록: 회장·운영단은 따로 지정하지 않아도 되고, 임원·회원은 못 한다
  for (const [n, code, can] of [['운영님', 200, true], ['임원님', 403, false], ['회원님', 200, true], ['휴면님', 403, false]]) {      // 회원님은 지금 감독이다
    assert.equal((await call('/matches/meta', n)).body.can, can, n);
    assert.equal(await st('/matches/auth', n, {}), code, n);
  }

  // 직책: 회장과 총무만 정하고, 회장은 본인을 빼지 못한다
  assert.equal(await st('/roles?key=me', '운영님'), 403);
  assert.equal(await st('/roles?key=me', '회장님', { roles: { ops: ['운영님'] } }), 409);
  assert.equal(await st('/roles?key=me', '회장님', { roles: { president: ['회장님'], ops: [] } }), 200);
  assert.equal(await st('/roster?key=me', '운영님'), 403);
  // 권한이 없는 요청을 여러 번 해도 비밀번호 차단에 걸리지 않는다
  for (let i = 0; i < 9; i++) await call('/roster?key=me', '회원님');
  assert.equal(await st('/roster?key=K', ''), 200);
});
