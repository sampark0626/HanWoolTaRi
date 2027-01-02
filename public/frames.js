// 여섯 화면(메인 · 내정보 · 팀정보 · 경기기록 · 하이라이트 · 이벤트)의 조각. HTML 문자열만 만든다.
// 서버에 보내고 다시 그리는 일은 app.js 가 한다. 클래스는 전부 fr 로 시작한다.
(() => {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const won = n => Number(n).toLocaleString('ko-KR') + '원';
  const pad = n => String(n).padStart(2, '0');
  const md = d => { const [, m, day] = d.split('-').map(Number); return `${m}월 ${day}일`; };
  // 글 올린 시각(ISO)은 한국 날짜로 보여준다
  const day = iso => md(new Date(Date.parse(iso) + 9 * 3600000).toISOString().slice(0, 10));
  const card = (title, body, side = '') =>
    `<section class="frcard"><header><h3>${title}</h3>${side}</header>${body}</section>`;
  // 접어 두는 상자. 제목 옆에 요점(side)만 보이고 누르면 펼쳐진다. 펼친 것은 app.js 가 id 로 기억한다 (단장 요청 2026-12-30)
  const fold = (id, title, side, body, open = false, cls = 'frcard') =>
    `<details class="${cls} frfold" data-fold="${id}"${open ? ' open' : ''}><summary><h3>${title}</h3><span>${side}</span></summary>${body}</details>`;

  // 아이콘은 모두 24 칸 선 아이콘 — 굵기·모양은 style.css 의 .frtabs svg 가 정한다.
  const TABS = [
    ['', '메인', '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v10h13V10"/>'],
    ['me', '내정보', '<path d="m8 3-5 3 2 5 2-1v11h10V10l2 1 2-5-5-3c-.6 1.6-2 2.5-4 2.5S8.6 4.6 8 3Z"/>'],
    ['team', '팀정보', '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 12h16"/><circle cx="12" cy="12" r="2.6"/>'],
    ['matches', '경기기록', '<rect x="8" y="2.5" width="8" height="3.5" rx="1.2"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M8.5 11.5h7M8.5 16h4.5"/>'],
    ['video', '하이라이트', '<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/>'],
    ['event', '이벤트', '<path d="M4 10v4h3l8 4V6l-8 4H4Z"/><path d="M18.5 9.5a4 4 0 0 1 0 5"/>'],
  ];
  // 다른 화면으로 건너갈 때의 주소. 메인의 갈래는 /#갈래 로 연다.
  const HREF = { '': '/', me: '/#me', team: '/#team', matches: '/matches.html', video: '/#video', event: '/#event' };
  const tabInner = (t, p, dot) =>
    `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg><span>${t}</span>${dot ? '<i aria-label="할 일 있음"></i>' : ''}`;
  // 메인 화면의 하단 탭 — 같은 화면의 갈래는 버튼(data-tab), 경기 기록은 다른 화면이라 링크다.
  const tabs = (on, dots) => TABS.map(([k, t, p]) => {
    const cur = k === on ? ' class="on" aria-current="page"' : '';
    return k === 'matches'
      ? `<a href="${HREF[k]}"${cur}>${tabInner(t, p, false)}</a>`
      : `<button type="button" data-tab="${k}"${cur}>${tabInner(t, p, dots.has(k))}</button>`;
  }).join('');
  // 경기 기록 화면의 하단 탭 — 메인의 갈래로 돌아가는 링크이고, 지금 있는 경기 기록만 활성이다.
  const pageTabs = on => TABS.map(([k, t, p]) =>
    `<a href="${HREF[k]}"${k === on ? ' class="on" aria-current="page"' : ''}>${tabInner(t, p, false)}</a>`).join('');

  // 글 제목에 섞인 장식 이모지(📣 등)는 화면에 내보내지 않는다. 종류 배지(공지·행사)가 같은 역할을 한다.
  const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{20E3}\u{200D}]/gu;
  const plainTitle = s => String(s == null ? '' : s).replace(EMOJI, ' ').replace(/\s+/g, ' ').trim();
  // 공지·행사 배지의 선 아이콘 — 하단 탭 아이콘과 같은 굵기
  const KIND_ICON = {
    notice: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4h3l8 4V6l-8 4H4Z"/><path d="M18.5 9.5a4 4 0 0 1 0 5"/></svg>',
    event: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="16" rx="2.5"/><path d="M3.5 10h17M8 3.5v3M16 3.5v3"/></svg>',
  };
  const kindBadge = (kind, label) => `<em class="k-${esc(kind)}">${KIND_ICON[kind] || ''}${esc(label)}</em>`;

  // ---------- 달력 ----------
  // j: /api/events 응답, st: { ym:'2026-12', sel:'2026-12-27'|'' }
  const addMonth = (ym, d) => { const [y, m] = ym.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1 + d, 1)); return t.toISOString().slice(0, 7); };
  function calendar(j, st) {
    if (!j) return '';
    const [y, m] = st.ym.split('-').map(Number);
    const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(), last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const by = {};
    for (const e of [...j.upcoming, ...j.past]) (by[e.date] = by[e.date] || []).push(e);
    const plan = Object.fromEntries((j.plan || []).map(e => [e.date, e]));
    let cells = '<i></i>'.repeat(first);
    for (let d = 1; d <= last; d++) {
      const date = `${st.ym}-${pad(d)}`, es = by[date] || [];
      const cls = [(first + d - 1) % 7 === 0 ? 'sun' : '', date === j.today ? 'today' : '', date === st.sel ? 'sel' : ''];
      if (!es.length && plan[date]) {
        cells += `<button type="button" class="${cls.join(' ')} has s-plan" data-date="${date}" aria-label="${m}월 ${d}일 ${esc(plan[date].title)} 예정"><b>${d}</b><small>예정</small></button>`;
        continue;
      }
      if (!es.length) { cells += `<span class="${cls.join(' ')}"><b>${d}</b></span>`; continue; }
      const e = es.find(x => x.status !== 'cancelled') || es[0];
      const s = e.status === 'cancelled' ? 'off' : e.mine || (e.date < j.today ? 'past' : 'ask');
      const say = { off: '취소', yes: '참석', no: '불참', past: '지남', ask: '투표' }[s];
      cells += `<button type="button" class="${cls.join(' ')} has s-${s}" data-date="${date}" aria-label="${m}월 ${d}일 ${esc(e.title)} ${say}"><b>${d}</b><small>${say}</small></button>`;
    }
    return `<div class="frcalhead"><button type="button" data-ym="${addMonth(st.ym, -1)}" aria-label="지난달">‹</button>
        <h3>${y}년 ${m}월</h3><button type="button" data-ym="${addMonth(st.ym, 1)}" aria-label="다음 달">›</button></div>
      <div class="frcal"><em class="sun">일</em>${'월화수목금토'.split('').map(w => `<em>${w}</em>`).join('')}${cells}</div>${monthList(j, st.ym)}`;
  }
  // 이 달 일요일마다 무엇을 하는지 한눈에. 지난 일정은 달력에서 날짜를 눌러 본다.
  function monthList(j, ym) {
    const l = [...j.upcoming, ...(j.plan || [])].filter(e => e.date.startsWith(ym)).sort((a, b) => a.date.localeCompare(b.date));
    return l.length ? `<ul class="frmonth">${l.map(e => `<li${e.status === 'cancelled' ? ' class="off"' : ''}><b>${+e.date.slice(8)}일</b><span>${esc(e.title)}${e.status === 'cancelled' ? ' · 취소' : ''}</span></li>`).join('')}</ul>` : '';
  }
  const onDate = (j, d) => {
    if (!j || !d) return [];
    const l = [...j.upcoming, ...j.past].filter(e => e.date === d);
    return l.length ? l : (j.plan || []).filter(e => e.date === d).map(e => ({ ...e, planned: true }));
  };

  // ---------- 출석 ----------
  function attendance(j) {
    const s = j && j.stat;
    if (!s) return '';
    return card('출석', `<p class="frhelp">${s.month.held ? `이번 달 ${s.month.held}번 중 ${s.month.yes}번 참석했습니다.` : '이번 달은 아직 경기 전입니다.'}</p>`,
      `<b class="frside">올해 ${s.year.yes}번</b>`);
  }

  // ---------- 내 회비 ----------
  // ---------- 연도 (단장 요청 2026-12-31) ----------
  // 회비·기록·하이라이트를 해마다 나눠 보여준다. 고를 해가 하나뿐이면 버튼은 나오지 않는다.
  const thisYear = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 4);
  const seasonTabs = (kind, years, cur) => (years.length < 2 ? '' : `<div class="frseason" role="group" aria-label="연도 선택">${years.map(y =>
    `<button type="button" data-season="${kind}" data-y="${y}" class="${y === cur ? 'on' : ''}" aria-pressed="${y === cur}">${y}년</button>`).join('')}</div>`);

  // 연중 미납은 정상이다(회비는 연말까지 받는다). 재촉하는 말을 쓰지 않는다.
  const NOTDUE = { 면제: '회비 면제입니다', 휴면: '회비 대상이 아닙니다', 객원: '객원회원은 회비가 없습니다', 가족: '회비 대상이 아닙니다' };
  const left = m => (NOTDUE[m.state] && !m.target ? NOTDUE[m.state] : m.unpaid ? `${won(m.unpaid)} 남았습니다` : '납부 완료');
  function dues(d) {
    if (d === undefined) return card('내 회비', '<p class="frhelp">불러오는 중…</p>');
    const say = !d ? '회비를 불러오지 못했습니다. 잠시 후 다시 열어 주세요.'
      : { 'phone-wait': '본인 확인이 끝나면 회비가 보입니다.',
        'login-off': '구글 로그인이 열리면 본인 회비를 여기서 볼 수 있습니다.', empty: '아직 회비 내역이 등록되지 않았습니다.',
        none: '장부에서 회원님을 찾지 못했습니다. 총무에게 문의해 주세요.' }[d.state];
    const past = ((d && d.past) || []).map(x => duesCard({ ...x, pay: d.pay })).join('');
    if (say) return card('내 회비', `<p class="frhelp">${say}</p>`) + past;
    return duesCard(d) + past;
  }
  // 한 해가 한 상자다
  function duesCard(d) {
    const t = left(d.me), side = !!d.me.target;
    return side ? fold('dues' + d.year, `${d.year}년 회비`, `<b class="frside">${t}</b>`, duesBody(d)) : card(`${d.year}년 회비`, `<p class="frhelp">${t}</p>` + duesBody(d));
  }
  // 얼마 중 얼마를, 언제 냈는지
  function duesBody(d) {
    const m = d.me, pct = m.target ? Math.min(100, Math.round(m.paid / m.target * 100)) : 0;
    return `${m.target ? `<div class="frbar" role="img" aria-label="${pct}퍼센트 납부"><i style="width:${pct}%"></i></div>
        <p class="frsum"><span>납부액 <b>${won(m.paid)}</b></span><span>${m.state === '직책' ? '상조비' : '회비'} <b>${won(m.target)}</b></span></p>` : ''}
      ${m.rows.length || m.target ? `<h4 class="frsub">납부 내역<span>${md(d.asOf)} 기준</span></h4>` : ''}
      ${m.rows.length ? `<ul class="frrows">${m.rows.map(r => `<li><span>${r.date ? (r.date.slice(0, 4) === d.year ? '' : r.date.slice(0, 4) + '년 ') + md(r.date) : '전년도 선납'}</span><b>${won(r.amount)}</b></li>`).join('')}</ul>`
        : m.target ? '<p class="frhelp">납부 내역이 없습니다.</p>' : ''}
      ${d.pay && m.unpaid ? `<button type="button" class="primary" data-pay="${d.year}">이체하기</button>` : ''}
      ${m.unpaid && d.year === thisYear() ? '<p class="frhelp">납부 기한은 연말까지입니다</p>' : ''}`;
  }
  // 송금 앱을 받는 계좌와 금액이 채워진 채로 연다. 보내는 것은 회원이 앱에서 한다.
  //   카카오페이: 공식 「계좌송금 앱링크 가이드」의 money/to/bank 를 카카오톡 안에서 연다
  //   토스: 공식 문서는 없고, 토스의 「계좌로 받기」 QR에 들어 있는 형식
  const payLinks = (p, amount) => ({
    kakao: `kakaotalk://kakaopay/money/to/bank?bank_code=${p.code}&bank_account_number=${p.account}&amount=${amount}`,
    toss: `supertoss://send?amount=${amount}&bank=${encodeURIComponent(p.bank)}&accountNo=${p.account}`,
  });
  const payAmount = (s, max) => { const n = Number(String(s).replace(/[^\d]/g, '')); return Number.isInteger(n) && n >= 1000 && n <= max ? n : 0; };
  // 메인에는 한 줄로 두고, 누르면 그 자리에서 내역이 펼쳐진다. 볼 수 있을 때만 나온다.
  // 지난해 것은 남은 금액이 있을 때만 메인에 보인다.
  const duesLine = d => (d ? [...(d.state === 'ok' ? [d] : []), ...(d.past || []).filter(x => x.me.unpaid)] : []).map(x =>
    `<details class="frline"><summary><span>${x.year}년 회비</span><b>${left(x.me)}</b><i>›</i></summary>${duesBody({ ...x, pay: d.pay })}</details>`).join('');

  // ---------- 게시판 ----------
  const titles = (P, n = 3) => {
    if (P === undefined) return '';
    const list = P ? P.posts.slice(0, n) : [];
    return card('새 소식', !P ? '<p class="frhelp">소식을 불러오지 못했습니다.</p>'
      : list.length ? `<ul class="frtitles">${list.map(p => `<li><button type="button" data-post="${p.id}">
          ${kindBadge(p.kind, P.kinds[p.kind])}<span>${esc(plainTitle(p.title))}</span><time>${day(p.at)}</time></button></li>`).join('')}</ul>`
        : '<p class="frhelp">등록된 소식이 없습니다.</p>',
    P && P.posts.length > n ? '<button type="button" class="frmore" data-tab="event">전체 보기</button>' : '');
  };
  const rules = P => (P ? fold('rules', '회비 안내', '', `<ul class="frrules">${P.rules.lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>`) : '');

  // admin: 총무 열쇠로 보는 중 — 모든 글을 고칠 수 있다
  function posts(P, open, admin) {
    if (P === undefined) return '<p class="frhelp">불러오는 중…</p>';
    if (!P) return '<p class="frhelp">게시판을 불러오지 못했습니다. 잠시 후 다시 열어 주세요.</p>';
    const btn = '<button type="button" class="primary" data-pact="new">글쓰기</button>';
    const write = admin ? `<header class="adtop"><h3 class="sub">소식</h3>${btn}</header>` : P.canWrite ? btn : '';
    if (!P.posts.length) return write + '<p class="frhelp frempty">아직 등록된 글이 없습니다.</p>';
    return write + `<div class="frposts">${P.posts.map(p => {
      const on = p.id === open;
      return `<article class="frpost${on ? ' on' : ''}" id="post${p.id}">
        <button type="button" class="frphead" data-post="${p.id}" aria-expanded="${on}">
          <span class="frpmeta">${kindBadge(p.kind, P.kinds[p.kind])}${p.pin ? '<em class="k-pin">고정</em>' : ''}<time>${esc(p.author)} · ${day(p.at)}${p.edited ? ' · 수정됨' : ''}</time></span>
          <b>${esc(plainTitle(p.title))}</b></button>
        ${on && p.img ? `<a class="frpimg" href="/api/posts/${p.id}/image?v=${p.img}" target="_blank" rel="noopener"><img src="/api/posts/${p.id}/image?v=${p.img}" alt="${esc(p.title)} 사진. 누르면 크게 봅니다"></a>` : ''}
        ${on && (p.files || []).length ? `<ul class="frfiles">${p.files.map(f => `<li><a href="/api/posts/${p.id}/file/${f.id}" download="${esc(f.name)}"><b>${esc(f.name)}</b><span>${size(f.size)} · 내려받기</span></a></li>`).join('')}</ul>` : ''}
        ${on ? `<div class="frbody">${p.body ? link(esc(p.body)) : p.img || (p.files || []).length ? '' : '<span class="frhelp">본문이 없는 글입니다.</span>'}</div>
          ${admin || (p.mine && P.canWrite) ? `<div class="evacts"><button type="button" data-pact="edit" data-id="${p.id}">수정</button><button type="button" data-pact="del" data-id="${p.id}">삭제</button></div>` : ''}` : ''}
      </article>`;
    }).join('')}</div>`;
  }
  const size = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(n / 1024)) + 'KB');
  // 이스케이프한 글에서 http 주소만 눌리게 한다
  const link = s => s.replace(/https?:\/\/[^\s<]+/g, u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
  function postForm(P, p) {
    const v = p || { kind: 'notice', title: '', body: '', pin: false };
    return `<form class="evform" id="postForm" data-id="${p ? p.id : ''}"><h3 class="sub">${p ? '글 수정' : '새 글'}</h3>
      <label>종류<select name="kind">${Object.entries(P.kinds).map(([k, t]) => `<option value="${k}"${k === v.kind ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
      <label>제목 <small>메인 화면에 보입니다</small><input name="title" maxlength="60" required autocomplete="off" value="${esc(v.title)}"></label>
      <label>내용<textarea name="body" rows="8" maxlength="3000">${esc(v.body)}</textarea></label>
      <label>사진 <small>${v.img ? '새로 선택하면 현재 사진이 바뀝니다' : '한 장까지 첨부할 수 있습니다'}</small><input type="file" name="photo" accept="image/*"></label>
      ${v.img ? '<label class="frcheck"><input type="checkbox" name="noimg"> 현재 사진 삭제</label>' : ''}
      <label>첨부 파일 <small>PDF·워드·엑셀·한글 등 3개까지, 하나에 3MB까지</small><input type="file" name="files" multiple accept=".pdf,.docx,.xlsx,.pptx,.hwp,.hwpx,.jpg,.jpeg,.png"></label>
      ${(v.files || []).map(f => `<label class="frcheck"><input type="checkbox" name="delfile" value="${f.id}"> 「${esc(f.name)}」 삭제</label>`).join('')}
      <label class="frcheck"><input type="checkbox" name="pin"${v.pin ? ' checked' : ''}> 상단 고정</label>
      <p class="err" role="alert" hidden></p>
      <button class="primary" type="submit">${p ? '수정한 내용 저장' : '등록'}</button>
      <button class="plainlink" type="button" data-pact="close">닫기</button></form>`;
  }

  // ---------- 하이라이트 ----------
  const ytId = u => { const m = String(u || '').match(/(?:youtu\.be\/|v=|shorts\/|embed\/|live\/)([\w-]{11})/); return m ? m[1] : null; };
  // 그 주의 일요일. 토요일에 올린 것도 이튿날 경기와 한 묶음이 된다.
  const sunday = d => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + (7 - t.getUTCDay()) % 7); return t.toISOString().slice(0, 10); };
  // ms: 경기 기록에 붙은 영상, clips: 그 전에 만든 영상(highlights.json). 같은 영상·같은 경기는 경기 기록 쪽만 남긴다.
  // 새 주가 먼저, 한 주 안에서는 1경기부터.
  function weeks(ms, clips) {
    const list = ms.filter(x => x.video && x.date).map(x => ({
      date: x.date, part: x.label + '경기', yt: ytId(x.video), url: x.video, drives: x.drives || (x.drive ? [x.drive] : []),
      id: x.id, m: x, vs: x.kind === 'opponent' ? (x.teams || [])[1] || '' : '', score: x.goals || x.manualScore ? x.score.join(' : ') : '' }));
    const ids = new Set(list.map(x => x.yt)), games = new Set(list.map(x => x.date + x.part));
    for (const c of clips || []) if (!ids.has(c.yt) && !games.has(c.date + c.part)) list.push({ ...c, url: 'https://youtu.be/' + c.yt });
    list.sort((p, q) => p.date.localeCompare(q.date) || p.part.localeCompare(q.part, 'ko', { numeric: true }));
    const by = new Map();
    for (const x of list) { const k = sunday(x.date); if (!by.has(k)) by.set(k, []); by.get(k).push(x); }
    return [...by].sort((p, q) => q[0].localeCompare(p[0])).map(([key, items]) => ({ key, items }));
  }
  // 한 주의 제목. 상대가 하나면 같이 적는다.
  const weekName = w => {
    const ds = [...new Set(w.items.map(x => x.date))], vs = [...new Set(w.items.map(x => x.vs || ''))];
    return `${ds.map(md).join(' · ')}${vs.length === 1 && vs[0] ? ' ' + esc(vs[0]) + '전' : ''}`;
  };
  // ---------- 팀정보 ----------
  // 팀 구성을 시작하기 전에는 서버의 teams 가 비어 있다. 정해진 감독과 고정 선수를 그 자리에 넣어 바로 보이게 한다 (단장 요청 2026-12-30)
  function withFixed(b) {
    if (!b || b.phase !== 'setup') return b;
    const teams = [0, 1].map(t => {
      const c = (b.coaches || [])[t], list = ((b.fixed || [])[t]) || [];
      return [...new Set([...(c ? [c.v || c] : []), ...list])];
    });
    return { ...b, teams };
  }
  // 명단 위의 진행 상황 한 줄. 정해진 선수가 없으면 빈 글
  function teamStatus(b) {
    const n = (b.pool || []).length, name = t => esc((b.names || [])[t] || `${t ? 'B' : 'A'}팀`);
    if (b.phase === 'setup') return (b.fixed || []).some(l => l.length) ? `고정 선수 명단입니다.${n ? ` 나머지 ${n}명은 감독이 선발합니다.` : ''}` : '';
    if (b.phase === 'review') return '선수 선발을 마쳤습니다. 두 감독의 최종 확정을 기다리고 있습니다.';
    if (b.phase !== 'draft') return '';
    const last = (b.log || [])[0];
    return `선수를 선발하고 있습니다. 현재 <b>${name(b.turn)}</b> 차례이며 ${n}명이 남았습니다.${last && last.kind === 'pick' ? `<br>최근 선발: ${esc(last.text)}` : ''}`;
  }
  // ---------- 골 장면 채우기 ----------
  // 처리기가 골로 본 장면을 먼저 보여주고, 회원들이 득점자와 도움을 함께 채운다. 나머지 슈팅 장면은 접어 둔다(놓친 골 찾기).
  const mmss = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const goalish = s => s.ai === 'goal' || s.state === 'goal';
  const sceneLeft = m => (m.scenes || []).filter(s => goalish(s) && !s.done).length;
  // 메인 「할 일」에 띄울 판독 요청. 최근 4주 경기만 본다. id = 아직 남은 가장 최근 경기
  //   skip(m, s) = 내가 이미 모르겠다고 한 장면. 나에게는 다시 부탁하지 않는다
  //   until = 골인지 아닌지 정하는 마감. 아직 안 정한 장면이 있을 때만
  function sceneAsk(ms, today, skip = () => false, now = Date.now()) {
    const mine = m => (m.scenes || []).filter(s => goalish(s) && !s.done && !skip(m, s));
    const from = new Date(Date.parse(today) - 28 * 86400000).toISOString().slice(0, 10);
    const list = (ms || []).filter(m => m.video && m.date >= from && mine(m).length).sort((a, b) => b.date.localeCompare(a.date) || a.label - b.label);
    const ends = list.filter(m => m.judgeUntil > now && mine(m).some(s => s.state === 'open')).map(m => m.judgeUntil);
    return list.length ? { n: list.reduce((s, m) => s + mine(m).length, 0), id: list[0].id, ...(ends.length ? { until: Math.min(...ends) } : {}) } : null;
  }
  // ui: 지금 적고 있는 장면 { sid, step:'pick'|'scorer'|'assist', team, og, scorer, err, busy }
  function sceneRow(m, s, ui, roster) {
    const on = ui && ui.sid === s.id, b = (act, text, x = '') => `<button type="button" data-sc="${act}" data-sid="${s.id}"${on && ui.busy ? ' disabled' : ''}${x}>${text}</button>`;
    const has = t => t === 0 || m.kind === 'scrimmage', lab = n => esc((roster.find(r => r.v === n) || { label: n }).label);
    const names = (side, skip) => {
      const mine = m.squad[side].filter(n => n !== skip), rest = roster.map(r => r.v).filter(n => n !== skip && !mine.includes(n) && !m.squad[1 - side].includes(n));
      const grid = l => `<div class="frnames">${l.map(n => b('name', lab(n), ` data-n="${esc(n)}"`)).join('')}</div>`;
      return mine.length ? grid(mine) + `<details><summary>명단에 없는 회원</summary>${grid(rest)}</details>` : grid(rest);
    };
    let body;
    if (on && ui.step === 'scorer') {
      const side = ui.og ? 1 - ui.team : ui.team;
      body = `<p>${esc(m.teams[ui.team])} 골입니다. ${ui.og ? '자책골을 기록한' : '득점한'} 선수를 눌러 주세요.</p>
        <div class="fracts">${b('unknown', has(side) ? '득점자 확인 불가' : '이대로 저장')}${b('og', ui.og ? '자책골 아님' : '자책골')}${b('back', '뒤로')}</div>${has(side) ? names(side) : ''}`;
    } else if (on && ui.step === 'assist') {
      body = `<p>${lab(ui.scorer)} 골입니다. 도움을 기록한 선수를 눌러 주세요.</p>
        <div class="fracts">${b('noassist', '도움 없음')}${b('noidea', '도움 확인 불가')}${b('back', '뒤로')}</div>${names(ui.team, ui.scorer)}`;
    } else if (s.state === 'open' || (on && ui.step === 'pick')) {
      body = `<div class="fracts">${b('team', esc(m.teams[0]) + ' 골', ' data-t="0"')}${b('team', esc(m.teams[1]) + ' 골', ' data-t="1"')}${b('no', '골 아님')}${s.state === 'open' ? '' : b('undo', '기록 삭제') + b('back', '닫기')}</div>`;
    } else {
      const who = s.state === 'no' ? '골 아님' : !has(s.og ? 1 - s.team : s.team) ? `${esc(m.teams[s.team])} 골${s.og ? ' (상대 자책골)' : ''}`
        : s.scorer ? `${esc(s.scorerLabel)} ${s.og ? '자책골' : '골'}${s.assist ? ` · 도움 ${esc(s.assistLabel)}` : s.noAssist || s.og ? '' : ' · 도움 입력 필요'}` : `${esc(m.teams[s.team])} ${s.og ? '상대 자책골' : '골'} · 득점자 입력 필요`;
      body = `<p class="frgoal"><b>${who}</b>${s.byLabel ? `<small>${esc(s.byLabel)} 님 입력</small>` : ''}${b('edit', s.done ? '수정' : '입력')}</p>`;
    }
    if (s.dunno && !(on && ui.step)) body += `<p class="frdunno">${s.dunno}명이 확인 불가로 답했습니다. 알고 계시면 입력해 주세요.</p>`;
    return `<li class="${s.done ? 'done' : ''}${on && /scorer|assist/.test(ui.step) ? ' on' : ''}"><button type="button" class="frplay" data-sc="play" data-sid="${s.id}" aria-label="${mmss(s.t)} 장면 보기">▶ ${mmss(s.t)}</button>
      <div>${body}${on && ui.err ? `<p class="err" role="alert">${esc(ui.err)}</p>` : ''}</div></li>`;
  }
  function scenes(m, ui, roster = []) {
    const main = m.scenes.filter(goalish), rest = m.scenes.filter(s => !goalish(s)), left = sceneLeft(m), row = s => sceneRow(m, s, ui, roster);
    return `<p class="frhelp">${main.length ? `골로 보이는 장면 ${main.length}개${left ? `${left < main.length ? ` 중 ${left}개` : ''}를 판독해 주세요.` : '의 판독을 모두 마쳤습니다. 감사합니다.'}` : '자동으로 찾은 골 장면이 없습니다. 아래 슈팅 장면을 확인해 주세요.'} 시각을 누르면 해당 장면이 재생됩니다. 모든 회원이 입력하고 수정할 수 있습니다.</p>
      ${main.length ? `<ol>${main.map(row).join('')}</ol>` : ''}
      ${rest.length ? `<details${!main.length || (ui && (ui.more || rest.some(s => s.id === ui.sid))) ? ' open' : ''} data-more><summary>누락된 골 확인 · 다른 슈팅 장면 ${rest.length}개</summary><ol>${rest.map(row).join('')}</ol></details>` : ''}`;
  }
  const sceneBtn = m => { const n = sceneLeft(m); return m.scenes.some(goalish) ? (n ? `골 판독하기 <b>${n}</b>` : '골 판독 보기') : '골 장면 찾기'; };
  // sel: 고른 연도. 비어 있으면 영상이 있는 가장 최근 해
  function videos(ms, clips, show = 6, sel = '', now = thisYear()) {
    if (!ms) return '<p class="frhelp">불러오는 중…</p>';
    const has = [...new Set([...ms.filter(m => m.video && m.date), ...(clips || [])].map(x => x.date.slice(0, 4)))].sort().reverse();
    const year = sel || has[0] || now, of = l => (l || []).filter(x => (x.date || '').slice(0, 4) === year);
    const tabs = seasonTabs('video', [...new Set([now, ...has])].sort().reverse(), year), ws = weeks(of(ms), of(clips));
    if (!ws.length && has.length) return `${tabs}<p class="frhelp frempty">${year}년에 등록된 하이라이트가 없습니다.</p>`;
    if (!ws.length) return '<p class="frhelp frempty">아직 등록된 하이라이트가 없습니다.</p>';
    // 가장 최근 주만 펼쳐 둔다
    return tabs + ws.slice(0, show).map((w, i) => fold('w' + w.key, weekName(w), `${w.items.length}편`, `
      <div class="frvids">${w.items.map(x => `<article class="frvid"><button type="button" class="frthumb" ${x.yt ? `data-yt="${x.yt}"` : ''} aria-label="${esc(md(x.date) + ' ' + x.part)} 재생">
          ${x.yt ? `<img src="https://i.ytimg.com/vi/${x.yt}/mqdefault.jpg" width="320" height="180" alt="" loading="lazy">` : ''}<i></i></button>
        <h4>${esc(x.part)}${x.score ? ` <span>${esc(x.score)}</span>` : ''}</h4>
        <p class="frvlinks"><a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">유튜브에서 보기</a>${
          (x.drives || []).map((u, i, all) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">원본 영상${all.length > 1 ? ' ' + (i + 1) : ''} (구글 드라이브)</a>`).join('')}</p>${x.m && (x.m.scenes || []).length ? `<button type="button" class="frfill" data-fill="${x.id}">${sceneBtn(x.m)}</button><div class="frscenes" hidden></div>` : ''}</article>`).join('')}</div>`, i === 0, 'frweek')).join('')
      + (ws.length > show ? `<button type="button" class="ghost" data-weeks="${show + 6}">지난 영상 더 보기</button>` : '');
  }
  // 내 기록의 골·도움 장면. 누르면 하이라이트를 그 장면부터 재생한다 (단장 요청 2027-01-02)
  function plays(list, year, now = thisYear()) {
    const l = (list || []).map(p => ({ ...p, yt: ytId(p.url) })).filter(p => p.yt);
    if (!l.length) return !year || year === now ? '<p class="frhelp">골 판독에서 골이나 도움이 확인되면 이곳에서 영상을 볼 수 있습니다.</p>' : '';
    const row = p => { const goal = p.what === 'goal', name = goal ? '골' : '도움', mate = p.mate ? (goal ? `도움 ${esc(p.mate)}` : `${esc(p.mate)} 골`) : '';
      return `<li class="frvid"><div><b>${name}</b>${mate ? ` <span>${mate}</span>` : ''}<small>${esc(p.title)}</small></div><button type="button" class="frthumb" data-yt="${p.yt}" data-t="${p.t}" aria-label="${esc(p.title)} ${name} 장면 재생"><img src="https://i.ytimg.com/vi/${p.yt}/mqdefault.jpg" width="320" height="180" alt="" loading="lazy"><i></i></button></li>`; };
    const SHOW = 5, ul = x => `<ul class="frplays">${x.map(row).join('')}</ul>`;
    return ul(l.slice(0, SHOW)) + (l.length > SHOW ? `<details class="frplaymore"><summary>장면 ${l.length - SHOW}개 더 보기</summary>${ul(l.slice(SHOW))}</details>` : '');
  }
  // ---------- 하이라이트 처리 상태 (단장 본인만) ----------
  const hm = iso => new Date(Date.parse(iso) + 9 * 3600000).toISOString().slice(11, 16);
  const when = iso => `${day(iso)} ${hm(iso)}`;
  function flow(f, now = Date.now()) {
    if (f === undefined) return '';
    const box = (side, body, open, cls = '') => fold('flow', '처리 상태', side, '<p class="frhelp">본인만 볼 수 있습니다.</p>' + body, open, `frcard frflow${cls}`);
    if (!f) return box('확인 불가', '<p class="frhelp">처리 상태를 불러오지 못했습니다.</p><button type="button" class="ghost" data-flow="reload">다시 불러오기</button>');
    const s = f.state, n = s ? s.videos : 0, vids = n ? `영상 ${n}개` : '영상';
    const say = !s ? ['아직 받은 소식이 없습니다', '다음 확인 때부터 보입니다.'] : {
      idle: ['처리할 영상이 없습니다', '00_upload에 영상을 업로드하면 여기에 표시됩니다.'],
      upload: [`${vids} 업로드됨`, s.startAt ? (Date.parse(s.startAt) > now ? `새 영상이 더 없으면 ${hm(s.startAt)} 이후에 자동으로 시작합니다.` : '곧 자동으로 시작합니다.') : '01_inbox로 옮기면 시작합니다.'],
      queued: [`${vids} 시작 대기 중`, '곧 하이라이트 제작을 시작합니다.'],
      working: ['하이라이트 제작 중', '완료되면 알림을 보내 드립니다. 화면을 닫아도 계속됩니다.'],
      error: ['처리가 중단되었습니다', '다시 시도하는 중일 수 있습니다. 한 시간 이상 지속되면 Kaggle의 실행 기록을 확인해 주세요.'],
    }[s.stage];
    // 한 시간마다 소식이 온다. 두 시간 이상 없으면 위의 단계를 믿을 수 없다
    const stale = s && now - Date.parse(s.at) > 2 * 3600000;
    const notes = f.notes && f.notes.items.length ? `<h4>확인할 일 <small>${when(f.notes.at)}</small></h4><ul class="frnotes">${f.notes.items.map(x => `<li>${esc(x.replace(/^※\s*/, ''))}</li>`).join('')}</ul>` : '';
    const post = f.post ? `<h4>밴드 게시용 글 <small>${esc(md(f.post.date))} ${f.post.count}경기</small></h4>${f.post.left ? `<p class="frhelp">판독할 골 장면이 ${f.post.left}개 남았습니다. 골 여부를 모두 선택하거나 게시 3일이 지나면 점수와 득점자가 글에 들어갑니다.</p>` : ''}<pre class="frband" id="flowPost">${esc(f.post.text)}</pre><button type="button" class="primary" data-flow="copy">글 복사</button>` : '';
    // 중단된 때는 펼쳐서 바로 보이게 한다
    const side = s && s.stage === 'error' ? '처리 중단' : notes ? `확인할 일 ${f.notes.items.length}개` : stale ? '새 소식 없음' : { upload: '시작 예정', queued: '시작 대기', working: '제작 중' }[s && s.stage] || '대기 영상 없음';
    return box(side, `<p class="frstage"><b>${esc(say[0])}</b>${esc(say[1])}</p>
      ${s ? `<p class="frhelp">${stale ? '두 시간 이상 새 소식이 없습니다. ' : ''}마지막 소식 ${when(s.at)} <button type="button" class="plainlink" data-flow="reload">새로고침</button></p>` : ''}${notes}${post}`, !!s && s.stage === 'error', ` s-${s ? s.stage : 'none'}`);
  }
  const videoForm = today => `<details class="frvform"><summary>영상 등록</summary><form class="evform" id="vidForm">
      <div class="evrow"><label>경기 날짜<input type="date" name="date" required value="${today || ''}"></label>
        <label>몇 번째 경기<input type="number" name="label" min="1" max="20" required value="1"></label></div>
      <label>유튜브 주소<input name="url" type="url" required autocomplete="off" placeholder="https://youtu.be/…"></label>
      <label>원본 구글 드라이브 주소 <small>없으면 비워 두세요</small><input name="drive" type="url" autocomplete="off" placeholder="https://drive.google.com/…"></label>
      <label>제목 <small>비우면 날짜와 경기 번호로 보입니다</small><input name="title" maxlength="80" autocomplete="off"></label>
      <p class="hintline">같은 날짜, 같은 번호의 영상이 이미 있으면 새 영상으로 바뀝니다.</p>
      <p class="err" role="alert" hidden></p><button class="primary" type="submit">등록</button></form></details>`;

  const api = { fold, seasonTabs, thisYear, withFixed, teamStatus, TABS, HREF, md, tabs, pageTabs, plainTitle, kindBadge, left, calendar, onDate, attendance, dues, duesLine, payLinks, payAmount, titles, rules, posts, postForm, weeks, videos, plays, scenes, sceneBtn, sceneLeft, sceneAsk, flow, videoForm, won, esc, ytId };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.Frames = api;
})();
