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
const OKP = '010-0000-1234';                 // 명부 번호 뒷자리는 모두 1234라고 친다
const ctx = (others = []) => ({
  phoneOk: (v, last4) => last4 === '1234',
  roster: ROSTER, labels: LABELS,
  linkedSub: (m, sub) => (others.find(o => o.sub !== sub && o.status === 'approved' && o.member === m) || {}).sub || null,
  nameTaken: (name, sub) => others.some(o => o.sub !== sub && o.status === 'approved' && !o.member && o.name === name),
});
const fresh = (sub = 'g-1') => ({ sub, status: 'new', name: null, member: null });

test('활동명: 실명 형식만 받는다', () => {
  assert.equal(A.cleanName('  김  철수 '), '김 철수');
  assert.throws(() => A.cleanName('김'), /2~20자/);
  assert.throws(() => A.cleanName('철수123'), /실명/);
  assert.throws(() => A.cleanName('<b>철수</b>'), /실명/);
});

test('명단에 있고 번호가 맞으면 바로 승인', () => {
  const r = A.submitName(fresh(), { name: '김철수', phone: OKP }, ctx());
  assert.equal(r.auto, true);
  assert.deepEqual([r.account.status, r.account.member, r.account.decided_by], ['approved', '김철수', 'auto']);
  assert.equal(A.memberOf(r.account), '김철수');
  assert.equal(A.submitName(fresh('g-9'), { name: '이영희', phone: OKP }, ctx()).auto, true);
});

test('명단에 없거나 이미 다른 계정과 묶인 이름이면 총무 승인 대기', () => {
  let r = A.submitName(fresh(), { name: '홍길동', phone: OKP }, ctx());
  assert.deepEqual([r.account.status, r.account.reason, r.account.member], ['pending', 'not_in_roster', null]);
  r = A.submitName(fresh('g-2'), { name: '김철수', phone: OKP }, ctx([{ sub: 'g-1', status: 'approved', member: '김철수' }]));
  assert.deepEqual([r.account.status, r.account.reason, r.account.member], ['pending', 'taken', '김철수']);
  assert.equal(A.memberOf(r.account), null);
  // 같은 계정이 다시 신청하면 자기 자신과는 겹치지 않는다
  r = A.submitName(fresh('g-1'), { name: '김철수', phone: OKP }, ctx([{ sub: 'g-1', status: 'pending', member: '김철수' }]));
  assert.equal(r.auto, true);
});

test('동명이인: 본인을 선택해야 승인', () => {
  assert.throws(() => A.submitName(fresh(), { name: '임꺽정', phone: OKP }, ctx()),
    e => e.status === 409 && e.extra.needChoice.map(c => c.label).join() === '임꺽정 (동생),임꺽정 (형님)');
  assert.throws(() => A.submitName(fresh(), { name: '임꺽정', phone: OKP, member: '김철수' }, ctx()), e => e.status === 409);
  const r = A.submitName(fresh(), { name: '임꺽정', phone: OKP, member: '임꺽정B' }, ctx());
  assert.deepEqual([r.account.status, r.account.member, r.account.name], ['approved', '임꺽정B', '임꺽정']);
});

test('동명이인: 활동 회원이 한 명이면 그분으로 바로 승인, 다음 분은 총무 확인', () => {
  const c = o => ({ ...ctx(o), dormant: new Set(['임꺽정B']) });
  const a = A.submitName(fresh(), { name: '임꺽정', phone: OKP }, c()).account;
  assert.deepEqual([a.status, a.member], ['approved', '임꺽정S']);
  // 휴면인 쪽을 골라 보내도 바로 승인되지 않는다
  assert.equal(A.submitName(fresh(), { name: '임꺽정', phone: OKP, member: '임꺽정B' }, c()).account.member, '임꺽정S');
  const b = A.submitName(fresh('g-2'), { name: '임꺽정', phone: OKP }, c([a])).account;
  assert.deepEqual([b.status, b.reason, b.member], ['pending', 'homonym', '임꺽정B']);
  const d = A.submitName(fresh('g-3'), { name: '임꺽정', phone: OKP }, c([a, { sub: 'g-2', status: 'approved', member: '임꺽정B' }])).account;
  assert.deepEqual([d.status, d.reason], ['pending', 'taken']);
});

test('이름: 띄어 적어도 명부와 맞고, 휴면 회원도 본인 이름이면 승인된다', () => {
  assert.equal(A.submitName(fresh(), { name: '김 철수', phone: OKP }, ctx()).account.member, '김철수');
  assert.equal(A.submitName(fresh(), { name: '이영희', phone: OKP }, { ...ctx(), dormant: new Set(['이영희']) }).auto, true);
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
  const a = A.submitName(fresh(), { name: '김철수', phone: OKP }, ctx()).account;
  assert.throws(() => A.submitName(a, { name: '홍길동', phone: OKP }, ctx()), /이미 승인/);
});

test('총무: 새 회원 승인·명부 회원으로 묶어 승인·같은 이름 막기·연결 해제', () => {
  let a = A.submitName(fresh(), { name: '홍길동', phone: OKP }, ctx()).account;
  A.decide(a, 'approve', {}, ctx());
  assert.deepEqual([a.status, a.member, A.memberOf(a)], ['approved', null, '홍길동']);
  const b = A.submitName(fresh('g-2'), { name: '홍길동', phone: OKP }, ctx([a])).account;
  assert.equal(b.reason, 'name_taken');
  assert.throws(() => A.decide(b, 'approve', {}, ctx([a])), /같은 활동명/);
  const c = A.submitName(fresh('g-3'), { name: '박민수', phone: OKP }, ctx()).account;
  A.decide(c, 'approve', {}, ctx());
  assert.equal(A.memberOf(c), '박민수');
  const d = A.submitName(fresh('g-4'), { name: '박민수', phone: OKP }, ctx([c])).account;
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
  const accounts = require('../account-routes')(app, {
    ...common, store: require('../account-store')(null), ADMINS: '이영희(영희누나), 박민수',
    CLIENT_ID: CLIENT, SECRET: 's', IS_PROD: false, getKey,
  });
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
  return { srv, client };
}

test('API: 로그인 → 활동명 → 자동 승인, 로그인한 기록원은 번호 없이 기록', async t => {
  const { srv, client } = await serve();
  t.after(() => srv.close());
  const c = client();
  let r = await c('GET', '/api/auth/me');
  assert.equal(r.body.me, null);
  r = await c('POST', '/api/auth/google', { credential: idToken({ sub: 'g-kim' }) });
  assert.match(r.cookie, /hl_sess=.*HttpOnly.*SameSite=Lax/);
  assert.equal(r.body.me.status, 'new');
  r = await c('POST', '/api/auth/name', { name: '김철수', phone: OKP });
  assert.equal(r.body.auto, true); assert.equal(r.body.me.status, 'approved');
  // 김철수는 보드 감독 → 기록원. 로그인만으로 기록 모드
  r = await c('POST', '/api/matches/auth', {});
  assert.equal(r.body.ok, true);
  r = await c('POST', '/api/matches', { date: '2026-12-20', label: 1 });
  assert.equal(r.status, 200);
});

test('API: 명단 밖 회원은 대기 → 총무 승인 뒤 경기 라인업에 추가할 수 있다', async t => {
  const { srv, client } = await serve();
  t.after(() => srv.close());
  const newbie = client(), admin = client(), kim = client();
  await newbie('POST', '/api/auth/google', { credential: idToken({ sub: 'g-new', email: 'n@example.com' }) });
  let r = await newbie('POST', '/api/auth/name', { name: '홍길동', phone: OKP });
  assert.deepEqual([r.body.auto, r.body.me.status], [false, 'pending']);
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
  await kim('POST', '/api/auth/name', { name: '김철수', phone: OKP });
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
  const { srv, client } = await serve();
  t.after(() => srv.close());
  const lee = client(), kim = client(), newbie = client();
  await lee('POST', '/api/auth/google', { credential: idToken({ sub: 'g-lee' }) });
  let r = await lee('POST', '/api/auth/name', { name: '이영희', phone: OKP });
  assert.equal(r.body.me.status, 'approved');
  r = await lee('GET', '/api/auth/me');
  assert.equal(r.body.me.admin, true);
  await kim('POST', '/api/auth/google', { credential: idToken({ sub: 'g-kim' }) });
  await kim('POST', '/api/auth/name', { name: '김철수', phone: OKP });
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

test('이름이 명부에 있으면 번호가 달라도 바로 승인, 새 번호는 명부에 옮길 때까지만 둔다', () => {
  const NEW = '010-0000-9999';
  const r = A.submitName(fresh(), { name: '김철수', phone: NEW }, ctx()), a = r.account;
  assert.equal(r.auto, true);
  assert.deepEqual([a.status, a.reason, a.member, a.phone, a.phone_ok], ['approved', null, '김철수', '01000009999', false]);
  assert.equal(A.memberOf(a), '김철수');
  A.decide(a, 'filed', {}, ctx());
  assert.ok(!('phone' in a) && a.phone_ok);
  assert.throws(() => A.decide(a, 'filed', {}, ctx()), /옮길 전화번호가 없/);
  const none = A.submitName(fresh(), { name: '김철수', phone: NEW }, { ...ctx(), phoneOk: () => null }).account;
  assert.deepEqual([none.status, none.phone, none.phone_ok], ['approved', '01000009999', false]);
  // 맞은 번호는 저장하지 않는다
  assert.ok(!('phone' in A.submitName(fresh(), { name: '김철수', phone: OKP }, ctx()).account));
});

test('번호를 5번 틀리면 맞는 번호를 넣어도 번호는 총무가 확인한다 (가입은 그대로)', () => {
  const a = A.submitName(fresh(), { name: '김철수', phone: '010-0000-0000' }, ctx()).account;
  for (let i = 1; i < 5; i++) A.submitPhone(a, { phone: '010-0000-000' + i }, ctx());
  A.submitPhone(a, { phone: OKP }, ctx());
  assert.deepEqual([a.status, a.phone_ok], ['approved', false]);
});

test('동명이인은 번호가 맞는 분으로, 연결을 풀면 번호 확인도 풀린다', () => {
  const a = A.submitName(fresh(), { name: '임꺽정', phone: OKP }, { ...ctx(), phoneOk: v => v === '임꺽정B' }).account;
  assert.deepEqual([a.status, a.member], ['approved', '임꺽정B']);
  A.decide(a, 'unlink', {}, ctx());
  assert.equal(a.phone_ok, false);
});

test('번호 확인: 맞으면 바로, 다르면 총무가 명부에 옮긴 뒤 phone_ok', () => {
  const old = () => ({ sub: 'g-1', status: 'approved', name: '김철수', member: '김철수', decided_by: 'auto' });
  assert.equal(A.submitPhone(old(), { phone: OKP }, ctx()).phone_ok, true);
  const w = A.submitPhone(old(), { phone: '010-0000-9999' }, ctx());
  assert.deepEqual([!!w.phone_ok, w.phone, w.status], [false, '01000009999', 'approved']);
  A.decide(w, 'filed', {}, ctx());
  assert.equal(w.phone_ok, true);
  assert.throws(() => A.submitPhone({ ...old(), phone_ok: true }, { phone: '010-0000-9999' }, ctx()), /이미/);
});

test('API: 남의 이름으로 먼저 가입해도 번호가 안 맞으면 관리 권한이 없고, 번호를 계속 넣어 볼 수 없다', async t => {
  const { srv, client } = await serve();
  t.after(() => srv.close());
  const c = client();
  await c('POST', '/api/auth/google', { credential: idToken({ sub: 'g-x0' }) });
  let r = await c('POST', '/api/auth/name', { name: '이영희', phone: '010-0000-0000' });      // 이영희는 가입 관리자 이름
  assert.deepEqual([r.body.me.status, r.body.me.phoneOk, r.body.me.phoneWait, r.body.me.admin], ['approved', false, true, false]);
  assert.ok(!JSON.stringify(r.body).includes('0100000'));
  assert.equal((await c('GET', '/api/auth/admin/accounts')).status, 403);
  // 두 번째 계정은 같은 이름으로 바로 가입되지 않는다
  const d = client();
  await d('POST', '/api/auth/google', { credential: idToken({ sub: 'g-x1' }) });
  assert.equal((await d('POST', '/api/auth/name', { name: '이영희', phone: OKP })).body.me.status, 'pending');
  for (let i = 1; i < 6; i++) r = await c('POST', '/api/auth/phone', { phone: '010-0000-000' + i });
  assert.equal(r.status, 429);
  assert.equal((await client()('POST', '/api/auth/phone', { phone: OKP })).status, 401);
  const list = await client()('GET', '/api/auth/admin/accounts?key=K');
  assert.equal(list.body.accounts.find(a => a.sub === 'g-x0').phone, '010****0004');       // 볼 수 있는 분에게만 다 보인다 (security.test.js)
});

test('가입 결과: 자동 승인 여부와 직책, 번호 상태를 알려준다', () => {
  const { result } = require('../public/signin');
  const base = { status: 'approved', name: '김철수', roles: [], phoneOk: true };
  const t = (o, j) => result({ ...base, ...o }, j);
  assert.match(t({ roles: ['운영단'] }, 'auto'), /자동 승인되었습니다[^]*운영단[^]*관리[^]*확인되었습니다/);
  assert.match(t({}, 'auto'), /일반 회원/);
  assert.match(t({}, 'approved'), /임원진이 승인했습니다/);
  assert.doesNotMatch(t({}), /자동/);
  // 번호가 안 맞으면 관리 메뉴가 열렸다고 말하지 않는다
  assert.match(t({ roles: ['감독'], phoneOk: false, phoneWait: true }, 'auto'), /번호가 확인되면 관리 메뉴가 열립니다[^]*명부와 다릅니다/);
  // 기다리는 분에게는 직책을 미리 말하지 않는다
  const w = t({ status: 'pending', roles: ['회장'], reason: '<b>' });
  assert.match(w, /승인 대기 중/); assert.doesNotMatch(w, /회장|<b>/);
});
