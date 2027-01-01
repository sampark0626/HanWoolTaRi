// 실행: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const express = require('express');
const G = require('../google-auth');
const A = require('../account-rules');

const CLIENT = 'cid.apps.googleusercontent.com';
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const getKey = async kid => { if (kid !== 'k1') throw new G.AuthError('알 수 없는 키'); return publicKey; };
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
function idToken(claims = {}, { kid = 'k1', key = privateKey } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const body = { iss: 'https://accounts.google.com', aud: CLIENT, sub: 'g-1', email: 'a@example.com',
    email_verified: true, iat: now, exp: now + 600, ...claims };
  const head = b64({ alg: 'RS256', kid, typ: 'JWT' }) + '.' + b64(body);
  return head + '.' + crypto.sign('RSA-SHA256', Buffer.from(head), key).toString('base64url');
}

test('ID 토큰: 맞으면 내용, 대상·만료·서명·발급자가 틀리면 거부', async () => {
  const c = await G.verifyIdToken(idToken(), { clientId: CLIENT, getKey });
  assert.equal(c.sub, 'g-1');
  await assert.rejects(G.verifyIdToken(idToken({ aud: 'other' }), { clientId: CLIENT, getKey }), /이 사이트용/);
  await assert.rejects(G.verifyIdToken(idToken({ exp: 1 }), { clientId: CLIENT, getKey }), /만료/);
  await assert.rejects(G.verifyIdToken(idToken({ iss: 'evil' }), { clientId: CLIENT, getKey }), /발급자/);
  const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  await assert.rejects(G.verifyIdToken(idToken({}, { key: other }), { clientId: CLIENT, getKey }), /서명/);
  await assert.rejects(G.verifyIdToken('abc', { clientId: CLIENT, getKey }), /맞지 않습니다/);
  await assert.rejects(G.verifyIdToken(idToken(), { clientId: '', getKey }), /설정되지 않았/);
});

test('로그인 쿠키: 서버만 만들 수 있고, 고치거나 만료되면 무효', () => {
  const s = G.sessions('secret');
  const v = s.make('g-1');
  assert.equal(s.read(v), 'g-1');
  assert.equal(s.read(v.replace(/.$/, c => (c === 'A' ? 'B' : 'A'))), null);
  assert.equal(G.sessions('other').read(v), null);
  const old = G.sessions('secret', { now: () => Date.now() - 400 * 86400e3 }).make('g-1');
  assert.equal(s.read(old), null);
});

// ---------- 활동명 규칙 ----------
const ROSTER = ['김철수', '임꺽정S', '임꺽정B', '이영희', '박민수'];
const LABELS = { 임꺽정S: '임꺽정 (동생)', 임꺽정B: '임꺽정 (형님)' };
const OKP = '010-0000-1234';
const ctx = (others = []) => ({
  seal: (p, sub) => `BOX:${sub}`,
  roster: ROSTER, labels: LABELS,
  linkedSub: (m, sub) => (others.find(o => o.sub !== sub && o.status === 'approved' && o.member === m) || {}).sub || null,
  nameTaken: (name, sub) => others.some(o => o.sub !== sub && o.status === 'approved' && !o.member && o.name === name),
});
const join = (a, input, c) => A.submitName(a, input, c);
const fresh = (sub = 'g-1') => ({ sub, status: 'new', name: null, member: null });

test('활동명: 실명 형식만 받는다', () => {
  assert.equal(A.cleanName('  김  철수 '), '김 철수');
  assert.throws(() => A.cleanName('김'), /2~20자/);
  assert.throws(() => A.cleanName('철수123'), /실명/);
  assert.throws(() => A.cleanName('<b>철수</b>'), /실명/);
});

test('명단에 있으면 바로 가입되고, 번호는 잠긴 채로만 남는다', () => {
  const a = A.submitName(fresh(), { name: '김철수', phone: OKP }, ctx());
  assert.deepEqual([a.status, a.reason, a.member, a.phone_box, A.memberOf(a)], ['approved', null, '김철수', 'BOX:g-1', '김철수']);
  assert.ok(!JSON.stringify(a).includes('0000'));
});

test('명단에 없거나 이미 다른 계정과 묶인 이름이면 임원진 승인 대기', () => {
  let a = A.submitName(fresh(), { name: '홍길동', phone: OKP }, ctx());
  assert.deepEqual([a.status, a.reason, a.member], ['pending', 'not_in_roster', null]);
  a = join(fresh('g-2'), { name: '김철수', phone: OKP }, ctx([{ sub: 'g-1', status: 'approved', member: '김철수' }]));
  assert.deepEqual([a.status, a.reason, a.member], ['pending', 'taken', '김철수']);
  assert.equal(A.memberOf(a), null);
  // 같은 계정이 다시 신청하면 자기 자신과는 겹치지 않는다
  assert.equal(join(fresh('g-1'), { name: '김철수', phone: OKP }, ctx([{ sub: 'g-1', status: 'pending', member: '김철수' }])).status, 'approved');
});

test('동명이인: 본인을 선택해야 한다', () => {
  assert.throws(() => A.submitName(fresh(), { name: '임꺽정', phone: OKP }, ctx()),
    e => e.status === 409 && e.extra.needChoice.map(c => c.label).join() === '임꺽정 (동생),임꺽정 (형님)');
  assert.throws(() => A.submitName(fresh(), { name: '임꺽정', phone: OKP, member: '김철수' }, ctx()), e => e.status === 409);
  const a = join(fresh(), { name: '임꺽정', phone: OKP, member: '임꺽정B' }, ctx());
  assert.deepEqual([a.status, a.member, a.name], ['approved', '임꺽정B', '임꺽정']);
});

test('동명이인: 활동 회원이 한 명이면 그분으로 바로 가입, 다음 분은 승인 대기', () => {
  const c = o => ({ ...ctx(o), dormant: new Set(['임꺽정B']) });
  const a = join(fresh(), { name: '임꺽정', phone: OKP }, c());
  assert.deepEqual([a.status, a.member], ['approved', '임꺽정S']);
  // 휴면인 쪽을 골라 보내도 활동 회원으로 본다
  assert.equal(A.submitName(fresh(), { name: '임꺽정', phone: OKP, member: '임꺽정B' }, c()).member, '임꺽정S');
  const two = () => A.submitName(fresh('g-2'), { name: '임꺽정', phone: OKP }, c([a]));
  assert.deepEqual([two().status, two().reason, two().member], ['pending', 'homonym', '임꺽정B']);
  const d = A.submitName(fresh('g-3'), { name: '임꺽정', phone: OKP }, c([a, { sub: 'g-2', status: 'approved', member: '임꺽정B' }]));
  assert.deepEqual([d.status, d.reason], ['pending', 'taken']);
});

test('이름: 띄어 적어도 명부와 맞고, 휴면 회원도 본인 이름이면 된다', () => {
  assert.equal(A.submitName(fresh(), { name: '김 철수', phone: OKP }, ctx()).member, '김철수');
  assert.equal(join(fresh(), { name: '이영희', phone: OKP }, { ...ctx(), dormant: new Set(['이영희']) }).status, 'approved');
});

test('이름 미리 입력: 한글 실명 꼴일 때만', () => {
  assert.equal(A.nameHint({ family_name: '김', given_name: '철수', name: '철수 김' }), '김철수');
  assert.equal(A.nameHint({ name: '김 철수' }), '김철수');
  for (const name of ['Chulsoo Kim', '축구왕123', '', undefined]) assert.equal(A.nameHint({ name }), '');
});

test('카톡·다른 앱 안 브라우저를 알아본다', () => {
  const S = require('../public/signin');
  assert.equal(S.inApp('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 KAKAOTALK 11.0.0'), 'kakao');
  assert.equal(S.inApp('Mozilla/5.0 (Linux; Android 15; SM-S921N; wv) AppleWebKit/537.36 Chrome/130 Mobile'), 'other');
  assert.equal(S.inApp('Mozilla/5.0 (Linux; Android 15; SM-S921N) AppleWebKit/537.36 SamsungBrowser/27.0 Chrome/125 Mobile Safari/537.36'), '');
  assert.equal(S.outUrl('https://a.b/?x=1&y=2'), 'kakaotalk://web/openExternal?url=https%3A%2F%2Fa.b%2F%3Fx%3D1%26y%3D2');
});

test('전화번호 칸: 숫자만 남기고 010-1234-5678 꼴로 맞춘다', () => {
  const S = require('../public/signin');
  assert.equal(S.formatPhone('01012345678'), '010-1234-5678');
  assert.equal(S.formatPhone('010'), '010');
  assert.equal(S.formatPhone('0101234'), '010-1234');
  assert.equal(S.formatPhone('01012345'), '010-1234-5');
  assert.equal(S.formatPhone('010-1234-5678'), '010-1234-5678');
  assert.equal(S.formatPhone('+82 10-1234-5678'), '010-1234-5678');
  assert.equal(S.formatPhone('01012345678999'), '010-1234-5678');
  assert.equal(S.formatPhone(''), '');
  // 지우기·붙여넣기: 하이픈이 다시 맞춰지고 커서는 숫자 자리를 지킨다
  const el = { value: '', selectionStart: 0, on: {}, setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; },
    addEventListener(t, f) { this.on[t] = f; } };
  S.phoneInput(el);
  el.value = '0101234'; el.selectionStart = 7; el.on.input();
  assert.deepEqual([el.value, el.selectionStart], ['010-1234', 8]);
  el.value = '010-1234-'; el.selectionStart = 9; el.on.input();            // 마지막 숫자를 지워 하이픈만 남았을 때
  assert.deepEqual([el.value, el.selectionStart], ['010-1234', 8]);
  el.value = '010-1234-5678'.replace('4', ''); el.selectionStart = 6; el.on.input();   // 가운데 숫자를 지웠을 때
  assert.equal(el.value, '010-1235-678');
  assert.equal(el.selectionStart, 6);
});

test('API: 구글 이름은 채워 주기만 하고 저장하거나 승인에 쓰지 않는다', async t => {
  const { srv, client } = await serve();
  t.after(() => srv.close());
  const c = client();
  let r = await c('POST', '/api/auth/google', { credential: idToken({ sub: 'g-h', name: '김철수' }) });
  assert.deepEqual([r.body.suggest, r.body.me.status, r.body.me.name], ['김철수', 'new', null]);
  r = await c('GET', '/api/auth/me');
  assert.ok(!JSON.stringify(r.body).includes('김철수'));
});

test('승인된 계정은 스스로 활동명을 변경할 수 없다', () => {
  const a = join(fresh(), { name: '김철수', phone: OKP }, ctx());
  assert.throws(() => A.submitName(a, { name: '홍길동', phone: OKP }, ctx()), /이미 승인/);
});

test('총무: 새 회원 승인·명부 회원으로 묶어 승인·같은 이름 막기·연결 해제', () => {
  let a = A.submitName(fresh(), { name: '홍길동', phone: OKP }, ctx());
  A.decide(a, 'approve', {}, ctx());
  assert.deepEqual([a.status, a.member, A.memberOf(a)], ['approved', null, '홍길동']);
  const b = A.submitName(fresh('g-2'), { name: '홍길동', phone: OKP }, ctx([a]));
  assert.equal(b.reason, 'name_taken');
  assert.throws(() => A.decide(b, 'approve', {}, ctx([a])), /같은 활동명/);
  const c = A.submitName(fresh('g-3'), { name: '박민수', phone: OKP }, ctx());
  A.decide(c, 'approve', {}, ctx());
  assert.equal(A.memberOf(c), '박민수');
  const d = A.submitName(fresh('g-4'), { name: '박민수', phone: OKP }, ctx([c]));
  assert.throws(() => A.decide(d, 'approve', { member: '박민수' }, ctx([c])), /이미 다른 계정/);
  A.decide(a, 'unlink', {}, ctx());
  assert.deepEqual([a.status, a.name], ['new', null]);
});

// ---------- API ----------
async function serve() {
  const fails = new Map();
  const app = express();
  app.use(express.json());
  const common = {
    ROSTER, LABELS,
    AUTH: Object.fromEntries(ROSTER.filter(v => v !== '박민수').map(v => [v, 'x'])), codeOk: (n, c) => c === '1234',
    tooMany: k => (fails.get(k) || 0) >= 5, noteFail: k => fails.set(k, (fails.get(k) || 0) + 1),
    guard: (req, res) => (req.query.key === 'K' ? true : (res.status(403).json({ error: 'no' }), false)),
  };
  const store = require('../account-store')(null), box = { seal: () => 'BOX', tokenOk: t => t === 'PC' };
  const accounts = require('../account-routes')(app, {
    ...common, store, box, ADMINS: '이영희(영희누나), 박민수',
    CLIENT_ID: CLIENT, SECRET: 's', IS_PROD: false, getKey,
  });
  require('../join-routes')(app, { store, box, votes: null });
  const cfg = new Map();
  require('../match-routes')(app, {
    ...common, store: require('../match-store')(null),
    settings: { get: async k => cfg.get(k) ?? null, set: async (k, v) => { cfg.set(k, v); } },
    boardStore: { state: async () => ({ coaches: ['김철수', null], delegates: [[], []] }) },
    ROSTER_VIEW: ROSTER.map(v => ({ v, label: LABELS[v] || v })), NEED_CODE: true,
    IS_PROD: false, HL_KEY: '', accounts,
  });
  const srv = app.listen(0);
  await new Promise(r => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const client = () => {
    let cookie = '';
    return async (method, path, body) => {
      const r = await fetch(base + path, {
        method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const set = r.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      return { status: r.status, body: await r.json(), cookie: set };
    };
  };
  // 이름과 번호를 내고, PC가 명부와 같다고 알려 온 것까지
  const pc = (path, body) => fetch(base + '/api/join/' + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-join-key': 'PC' }, body: body && JSON.stringify(body) }).then(r => r.json());
  const enter = async (c, name, result = 'same') => {
    const r = await c('POST', '/api/auth/name', { name, phone: OKP });
    for (const it of (await pc('pull')).items.filter(x => x.name === name)) await pc('done', { sub: it.sub, id: it.id, result });
    return r;
  };
  return { srv, client, pc, enter };
}

test('API: 로그인 → 활동명 → 바로 가입, 로그인한 기록원은 번호 없이 기록', async t => {
  const { srv, client, enter } = await serve();
  t.after(() => srv.close());
  const c = client();
  let r = await c('GET', '/api/auth/me');
  assert.equal(r.body.me, null);
  r = await c('POST', '/api/auth/google', { credential: idToken({ sub: 'g-kim' }) });
  assert.match(r.cookie, /hl_sess=.*HttpOnly.*SameSite=Lax/);
  assert.equal(r.body.me.status, 'new');
  r = await enter(c, '김철수');
  assert.deepEqual([r.body.me.status, r.body.me.phoneOk], ['approved', false]);
  r = await c('GET', '/api/auth/me');
  assert.deepEqual([r.body.me.status, r.body.me.phoneOk], ['approved', true]);
  // 김철수는 보드 감독 → 기록원. 로그인만으로 기록 모드
  r = await c('POST', '/api/matches/auth', {});
  assert.equal(r.body.ok, true);
  r = await c('POST', '/api/matches', { date: '2026-12-20', label: 1 });
  assert.equal(r.status, 200);
});

test('API: 명단 밖 회원은 대기 → 총무 승인 뒤 경기 라인업에 추가할 수 있다', async t => {
  const { srv, client, enter } = await serve();
  t.after(() => srv.close());
  const newbie = client(), admin = client(), kim = client();
  await newbie('POST', '/api/auth/google', { credential: idToken({ sub: 'g-new', email: 'n@example.com' }) });
  let r = await newbie('POST', '/api/auth/name', { name: '홍길동', phone: OKP });
  assert.equal(r.body.me.status, 'pending');
  r = await newbie('POST', '/api/matches/auth', {});
  assert.equal(r.status, 401);                                    // 승인 전이라 로그인 회원으로 안 친다
  r = await admin('GET', '/api/auth/admin/accounts?key=K');
  assert.equal(r.body.accounts[0].name, '홍길동');
  r = await admin('POST', '/api/auth/admin/decide?key=K', { sub: 'g-new', action: 'approve' });
  assert.equal(r.body.account.status, 'approved');
  r = await newbie('GET', '/api/auth/me');
  assert.equal(r.body.me.status, 'approved');
  r = await admin('GET', '/api/matches/meta');
  assert.ok(r.body.members.some(m => m.v === '홍길동' && m.extra));
  await kim('POST', '/api/auth/google', { credential: idToken({ sub: 'g-kim' }) });
  await enter(kim, '김철수');
  r = await kim('POST', '/api/matches', { date: '2026-12-20', label: 1 });
  r = await kim('POST', `/api/matches/${r.body.match.id}/lineup`, { rows: [{ member: '홍길동', team: 0 }, { member: '김철수', team: 1 }] });
  assert.equal(r.status, 200);
  r = await admin('GET', '/api/match-stats/player?name=' + encodeURIComponent('홍길동'));
  assert.equal(r.body.apps, 1);
});

test('API: 수정한 쿠키·남의 토큰은 통하지 않는다', async t => {
  const { srv, client } = await serve();
  t.after(() => srv.close());
  const c = client();
  let r = await c('POST', '/api/auth/google', { credential: idToken({ aud: 'other-site' }) });
  assert.equal(r.status, 401);
  r = await c('POST', '/api/auth/name', { name: '홍길동', phone: OKP });
  assert.equal(r.status, 401);
});

test('가입 관리자 이름: 괄호 안 다른 이름도 같이 인정', () => {
  const m = require('../account-routes').parseAdmins('변정후(변상주), 김주한 ,');
  assert.deepEqual([...m], ['변정후', '변상주', '김주한']);
  assert.equal(require('../account-routes').parseAdmins('').size, 0);
});

test('API: 가입 관리자는 로그인만으로 승인하고, 일반 회원·본인 처리는 막힌다', async t => {
  const { srv, client, enter } = await serve();
  t.after(() => srv.close());
  const lee = client(), kim = client(), newbie = client();
  await lee('POST', '/api/auth/google', { credential: idToken({ sub: 'g-lee' }) });
  await enter(lee, '이영희');
  let r = await lee('GET', '/api/auth/me');
  assert.equal(r.body.me.admin, true);
  await kim('POST', '/api/auth/google', { credential: idToken({ sub: 'g-kim' }) });
  await enter(kim, '김철수');
  r = await kim('GET', '/api/auth/me');
  assert.equal(r.body.me.admin, false);
  r = await kim('GET', '/api/auth/admin/accounts');
  assert.equal(r.status, 403);
  await newbie('POST', '/api/auth/google', { credential: idToken({ sub: 'g-new' }) });
  await newbie('POST', '/api/auth/name', { name: '홍길동', phone: OKP });
  r = await lee('GET', '/api/auth/admin/accounts');
  assert.equal(r.status, 200);
  assert.ok(r.body.accounts.some(a => a.sub === 'g-new' && a.status === 'pending'));
  r = await lee('POST', '/api/auth/admin/decide', { sub: 'g-lee', action: 'unlink' });
  assert.equal(r.status, 409);                                   // 본인 계정은 못 건드린다
  r = await lee('POST', '/api/auth/admin/decide', { sub: 'g-new', action: 'approve' });
  assert.equal(r.body.account.status, 'approved');
  r = await newbie('GET', '/api/auth/me');
  assert.equal(r.body.me.status, 'approved');
  r = await kim('POST', '/api/auth/admin/decide', { sub: 'g-new', action: 'unlink' });
  assert.equal(r.status, 403);
});

// ---------- 전화번호 대조 (총무 결정 2026-12-24) ----------
test('번호: 휴대전화 꼴만 받고 +82도 받는다', () => {
  assert.equal(A.cleanPhone('+82 10-0000-1234'), '01000001234');
  for (const p of ['', '1234', '02-000-0000', '010-12']) assert.throws(() => A.cleanPhone(p), /휴대전화/);
});

test('API: 번호가 달라도 가입되지만, 관리 권한은 본인 확인 뒤에 열린다', async t => {
  const { srv, client, pc, enter } = await serve();
  t.after(() => srv.close());
  const c = client();
  await c('POST', '/api/auth/google', { credential: idToken({ sub: 'g-x0' }) });
  let r = await enter(c, '이영희', 'differs');                                      // 이영희는 가입 관리자 이름
  assert.ok(!JSON.stringify(r.body).includes('0000') && !JSON.stringify(r.body).includes('BOX'));
  r = await c('GET', '/api/auth/me');
  assert.deepEqual([r.body.me.status, r.body.me.phoneOk, r.body.me.admin], ['approved', false, false]);
  assert.equal(r.body.me.phoneDiff, true);
  assert.equal((await c('GET', '/api/auth/admin/accounts')).status, 403);
  assert.equal((await c('POST', '/api/auth/name', { name: '김철수', phone: OKP })).status, 409);
  // 관리 목록에는 번호가 잠긴 채로도 나오지 않는다
  const list = await client()('GET', '/api/auth/admin/accounts?key=K');
  assert.ok(!/BOX|phone_box|"phone"/.test(JSON.stringify(list.body)));
  // 운영진이 본인 확인을 하면 열린다. 표가 다른 완료 신고로는 번호가 지워지지 않는다
  assert.equal((await client()('POST', '/api/auth/admin/decide?key=K', { sub: 'g-x0', action: 'filed' })).status, 200);
  assert.equal((await c('GET', '/api/auth/me')).body.me.admin, true);
  const k = client();
  await k('POST', '/api/auth/google', { credential: idToken({ sub: 'g-x1' }) });
  await k('POST', '/api/auth/name', { name: '김철수', phone: OKP });
  const [it] = (await pc('pull')).items;
  assert.equal((await pc('done', { sub: it.sub, id: '다른표', result: 'same' })).done, false);
  assert.equal((await pc('pull')).items.length, 1);
});

test('가입 결과: 승인 여부와 직책, 번호 상태를 알려준다', () => {
  const { result } = require('../public/signin');
  const base = { status: 'approved', name: '김철수', roles: [], phoneOk: true };
  const t = (o, j) => result({ ...base, ...o }, j);
  assert.match(t({ roles: ['운영단'] }, 'approved'), /승인되었습니다[^]*운영단[^]*관리 메뉴를/);
  assert.match(t({}, 'approved'), /일반 회원/);
  assert.match(t({}), /승인된 회원입니다/);
  // 번호가 안 맞으면 관리 메뉴가 열렸다고 말하지 않는다
  assert.match(t({ roles: ['감독'], phoneOk: false, phoneDiff: true }), /본인 확인이 끝나면 관리 메뉴가 열립니다[^]*번호가 바뀌어/);
  assert.match(t({ phoneOk: false }, 'auto'), /가입되었습니다[^]*자동으로 열립니다/);
  // 기다리는 분에게는 직책을 미리 말하지 않는다
  const w = t({ status: 'pending', roles: ['회장'], reason: '<b>' });
  assert.match(w, /승인 대기 중/); assert.doesNotMatch(w, /회장|<b>/);
});
