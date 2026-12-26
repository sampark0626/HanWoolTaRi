// 경기 기록 화면(/matches.html) 실제 사용 시나리오 — jsdom 으로 화면을 띄우고 로컬 서버(메모리 저장소)에 대고 눌러 본다.
// 실행: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const express = require('express');
const { JSDOM } = require('jsdom');

const PUB = path.join(__dirname, '..', 'public');
const ROSTER = ['가', '나', '다', '라', '마'];

async function boot(t) {
  const app = express();
  app.use(express.json());
  const cfg = new Map();
  const settings = { get: async k => cfg.get(k) ?? null, set: async (k, v) => { cfg.set(k, v); } };
  const quickStore = require('../quick-store')(null);
  const eventStore = require('../event-store')(null);
  const matchStore = require('../match-store')(null);
  const boardState = { coaches: ['가', null], delegates: [[], []], teams: [['가', '나'], ['다']], names: ['청', '백'], formation: [] };
  require('../match-routes')(app, {
    store: matchStore, quickStore, eventStore,
    numbers: async () => ({ 가: 7, 나: 10, 다: 3 }),
    settings, boardStore: { state: async () => structuredClone(boardState) },
    ROSTER, ROSTER_VIEW: ROSTER.map(v => ({ v, label: v })), LABELS: {},
    AUTH: {}, NEED_CODE: false, IS_PROD: false, HL_KEY: 'HL',
    codeOk: () => true,
    guard: (req, res) => (req.query.key === 'K' ? true : (res.status(403).json({ error: 'no' }), false)),
    tooMany: () => false, noteFail: () => {}, fails: new Map(),
  });
  app.use(express.static(PUB));
  const srv = app.listen(0);
  await new Promise(r => srv.once('listening', r));
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (method, p, body) => {
    const r = await fetch(base + p, {
      method, headers: { 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json() };
  };

  function open(hash = '', session = null, spy = null) {
    const html = fs.readFileSync(path.join(PUB, 'matches.html'), 'utf8');
    const dom = new JSDOM(html, {
      url: base + '/matches.html' + hash,
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) {
        window.fetch = (url, opt) => {
          const u = new URL(url, base).href;
          if (spy) spy.push({ url: u, method: (opt && opt.method) || 'GET', body: opt && opt.body });
          return fetch(u, opt);
        };
        window.confirm = () => { throw new Error('브라우저 confirm() 을 쓰면 안 됩니다'); };
        window.alert = () => { throw new Error('브라우저 alert() 을 쓰면 안 됩니다'); };
        window.scrollTo = () => {};
        window.Element.prototype.scrollIntoView = function () {};
        if (session) window.sessionStorage.setItem('hl_rec', JSON.stringify(session));
      },
    });
    dom.window.eval(fs.readFileSync(path.join(PUB, 'core.js'), 'utf8'));
    dom.window.eval(fs.readFileSync(path.join(PUB, 'frames.js'), 'utf8'));
    dom.window.eval(fs.readFileSync(path.join(PUB, 'matches.js'), 'utf8'));
    t.after(() => { try { dom.window.close(); } catch (e) { /* 이미 닫힘 */ } });
    return dom;
  }
  return { call, open, eventStore, matchStore, quickStore };
}

async function waitFor(fn, label = '조건', ms = 4000) {
  const t0 = Date.now();
  for (;;) {
    let v; try { v = await fn(); } catch (e) { v = null; }
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('기다리다 멈춤: ' + label);
    await new Promise(r => setTimeout(r, 10));
  }
}
const pause = (ms = 30) => new Promise(r => setTimeout(r, ms));
const q = (dom, sel) => dom.window.document.querySelector(sel);
const text = (dom, sel) => (q(dom, sel) ? q(dom, sel).textContent : '');
function change(dom, el, value) {
  el.value = value;
  el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
}

test('시나리오 1: 경기 만들기 → 정보 고치기(종류·상대·날짜) → 새로고침에도 남음 → 앱 안 확인창으로 지우기 → 목록·순위표 복구', async t => {
  const { call, open } = await boot(t);
  const admin = { key: 'K', admin: true, label: '총무' };
  const dom = open('', admin);
  await waitFor(() => q(dom, '#newBtn'), '새 경기 버튼');
  assert.equal(text(dom, '#goBtn'), '오늘 1경기 시작');

  q(dom, '#newBtn').click();
  await waitFor(() => q(dom, '#nDate'), '새 경기 칸');
  q(dom, '#nDate').value = '2026-12-20';
  q(dom, '#nLabel').value = '1';
  q(dom, '#nGo').click();
  await waitFor(() => q(dom, '#editMeta'), '경기 상세의 정보 고치기 버튼');
  assert.equal(dom.window.location.hash, '#m/1');
  assert.match(text(dom, '.m-hero .t'), /12월 20일.*1경기 · 청백전 · 25분/);

  // 정보 고치기: 날짜·종류·상대·메모
  q(dom, '#editMeta').click();
  await waitFor(() => q(dom, '#eDate'), '정보 고치기 칸');
  change(dom, q(dom, '#eDate'), '2026-12-21');
  change(dom, q(dom, '#eKind'), 'opponent');
  assert.equal(q(dom, '#eOppRow').hidden, false);
  assert.equal(q(dom, '#eNamesRow').hidden, true);
  q(dom, '#eOpp').value = '성수FC';
  q(dom, '#eNote').value = '비 옴';
  q(dom, '#eSave').click();
  await waitFor(() => !q(dom, '#confirmSheet').hidden, '종류 변경 확인창');
  assert.match(text(dom, '#cfTitle'), /상대팀 경기로 바꿀까요/);
  assert.equal(dom.window.document.activeElement.id, 'cfNo');        // 기본 초점은 취소 — 실수로 안 바뀐다
  q(dom, '#cfNo').click();
  assert.equal(q(dom, '#confirmSheet').hidden, true);
  assert.equal((await call('GET', '/api/matches/1')).body.kind, 'scrimmage');

  q(dom, '#eSave').click();
  await waitFor(() => !q(dom, '#confirmSheet').hidden, '확인창 다시');
  q(dom, '#cfYes').click();
  await waitFor(() => /12월 21일.*1경기 · 상대팀 경기/.test(text(dom, '.m-hero .t')), '고친 경기 제목');
  assert.equal(text(dom, '.m-hero .tm.r'), '성수FC');
  assert.match(q(dom, '#view').textContent, /비 옴/);
  assert.equal((await call('GET', '/api/matches/1')).body.date, '2026-12-21');

  // 새로고침(새 화면) — 목록에도 고친 값이 남는다
  const dom2 = open('#list', admin);
  await waitFor(() => q(dom2, '.m-card'), '목록 카드');
  const card = q(dom2, '.m-card');
  assert.equal(card.getAttribute('href'), '#m/1');
  assert.match(card.textContent, /1경기/);
  assert.match(card.textContent, /상대팀/);
  assert.equal(card.querySelector('.tm.r').textContent, '성수FC');

  // 지우기: 취소하면 남고, 확인하면 지워지고 목록·순위표에서 빠진다
  const dom3 = open('#m/1', admin);
  await waitFor(() => q(dom3, '#delMatch'), '지우기 버튼');
  q(dom3, '#delMatch').click();
  await waitFor(() => !q(dom3, '#confirmSheet').hidden, '지우기 확인창');
  assert.match(text(dom3, '#cfTitle'), /12\/21 1경기 · vs 성수FC/);
  assert.match(text(dom3, '#cfMsg'), /라인업과 골 기록도 같이 지우고/);
  q(dom3, '#cfNo').click();
  await pause();
  assert.equal((await call('GET', '/api/matches/1')).status, 200);   // 취소했으니 그대로

  q(dom3, '#delMatch').click();
  await waitFor(() => !q(dom3, '#confirmSheet').hidden, '지우기 확인창 다시');
  q(dom3, '#cfYes').click();
  await waitFor(() => q(dom3, '.m-empty'), '빈 목록');
  assert.equal(dom3.window.location.hash, '#list');
  assert.equal((await call('GET', '/api/matches/1')).status, 404);
  const stats = (await call('GET', '/api/match-stats?year=2026')).body;
  assert.deepEqual([stats.rows.length, stats.matches], [0, 0]);
});

test('시나리오 2: 간단 기록 저장(골/도움 + 선수 추가) → 다시 열어 수정 → 순위표 재계산 → 지우면 자세한 경기 기록이 다시 반영', async t => {
  const { call, open, eventStore } = await boot(t);
  const who = { name: '가' };
  const ev = await eventStore.create({ date: '2026-12-13', time: '07:00', place: '운동장', kind: 'practice', title: '', note: '', status: 'open' });
  await eventStore.reply(ev.id, '나', { s: 'yes', at: '2026-12-20T10:00:00Z' });
  await eventStore.reply(ev.id, '다', { s: 'yes', at: '2026-12-20T10:01:00Z' });
  const m = (await call('POST', '/api/matches', { who, date: '2026-12-13', label: 1, fromBoard: true })).body.match;
  await call('POST', `/api/matches/${m.id}/events`, { who, event: { team: 0, scorer: '나', assist: '다' } });

  const rec = { name: '가', code: '' };
  const spy = [];
  const dom = open('#quick/2026-12-13', rec, spy);
  await waitFor(() => q(dom, '.qk-row[data-m="나"]'), '참석자 목록');
  // 자세한 경기 기록의 골을 미리 채워 온다
  assert.equal(text(dom, '.qk-row[data-m="나"] [data-qv="goals"]'), '1');
  assert.equal(text(dom, '.qk-row[data-m="다"] [data-qv="assists"]'), '1');
  assert.equal(text(dom, '#qSave'), '저장');
  assert.equal(q(dom, '#qClear'), null);                              // 아직 저장하지 않았으니 지우기 없음

  // 골 +2, 도움 -0
  const plus = q(dom, '.qk-row[data-m="나"] [data-qf="goals"][data-qd="1"]');
  plus.click(); plus.click();
  assert.equal(text(dom, '.qk-row[data-m="나"] [data-qv="goals"]'), '3');
  assert.match(text(dom, '#qkState'), /저장하지 않은 변경이 있습니다/);
  assert.equal(text(dom, '#qSave'), '고친 내용 저장');

  // ＋ 선수 추가 (이름 검색 → 고르기)
  q(dom, '#qAdd').click();
  await waitFor(() => !q(dom, '#pickSheet').hidden && q(dom, '#pickSearch'), '선수 추가 시트');
  const s = q(dom, '#pickSearch');
  s.value = '마'; s.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  q(dom, '#pickBox [data-pm="마"]').click();
  await waitFor(() => q(dom, '.qk-row[data-m="마"]'), '추가한 선수 줄');
  assert.ok(q(dom, '.qk-row[data-m="마"] .qk-tag'));
  assert.equal(q(dom, '#pickSheet').hidden, true);
  q(dom, '.qk-row[data-m="마"] [data-qf="goals"][data-qd="1"]').click();
  assert.equal(text(dom, '.qk-row[data-m="마"] [data-qv="goals"]'), '1');

  // 저장 — 두 번 눌러도 한 번만 보낸다
  const savesBefore = spy.filter(x => x.method === 'POST' && /\/api\/match-goals$/.test(x.url)).length;
  const saveBtn = q(dom, '#qSave');
  saveBtn.click();
  assert.equal(saveBtn.disabled, true);
  assert.equal(q(dom, '#qSave'), saveBtn);
  saveBtn.click();
  await waitFor(() => text(dom, '#toast').startsWith('저장했습니다'), '저장 토스트');
  assert.equal(spy.filter(x => x.method === 'POST' && /\/api\/match-goals$/.test(x.url)).length, savesBefore + 1);
  await waitFor(() => q(dom, '#qClear'), '저장 뒤 지우기 버튼');
  assert.match(text(dom, '#qkState'), /^마지막 저장/);

  let st = Object.fromEntries((await call('GET', '/api/match-stats?year=2026')).body.rows.map(x => [x.member, x]));
  assert.deepEqual([st.나.goals, st.나.assists, st.나.apps, st.나.minutes], [3, 0, 1, 0]);   // 간단 기록이 그 날의 기록이 된다
  assert.deepEqual([st.다.goals, st.다.assists, st.다.apps], [0, 1, 1]);
  assert.deepEqual([st.마.goals, st.마.apps], [1, 1]);

  // 다시 열어(새 화면) 고친다: 나 골 3 → 2
  const dom2 = open('#quick/2026-12-13', rec);
  await waitFor(() => q(dom2, '.qk-row[data-m="나"] [data-qv="goals"]'), '저장된 간단 기록');
  assert.equal(text(dom2, '.qk-row[data-m="나"] [data-qv="goals"]'), '3');
  assert.ok(q(dom2, '.qk-row[data-m="마"] .qk-tag'));
  assert.equal(text(dom2, '#qSave'), '저장');
  assert.match(text(dom2, '#qkState'), /^마지막 저장/);
  q(dom2, '.qk-row[data-m="나"] [data-qf="goals"][data-qd="-1"]').click();
  assert.equal(text(dom2, '.qk-row[data-m="나"] [data-qv="goals"]'), '2');
  assert.equal(text(dom2, '#qSave'), '고친 내용 저장');
  q(dom2, '#qSave').click();
  await waitFor(() => text(dom2, '#toast').startsWith('저장했습니다'), '수정 저장 토스트');
  st = Object.fromEntries((await call('GET', '/api/match-stats?year=2026')).body.rows.map(x => [x.member, x]));
  assert.equal(st.나.goals, 2);

  // 지우기: 취소하면 남고, 확인하면 지워져 자세한 경기 기록이 다시 순위표에 반영된다
  q(dom2, '#qClear').click();
  await waitFor(() => !q(dom2, '#confirmSheet').hidden, '지우기 확인창');
  assert.match(text(dom2, '#cfTitle'), /12월 13일.*간단 기록을 지울까요/);
  assert.match(text(dom2, '#cfMsg'), /자세한 경기 기록이 있어 그 기록이 다시 순위표에 반영/);
  q(dom2, '#cfNo').click();
  await pause();
  assert.ok((await call('GET', '/api/match-goals?date=2026-12-13')).body.saved);

  q(dom2, '#qClear').click();
  await waitFor(() => !q(dom2, '#confirmSheet').hidden, '지우기 확인창 다시');
  q(dom2, '#cfYes').click();
  await waitFor(() => text(dom2, '#toast').startsWith('간단 기록을 지웠습니다'), '지움 토스트');
  const after = (await call('GET', '/api/match-goals?date=2026-12-13')).body;
  assert.equal(after.saved, null);
  assert.deepEqual(after.players.map(p => [p.member, p.goals, p.assists]), [['다', 0, 1], ['나', 1, 0]]);
  await waitFor(() => !q(dom2, '#qClear'), '지운 뒤 목록 갱신');
  st = Object.fromEntries((await call('GET', '/api/match-stats?year=2026')).body.rows.map(x => [x.member, x]));
  assert.deepEqual(Object.keys(st).sort(), ['가', '나', '다']);
  assert.deepEqual([st.나.goals, st.나.minutes, st.다.assists, st.다.minutes], [1, 25, 1, 25]);
  assert.equal(st.마, undefined);                                     // 추가했던 선수 기록도 사라진다
});

test('시나리오 3: 모바일(360px) 규칙·빈 저장·두 번 누르기·저장 안 한 변경 보호·탭 이동', async t => {
  // 360px 화면에서 누르기 쉬운 크기·줄바꿈 규칙이 CSS 에 있고, 브라우저 confirm() 을 쓰지 않는다
  const html = fs.readFileSync(path.join(PUB, 'matches.html'), 'utf8');
  const css = fs.readFileSync(path.join(PUB, 'matches.css'), 'utf8');
  const js = fs.readFileSync(path.join(PUB, 'matches.js'), 'utf8');
  assert.match(html, /name="viewport" content="width=device-width, initial-scale=1/);
  assert.match(css, /\.qk-b \{[^}]*height: 44px/);
  assert.match(css, /\.m-qcard \.m-qdel \{[^}]*min-height: 44px/);
  assert.match(css, /\.m-actions \.m-btn \{[^}]*min-height: 48px/);
  assert.match(css, /\.m-confirm \.m-row \.ghost[^}]*min-height: 48px/);
  assert.match(css, /@media \(max-width: 380px\)/);
  assert.match(css, /@media \(max-width: 360px\)/);
  assert.ok(!/[^.\w]confirm\(\s*['"`]/.test(js), '브라우저 confirm() 을 쓰지 않는다');
  assert.ok(!/\balert\(/.test(js), '브라우저 alert() 을 쓰지 않는다');
  assert.match(html, /matches\.js\?v=10/);
  assert.match(html, /matches\.css\?v=5/);
  assert.match(html, /frames\.js\?v=11/);
  // 메인과 같은 하단 탭(여엿 칸) — 지금 있는 경기기록이 활성이고 나머지는 메인의 갈래로 가는 링크다
  assert.match(html, /<nav id="frTabs" class="frtabs" aria-label="메뉴"><\/nav>/);

  const { call, open } = await boot(t);
  const rec = { name: '가', code: '' };
  const who = { name: '가' };

  // 빈 저장: 선수가 없으면 저장하지 않고 알려 준다
  const sp1 = [];
  const dom1 = open('#quick/2026-12-06', rec, sp1);
  await waitFor(() => q(dom1, '#qSave'), '빈 날 화면');
  q(dom1, '#qSave').click();
  await waitFor(() => text(dom1, '#toast').includes('기록할 선수가 없습니다'), '빈 저장 안내');
  assert.equal(sp1.filter(x => x.method === 'POST').length, 0);
  assert.equal((await call('GET', '/api/match-goals?date=2026-12-06')).body.saved, null);

  // 두 날짜에 간단 기록을 미리 저장해 둔다
  await call('POST', '/api/match-goals', { who, date: '2026-12-06', players: [{ member: '가', goals: 1 }] });
  await call('POST', '/api/match-goals', { who, date: '2026-11-29', players: [{ member: '가', goals: 1 }] });
  const spy = [];
  const dom = open('#quick/2026-12-06', rec, spy);
  await waitFor(() => q(dom, '.qk-row[data-m="가"] [data-qv="goals"]'), '저장된 값');
  assert.equal(text(dom, '.qk-row[data-m="가"] [data-qv="goals"]'), '1');

  // 저장하지 않은 변경이 있으면 다른 날짜로 옮기기 전에 묻는다 — 취소하면 그대로
  q(dom, '.qk-row[data-m="가"] [data-qf="goals"][data-qd="1"]').click();
  assert.equal(text(dom, '.qk-row[data-m="가"] [data-qv="goals"]'), '2');
  q(dom, '[data-qdate="2026-11-29"]').click();
  await waitFor(() => !q(dom, '#confirmSheet').hidden, '날짜 이동 확인창');
  assert.match(text(dom, '#cfTitle'), /저장하지 않은 변경이 있습니다/);
  q(dom, '#cfNo').click();
  await pause();
  assert.equal(dom.window.location.hash, '#quick/2026-12-06');
  assert.equal(text(dom, '.qk-row[data-m="가"] [data-qv="goals"]'), '2');
  assert.equal((await call('GET', '/api/match-goals?date=2026-12-06')).body.players[0].goals, 1);   // 서버 값은 그대로

  // 옮기기를 확인하면 저장하지 않고 다른 날짜로 간다
  q(dom, '[data-qdate="2026-11-29"]').click();
  await waitFor(() => !q(dom, '#confirmSheet').hidden, '날짜 이동 확인창 다시');
  q(dom, '#cfYes').click();
  await waitFor(() => dom.window.location.hash === '#quick/2026-11-29' && q(dom, '.qk-row[data-m="가"]'), '다른 날짜 화면');
  await waitFor(() => text(dom, '.qk-row[data-m="가"] [data-qv="goals"]') === '1', '다른 날짜 값');
  assert.equal(text(dom, '#qSave'), '저장');

  // 두 번 눌러도 저장 요청은 한 번
  q(dom, '.qk-row[data-m="가"] [data-qf="goals"][data-qd="1"]').click();
  const before = spy.filter(x => x.method === 'POST' && /\/api\/match-goals$/.test(x.url)).length;
  const btn = q(dom, '#qSave');
  btn.click(); btn.click();
  await waitFor(() => text(dom, '#toast').startsWith('저장했습니다'), '저장 토스트');
  assert.equal(spy.filter(x => x.method === 'POST' && /\/api\/match-goals$/.test(x.url)).length, before + 1);
  assert.equal((await call('GET', '/api/match-goals?date=2026-11-29')).body.players[0].goals, 2);

  // 탭으로 나갈 때도 저장하지 않은 변경이 있으면 묻는다
  q(dom, '.qk-row[data-m="가"] [data-qf="goals"][data-qd="1"]').click();
  q(dom, '.b-tabs [data-tab="stats"]').click();
  await waitFor(() => !q(dom, '#confirmSheet').hidden, '탭 이동 확인창');
  q(dom, '#cfNo').click();
  await pause();
  assert.equal(dom.window.location.hash, '#quick/2026-11-29');
  q(dom, '.b-tabs [data-tab="stats"]').click();
  await waitFor(() => !q(dom, '#confirmSheet').hidden, '탭 이동 확인창 다시');
  q(dom, '#cfYes').click();
  await waitFor(() => dom.window.location.hash === '#stats' && q(dom, '.m-table'), '순위 화면');
  assert.equal((await call('GET', '/api/match-goals?date=2026-11-29')).body.players[0].goals, 2);   // 안 저장된 3은 버려진다
});

test('시나리오 4: 일반 회원은 읽기 전용(편집·삭제 버튼 없음), 기록원은 목록에서 간단 기록을 열고 지운다', async t => {
  const { call, open, eventStore } = await boot(t);
  const who = { name: '가' };
  const ev = await eventStore.create({ date: '2026-12-13', time: '07:00', place: '운동장', kind: 'practice', title: '', note: '', status: 'open' });
  await eventStore.reply(ev.id, '나', { s: 'yes', at: '2026-12-20T10:00:00Z' });
  await eventStore.reply(ev.id, '다', { s: 'yes', at: '2026-12-20T10:01:00Z' });
  const m = (await call('POST', '/api/matches', { who, date: '2026-12-10', label: 1, fromBoard: true })).body.match;
  await call('POST', `/api/matches/${m.id}/events`, { who, event: { team: 0, scorer: '나', assist: '가' } });
  await call('POST', '/api/match-goals', { who, date: '2026-12-13', players: [{ member: '나', goals: 2, assists: 0 }, { member: '다', goals: 0, assists: 1 }] });

  // 일반 회원(로그인·기록 모드 없음): 목록에 편집·지우기 없이 두 기록이 보이고, 누르면 열린다
  const guest = open('', null);
  await waitFor(() => q(guest, '.m-card'), '목록');
  assert.equal(q(guest, '#goBtn'), null);
  // 목록은 날짜 내림차순으로 합쳐 보여 준다 — 12/13 간단 기록이 12/10 경기보다 위
  assert.deepEqual([...guest.window.document.querySelectorAll('#view .m-card')].map(x => x.className.includes('m-qcard') ? 'quick' : 'match'), ['quick', 'match']);
  assert.equal(q(guest, '#newBtn'), null);
  assert.equal(q(guest, '[data-qdel]'), null);
  assert.ok(q(guest, 'a.m-card[href="#m/1"]'));
  const qlink = q(guest, 'a.m-qmain[href="#quick/2026-12-13"]');
  assert.ok(qlink);
  assert.match(qlink.textContent, /간단 골·도움/);
  assert.match(qlink.textContent, /골 2/);
  qlink.click();
  await waitFor(() => q(guest, '.qk-gate'), '간단 기록 보기');
  assert.equal(guest.window.location.hash, '#quick/2026-12-13');
  assert.match(text(guest, '.qk-gate'), /보기 전용입니다/);
  assert.equal(q(guest, '.qk-b'), null);                             // −/＋ 버튼 없이 숫자만
  assert.equal(q(guest, '#qAdd'), null);
  assert.equal(q(guest, '#qSave'), null);
  assert.equal(q(guest, '#qClear'), null);
  assert.match(text(guest, '.qk-row[data-m="나"] .qk-ro'), /골\s*2/);
  assert.match(text(guest, '.qk-row[data-m="다"] .qk-ro'), /도움\s*1/);

  // 상세 화면도 읽기 전용
  guest.window.location.hash = '#m/1';
  await waitFor(() => q(guest, '.m-hero'), '상세 화면');
  for (const sel of ['[data-goal]', '[data-ev]', '#editMeta', '#editLineup', '#delMatch', '#nextBtn']) {
    assert.equal(q(guest, sel), null, sel + ' 은 일반 회원에게 안 보인다');
  }
  assert.equal(text(guest, '.m-hero .sc'), '1 : 0');
  assert.match(q(guest, '#view').textContent, /나/);

  // 기록원: 편집 버튼은 있고, 골이 있는 경기는 지우기 대신 안내가 보인다
  const rec = { name: '가', code: '' };
  const rdom = open('#m/1', rec);
  await waitFor(() => q(rdom, '#editMeta'), '기록원 상세');
  assert.ok(q(rdom, '#editLineup'));
  assert.ok(q(rdom, '[data-ev]'));
  assert.equal(q(rdom, '#delMatch'), null);
  assert.match(text(rdom, '.m-delnote'), /총무만 지울 수 있습니다/);

  // 기록원 목록: 간단 기록 카드에서 바로 지우기 (취소하면 남고, 확인하면 사라진다)
  rdom.window.location.hash = '#list';
  await waitFor(() => q(rdom, '.m-qcard'), '기록원 목록의 간단 기록 카드');
  q(rdom, '[data-qdel]').click();
  await waitFor(() => !q(rdom, '#confirmSheet').hidden, '목록 지우기 확인창');
  assert.match(text(rdom, '#cfTitle'), /12월 13일.*간단 기록을 지울까요/);
  q(rdom, '#cfNo').click();
  await pause();
  assert.ok(q(rdom, '.m-qcard'));
  q(rdom, '[data-qdel]').click();
  await waitFor(() => !q(rdom, '#confirmSheet').hidden, '목록 지우기 확인창 다시');
  q(rdom, '#cfYes').click();
  await waitFor(() => !q(rdom, '.m-qcard'), '목록에서 간단 기록 카드 사라짐');
  assert.equal((await call('GET', '/api/match-goals?date=2026-12-13')).body.saved, null);
  assert.ok(q(rdom, 'a.m-card[href="#m/1"]'));                       // 경기 기록은 그대로
});
