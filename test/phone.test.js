// 전화번호: 사이트에는 잠긴 채로만 잠깐 있고, PC가 가져가면 사라진다 (단장 결정 2027-01-01)
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../phone-box');
const A = require('../account-rules');

test('잠금: PC 열쇠로만 풀리고, 다른 계정 자리로 옮기거나 고치면 풀리지 않는다', () => {
  const k = P.makeKeys(), box = P.sealer(k.env), s = box.seal('01000001234', 'g-1');
  assert.ok(!Buffer.from(s, 'base64url').toString('latin1').includes('1234') && !k.env.includes(k.token) && !k.env.includes(k.priv));
  assert.equal(P.open(k.priv, s, 'g-1'), '01000001234');
  assert.notEqual(box.seal('01000001234', 'g-1'), s);
  assert.throws(() => P.open(k.priv, s, 'g-2'));
  assert.throws(() => P.open(P.makeKeys().priv, s, 'g-1'));
  const b = Buffer.from(s, 'base64url'); b[b.length - 1] ^= 1;
  assert.throws(() => P.open(k.priv, b.toString('base64url'), 'g-1'));
  assert.ok(box.tokenOk(k.token));
  for (const t of ['', 'x', undefined, k.env]) assert.equal(box.tokenOk(t), false);
  for (const v of ['', undefined]) assert.equal(P.sealer(v), null);
  const say = console.error; console.error = () => {};
  try { assert.equal(P.sealer('엉뚱한값'), null); assert.equal(P.sealer(k.env.split('.')[0]), null); } finally { console.error = say; }
});

const ctx = (others = []) => ({ seal: p => 'BOX(' + p.length + ')', roster: ['가가가', '나나나'], labels: {},
  linkedSub: (m, s) => (others.find(o => o.sub !== s && o.status === 'approved' && o.member === m) || {}).sub || null, nameTaken: () => false });
const join = (name, c = ctx()) => A.submitName({ sub: 'g-1', status: 'new' }, { name, phone: '010-0000-1234' }, c);

const clean = a => !Object.keys(a).some(k => ['phone', 'phone_box', 'phone_id', 'phone_at'].includes(k));
test('명부에 있는 이름이면 바로 가입된다. 번호가 달라도 마찬가지이고, 번호는 명부에 옮기면 사라진다', () => {
  for (const [r, ok, diff] of [['same', true, undefined], ['differs', false, true], ['missing', false, true]]) {
    const a = join('가가가');
    assert.deepEqual([a.status, a.member, a.phone_ok, !!a.phone_box], ['approved', '가가가', false, true]);
    A.settle(a, r);
    assert.deepEqual([a.status, a.phone_ok, a.phone_diff], ['approved', ok, diff]); assert.ok(clean(a));
  }
  const a = A.settle(join('가가가'), 'differs');
  A.decide(a, 'filed', {}, ctx());
  assert.deepEqual([a.phone_ok, a.phone_diff], [true, undefined]);
  assert.throws(() => A.settle(join('가가가'), '아무거나'), /알 수 없는/);
  assert.deepEqual([join('다다다').status, join('다다다').reason], ['pending', 'not_in_roster']);
  assert.equal(join('가가가', ctx([{ sub: 'g-2', status: 'approved', member: '가가가' }])).reason, 'taken');
});

test('승인을 기다리는 분: 승인되면 번호를 명부에 옮기고, 거절하면 지운다. 잠글 열쇠가 없으면 번호를 버린다', () => {
  const a = A.decide(join('다다다'), 'approve', {}, ctx());
  assert.ok(a.phone_ok && a.phone_box);
  A.settle(a, 'new'); assert.ok(a.phone_ok && clean(a));
  for (const act of ['reject', 'unlink']) assert.ok(clean(A.decide(join('다다다'), act, {}, ctx())));
  const n = join('가가가', { ...ctx(), seal: () => null });
  assert.deepEqual([n.status, n.phone_ok, n.phone_diff], ['approved', false, true]);
  assert.ok(!JSON.stringify(n).includes('1234'));
});
