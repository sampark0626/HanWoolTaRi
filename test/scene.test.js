// 골 장면: 회원 누구나 함께 채우고, 점수와 개인 기록에 바로 들어가고, 서로 덮어쓰지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const R = require('../match-rules');
const F = require('../public/frames');
const FLOW = require('../flow-rules');

const ROSTER = ['김철수', '이영희', '박민수'], SC = [{ id: 604, t: 83, ai: 'goal' }, { id: 100, t: 8, ai: 'shot' }, { id: 900, t: 140, ai: 'goal' }];
const mk = (kind = 'opponent') => { const m = R.setMeta(R.blank(), { date: '2026-12-27', label: 1, kind, opponent: '상대A' }); m.video = { url: 'https://youtu.be/abcdefghijk', scenes: R.cleanScenes(SC) }; return m; };
const st = (m, id) => R.scenesOf(m).find(s => s.id === id);
const mark = (m, id, b, by = '박민수') => R.markScene(m, id, { rev: st(m, id).rev, ...b }, by, ROSTER);

test('채우면 골 기록·점수·개인 기록이 되고, 모르는 칸은 다른 회원이 이어서 채운다', () => {
  const m = mk();
  mark(m, 604, { result: 'goal', team: 0 });
  assert.deepEqual([R.scoreOf(m), st(m, 604).done], [[1, 0], false]);
  mark(m, 604, { result: 'goal', team: 0, scorer: '김철수' }, '이영희');
  assert.deepEqual([m.events.length, st(m, 604).done], [1, false]);
  mark(m, 604, { result: 'goal', team: 0, scorer: '김철수', assist: '이영희' });
  assert.deepEqual([R.scoreOf(m), st(m, 604).done, st(m, 604).by], [[1, 0], true, '박민수']);
  mark(m, 900, { result: 'goal', team: 1, scorer: '김철수' });
  assert.deepEqual([m.events[1].scorer, st(m, 900).done, R.scoreOf(m)], [null, true, [1, 1]]);   // 상대 골에는 이름이 없다
  const s = Object.fromEntries(R.playerStats([{ ...m, id: 1 }]).map(x => [x.member, [x.goals, x.assists]]));
  assert.deepEqual(s, { 김철수: [1, 0], 이영희: [0, 1] });
  mark(m, 604, { result: 'no' });
  assert.deepEqual([R.scoreOf(m), st(m, 604).state], [[0, 1], 'no']);
  mark(m, 604, { result: 'open' });
  assert.equal(st(m, 604).state, 'open');
});

test('도움 없음과 모름을 구분하고, 다른 분이 먼저 적었으면 덮지 않는다', () => {
  const m = mk(), seen = st(m, 604).rev;
  mark(m, 604, { result: 'goal', team: 0, scorer: '김철수', noAssist: true });
  assert.equal(st(m, 604).done, true);
  assert.throws(() => R.markScene(m, 604, { rev: seen, result: 'no' }, '이영희', ROSTER), e => e.status === 409);
  assert.equal(st(m, 604).scorer, '김철수');
  assert.throws(() => mark(m, 604, { result: 'goal', team: 0, scorer: '모르는사람' }), /명부에 없는/);
  assert.throws(() => R.markScene(m, 5, { result: 'no' }, '이영희', ROSTER), e => e.status === 404);
});

test('기록원이 적어 둔 같은 골은 두 번 세지 않고, 장면을 떼도 지우지 않는다', () => {
  const m = mk();
  R.addEvent(m, { team: 0, scorer: '김철수', assist: '이영희', minute: 7 }, ROSTER);
  mark(m, 604, { result: 'goal', team: 0, scorer: '김철수' });
  assert.deepEqual([m.events.length, m.events[0].assist, m.events[0].minute, st(m, 604).done], [1, '이영희', 7, true]);
  mark(m, 900, { result: 'goal', team: 0, scorer: '김철수', noAssist: true });
  assert.equal(m.events.length, 2);                                 // 두 번째 골은 새로 더한다
  mark(m, 604, { result: 'no' });
  assert.deepEqual([m.events.length, st(m, 604).state], [2, 'no']);
  const e = m.events.find(x => x.scene === 900);
  R.editEvent(m, e.id, { team: 0, scorer: '이영희' }, ROSTER);       // 기록원이 고쳐도 장면은 이어져 있다
  assert.equal(st(m, 900).scorer, '이영희');
  R.delEvent(m, e.id);
  assert.equal(st(m, 900).state, 'open');
});

test('자책골: 넣은 선수는 반대 팀에서 고르고 득점으로 세지 않는다', () => {
  const m = mk();
  mark(m, 604, { result: 'goal', team: 1, og: true, scorer: '김철수' });
  assert.deepEqual([R.scoreOf(m), st(m, 604).done, R.playerStats([{ ...m, id: 1 }])[0].goals, R.playerStats([{ ...m, id: 1 }])[0].og], [[0, 1], true, 0, 1]);
});

async function serve(t) {
  const app = express(); app.use(express.json());
  const me = req => (req.headers['x-me'] ? decodeURIComponent(req.headers['x-me']) : null), kv = new Map();
  const accounts = { enabled: true, extraMembers: async () => [], memberOf: async req => me(req), principal: async req => ({ name: me(req), phoneOk: true }) };
  require('../match-routes')(app, { accounts, HL_KEY: 'HL', settings: { get: async k => kv.get(k) ?? null, set: async (k, v) => { kv.set(k, v); } },
    ROSTER, ROSTER_VIEW: ROSTER.map(v => ({ v, label: v })), LABELS: {}, AUTH: {}, NEED_CODE: true, IS_PROD: true, fails: new Map(), roles: null,
    codeOk: () => false, tooMany: () => false, noteFail: () => {}, guard: (q, r) => { r.status(403).json({ error: 'no' }); return false; },
    store: require('../match-store')(null), boardStore: null });
  const srv = app.listen(0); await new Promise(r => srv.once('listening', r)); t.after(() => srv.close());
  return async (path, body, who, headers = {}) => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/matches${path}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...headers, ...(who ? { 'x-me': encodeURIComponent(who) } : {}) }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
}
test('API: 기록원이 아니어도 로그인한 회원이면 적는다. 로그인하지 않으면 못 적는다', async t => {
  const call = await serve(t), hl = { 'x-hl-key': 'HL' }, v = { date: '2026-12-27', label: 1, url: 'https://youtu.be/abcdefghijk', kind: 'opponent', opponent: '상대A' };
  assert.equal((await call('/video', { ...v, scenes: [{ id: 1, t: 2, ai: '이상' }] }, null, hl)).status, 400);
  const { id } = (await call('/video', { ...v, scenes: SC }, null, hl)).body;
  const g = { result: 'goal', rev: '', team: 0, scorer: '김철수', assist: '이영희' };
  assert.equal((await call(`/${id}/scenes/604`, g)).status, 401);
  assert.equal((await call(`/${id}/scenes/604`, g, '외부인')).status, 403);
  assert.equal((await call(`/${id}/scenes/604`, { ...g, by: '이영희' }, '박민수')).body.match.scenes.find(s => s.id === 604).by, '박민수');
  assert.equal((await call(`/${id}/events`, { event: { team: 0 } }, '박민수')).status, 403);      // 다른 기록은 그대로 기록원만
  const both = await Promise.all(['김철수', '이영희'].map(n => call(`/${id}/scenes/900`, { ...g, assist: null }, n)));
  assert.deepEqual(both.map(r => r.status).sort(), [200, 409]);
  await call('/video', v, null, hl);                                                             // 제목만 다시 보내도 목록과 기록은 남는다
  const m = (await call('', null, '박민수')).body.matches[0];
  assert.deepEqual([m.scenes.map(s => s.state), m.score], [['open', 'goal', 'goal'], [2, 0]]);
});

test('화면: 골로 본 장면이 먼저, 나머지 슈팅은 접어 둔다', () => {
  const m0 = mk(), m = { id: 1, date: '2026-12-27', label: 1, kind: 'opponent', teams: ['한울타리', '<상대>'], squad: [[], []], video: m0.video.url, scenes: R.scenesOf(m0), score: [0, 0] };
  const ro = ROSTER.map(v => ({ v, label: v }));
  assert.match(F.videos([m], [], 6, '2026'), /골 판독하기 <b>2<\/b>/);
  const h = F.scenes(m, null, ro);
  assert.ok(h.indexOf('1:23') < h.indexOf('누락된 골 확인') && h.indexOf('누락된 골 확인') < h.indexOf('0:08'));
  assert.ok(h.includes('&lt;상대&gt; 골') && !h.includes('<상대>'));
  assert.ok(F.scenes(m, { sid: 604, step: 'scorer', team: 0 }, ro).includes('data-n="김철수"'));
  assert.ok(!F.scenes(m, { sid: 604, step: 'scorer', team: 1 }, ro).includes('data-n='));
  assert.match(FLOW.bandText([m0], 'https://s.example').text, /득점자와 도움을 입력해 주세요/);
});

test('할 일: 최근 4주 경기의 남은 골 장면만 세고, 가장 최근 경기로 보낸다', () => {
  const g = (id, date, label, ...done) => ({ id, date, label, video: 'https://youtu.be/abcdefghijk', scenes: done.map((d, i) => ({ id: i, t: i, ai: 'goal', state: d ? 'goal' : 'open', done: !!d })) });
  const ms = [g(1, '2026-11-01', 1, 0, 0), g(2, '2026-12-20', 1, 0, 1), g(3, '2026-12-27', 2, 0), g(4, '2026-12-27', 1, 1), g(5, '2026-12-27', 3, 0, 0)];
  assert.deepEqual(F.sceneAsk(ms, '2026-12-29'), { n: 4, id: 3 });
  ms[2].scenes[0].ai = 'shot';                                   // 골로 보지 않은 슈팅은 요청하지 않는다
  assert.deepEqual(F.sceneAsk(ms, '2026-12-29'), { n: 3, id: 5 });
  assert.equal(F.sceneAsk([g(1, '2026-11-01', 1, 0)], '2026-12-29'), null);
  assert.equal(F.sceneAsk(null, '2026-12-29'), null);
});

test('내 기록의 플레이 영상: 본인의 골과 도움만, 하이라이트의 그 장면부터', () => {
  const m = { ...mk(), id: 1 };
  mark(m, 604, { result: 'goal', team: 0, scorer: '김철수', assist: '이영희' });
  mark(m, 900, { result: 'goal', team: 1, og: true, scorer: '김철수' });                    // 자책골은 넣지 않는다
  const of = n => R.playsOf([m], n).map(p => [p.what, p.t, p.mate]);
  assert.deepEqual([of('김철수'), of('이영희'), of('박민수')], [[['goal', 83, '이영희']], [['assist', 83, '김철수']], []]);
  const p = R.playsOf([m], '김철수')[0], h = F.plays([p], '2026', '2027');
  assert.match(h, /data-yt="abcdefghijk" data-t="83"/); assert.match(h, /도움 이영희/);
  assert.match(F.plays([], '2027', '2027'), /골 판독/); assert.equal(F.plays([], '2026', '2027'), '');
  const many = F.plays(Array(7).fill(p), '2026', '2027');
  assert.match(many, /장면 2개 더 보기/); assert.equal(many.match(/<li/g).length, 7);
  assert.ok(!F.plays([{ ...p, mate: '<b>x' }], '2026', '2027').includes('<b>x'));
});
