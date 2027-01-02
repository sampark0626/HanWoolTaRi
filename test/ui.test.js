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
const makeGate = require('../login-gate');

async function boot(t, { loginOn = false, rolesDoc = null } = {}) {
  const app = express();
  app.use(express.json());
  const cfg = new Map();
  const settings = { get: async k => cfg.get(k) ?? null, set: async (k, v) => { cfg.set(k, v); } };
  const accounts = {
    enabled: loginOn, extraMembers: async () => [],
    memberOf: async req => {
      const m = String(req.headers.cookie || '').match(/(?:^|;\s*)x-me=([^;]+)/);
      return m ? decodeURIComponent(m[1]) : null;
    },
    principal: async req => { const n = await accounts.memberOf(req); return n ? { name: n, phoneOk: true } : null; },
    phoneState: async () => 'ok',
  };
  const roles = require('../roles').create({ settings, accounts });
  if (rolesDoc) await roles.save(rolesDoc);
  const quickStore = require('../quick-store')(null);
  const eventStore = require('../event-store')(null);
  const matchStore = require('../match-store')(null);
  const boardState = { coaches: ['가', null], delegates: [[], []], teams: [['가', '나'], ['다']], names: ['청', '백'], formation: [] };
  require('../match-routes')(app, {
    store: matchStore, quickStore, eventStore,
    numbers: async () => ({ 가: 7, 나: 10, 다: 3 }),
    settings, boardStore: { state: async () => structuredClone(boardState) },
    roles, accounts, login: makeGate(accounts),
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

  function open(hash = '', session = null, spy = null, loginUser = null) {
    const html = fs.readFileSync(path.join(PUB, 'matches.html'), 'utf8');
    const dom = new JSDOM(html, {
      url: base + '/matches.html' + hash,
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) {
        window.fetch = (url, opt) => {
          const u = new URL(url, base).href;
          if (spy) spy.push({ url: u, method: (opt && opt.method) || 'GET', body: opt && opt.body });
          // 로그인 모드 시험: 쿠키 대신 x-me 헤더로 로그인한 본인을 전한다
          const o = loginUser ? { ...(opt || {}), headers: { ...((opt && opt.headers) || {}), cookie: 'x-me=' + encodeURIComponent(loginUser) } } : opt;
          return fetch(u, o);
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

test('시나리오 1: 경기 만들기 → 정보 수정(종류·상대·날짜) → 새로고침에도 남음 → 앱 안 확인창으로 삭제 → 목록·순위표 복구', async t => {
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
  await waitFor(() => q(dom, '#editMeta'), '경기 상세의 정보 수정 버튼');
  assert.equal(dom.window.location.hash, '#m/1');
  assert.match(text(dom, '.m-hero .t'), /12월 20일.*1경기 · 청백전 · 25분/);

  // 정보 고치기: 날짜·종류·상대·메모
  q(dom, '#editMeta').click();
  await waitFor(() => q(dom, '#eDate'), '정보 수정 칸');
  change(dom, q(dom, '#eDate'), '2026-12-21');
  change(dom, q(dom, '#eKind'), 'opponent');
  assert.equal(q(dom, '#eOppRow').hidden, false);
  assert.equal(q(dom, '#eNamesRow').hidden, true);
  q(dom, '#eOpp').value = '성수FC';
  q(dom, '#eNote').value = '비 옴';
  q(dom, '#eSave').click();
  await waitFor(() => !q(dom, '#confirmSheet').hidden, '종류 변경 확인창');
  assert.match(text(dom, '#cfTitle'), /상대팀 경기로 변경하시겠습니까/);
  assert.equal(dom.window.document.activeElement.id, 'cfNo');        // 기본 초점은 취소 — 실수로 안 바뀐다
  q(dom, '#cfNo').click();
  assert.equal(q(dom, '#confirmSheet').hidden, true);
  assert.equal((await call('GET', '/api/matches/1')).body.kind, 'scrimmage');

  q(dom, '#eSave').click();
  await waitFor(() => !q(dom, '#confirmSheet').hidden, '확인창 다시');
  q(dom, '#cfYes').click();
  await waitFor(() => /12월 21일.*1경기 · 상대팀 경기/.test(text(dom, '.m-hero .t')), '수정한 경기 제목');
  assert.equal(text(dom, '.m-hero .tm.r'), '성수FC');
  assert.match(q(dom, '#view').textContent, /비 옴/);
  assert.equal((await call('GET', '/api/matches/1')).body.date, '2026-12-21');

  // 새로고침(새 화면) — 목록에도 고친 값이 남는다
  const dom2 = open('#list', admin);
  await waitFor(() => q(dom2, '.m-card'), '목록 카드');
  const card = q(dom2, '.m-mcard');
  assert.equal(card.querySelector('a.m-qmain').getAttribute('href'), '#m/1');
  assert.match(card.textContent, /1경기/);
  assert.match(card.textContent, /상대팀/);
  assert.equal(card.querySelector('.tm.r').textContent, '성수FC');

  // 지우기: 취소하면 남고, 확인하면 지워지고 목록·순위표에서 빠진다
  const dom3 = open('#m/1', admin);
  await waitFor(() => q(dom3, '#delMatch'), '삭제 버튼');
  q(dom3, '#delMatch').click();
  await waitFor(() => !q(dom3, '#confirmSheet').hidden, '삭제 확인창');
  assert.match(text(dom3, '#cfTitle'), /12\/21 1경기 · vs 성수FC/);
  assert.match(text(dom3, '#cfMsg'), /라인업 선수 2명도 함께 삭제되고/);    // 상대팀으로 바꾸며 2팀 라인업은 빠졌다
  assert.match(text(dom3, '#cfMsg'), /되돌릴 수 없습니다/);
  assert.equal(dom3.window.document.activeElement.id, 'cfNo');            // 기본 초점은 취소
  q(dom3, '#cfNo').click();
  await pause();
  assert.equal((await call('GET', '/api/matches/1')).status, 200);   // 취소했으니 그대로

  q(dom3, '#delMatch').click();
  await waitFor(() => !q(dom3, '#confirmSheet').hidden, '삭제 확인창 다시');
  q(dom3, '#cfYes').click();
  await waitFor(() => q(dom3, '.m-empty'), '빈 목록');
  assert.equal(dom3.window.location.hash, '#list');
  assert.equal((await call('GET', '/api/matches/1')).status, 404);
  const stats = (await call('GET', '/api/match-stats?year=2026')).body;
  assert.deepEqual([stats.rows.length, stats.matches], [0, 0]);
});

test('시나리오 2: 간단 기록 저장(골/도움 + 선수 추가) → 다시 열어 수정 → 순위표 재계산 → 삭제하면 자세한 경기 기록이 다시 반영', async t => {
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
  assert.equal(text(dom, '#qSave'), '수정한 내용 저장');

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
  await waitFor(() => q(dom, '#qClear'), '저장 뒤 삭제 버튼');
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
  assert.equal(text(dom2, '#qSave'), '수정한 내용 저장');
  q(dom2, '#qSave').click();
  await waitFor(() => text(dom2, '#toast').startsWith('저장했습니다'), '수정 저장 토스트');
  st = Object.fromEntries((await call('GET', '/api/match-stats?year=2026')).body.rows.map(x => [x.member, x]));
  assert.equal(st.나.goals, 2);

  // 지우기: 취소하면 남고, 확인하면 지워져 자세한 경기 기록이 다시 순위표에 반영된다
  q(dom2, '#qClear').click();
  await waitFor(() => !q(dom2, '#confirmSheet').hidden, '삭제 확인창');
  assert.match(text(dom2, '#cfTitle'), /12월 13일.*간단 기록을 삭제하시겠습니까/);
  assert.match(text(dom2, '#cfMsg'), /자세한 경기 기록이 있어 그 기록이 다시 순위표에 반영/);
  q(dom2, '#cfNo').click();
  await pause();
  assert.ok((await call('GET', '/api/match-goals?date=2026-12-13')).body.saved);

  q(dom2, '#qClear').click();
  await waitFor(() => !q(dom2, '#confirmSheet').hidden, '삭제 확인창 다시');
  q(dom2, '#cfYes').click();
  await waitFor(() => text(dom2, '#toast').startsWith('간단 기록을 삭제했습니다'), '삭제 토스트');
  const after = (await call('GET', '/api/match-goals?date=2026-12-13')).body;
  assert.equal(after.saved, null);
  assert.deepEqual(after.players.map(p => [p.member, p.goals, p.assists]), [['다', 0, 1], ['나', 1, 0]]);
  await waitFor(() => !q(dom2, '#qClear'), '삭제한 뒤 목록 갱신');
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
  assert.match(css, /\.m-qcard \.m-qdel, \.m-mcard \.m-qdel \{[^}]*min-height: 44px/);
  assert.match(css, /\.m-actions \.m-btn \{[^}]*min-height: 48px/);
  assert.match(css, /\.m-confirm \.m-row \.ghost[^}]*min-height: 48px/);
  assert.match(css, /@media \(max-width: 380px\)/);
  assert.match(css, /@media \(max-width: 360px\)/);
  assert.ok(!/[^.\w]confirm\(\s*['"`]/.test(js), '브라우저 confirm() 을 쓰지 않는다');
  assert.ok(!/\balert\(/.test(js), '브라우저 alert() 을 쓰지 않는다');
  assert.match(html, /matches\.js\?v=15/);
  assert.match(html, /matches\.css\?v=7/);
  assert.match(html, /frames\.js\?v=24/);
  // 경기 정보 고치기 2열 그리드가 390/360px 에서 넘치지 않게 — 트랙 minmax(0,1fr)·항목 min-width:0·입력 칸 width:100%
  assert.match(css, /\.m-grid \{[^}]*grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\)/);
  assert.match(css, /\.m-grid > \* \{[^}]*min-width: 0/);
  assert.match(css, /\.m-grid label \{[^}]*min-width: 0/);
  assert.match(css, /\.m-field input:not\(\[type="checkbox"\]\)[^{]*\{[^}]*width: 100%; min-width: 0/);
  assert.match(css, /\.m-lrow \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(css, /body\.matches \{ overflow-x: clip; \}/);
  assert.match(css, /body\.matches \.b-tabs \{ width: 100%; \}/);
  assert.match(css, /\.m-mcard \.m-qdel[^{]*\{[^}]*min-height: 44px/);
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

test('시나리오 4: 일반 회원은 읽기 전용(편집·삭제 버튼 없음), 기록원은 목록에서 간단 기록을 열고 삭제한다', async t => {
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
  assert.equal(q(guest, '[data-mdel]'), null);                              // 경기 목록 카드에도 지우기 없음
  assert.ok(q(guest, '.m-mcard a.m-qmain[href="#m/1"]'));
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
  assert.match(text(rdom, '.m-delnote'), /총무·회장·운영단만 삭제할 수 있습니다/);

  // 기록원 목록: 골 기록이 있는 경기 카드에는 지우기 버튼이 없다
  rdom.window.location.hash = '#list';
  await waitFor(() => q(rdom, '.m-qcard'), '기록원 목록의 간단 기록 카드');
  assert.ok(q(rdom, '.m-mcard a.m-qmain[href="#m/1"]'));
  assert.equal(q(rdom, '.m-mcard [data-mdel]'), null);
  q(rdom, '[data-qdel]').click();
  await waitFor(() => !q(rdom, '#confirmSheet').hidden, '목록 삭제 확인창');
  assert.match(text(rdom, '#cfTitle'), /12월 13일.*간단 기록을 삭제하시겠습니까/);
  q(rdom, '#cfNo').click();
  await pause();
  assert.ok(q(rdom, '.m-qcard'));
  q(rdom, '[data-qdel]').click();
  await waitFor(() => !q(rdom, '#confirmSheet').hidden, '목록 삭제 확인창 다시');
  q(rdom, '#cfYes').click();
  await waitFor(() => !q(rdom, '.m-qcard'), '목록에서 간단 기록 카드 사라짐');
  assert.equal((await call('GET', '/api/match-goals?date=2026-12-13')).body.saved, null);
  assert.ok(q(rdom, '.m-mcard a.m-qmain[href="#m/1"]'));                       // 경기 기록은 그대로
});

test('시나리오 5: 로그인 모드 — 운영단·회장은 골 기록이 있는 경기도 화면에서 삭제한다(개수 안내·취소 기본 초점), 일반 기록원은 빈 경기만, 일반 회원은 읽기 전용', async t => {
  const { call, open } = await boot(t, {
    loginOn: true,
    rolesDoc: { president: ['마'], ops: ['라'], coach: [], officer: [] },
  });
  // 골 2개 + 하이라이트 영상이 붙은 경기, 골이 없는 빈 경기 하나
  const m1 = (await call('POST', '/api/matches?key=K', { date: '2026-12-20', label: 1, fromBoard: true })).body.match;
  await call('POST', `/api/matches/${m1.id}/events?key=K`, { event: { team: 0, scorer: '나', assist: '가' } });
  await call('POST', `/api/matches/${m1.id}/events?key=K`, { event: { team: 1, scorer: '다' } });
  await call('POST', '/api/matches/video?key=K', { date: '2026-12-20', label: 1, url: 'https://www.youtube.com/watch?v=abc12345678' });
  const m2 = (await call('POST', '/api/matches?key=K', { date: '2026-12-13', label: 1 })).body.match;

  // 운영단(라): 상세 화면 히어로 아래 「경기 정보 고치기」 옆에 「이 경기 지우기」가 늘 보인다
  const ops = open(`#m/${m1.id}`, null, null, '라');
  await waitFor(() => q(ops, '#delMatch'), '운영단 삭제 버튼');
  assert.ok(q(ops, '#editMeta'));
  assert.equal(q(ops, '.m-delnote'), null);
  q(ops, '#delMatch').click();
  await waitFor(() => !q(ops, '#confirmSheet').hidden, '삭제 확인 시트');
  assert.equal(text(ops, '#cfTitle'), m1.title);
  assert.match(text(ops, '#cfMsg'), /골 기록 2개/);
  assert.match(text(ops, '#cfMsg'), /하이라이트 영상 연결/);
  assert.match(text(ops, '#cfMsg'), /라인업 선수 3명/);
  assert.match(text(ops, '#cfMsg'), /되돌릴 수 없습니다/);
  assert.equal(ops.window.document.activeElement.id, 'cfNo');            // 기본 초점은 취소 — 실수로 안 지워진다
  q(ops, '#cfNo').click();
  await pause();
  assert.equal((await call('GET', `/api/matches/${m1.id}`)).status, 200);
  q(ops, '#delMatch').click();
  await waitFor(() => !q(ops, '#confirmSheet').hidden, '확인 시트 다시');
  q(ops, '#cfYes').click();
  await waitFor(() => ops.window.location.hash === '#list', '삭제한 뒤 목록으로');
  assert.equal((await call('GET', `/api/matches/${m1.id}`)).status, 404);

  // 목록 카드에서도 바로 지운다 — 확인 시트를 거쳐야 지워진다
  const ops2 = open('#list', null, null, '라');
  await waitFor(() => q(ops2, `.m-mcard [data-mdel="${m2.id}"]`), '목록 삭제 버튼');
  q(ops2, `.m-mcard [data-mdel="${m2.id}"]`).click();
  await waitFor(() => !q(ops2, '#confirmSheet').hidden, '목록 확인 시트');
  assert.match(text(ops2, '#cfMsg'), /목록과 순위표에서 제외됩니다/);
  q(ops2, '#cfNo').click();
  await pause();
  assert.equal((await call('GET', `/api/matches/${m2.id}`)).status, 200);
  q(ops2, `.m-mcard [data-mdel="${m2.id}"]`).click();
  await waitFor(() => !q(ops2, '#confirmSheet').hidden, '목록 확인 시트 다시');
  q(ops2, '#cfYes').click();
  await waitFor(() => q(ops2, '.m-empty'), '목록 빈 화면');
  assert.equal((await call('GET', `/api/matches/${m2.id}`)).status, 404);

  // 회장(마)도 골이 있는 경기를 지운다
  const m3 = (await call('POST', '/api/matches?key=K', { date: '2026-12-06', label: 1 })).body.match;
  await call('POST', `/api/matches/${m3.id}/events?key=K`, { event: { team: 0, scorer: '나' } });
  const pre = open(`#m/${m3.id}`, null, null, '마');
  await waitFor(() => q(pre, '#delMatch'), '회장 삭제 버튼');
  q(pre, '#delMatch').click();
  await waitFor(() => !q(pre, '#confirmSheet').hidden, '회장 확인 시트');
  assert.match(text(pre, '#cfMsg'), /골 기록 1개/);
  q(pre, '#cfYes').click();
  await waitFor(() => pre.window.location.hash === '#list', '회장 삭제한 뒤 목록');
  assert.equal((await call('GET', `/api/matches/${m3.id}`)).status, 404);

  // 일반 기록원(보드 감독 '가'): 골이 있는 경기는 안내만, 빈 경기는 목록에서 지운다
  const m4 = (await call('POST', '/api/matches?key=K', { date: '2026-11-29', label: 1 })).body.match;
  const m5 = (await call('POST', '/api/matches?key=K', { date: '2026-11-22', label: 1 })).body.match;
  await call('POST', `/api/matches/${m5.id}/events?key=K`, { event: { team: 0, scorer: '나' } });
  const rec = open(`#m/${m5.id}`, null, null, '가');
  await waitFor(() => q(rec, '#editMeta'), '기록원 상세');
  assert.equal(q(rec, '#delMatch'), null);
  assert.match(text(rec, '.m-delnote'), /총무·회장·운영단만 삭제할 수 있습니다/);
  rec.window.location.hash = '#list';
  await waitFor(() => q(rec, '.m-mcard'), '기록원 목록');
  const dels = [...rec.window.document.querySelectorAll('.m-mcard [data-mdel]')].map(b => Number(b.dataset.mdel));
  assert.deepEqual(dels, [m4.id]);                                     // 빈 경기만 지우기 버튼
  q(rec, `.m-mcard [data-mdel="${m4.id}"]`).click();
  await waitFor(() => !q(rec, '#confirmSheet').hidden, '기록원 빈 경기 확인 시트');
  q(rec, '#cfYes').click();
  await waitFor(() => !q(rec, `.m-mcard [data-mdel="${m4.id}"]`), '빈 경기 지워짐');
  assert.equal((await call('GET', `/api/matches/${m4.id}`)).status, 404);
  assert.equal((await call('GET', `/api/matches/${m5.id}`)).status, 200);

  // 일반 회원(나)은 로그인만 해도 읽기 전용 — 지우기 버튼이 없다
  const member = open(`#m/${m5.id}`, null, null, '나');
  await waitFor(() => q(member, '.m-hero'), '회원 상세');
  assert.equal(q(member, '#delMatch'), null);
  assert.equal(q(member, '#editMeta'), null);
  member.window.location.hash = '#list';
  await waitFor(() => q(member, '.m-mcard'), '회원 목록');
  assert.equal(q(member, '[data-mdel]'), null);
});

test('상대팀 경기 날에는 「오늘 1경기 시작」이 상대팀 경기를 만든다', async t => {
  const { open, eventStore } = await boot(t), ER = require('../event-rules');
  await eventStore.create(ER.cleanEvent({ date: ER.todayKst(), kind: 'match', title: '가나FC' }));
  const dom = open('', { key: 'K', admin: true, label: '총무' });
  await waitFor(() => q(dom, '#goBtn'), '시작 버튼');
  assert.match(text(dom, '.m-start .m-help'), /가나FC 경기로 만듭니다\. 게시된 스타팅 라인업이 없어/);
  q(dom, '#goBtn').click();
  await waitFor(() => q(dom, '.m-hero .t'), '경기 화면');
  assert.match(text(dom, '.m-hero .t'), /1경기 · 상대팀 경기/);
});
