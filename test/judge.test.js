// 골 판독 화면: 어떤 장면을 어떤 순서로 묻는지, 짧은 영상은 처리기만 올리고 회원이 받는지.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const J = require('../public/judge');

const sc = (id, o = {}) => ({ id, t: id, ai: 'goal', state: 'open', done: false, clip: true, rev: '', ...o });
const mk = (id, date, label, scenes, kind = 'opponent') => ({ id, date, label, kind, video: 'https://youtu.be/abcdefghijk', teams: ['한울타리', '<상대>'], squad: [[], []], scenes });

test('아무도 안 본 장면이 먼저, 빈칸만 남은 골이 다음. 끝난 것·영상 없는 것·건너뛴 것·오래된 경기는 묻지 않는다', () => {
  const ms = [mk(1, '2026-11-01', 1, [sc(1)]), mk(2, '2026-12-27', 2, [sc(5)]),
    mk(3, '2026-12-27', 1, [sc(1, { state: 'goal', team: 0, rev: 'g' }), sc(2), sc(3, { done: true, state: 'no' }), sc(4, { clip: false }), sc(6, { ai: 'shot' }), sc(7)])];
  const q = (s) => J.queue(ms, '2026-12-29', s).map(x => x.mid + ':' + x.sid);
  assert.deepEqual(q(), ['3:2', '3:7', '2:5', '3:1']);
  assert.deepEqual(q(new Set([J.key(3, sc(7)), '3:1:g'])), ['3:2', '2:5']);
  assert.deepEqual(J.queue(null, '2026-12-29'), []);
});

test('묻는 화면: 빈칸부터 묻고, 상대 이름은 그대로 글자로만 나온다', () => {
  const m = mk(1, '2026-12-27', 1, []), ro = ['가', '나'].map(v => ({ v, label: v }));
  assert.equal(J.firstStep(sc(1)).step, 'pick');
  assert.equal(J.firstStep(sc(1, { state: 'goal', team: 0 })).step, 'scorer');
  assert.equal(J.firstStep(sc(1, { state: 'goal', team: 0, scorer: '가' })).step, 'assist');
  const h = J.ask(m, { step: 'pick' }, ro);
  assert.ok(h.includes('&lt;상대&gt; 골') && !h.includes('<상대>'));
  const a = J.ask(m, { step: 'assist', team: 0, scorer: '가' }, ro);
  assert.ok(a.includes('data-n="나"') && !a.includes('data-n="가"'));
});

test('짧은 영상: 열쇠가 있어야 올리고, mp4만 받고, 등록한 장면에 표시가 붙는다', async t => {
  const app = express(), json = express.json(), kv = new Map();
  app.use((q, r, n) => (q.path.endsWith('/clip') ? n() : json(q, r, n)));
  require('../match-routes')(app, { accounts: null, HL_KEY: 'HL', settings: { get: async k => kv.get(k) ?? null, set: async () => {} },
    ROSTER: ['가'], ROSTER_VIEW: [{ v: '가', label: '가' }], LABELS: {}, AUTH: {}, NEED_CODE: false, IS_PROD: false, fails: new Map(), roles: null,
    codeOk: () => false, tooMany: () => false, noteFail: () => {}, guard: () => false,
    store: require('../match-store')(null), clipStore: require('../clip-store')(null), boardStore: null });
  const srv = app.listen(0); await new Promise(r => srv.once('listening', r)); t.after(() => srv.close());
  const at = `http://127.0.0.1:${srv.address().port}/api/matches`, hl = { 'x-hl-key': 'HL' };
  const { id } = await (await fetch(at + '/video', { method: 'POST', headers: { ...hl, 'content-type': 'application/json' }, body: JSON.stringify({ date: '2026-12-27', label: 1, url: 'https://youtu.be/abcdefghijk', scenes: [{ id: 5, t: 1, ai: 'goal' }] }) })).json();
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(50)]);
  const up = (sid, body, h = hl) => fetch(`${at}/${id}/scenes/${sid}/clip`, { method: 'POST', headers: { 'content-type': 'video/mp4', ...h }, body }).then(r => r.status);
  assert.deepEqual([await up(5, mp4, {}), await up(5, mp4, { 'x-hl-key': 'x' }), await up(5, Buffer.alloc(40)), await up(9, mp4), await up(5, mp4)], [403, 403, 400, 404, 200]);
  const r = await fetch(`${at}/${id}/scenes/5/clip`);
  assert.deepEqual([r.headers.get('content-type'), Buffer.from(await r.arrayBuffer()).equals(mp4)], ['video/mp4', true]);
  assert.equal((await fetch(`${at}/${id}/scenes/9/clip`)).status, 404);
  assert.equal((await (await fetch(at)).json()).matches[0].scenes[0].clip, true);
});

const R = require('../match-rules');
const FLOW = require('../flow-rules');
const H = 3600000, today = () => new Date().toISOString().slice(0, 10);
async function site(t, clipStore = require('../clip-store')(null)) {
  const app = express(), json = express.json(), kv = new Map(), store = require('../match-store')(null);
  app.use((q, r, n) => (q.path.endsWith('/clip') ? n() : json(q, r, n)));
  require('../match-routes')(app, { accounts: null, HL_KEY: 'HL', settings: { get: async k => kv.get(k) ?? null, set: async (k, v) => { kv.set(k, v); } },
    ROSTER: ['가', '나'], ROSTER_VIEW: [], LABELS: {}, AUTH: {}, NEED_CODE: false, IS_PROD: false, fails: new Map(), roles: null,
    codeOk: () => false, tooMany: () => false, noteFail: () => {}, guard: () => false, store, clipStore, boardStore: null });
  const srv = app.listen(0); await new Promise(r => srv.once('listening', r)); t.after(() => srv.close());
  const call = async (p, body, h = { 'x-hl-key': 'HL' }) => {
    const raw = Buffer.isBuffer(body);
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/matches${p}`, { method: body ? 'POST' : 'GET', headers: { ...h, 'content-type': raw ? 'video/mp4' : 'application/json' }, body: raw ? body : body && JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const { body: { id } } = await call('/video', { date: today(), label: 1, kind: 'opponent', opponent: '상대A', url: 'https://youtu.be/abcdefghijk', scenes: [{ id: 5, t: 1, ai: 'goal' }, { id: 60, t: 20, ai: 'goal' }, { id: 90, t: 40, ai: 'shot' }] });
  const mark = async (sid, b, name = '가') => call(`/${id}/scenes/${sid}`, { rev: R.scenesOf(await store.get(id)).find(s => s.id === sid).rev, who: { name }, ...b }, {});
  return { call, id, mark, store, clipStore };
}
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(50)]);

test('처리기 할 일: 짧은 영상이 필요한 장면, 다 선택한 뒤에만 유튜브. 회원 이름은 주지 않고, 적은 뒤에는 빠지고, 수정하면 다시 나온다', async t => {
  const s = await site(t), todo = async () => (await s.call('/judge')).body.matches;
  assert.equal((await s.call('/judge', null, {})).status, 403);
  assert.equal((await s.call(`/${s.id}/judge`, { sig: 'x' }, {})).status, 403);
  assert.deepEqual((await todo())[0].clips, [5, 60]);
  await s.call(`/${s.id}/scenes/5/clip`, MP4);
  await s.mark(5, { result: 'goal', team: 0, scorer: '가' });
  let [m] = await todo();
  assert.deepEqual([m.clips, m.youtube], [[60], null]);
  await s.mark(60, { result: 'no' });
  [m] = await todo();
  assert.deepEqual(m.youtube.scenes, [{ id: 5, goal: true, side: '한울타리' }, { id: 60, goal: false, side: null }, { id: 90, goal: false, side: null }]);
  assert.ok(!JSON.stringify(m).includes('"가"'));
  await s.call(`/${s.id}/judge`, { sig: m.youtube.sig });
  assert.deepEqual(await todo(), []);
  await s.mark(5, { result: 'goal', team: 1 });
  assert.equal((await todo())[0].youtube.scenes[0].side, '상대팀');
});

test('처리기 깨우기: 30분 동안 더 고치지 않았을 때만, 같은 결과로는 한 번만', async t => {
  const s = await site(t), judged = async () => (await s.call('/review/sync', {})).body.judged;
  await s.mark(5, { result: 'goal', team: 0 }); await s.mark(60, { result: 'no' });
  assert.equal(await judged(), false);
  await s.store.update(s.id, d => { const at = new Date(Date.now() - H).toISOString(); d.events[0].at = at; d.notGoal[60].at = at; return d; });
  assert.equal(await judged(), true);
  await s.call('/judge');
  assert.equal(await judged(), false);
});

test('짧은 영상 삭제: 다 판독했고 게시 3일이 지난 뒤, 또는 4주 뒤. 그 전에는 둔다. 자리가 없으면 받지 않는다', async t => {
  const s = await site(t), have = async () => !!(await s.clipStore.get(s.id, 5));
  await s.call(`/${s.id}/scenes/5/clip`, MP4);
  await s.mark(5, { result: 'no' }); await s.mark(60, { result: 'goal', team: 0 });
  const back = h => s.store.update(s.id, d => { for (const x of [...d.events, ...Object.values(d.notGoal)]) x.at = new Date(Date.now() - h * H).toISOString(); return d; });
  await back(48); await s.call('/judge');
  assert.equal(await have(), true);                          // 득점자가 비어 있으면 아직 볼 사람이 있다
  await s.mark(60, { result: 'goal', team: 0, scorer: '가', noAssist: true });
  await s.call('/judge'); assert.equal(await have(), true);   // 되돌릴 하루
  await back(25); await s.call('/judge');
  assert.equal(await have(), true);                          // 마감 전에는 다른 회원이 확인할 수 있게 둔다
  await s.store.update(s.id, d => { d.video.at = new Date(Date.now() - 73 * H).toISOString(); return d; });
  await s.call('/judge');
  assert.deepEqual([await have(), (await s.store.get(s.id)).clipIds], [false, undefined]);
  assert.equal(R.clipsOver({ ...await s.store.get(s.id), date: '2020-01-01', clipIds: [5] }, Date.now()), true);
  assert.deepEqual(R.clipsWanted({ ...await s.store.get(s.id), date: '2020-01-01', notGoal: {}, events: [] }, Date.now()), []);
  const full = await site(t, { ...require('../clip-store')(null), size: async () => 200 * 1024 * 1024 });
  assert.equal((await full.call(`/${full.id}/scenes/5/clip`, MP4)).status, 507);
});

test('밴드 글: 골인지 다 선택한 경기만 점수와 득점자를 적고, 남은 장면이 있을 때만 판독을 부탁한다', () => {
  const m = R.setMeta(R.blank(), { date: '2026-12-27', label: 1, kind: 'opponent', opponent: '상대A' });
  m.video = { url: 'https://youtu.be/a', at: new Date().toISOString(), scenes: R.cleanScenes([{ id: 5, t: 1, ai: 'goal' }, { id: 60, t: 20, ai: 'goal' }]) };
  const mark = (id, b) => R.markScene(m, id, { rev: R.scenesOf(m).find(s => s.id === id).rev, ...b }, '가', ['가', '나']);
  const text = () => FLOW.bandText([m], 'https://s.example', n => n + '님');
  mark(5, { result: 'goal', team: 0, scorer: '가', assist: '나' });
  assert.ok(!text().text.includes(' : ')); assert.equal(text().left, 1);
  m.video.at = new Date(Date.now() - 73 * H).toISOString();
  assert.ok(text().text.includes('한울타리 1 : 0 상대A (확인 중 1장면)\n득점: 가님(도움 나님)'));
  mark(60, { result: 'goal', team: 1 });
  assert.equal(text().text, '12월 27일 경기 하이라이트입니다.\n\n1경기 (상대A)\n한울타리 1 : 1 상대A\n득점: 가님(도움 나님)\nhttps://youtu.be/a');
});

test('3일 마감: 아무도 모르는 장면이 남아도 확인된 골은 내보내고, 뒤늦게 답이 오면 다시 내보낸다', async t => {
  const s = await site(t), yt = async () => ((await s.call('/judge')).body.matches[0] || {}).youtube;
  const late = h => s.store.update(s.id, d => { d.video.at = new Date(Date.now() - h * H).toISOString(); return d; });
  await late(73); assert.equal(await yt(), null);              // 아무도 판독하지 않았으면 내보낼 것도 없다
  await late(71); await s.mark(5, { result: 'goal', team: 0 });
  assert.equal(await yt(), null);
  await late(73);
  const y = await yt();
  assert.deepEqual(y.scenes.map(x => x.goal), [true, false, false]);
  await s.call(`/${s.id}/judge`, { sig: y.sig });
  assert.ok(!(await yt()));
  await s.mark(60, { result: 'goal', team: 1 });
  assert.equal((await yt()).scenes[1].side, '상대팀');
  // 같은 영상을 다시 보내도 마감은 그대로, 새 영상이면 다시 적는다
  const body = { date: today(), label: 1, url: 'https://youtu.be/abcdefghijk' }, at = (await s.store.get(s.id)).video.at;
  await s.call(`/${s.id}/judge`, { sig: R.judgeOf(await s.store.get(s.id)).sig });
  await s.call('/video', body);
  assert.equal((await s.store.get(s.id)).video.at, at);
  await s.call('/video', { ...body, url: 'https://youtu.be/kjihgfedcba', scenes: [{ id: 5, t: 1, ai: 'goal' }, { id: 60, t: 20, ai: 'goal' }] });
  assert.ok(R.youtubeDue(await s.store.get(s.id)));
});

test('확인 불가: 사람 수만 세고 기록은 바꾸지 않는다. 두 번 눌러도 한 명, 되돌릴 수 있고, 묻는 것이 바뀌면 새로 센다', async t => {
  const s = await site(t), sc5 = async () => R.scenesOf(await s.store.get(s.id))[0];
  await s.mark(5, { result: 'dunno' }); await s.mark(5, { result: 'dunno' }); await s.mark(5, { result: 'dunno' }, '나');
  assert.deepEqual([(await sc5()).dunno, (await sc5()).state], [2, 'open']);
  await s.mark(5, { result: 'dunno', off: true }, '나');
  assert.equal((await sc5()).dunno, 1);
  const r = await s.mark(5, { result: 'goal', team: 0, dunno: true });
  assert.deepEqual([r.body.match.scenes[0].dunno, r.body.match.scenes[0].state], [1, 'goal']);
  assert.ok(!JSON.stringify(r.body).includes('"나"'));
  await s.mark(5, { result: 'dunno' }, '나');
  assert.deepEqual([(await sc5()).dunno, (await sc5()).by], [2, '가']);      // 적은 사람은 그대로
  assert.equal((await s.call(`/${s.id}/scenes/5`, { rev: '', result: 'dunno', who: { name: '나' } }, {})).status, 409);
  await s.mark(5, { result: 'goal', team: 0, scorer: '나' });
  assert.equal((await sc5()).dunno, undefined);
});

test('자리가 모자라면 마감이 지난 오래된 경기의 영상부터 비우고 새 경기를 받는다', async t => {
  const cs = require('../clip-store')(null), big = { ...cs, size: async () => 200 * 1024 * 1024 - 100 + (await cs.size()) };
  const s = await site(t, big);
  const { body: { id } } = await s.call('/video', { date: '2026-01-01', label: 1, url: 'https://youtu.be/abcdefghijk', scenes: [{ id: 5, t: 1, ai: 'goal' }] });
  assert.equal((await s.call(`/${id}/scenes/5/clip`, MP4)).status, 200);
  assert.equal((await s.call(`/${s.id}/scenes/5/clip`, MP4)).status, 507);      // 아직 마감 전인 경기는 비우지 않는다
  await s.store.update(id, d => { d.video.at = '2026-01-01T00:00:00Z'; return d; });
  assert.equal((await s.call(`/${s.id}/scenes/5/clip`, MP4)).status, 200);
  assert.equal(await cs.get(id, 5) || null, null);
});

test('판독 화면 글: 모른다고 한 사람 수, 자책골, 끝에 보여주는 결과', () => {
  const m = { ...mk(1, '2026-12-27', 1, []), score: [1, 0] }, ro = ['가', '나'].map(v => ({ v, label: v }));
  assert.ok(J.ask(m, { step: 'pick' }, ro, sc(1, { dunno: 2 })).includes('2명이 확인 불가로 답했습니다'));
  assert.ok(!J.ask(m, { step: 'scorer', team: 0 }, ro, sc(1, { dunno: 2 })).includes('확인 불가로 답했습니다'));
  assert.equal(J.firstStep(sc(1, { state: 'goal', team: 0, og: true })).og, true);
  const fix = J.ask(m, { step: 'pick' }, ro, sc(1), true);
  assert.ok(fix.includes('그대로 두기') && !fix.includes('확인 불가'));
  m.scenes = [sc(1, { state: 'goal', team: 0, scorer: '가', assist: '나', done: true }), sc(2, { state: 'no', done: true }), sc(3), sc(4, { ai: 'shot' })];
  const h = J.result(m, true);
  assert.ok(h.includes('&lt;상대&gt;') && h.includes('1. 가 골, 도움 나') && h.includes('2. 골 아님') && h.includes('3. 확인 중') && h.includes('확인 중 1장면') && !h.includes('4. '));
  assert.ok(J.result({ ...m, scenes: [sc(1, { state: 'goal', team: 0 })] }, true).includes('1. 한울타리 골, 득점자 미확인'));
  assert.ok(!J.result({ ...m, scenes: [sc(1, { state: 'goal', team: 1, done: true })] }, true).includes('득점자'));
});

test('할 일: 내가 모르겠다고 한 장면은 나에게 다시 부탁하지 않고, 골 여부가 남았을 때만 마감을 알린다', () => {
  const F = require('../public/frames'), now = Date.parse('2026-12-28T00:00:00Z'), until = now + 48 * H;
  const m = { ...mk(1, '2026-12-27', 1, [sc(1), sc(2, { state: 'goal', team: 0, rev: 'g' })]), judgeUntil: until };
  assert.deepEqual(F.sceneAsk([m], '2026-12-28', undefined, now), { n: 2, id: 1, until });
  assert.deepEqual(F.sceneAsk([m], '2026-12-28', (_, s) => s.id === 1, now), { n: 1, id: 1 });
  assert.equal(F.sceneAsk([m], '2026-12-28', () => true, now), null);
});
