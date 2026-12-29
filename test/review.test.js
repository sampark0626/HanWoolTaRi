// 영상 검토: 단장만 보고 보내며, 스크립트는 연동 키로만 가져간다. 같은 요청은 합치고, 결과가 오면 지운다.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const RV = require('../review-rules');
const UI = require('../public/review');

const clip = (idx, x = {}) => ({ idx, fileId: 'file-id-000' + idx, dur: 10, peak: 60 * idx, shots: 1, end: idx === 3 ? 'tree' : 'building', sideOverride: null, removed: false, conceded: false, source: 'db', ...x });
const game = (x = {}) => ({ date: '2026-12-27', label: '1경기', status: 'pending', name: 'n', kind: null, opponent: '', attackEnd: null, switchAtIdx: null, editable: true, publishable: true, hasEnd: true, clips: [clip(1), clip(2), clip(3)], ...x });
const view = (x = {}) => ({ games: [game()], months: [{ month: '2026-12', status: 'none', games: 1, untagged: 1, canBuild: true }], opponents: ['상대팀'], ...x });

async function serve(t) {
  const app = express(), kv = new Map();
  app.use(express.json());
  const me = req => (req.headers['x-me'] ? decodeURIComponent(req.headers['x-me']) : null);
  require('../match-routes')(app, { HL_OWNER: '김철수', HL_KEY: 'HL',
    accounts: { enabled: true, extraMembers: async () => [], memberOf: async req => me(req), principal: async req => (me(req) ? { name: me(req), phoneOk: req.headers['x-phone'] !== 'no' } : null) },
    settings: { get: async k => { const v = kv.get(k) ?? null; await new Promise(r => setTimeout(r, 5)); return v; }, set: async (k, v) => { kv.set(k, v); } },
    ROSTER: ['김철수', '이영희'], ROSTER_VIEW: [], LABELS: {}, AUTH: {}, NEED_CODE: true, IS_PROD: true, fails: new Map(),
    roles: { can: async () => true, who: async () => ({ kinds: ['president'], caps: ['all'] }) }, codeOk: () => false, tooMany: () => false, noteFail: () => {}, guard: () => true,
    store: require('../match-store')(null), boardStore: require('../board-store')(null) });
  const srv = app.listen(0);
  await new Promise(r => srv.once('listening', r));
  t.after(() => srv.close());
  return async (path, { body, who, headers = {} } = {}) => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/matches/review${path}`, { method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...headers, ...(who ? { 'x-me': encodeURIComponent(who) } : {}) }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
}
const hl = { 'x-hl-key': 'HL' }, me = '김철수', G = { type: 'game', date: '2026-12-27', label: '1경기' };

test('단장 본인만 보고 보낸다. 가져가는 것은 연동 키로만', async t => {
  const call = await serve(t);
  for (const o of [{}, { who: '이영희' }, { who: me, headers: { 'x-phone': 'no' } }, { headers: hl }]) {
    assert.equal((await call('', o)).status, 404);
    assert.equal((await call('', { ...o, body: { ...G, publish: true } })).status, 404);
  }
  assert.equal((await call('/sync', { body: {} })).status, 403);
  assert.equal((await call('/sync', { body: {}, who: me })).status, 403);
  assert.equal((await call('', { who: me })).status, 200);
});

test('보내기 → 가져가기 → 결과: 합치고, 취소하고, 한 번만 처리한다', async t => {
  const call = await serve(t), ask = body => call('', { who: me, body }), sync = body => call('/sync', { headers: hl, body });
  assert.equal((await ask({ ...G, publish: true })).status, 409);                       // 목록을 받기 전
  assert.deepEqual((await sync({})).body, { ops: [], needView: true, judged: false });
  await sync({ view: view() });
  const [a] = await Promise.all([ask({ ...G, fields: { kind: 'opponent' }, clips: { 1: { removed: true } } }), ask({ ...G, fields: { opponent: ' 상대\n팀 ' }, clips: { 1: { conceded: false } }, publish: true })]);
  assert.equal(a.status, 200);
  let st = (await call('', { who: me })).body;
  assert.equal(st.ops.length, 1);
  assert.deepEqual([st.ops[0].fields, st.ops[0].clips, st.ops[0].publish], [{ kind: 'opponent', opponent: '상대 팀' }, { 1: { removed: true, conceded: false } }, true]);
  st = (await ask({ cancel: st.ops[0].id })).body;
  assert.equal(st.ops.length, 0);
  st = (await ask({ ...G, fields: { kind: 'scrimmage' }, publish: true })).body;
  const got = (await sync({})).body.ops;
  assert.deepEqual(Object.keys(got[0]).sort(), ['clips', 'date', 'fields', 'id', 'label', 'publish', 'type']);
  assert.equal((await ask({ cancel: got[0].id })).status, 409);                         // 가져간 뒤에는 취소할 수 없다
  st = (await ask({ ...G, clips: { 2: { removed: true } } })).body;                      // 가져간 것에는 합치지 않는다
  assert.equal(st.ops.length, 2);
  assert.equal((await sync({})).body.ops.length, 2);                                    // 답을 못 받으면 다시 준다
  await sync({ view: view({ games: [game({ status: 'publish', editable: false, publishable: false })] }), done: got.map(o => ({ id: o.id, ok: true, text: '게시를 시작했습니다.' })) });
  st = (await call('', { who: me })).body;
  assert.equal(st.ops.length, 1);
  assert.equal(st.results['2026-12-27 1경기'].text, '게시를 시작했습니다.');
  assert.equal((await ask({ ...G, publish: true })).status, 409);                       // 게시 중에는 받지 않는다
  assert.equal((await ask({ type: 'month', month: '2026-12' })).status, 200);
});

test('이상한 값은 받지 않고, 목록은 정해진 칸과 주소만 담는다', () => {
  for (const b of [null, {}, { ...G }, { ...G, label: '../1' }, { ...G, fields: { kind: 'x' } }, { ...G, clips: { a: { removed: true } } }, { ...G, clips: { 1: { side_override: 'x' } } }, { type: 'month', month: '2026-13' }]) assert.throws(() => RV.cleanOp(b), RV.ReviewError);
  const v = RV.cleanView(view({ games: [game({ secret: 1, ytUrl: 'javascript:alert(1)', clips: [clip(1, { thumb: 'https://evil.example/x', fileId: '"><b>' }), clip(2, { thumb: 'https://lh3.googleusercontent.com/a=w640' })] })] }));
  const g = v.games[0];
  assert.deepEqual([g.secret, g.ytUrl, g.clips[0].thumb, g.clips[0].fileId, g.clips[1].thumb], [undefined, null, null, null, 'https://lh3.googleusercontent.com/a=w640']);
});

test('화면: 누른 표시가 바로 보이고, 종류와 상대 이름이 있어야 게시할 수 있다', () => {
  const data = { view: RV.cleanView(view()), seenAt: '2026-12-28T01:00:00Z', ops: [], results: {}, soon: true }, raw = data.view.games[0], k = UI.keyOf(raw);
  let d; const press = x => { d = UI.press(UI.seen(data, raw, d), d, x); return UI.seen(data, raw, d); };
  assert.match(UI.lack(press({ rv: 'end', v: 'building' })), /종류/);
  assert.match(UI.lack(press({ rv: 'kind', v: 'opponent' })), /상대 팀/);
  assert.equal(UI.lack(press({ rv: 'opp', v: '상대팀' })), '');
  assert.deepEqual(press({ rv: 'switch', idx: '3' }).clips.map(c => c.side), ['attack', 'attack', 'attack']);
  assert.deepEqual(press({ rv: 'switch', idx: '3' }).clips.map(c => c.side), ['attack', 'attack', 'defense']);
  assert.equal(press({ rv: 'conceded', idx: '3' }).clips[2].conceded, true);
  assert.equal(press({ rv: 'side', idx: '3', v: 'attack' }).clips[2].conceded, false);
  press({ rv: 'removed', idx: '1' });
  const h = UI.html(data, { open: k, draft: { [k]: d } });
  assert.match(h, /제외할 장면 1개 · 20초/); assert.match(h, /data-rv="publish" >유튜브에 게시/);
  assert.match(UI.html(data, { open: k, draft: {} }), /data-rv="publish" disabled/);
  assert.equal(UI.html(undefined, {}), ''); assert.match(UI.html(null, {}), /불러오지 못했습니다/);
  data.view.games[0].opponent = '<img>'; data.view.games[0].kind = 'opponent';
  assert.ok(!UI.html(data, { open: k, draft: {} }).includes('<img>'));
});
