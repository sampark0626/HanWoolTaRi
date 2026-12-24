// 실행: npm test
// 구글 로그인이 켜져 있으면 투표 밖의 화면(보드 포지션·감독 모드·등번호)이 「이름 + 뒷 4자리」 대신
// 로그인한 승인 회원으로 본인을 정하는지, 꺼져 있으면 예전 방식 그대로인지 본다.
process.env.KIT_OPEN = 'true';          // 여기서는 신청이 열린 때를 본다
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const makeGate = require('../login-gate');

const ROSTER = ['김철수', '이영희', '박민수', '최지훈S'];
const ROSTER_VIEW = ROSTER.map(v => ({ v, label: v }));

// 헤더로 보낸 이름을 되돌리는 가짜 계정
const decoding = on => ({ enabled: on, memberOf: async req => (req.headers['x-me'] ? decodeURIComponent(req.headers['x-me']) : null) });
async function serveDecoded(loginOn) {
  const app = express();
  app.use(express.json());
  const common = {
    ROSTER, ROSTER_VIEW, LABELS: {}, DORMANT: new Set(), AGE: {},
    AUTH: { 김철수: 'h', 이영희: 'h', 박민수: 'h', 최지훈S: 'h' }, NEED_CODE: true,
    codeOk: (n, c) => c === '1234',
    guard: (req, res) => (req.query.key === 'K' ? true : (res.status(403).json({ error: 'no' }), false)),
    tooMany: () => false, noteFail: () => {}, fails: new Map(), IS_PROD: true,
    login: makeGate(decoding(loginOn)),
  };
  require('../board-routes')(app, { ...common, store: require('../board-store')(null) });
  const cfg = new Map();
  require('../kit-routes')(app, {
    ...common, store: require('../kit-store')(null),
    settings: { get: async k => cfg.get(k) ?? null, set: async (k, v) => { cfg.set(k, v); } },
    BASE: {}, BASE_SIZE: {}, winner: async () => null,
  });
  const srv = app.listen(0);
  await new Promise(r => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (method, path, body, me) => {
    const r = await fetch(base + path, {
      method, headers: { 'content-type': 'application/json', ...(me ? { 'x-me': encodeURIComponent(me) } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json() };
  };
  return { srv, call };
}

test('관문: 꺼져 있으면 아무도 로그인 회원이 아니고, 켜져 있으면 승인 회원 이름', async () => {
  assert.equal(makeGate.OFF.on, false);
  assert.equal(await makeGate.OFF.member({ headers: {} }), null);
  const g = makeGate(() => decoding(true));
  assert.equal(g.on, true);
  assert.equal(await g.member({ headers: { 'x-me': encodeURIComponent('김철수') } }), '김철수');
  const broken = makeGate({ enabled: true, memberOf: async () => { throw new Error('db'); } });
  assert.equal(await broken.member({ headers: {} }), null);
});

test('로그인 켜짐: 포지션·등번호는 로그인한 본인 것으로 저장하고 번호를 묻지 않는다', async t => {
  const { srv, call } = await serveDecoded(true);
  t.after(() => srv.close());
  let r = await call('GET', '/api/board');
  assert.deepEqual([r.body.login, r.body.needCode], [true, false]);
  r = await call('POST', '/api/board/positions', { member: '이영희', positions: ['ST'] });
  assert.equal(r.status, 401); assert.equal(r.body.login, true);
  // 남의 이름을 보내도 로그인한 본인(김철수) 것으로 들어간다
  r = await call('POST', '/api/board/positions', { member: '이영희', positions: ['ST'] }, '김철수');
  assert.equal(r.body.saved, true);
  r = await call('GET', '/api/board');
  assert.deepEqual(r.body.members.find(m => m.v === '김철수').pos, ['ST']);
  assert.equal(r.body.members.find(m => m.v === '이영희').pos, null);
  // 주발만 고치면 포지션은 그대로다. 포지션을 안 적은 사람도 주발은 적을 수 있다
  for (const n of ['김철수', '이영희']) assert.equal((await call('POST', '/api/board/positions', { footOnly: true, foot: 'L' }, n)).status, 200);
  assert.equal((await call('POST', '/api/board/positions', { footOnly: true, foot: 'Z' }, '김철수')).status, 400);
  assert.equal((await call('POST', '/api/board/positions', { footOnly: true, foot: 'L' })).status, 401);
  r = await call('GET', '/api/board');
  assert.deepEqual(['김철수', '이영희'].map(n => r.body.members.find(m => m.v === n)).map(m => [m.pos, m.foot]), [[['ST'], 'L'], [null, 'L']]);
  // 등번호: 승인된 새 회원(명단 밖 활동명)도 신청할 수 있다
  r = await call('POST', '/api/kit/save', { number: 7, size: 'L' });
  assert.equal(r.status, 401);
  r = await call('POST', '/api/kit/save', { member: '김철수', number: 7, size: 'L' }, '홍길동');
  assert.equal(r.body.saved, true);
  r = await call('GET', '/api/kit', null, '홍길동');
  assert.equal(r.body.mine.number, 7);
  assert.equal(r.body.login, true);
  // 총무 대리 입력은 그대로 고른 이름
  r = await call('POST', '/api/kit/save?key=K', { member: '박민수', number: 9, size: 'M' });
  assert.equal(r.body.saved, true);
});

test('로그인 켜짐: 감독 모드도 로그인한 본인이 감독일 때만', async t => {
  const { srv, call } = await serveDecoded(true);
  t.after(() => srv.close());
  await call('POST', '/api/board/admin/setup?key=K', { coaches: ['김철수', '이영희'] });
  let r = await call('POST', '/api/board/mine', { name: '김철수', code: '1234' });
  assert.equal(r.status, 401);                                   // 이름·번호로는 안 된다
  r = await call('POST', '/api/board/mine', { name: '김철수' }, '박민수');
  assert.equal(r.status, 403);                                   // 감독이 아니다
  r = await call('POST', '/api/board/mine', {}, '이영희');
  assert.deepEqual([r.body.ok, r.body.team], [true, 1]);
});

test('로그인 꺼짐: 예전처럼 이름 + 뒷 4자리', async t => {
  const { srv, call } = await serveDecoded(false);
  t.after(() => srv.close());
  let r = await call('GET', '/api/board');
  assert.deepEqual([r.body.login, r.body.needCode], [false, true]);
  r = await call('POST', '/api/board/positions', { member: '이영희', positions: ['ST'], code: '0000' }, '김철수');
  assert.equal(r.body.mismatch, true);                           // 헤더는 무시, 번호를 되묻는다
  r = await call('POST', '/api/board/positions', { member: '이영희', positions: ['ST'], code: '1234' });
  assert.equal(r.body.saved, true);
  await call('POST', '/api/board/admin/setup?key=K', { coaches: ['김철수', '이영희'] });
  r = await call('POST', '/api/board/mine', { name: '김철수', code: '0000' });
  assert.equal(r.status, 403);
  r = await call('POST', '/api/board/mine', { name: '김철수', code: '1234' });
  assert.equal(r.body.team, 0);
});
