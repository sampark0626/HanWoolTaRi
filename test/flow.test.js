// 하이라이트 처리 상태: 정한 한 사람만 보고, 연동 키로만 적고, 밴드 글은 경기 기록에서 나온다.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const F = require('../public/frames');
const FLOW = require('../flow-rules');
const R = require('../match-rules');

async function serve(t, { owner = '김철수' } = {}) {
  const app = express(), kv = new Map();
  app.use(express.json());
  const me = req => (req.headers['x-me'] ? decodeURIComponent(req.headers['x-me']) : null);
  const accounts = { enabled: true, extraMembers: async () => [], memberOf: async req => me(req),
    principal: async req => (me(req) ? { name: me(req), phoneOk: req.headers['x-phone'] !== 'no' } : null) };
  require('../match-routes')(app, { accounts, HL_OWNER: owner, HL_KEY: 'HL', SITE: 'https://site.example',
    settings: { get: async k => { const v = kv.get(k) ?? null; await new Promise(r => setTimeout(r, 5)); return v; }, set: async (k, v) => { kv.set(k, v); } },
    ROSTER: ['김철수', '이영희'], ROSTER_VIEW: [], LABELS: {}, AUTH: {}, NEED_CODE: true, IS_PROD: true, fails: new Map(),
    roles: { can: async () => true, who: async () => ({ kinds: ['president'], caps: ['all'] }) },
    codeOk: () => false, tooMany: () => false, noteFail: () => {}, guard: () => true,
    store: require('../match-store')(null), boardStore: require('../board-store')(null) });
  const srv = app.listen(0);
  await new Promise(r => srv.once('listening', r));
  t.after(() => srv.close());
  return async (path, { body, who, headers = {} } = {}) => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/matches${path}`, { method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...headers, ...(who ? { 'x-me': encodeURIComponent(who) } : {}) }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
}
const hl = { 'x-hl-key': 'HL' };

test('정한 한 사람만 본다. 직책도, 번호를 확인하지 않은 같은 이름도 안 된다', async t => {
  const call = await serve(t);
  assert.equal((await call('/flow')).status, 404);
  assert.equal((await call('/flow', { who: '이영희' })).status, 404);
  assert.equal((await call('/flow', { who: '김철수', headers: { 'x-phone': 'no' } })).status, 404);
  assert.equal((await call('/flow', { headers: hl })).status, 404);
  assert.equal((await call('/flow', { who: '김철수' })).status, 200);
  assert.equal((await call('', { who: '김철수' })).body.flow, true);
  assert.equal('flow' in (await call('', { who: '이영희' })).body, false);
  const none = await serve(t, { owner: '' });
  assert.equal((await none('/flow', { who: '김철수' })).status, 404);
});

test('연동 키로만 적고, 단계와 확인할 일이 동시에 와도 둘 다 남는다', async t => {
  const call = await serve(t), state = { stage: 'upload', videos: 3, startAt: '2026-12-27T05:00:00Z', secret: 'x' };
  assert.equal((await call('/flow', { body: { state } })).status, 403);
  assert.equal((await call('/flow', { body: { state }, who: '김철수' })).status, 403);
  assert.equal((await call('/flow', { body: { state: { stage: '이상' } }, headers: hl })).status, 400);
  assert.equal((await call('/flow', { body: {}, headers: hl })).status, 400);
  const rs = await Promise.all([call('/flow', { body: { state }, headers: hl }), call('/flow', { body: { notes: ['상대 이름 확인', ' '] }, headers: hl })]);
  assert.deepEqual(rs.map(r => r.status), [200, 200]);
  const f = (await call('/flow', { who: '김철수' })).body;
  assert.deepEqual([f.state.stage, f.state.videos, f.state.startAt, 'secret' in f.state], ['upload', 3, '2026-12-27T05:00:00.000Z', false]);
  assert.deepEqual(f.notes.items, ['상대 이름 확인']);
  assert.equal(f.post, null);
});

test('밴드 글: 가장 최근 날짜의 경기만, 번호 순서로', () => {
  const m = (date, label, x = {}) => ({ date, label, kind: 'scrimmage', video: { url: 'https://youtu.be/' + date + label }, ...x });
  const p = FLOW.bandText([m('2026-12-27', 2), m('2026-12-20', 1), { date: '2027-01-03', label: 1, video: null },
    m('2026-12-27', 1, { kind: 'opponent', opponent: '상대팀A', video: { url: 'https://youtu.be/a', drive: 'https://drive.google.com/x' } })], 'https://site.example');
  assert.equal(p.text, '12월 27일 경기 하이라이트입니다.\n\n1경기 (상대팀A)\nhttps://youtu.be/a\n\n2경기 (청백전)\nhttps://youtu.be/2026-12-272\n\n원본 영상은 한울타리 사이트에 로그인하면 볼 수 있습니다.\nhttps://site.example/#video');
  assert.ok(!p.text.includes('drive.google'));
  assert.equal(FLOW.bandText([], ''), null);
});

test('화면: 단계별 안내, 오래된 소식 표시, 글은 이스케이프', () => {
  const now = Date.parse('2026-12-27T04:00:00Z'), f = (stage, x = {}) => ({ state: { stage, videos: 3, startAt: '2026-12-27T05:00:00Z', at: '2026-12-27T03:58:00Z', ...x }, notes: null, post: null });
  assert.equal(F.flow(undefined), '');
  assert.match(F.flow(null), /불러오지 못했습니다/);
  assert.match(F.flow(f('upload'), now), /영상 3개 업로드됨<\/b>새 영상이 더 없으면 14:00 이후에 자동으로 시작합니다/);
  assert.ok(!F.flow(f('working'), now).includes('새 소식이 없습니다'));
  assert.match(F.flow(f('working', { at: '2026-12-27T01:00:00Z' }), now), /두 시간 이상 새 소식이 없습니다/);
  const h = F.flow({ state: null, notes: { items: ['※ <b>확인</b>'], at: '2026-12-27T03:00:00Z' }, post: { date: '2026-12-27', count: 1, text: '<script>' } }, now);
  assert.ok(h.includes('&lt;b&gt;확인') && h.includes('&lt;script&gt;') && !h.includes('※'));
});

test('골을 적은 시각이 남고, 수정해도 처음 시각을 지킨다', () => {
  const m = R.blank ? R.blank() : { kind: 'scrimmage', names: ['A', 'B'], events: [], lineup: [] };
  R.addEvent(m, { team: 0, scorer: '김철수', at: '1999-01-01T00:00:00Z' }, ['김철수', '이영희']);
  const { id, at } = m.events[0];
  assert.ok(Math.abs(Date.now() - Date.parse(at)) < 5000);          // 보낸 값이 아니라 서버 시계
  m.events[0].at = '2026-12-27T01:00:00.000Z';
  R.editEvent(m, id, { team: 1, scorer: '이영희' }, ['김철수', '이영희']);
  assert.deepEqual([m.events[0].scorer, m.events[0].at], ['이영희', '2026-12-27T01:00:00.000Z']);
  delete m.events[0].at;                                            // 예전 기록에는 시각이 없다
  R.editEvent(m, id, { team: 1, scorer: '이영희' }, ['김철수', '이영희']);
  assert.equal('at' in m.events[0], false);
});
