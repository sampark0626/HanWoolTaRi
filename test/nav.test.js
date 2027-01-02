// 하단 탭(여섯 칸) · 경기기록 연결 · 디자인 토큰 통일 · 이모지 정리
// 실행: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const F = require('../public/frames');

const PUB = path.join(__dirname, '..', 'public');
const read = f => fs.readFileSync(path.join(PUB, f), 'utf8');

test('하단 탭: 여섯 칸이고 경기기록은 다른 화면으로 가는 링크다', () => {
  const html = F.tabs('', new Set());
  assert.deepEqual([...html.matchAll(/<span>(.*?)<\/span>/g)].map(m => m[1]),
    ['메인', '내정보', '팀정보', '경기기록', '하이라이트', '이벤트']);
  assert.equal((html.match(/<svg viewBox="0 0 24 24"/g) || []).length, 6);      // 모든 탭에 같은 칸 선 아이콘
  assert.match(html, /<a href="\/matches\.html"><svg [^>]*>[\s\S]*?<\/svg><span>경기기록<\/span><\/a>/);
  assert.equal((html.match(/<button type="button" data-tab=/g) || []).length, 5);   // 메인의 다섯 갈래는 그대로 버튼
  // 활성 표시: 메인에서는 첫 버튼, 경기 기록 화면에서는 경기기록 링크 하나만
  assert.match(html, /<button type="button" data-tab="" class="on" aria-current="page">/);
  const page = F.pageTabs('matches');
  assert.equal((page.match(/class="on"/g) || []).length, 1);
  assert.match(page, /<a href="\/matches\.html" class="on" aria-current="page">/);
  for (const href of ['href="/"', 'href="/#me"', 'href="/#team"', 'href="/#video"', 'href="/#event"'])
    assert.ok(page.includes(href), href);
  assert.equal((page.match(/<span>/g) || []).length, 6);
});

test('하단 탭: 360px · 390px 에서 「하이라이트」(5글자)까지 칸 안에 들어간다', () => {
  const css = read('style.css');
  assert.match(css, /\.frtabs \{[^}]*grid-template-columns: repeat\(6, minmax\(0, 1fr\)\)/);
  assert.match(css, /\.frtabs span \{[^}]*font-size: clamp\(([\d.]+)px, ([\d.]+)vw, ([\d.]+)px\)[^}]*letter-spacing: -([\d.]+)em/);
  const m = css.match(/\.frtabs span \{[^}]*font-size: clamp\(([\d.]+)px, ([\d.]+)vw, ([\d.]+)px\)[^}]*letter-spacing: -([\d.]+)em/);
  const [minPx, vw, maxPx, lsEm] = m.slice(1).map(Number);
  const pad = Number((css.match(/\.frtabs \{[^}]*padding: \d+px ([\d.]+)px/) || [0, 4])[1]);
  const labels = F.TABS.map(t => t[1]);
  assert.equal(Math.max(...labels.map(s => [...s].length)), 5);              // 가장 긴 이름 = 하이라이트
  for (const w of [360, 390]) {
    const fsPx = Math.min(maxPx, Math.max(minPx, vw / 100 * w));
    const cell = (w - 2 * pad) / 6;
    const text = 5 * fsPx - 4 * fsPx * lsEm;                               // 5글자 + 글자 사이 4칸 자간
    assert.ok(text <= cell - 1, `${w}px: 글자 ${text.toFixed(1)}px > 칸 ${cell.toFixed(1)}px`);
    assert.ok(cell >= 44, `${w}px: 손가락으로 누를 칸 폭 ${cell.toFixed(1)}px`);
  }
  assert.ok(!/@media \(max-width: 340px\) \{[^}]*\.frtabs span/.test(css));   // 작은 화면 12px 덮어쓰기 없음 (360px에서 넘침)
  assert.match(css, /\.frtabs span \{[^}]*white-space: nowrap/);
});

test('이모지 정리: 글 제목의 장식 이모지는 제외하고 종류 배지에 선 아이콘을 단다', () => {
  const P = { kinds: { notice: '공지', event: '행사' }, canWrite: false, rules: { lines: ['회비'] },
    posts: [{ id: 1, kind: 'notice', title: '📣 한울타리 FC 송년회 안내', body: '12월 30일', author: '총무', at: '2026-12-25T02:00:00Z', mine: false },
      { id: 2, kind: 'event', title: '⚽ 1월 정기전', body: '', author: '총무', at: '2026-12-24T02:00:00Z', mine: false }] };
  assert.equal(F.plainTitle('📣 ⚽ 제목 ✨'), '제목');
  for (const html of [F.titles(P), F.posts(P, 1, false)]) {
    assert.ok(!/📣|⚽|✨/.test(html));
    assert.match(html, /한울타리 FC 송년회 안내/);
    assert.match(html, /<em class="k-notice"><svg viewBox="0 0 24 24" aria-hidden="true">/);
    assert.match(html, /<em class="k-event"><svg viewBox="0 0 24 24" aria-hidden="true">/);
  }
  const css = read('style.css');
  assert.ok(!css.includes('🔍'));                                            // 유니폼 확대 버튼의 돋보기 이모지 → 선 아이콘
  assert.match(css, /\.winner \.wmore::before \{[^}]*mask: url\("data:image\/svg\+xml/);
  assert.match(css, /\.frtitles em svg, \.frpmeta em svg \{/);
});

test('디자인 통일: 메인 · 경기 기록 · 계정 화면이 같은 토큰과 최신 캐시 버전을 쓴다', () => {
  const index = read('index.html'), matches = read('matches.html'), account = read('account.html');
  const style = read('style.css'), mcss = read('matches.css'), app = read('app.js'), mjs = read('matches.js');
  const v = f => (read(f).match(/style\.css\?v=(\d+)/) || [])[1];
  assert.ok(['index.html', 'matches.html', 'account.html'].every(f => v(f)));
  assert.equal(new Set(['index.html', 'matches.html', 'account.html'].map(v)).size, 1);   // style.css 버전 하나로
  assert.equal((matches.match(/matches\.css\?v=(\d+)/) || [])[1], (account.match(/matches\.css\?v=(\d+)/) || [])[1]);
  assert.match(index, /frames\.js\?v=23/); assert.match(index, /app\.js\?v=79/);
  assert.match(matches, /frames\.js\?v=23/); assert.match(matches, /matches\.js\?v=15/);
  // 머리 띠·본문 폭·카드 — 경기 기록도 메인의 검정 머리 띠와 560px · 20px 여백
  assert.match(mcss, /body\.matches \.b-bar \{ padding: calc\(26px \+ env\(safe-area-inset-top\)\) 20px 20px; background: var\(--hw-black\); \}/);
  assert.match(mcss, /body\.matches \.b-main \{ max-width: 560px; padding: 16px 20px calc\(96px \+ env\(safe-area-inset-bottom\)\); \}/);
  assert.match(mcss, /body\.matches \.b-tabs button\.on \{ color: var\(--hw-blue\); border-bottom-color: var\(--hw-blue\); \}/);
  assert.match(mcss, /\.m-card \{[^}]*border: 1px solid var\(--line\);\s*border-radius: 12px; box-shadow: var\(--shadow\)/);
  assert.match(mcss, /\.m-sort button\.on \{ background: var\(--hw-blue\); border-color: var\(--hw-blue\); color: #fff; \}/);
  assert.match(mcss, /\.m-seg button\.on \{ background: var\(--hw-blue\); color: #fff; \}/);
  assert.match(mcss, /\.qk-b\.plus \{ background: var\(--hw-blue\); border-color: var\(--hw-blue\); color: #fff; \}/);
  assert.match(mcss, /body\.matches \.m-sheet \{ z-index: 60; \}/);             // 하단 탭 위로 시트가 덮는다
  assert.match(mcss, /body\.matches \.m-toast \{ z-index: 70; \}/);
  assert.match(mcss, /\.m-toast \{[^}]*bottom: calc\(84px/);                    // 토스트가 하단 탭을 가리지 않게
  // 계정 화면 머리 띠 — 메인의 hero 처럼 아래 파란 줄을 뺀다
  assert.match(style, /\.ahero \{[^}]*border-bottom: 0;/);
  // 경기 기록 머리에는 전에 있던 「⌂ 마이페이지」 알약이 없다 (하단 탭이 대신한다)
  assert.ok(!matches.includes('b-my')); assert.ok(!matches.includes('⌂'));
  assert.match(matches, /<div class="b-title"><b>경기 기록<\/b><small>한울타리 FC<\/small><\/div>/);
});

test('화면 연결: 경기 기록 하단 탭은 메인의 갈래(#me …)를 열고, 메인은 hash 로 그 갈래를 연다', () => {
  const app = read('app.js'), mjs = read('matches.js'), mhtml = read('matches.html');
  // 메인의 하단 탭을 누르면 경기기록 링크(<a>)는 브라우저가 옮겨 간다 — 버튼만 openSec
  assert.match(app, /\$\('frTabs'\)\.addEventListener\('click', e => \{ const b = e\.target\.closest\('button\[data-tab\]'\); if \(b\) openSec\(b\.dataset\.tab\); \}\);/);
  // /#video · /#me 로 들어오면 (입장한 뒤) 그 갈래를 바로 연다
  assert.match(app, /const h = decodeURIComponent\(location\.hash\.replace\(\/\^#\/, ''\)\);\s*if \(SECS\[h\]\) hubSec = h;/);
  assert.match(mjs, /if \(window\.Frames && \$\('frTabs'\)\) \$\('frTabs'\)\.innerHTML = window\.Frames\.pageTabs\('matches'\);/);
  assert.match(mhtml, /<script src="\/frames\.js\?v=23"><\/script>\s*<script src="\/matches\.js\?v=15"><\/script>/);
});
