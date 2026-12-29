// 바깥 문과 연락처. 로그인 없이 아무것도 새지 않는지, 연락처가 정한 분에게만 열리는지 진짜 서버로 본다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const C = require('../contacts');
const DIR = path.join(__dirname, '..');

const N = ['회장님', '운영님', '감독님', '임원님', '회원님', '휴면님', '새폰님'];
async function boot(t, extra = {}) {
  const port = 35000 + Math.floor(Math.random() * 2000);
  const h = n => crypto.createHash('sha256').update(`${n}:1234:s`).digest('hex').slice(0, 20);
  const p = spawn(process.execPath, ['-e', `const g=require('./google-auth');g.verifyIdToken=async t=>({sub:t,email:t+'@e.com'});require('./server.js')`], {
    cwd: DIR,
    env: { ...process.env, DATABASE_URL: '', RENDER: '', NODE_ENV: '', PORT: String(port), ROSTER: N.join(','), DORMANT: '휴면님', ADMIN_KEY: 'LONGKEY', ADMIN_PIN: '1111', HL_KEY: 'HL',
      GOOGLE_CLIENT_ID: 'x', AUTH_SALT: 's', AUTH: N.map(n => n + ':' + h(n)).join(','), CONTACT_KEY: 'ab'.repeat(32),
      NUMBERS: N.map((n, i) => `${n}:${i + 1}`).join(','), SIZES: N.map(n => n + ':L').join(','), AGE: '',
      ROLES: '회장:회장님;운영단:운영님;감독:감독님;임원:임원님', ...extra },
  });
  t.after(() => p.kill());
  let log = '';
  await new Promise((ok, no) => { const f = d => { log += d; if (/서버 :/.test(log)) ok(); }; p.stdout.on('data', f); p.stderr.on('data', f); p.on('exit', () => no(new Error('서버가 꺼졌습니다 ' + log))); });
  const jar = {};
  const call = async (url, me, body, headers = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}/api${url}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { 'content-type': 'application/json', ...(jar[me] ? { cookie: jar[me] } : {}), ...headers } });
    const c = r.headers.get('set-cookie'); if (c && me) jar[me] = c.split(';')[0];
    const text = await r.text();
    return { status: r.status, text, body: JSON.parse(text), headers: r.headers };
  };
  if (!extra.noLogin) for (const n of N) {
    await call('/auth/google', n, { credential: 'sub' + N.indexOf(n) });
    await call('/auth/name', n, { name: n, phone: n === '새폰님' ? '010-5555-9999' : '010-0000-1234' });
  }
  return { call, jar, port, log: () => log };
}

// 코드에 있는 /api 주소를 모두 모은다. 새 주소를 더하면 저절로 이 검사에 들어온다.
function routes() {
  const out = [];
  for (const f of fs.readdirSync(DIR).filter(x => x.endsWith('.js'))) {
    for (const m of fs.readFileSync(path.join(DIR, f), 'utf8').matchAll(/app\.(get|post|put|delete|patch)\(\s*'(\/api\/[^']+)'/g))
      out.push([m[1].toUpperCase(), m[2].replace(/:\w+/g, '1')]);
  }
  return out;
}

test('로그인하지 않으면 모든 /api 주소에서 회원 이름이 한 글자도 나오지 않는다', async t => {
  const { port } = await boot(t);
  const all = routes();
  assert.ok(all.length > 45, '주소를 ' + all.length + '개밖에 못 찾았다');
  const open = [];
  for (const [method, p] of all) {
    const r = await fetch(`http://127.0.0.1:${port}${p}?member=${encodeURIComponent('회원님')}`, { method, headers: { 'content-type': 'application/json' }, body: method === 'GET' ? undefined : '{}' });
    const text = await r.text();
    for (const n of N) assert.ok(!text.includes(n), `${method} ${p} 에 이름이 있다`);
    if (r.status !== 401) open.push(p);
  }
  assert.deepEqual([...new Set(open)].sort(), ['/api/auth/config', '/api/auth/google', '/api/auth/logout', '/api/auth/me', '/api/config', '/api/status']);
});

test('관문: 가입 전 계정·틀린 열쇠·다른 사이트는 막히고, 총무 열쇠는 읽기만 이어진다', async t => {
  const { call } = await boot(t);
  await call('/auth/google', '낯선이', { credential: 'stranger' });
  await call('/auth/name', '낯선이', { name: '모르는이', phone: '010-1111-2222' });
  assert.equal((await call('/board', '낯선이')).status, 401);
  assert.deepEqual((await call('/config', '낯선이')).body.roster, []);
  assert.equal((await call('/board', '회원님')).status, 200);
  // 총무 열쇠: 한 번 맞으면 열쇠 없는 읽기도 되지만 쓰기는 안 된다
  assert.equal((await call('/kit/admin/list?key=LONGKEY', '총무')).status, 200);
  assert.equal((await call('/board', '총무')).status, 200);
  assert.equal((await call('/board/positions', '총무', { member: '회원님', positions: ['ST'] })).status, 401);
  // 로그아웃하면 그 쿠키도 지워진다
  assert.match((await call('/auth/logout', '손님', {})).headers.get('set-cookie'), /hl_adm=;[^,]*Max-Age=0/);
  // HLEditor 열쇠는 경기 기록에서만 통한다
  assert.equal((await call('/matches', '', null, { 'x-hl-key': 'HL' })).status, 200);
  assert.equal((await call('/matches/video', '', { date: '2026-12-20', label: 1, url: 'https://youtu.be/aaaaaaaaaaa' }, { 'x-hl-key': 'HL' })).status, 200);
  assert.equal((await call('/matches', '', null, { 'x-hl-key': 'no' })).status, 403);
  assert.equal((await call('/board', '', null, { 'x-hl-key': 'HL' })).status, 401);
  // 다른 사이트에서 보낸 저장
  assert.equal((await call('/kit/save', '회원님', { number: 50, size: 'L' }, { origin: 'https://evil.example' })).status, 403);
  // 남의 사이즈
  const k = await call('/kit?member=' + encodeURIComponent('운영님'), '회원님');
  assert.equal(k.body.base.number, 5);
  const r = await call('/config', '');
  for (const x of ['content-security-policy', 'x-content-type-options', 'x-frame-options', 'referrer-policy']) assert.ok(r.headers.get(x), x);
  assert.equal(r.headers.get('x-powered-by'), null);
});

test('운영에서 로그인 설정이 빠지면 여는 대신 멈춘다', async t => {
  const { call } = await boot(t, { GOOGLE_CLIENT_ID: '', NODE_ENV: 'production', noLogin: '1' });
  assert.equal((await call('/board', '')).status, 503);
  assert.deepEqual((await call('/config', '')).body.roster, []);
});

test('연락처: 직책·본인 확인이 다 된 분만, 한 명씩, 기록을 남기며 본다', async t => {
  const { call, log } = await boot(t), st = async (...a) => (await call(...a)).status;
  const view = (n, m = '회원님') => call('/contacts/view', n, { member: m });
  const trust = (n, who, q = '') => st('/auth/admin/decide' + q, n, { sub: 'sub' + N.indexOf(who), action: 'trust' });
  const file = { kind: 'hanultari-contacts', members: { 회원님: { phone: '010-7777-8888', birth: '1980-02-03' }, 운영님: { phone: '', birth: '1975' } } };

  // 본인 확인 전에는 회장도 못 본다
  for (const n of ['회장님', '운영님', '임원님', '감독님', '회원님']) assert.equal((await view(n)).status, 403, n);
  // 본인 확인은 회장(본인 것 빼고)과 긴 열쇠만
  assert.equal(await trust('운영님', '임원님'), 403);
  assert.equal(await trust('회장님', '회장님'), 409);
  assert.equal(await trust('', '회장님', '?key=1111'), 403);
  assert.equal(await trust('', '회장님', '?key=LONGKEY'), 200);
  for (const n of ['운영님', '임원님', '감독님', '회원님']) assert.equal(await trust('회장님', n), 200);

  // 올리기는 회장·운영단. 총무 비밀번호로도 안 된다
  assert.equal(await st('/contacts/upload', '임원님', file), 403);
  assert.equal(await st('/contacts/upload?key=LONGKEY', '', file), 403);
  assert.equal(await st('/contacts/upload', '운영님', { kind: 'hanultari-contacts', members: { 없는이: { phone: '01011112222' } } }), 400);
  assert.equal(await st('/contacts/upload', '운영님', file), 200);

  for (const n of ['회장님', '운영님', '임원님']) assert.deepEqual((await view(n)).body, { phone: '01077778888', birth: '1980-02-03' }, n);
  for (const n of ['감독님', '회원님']) assert.equal((await view(n)).status, 403, n);
  assert.equal((await view('')).status, 401);
  assert.equal(await st('/contacts/view?key=LONGKEY', '', { member: '회원님' }), 403);
  // 상태에는 있는지 없는지만 있다
  const s = await call('/contacts/status', '임원님');
  assert.deepEqual(s.body.has, { 회원님: 'pb', 운영님: 'b' });
  assert.ok(!/7777|1980|1975/.test(s.text));
  // 기록
  const l = await call('/contacts/log', '회장님');
  assert.equal(l.body.log.filter(x => /회원님 연락처 열람/.test(x.text)).length, 3);
  assert.ok(!/7777|1980/.test(l.text) && !/7777|1980/.test(log()));
  assert.equal(await st('/contacts/log', '임원님'), 403);
  // 명부 어디에도 섞이지 않는다
  assert.ok(!/7777|1980/.test((await call('/roster?key=me', '운영님')).text));
  // 한 시간 한도
  let last = 200;
  for (let i = 0; i < 45 && last === 200; i++) last = (await view('임원님')).status;
  assert.equal(last, 429);
  assert.equal((await view('운영님')).status, 200);
  // 연결을 풀면 확인도 사라진다
  await st('/auth/admin/decide', '회장님', { sub: 'sub1', action: 'unlink' });
  await call('/auth/name', '운영님', { name: '운영님', phone: '010-0000-1234' });
  assert.equal((await view('운영님')).status, 403);
});

test('가입하며 입력한 번호: 볼 수 있는 분에게만 다 보이고, 저장은 암호문이다', async t => {
  const { call } = await boot(t);
  const see = async n => (await call('/auth/admin/accounts', n)).body.accounts.find(a => a.name === '새폰님').phone;
  assert.equal(await see('감독님'), '010****9999');
  assert.equal(await see('운영님'), '010****9999');                   // 본인 확인 전
  await call('/auth/admin/decide?key=LONGKEY', '', { sub: 'sub1', action: 'trust' });
  assert.equal(await see('운영님'), '01055559999');

  const raw = require('../account-store')(null), box = C.sealer('cd'.repeat(32)), s = C.sealedAccounts(raw, box);
  await raw.upsert('a', () => ({ sub: 'a', phone: '01012345678' }));
  await s.migrate();
  assert.ok(!JSON.stringify(await raw.all()).includes('12345678'));
  assert.equal((await s.get('a')).phone, '01012345678');
  await s.update('a', x => { delete x.phone; return x; });
  assert.deepEqual(await raw.get('a'), { sub: 'a' });
  // 다른 사람 자리로 옮긴 암호문은 풀리지 않는다
  assert.throws(() => box.open(box.seal('x', 'mem:가'), 'mem:나'));
  assert.equal(C.sealer('짧은열쇠'), null);
});

test('짧은 비밀번호로는 직책을 바꾸지 못하고, 많이 틀리면 하루 동안 닫힌다', async t => {
  const { call } = await boot(t);
  assert.equal((await call('/roles?key=1111', '')).status, 200);
  assert.equal((await call('/roles?key=1111', '', { roles: { president: ['회원님'] } })).status, 403);
  assert.equal((await call('/roles?key=LONGKEY', '', { roles: { president: ['회장님'], ops: ['운영님'] } })).status, 200);
});

test('유니폼 신청 기간에만 등번호를 바꾼다', async t => {
  const { call } = await boot(t);
  const save = (n, num) => call('/kit/save', n, { number: num, size: 'L' });
  const act = b => call('/kit/admin/round?key=me', '운영님', b);
  assert.equal((await save('회원님', 51)).status, 403);                // 관리자가 열기 전에는 닫혀 있다
  assert.equal((await call('/kit', '회원님')).body.open, false);
  await act({ act: 'open' });
  assert.equal((await save('회원님', 51)).status, 200);
  assert.equal((await call('/kit', '회원님')).body.round.asked, true);
  assert.equal((await call('/kit/admin/round?key=me', '감독님', { act: 'close' })).status, 403);
  await act({ act: 'close' });
  assert.equal((await call('/kit', '회원님')).body.open, false);
  assert.equal((await save('회원님', 52)).status, 403);
  await act({ act: 'allow', member: '회원님' });
  assert.equal((await call('/kit', '회원님')).body.open, true);
  assert.equal((await call('/kit', '임원님')).body.open, false);
  assert.equal((await save('회원님', 52)).status, 200);
  assert.equal((await save('임원님', 53)).status, 403);
  await act({ act: 'new', name: '2028 유니폼' });
  const k = (await call('/kit', '회원님')).body;
  assert.deepEqual([k.open, k.round.name, k.round.asked, k.count.done, k.mine.number], [true, '2028 유니폼', false, 0, 52]);
  assert.equal((await save('회원님', 52)).status, 200);                // 쓰던 번호 그대로
  assert.equal((await call('/kit', '회원님')).body.count.done, 1);
});

test('여러 명을 한 번에 활동으로: 번호가 겹치면 아무도 바꾸지 않는다', async t => {
  const { call } = await boot(t);
  const bulk = b => call('/roster/bulk?key=me', '운영님', b);
  const act = async n => (await call('/roster?key=me', '운영님')).body.members.find(m => m.v === n);
  assert.deepEqual([(await act('회원님')).join, (await act('회원님')).phone, (await act('새폰님')).phone], ['yes', 'ok', 'diff']);
  await call('/kit/admin/round?key=me', '운영님', { act: 'open' });
  await call('/kit/save', '회원님', { number: 6, size: 'L' });         // 휴면님이 쓰던 번호
  assert.equal((await bulk({ members: ['휴면님'], active: true })).status, 409);
  assert.equal((await act('휴면님')).active, false);
  await call('/kit/save', '회원님', { number: 60, size: 'L' });
  assert.equal((await bulk({ members: ['휴면님'], active: true })).status, 200);
  assert.equal((await act('휴면님')).active, true);
  assert.equal((await bulk({ members: ['휴면님', '회원님'], active: false })).status, 200);
  assert.equal((await act('회원님')).active, false);
});

test('운영: 페이지는 매번 새로 확인하고, 버전이 붙은 파일만 한 시간 담아 둔다', async t => {
  const { port } = await boot(t, { NODE_ENV: 'production', noLogin: true });
  const cc = async p => (await fetch(`http://127.0.0.1:${port}${p}`)).headers.get('cache-control');
  for (const p of ['/', '/index.html', '/account.html']) assert.equal(await cc(p), 'no-cache', p);
  assert.match(await cc('/app.js'), /max-age=3600/);
});
