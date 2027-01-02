// 경기 기록 화면 (/matches.html).  보기는 승인 회원, 적기는 기록원(이름+전화 뒷 4자리)·총무.
//
//   주소 뒤 #으로 화면을 고른다:  #list(경기)  #quick(간단 골·도움)  #stats(순위)  #m/12(경기 하나)  #p/이름(개인 기록)
//   기록원 확인은 이 탭 안에서만 기억한다 (sessionStorage — 탭을 닫으면 사라진다). 요청마다 서버가 다시 확인한다.
(function () {
  'use strict';
  const C = window.BoardCore;
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const POS = C.POS_BY;
  const GROUP_CLS = { 골키퍼: 'g-gk', 수비: 'g-df', 미드필드: 'g-mf', 공격: 'g-fw' };
  const badge = id => (POS[id] ? `<i class="pb ${GROUP_CLS[POS[id].group]}" title="${POS[id].name}">${C.POS_CODE[id]}</i>` : '');
  const TEAM_COLOR = ['#e4572e', '#2e86de'];

  const S = {
    meta: null, auth: null, sort: 'points',
    filt: { year: (/[?&]year=(\d{4})/.exec(location.search) || [])[1] || 'latest', kind: '' },      // latest = 기록이 있는 가장 최근 해
    cur: null,                 // 보고 있는 경기 상세
    edit: null,                // 고치는 중인 라인업 사본
    ev: null,                  // 골 입력 칸 초안 {id|null, team, scorer, assist, minute, og}
    quick: null,               // 간단 기록 화면 자료 (/api/match-goals)
    quickRank: null,           // 간단 기록 화면의 시즌 순위 (/api/match-stats?year=)
    qSort: 'points',           // 순위 정렬: points·goals·assists
    qDirty: false,             // 간단 기록에서 저장하지 않은 변경이 있는지
  };
  try { S.auth = JSON.parse(sessionStorage.getItem('hl_rec') || 'null'); } catch (e) { S.auth = null; }

  const label = n => {
    const m = S.meta && S.meta.members.find(x => x.v === n);
    return m ? m.label : n;
  };
  const md = d => { const t = new Date(d + 'T00:00:00Z'); return `${t.getUTCMonth() + 1}월 ${t.getUTCDate()}일 (${'일월화수목금토'[t.getUTCDay()]})`; };
  const tally = (g, a) => [g ? `골 ${g}` : '', a ? `도움 ${a}` : ''].filter(Boolean).join(' · ');
  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast.h); toast.h = setTimeout(() => { t.hidden = true; }, 2400);
  }

  // ---------- 확인 창 ----------
  // 브라우저 confirm() 대신 앱 안의 시트로 묻는다. 기본 초점은 「취소」에 두어 실수로 지워지지 않게 한다.
  let confirmResolve = null;
  function askConfirm({ title, message, yes = '삭제', no = '취소' }) {
    return new Promise(resolve => {
      if (confirmResolve) confirmResolve(false);
      $('cfTitle').textContent = title;
      $('cfMsg').textContent = message || '';
      $('cfYes').textContent = yes;
      $('cfNo').textContent = no;
      $('confirmSheet').hidden = false;
      document.body.style.overflow = 'hidden';
      confirmResolve = resolve;
      $('cfNo').focus();
    });
  }
  function closeConfirm(ok) {
    if ($('confirmSheet').hidden) return;
    $('confirmSheet').hidden = true;
    document.body.style.overflow = '';
    const r = confirmResolve; confirmResolve = null;
    if (r) r(!!ok);
  }
  $('cfYes').addEventListener('click', () => closeConfirm(true));
  $('cfNo').addEventListener('click', () => closeConfirm(false));
  $('confirmSheet').addEventListener('click', e => { if (e.target.id === 'confirmSheet') closeConfirm(false); });

  // 두 번 눌러도 한 번만 보내게 버튼을 잠가 둔다 (보내는 동안 「저장 중…」).
  function setBusy(btn, busy, busyText) {
    if (!btn) return;
    if (busy) {
      if (!btn.dataset.text) btn.dataset.text = btn.textContent;
      btn.disabled = true; if (busyText) btn.textContent = busyText;
    } else {
      btn.disabled = false;
      if (btn.dataset.text) { btn.textContent = btn.dataset.text; delete btn.dataset.text; }
    }
  }

  // ---------- 서버 ----------
  async function api(method, path, body) {
    let url = path;
    const opt = { method, headers: { 'content-type': 'application/json' } };
    if (method !== 'GET') {
      const b = { ...(body || {}) };
      if (S.auth && S.auth.key) url += (url.includes('?') ? '&' : '?') + 'key=' + encodeURIComponent(S.auth.key);
      else if (S.auth && S.auth.name && !S.auth.login) b.who = { name: S.auth.name, code: S.auth.code || '' };
      opt.body = JSON.stringify(b);
    }
    const r = await fetch(url, opt);
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && j.login && method === 'GET') location.replace('/account.html?next=' + encodeURIComponent('/matches.html'));   // 로그인하지 않으면 볼 수 없다
    if (!r.ok) {
      if (r.status === 403 && S.auth && method !== 'GET') { /* 확인이 풀렸을 수 있다 */ }
      throw new Error(j.error || '잠시 후 다시 시도해 주세요.');
    }
    return j;
  }
  const qs = () => {
    const p = new URLSearchParams();
    if (S.filt.year) p.set('year', S.filt.year);
    if (S.filt.kind) p.set('kind', S.filt.kind);
    const s = p.toString();
    return s ? '?' + s : '';
  };

  // ---------- 화면 고르기 ----------
  function route() {
    const h = decodeURIComponent(location.hash.replace(/^#/, ''));
    const qi = h.indexOf('/');
    const kind = (qi < 0 ? h : h.slice(0, qi)) || 'list';
    const arg = qi < 0 ? '' : h.slice(qi + 1);
    document.querySelectorAll('.b-tabs button').forEach(b =>
      b.classList.toggle('on', b.dataset.tab === (kind === 'p' ? 'stats' : kind === 'm' ? 'list' : kind)));
    S.edit = null; S.ev = null;
    if (kind !== 'quick') S.qDirty = false;
    $('loadErr').hidden = true;
    const run = kind === 'stats' ? showStats()
      : kind === 'quick' ? showQuick(arg)
        : kind === 'm' ? showMatch(Number(arg))
          : kind === 'p' ? showPlayer(arg)
            : showList();
    run.catch(e => { $('loadErr').textContent = e.message; $('loadErr').hidden = false; });
    window.scrollTo(0, 0);
  }
  document.querySelectorAll('.b-tabs button').forEach(b =>
    b.addEventListener('click', async () => {
      const cur = decodeURIComponent(location.hash.replace(/^#/, '')).split('/')[0] || 'list';
      if (cur === b.dataset.tab) return;
      if (!(await leaveQuick('지금 수정한 골·도움 내용이 사라집니다. 저장하지 않고 나가시겠습니까?'))) return;
      location.hash = b.dataset.tab;
    }));
  // 간단 기록에서 저장하지 않았는데 다른 화면·날짜로 옮기려 할 때 한 번 묻는다.
  async function leaveQuick(message) {
    const here = decodeURIComponent(location.hash.replace(/^#/, '')).split('/')[0];
    if (here !== 'quick' || !S.qDirty) return true;
    const ok = await askConfirm({ title: '저장하지 않은 변경이 있습니다', message, yes: '저장 안 함', no: '계속 수정' });
    if (ok) S.qDirty = false;
    return ok;
  }
  window.addEventListener('hashchange', route);

  function filters(withKind = true) {
    const years = (S.meta && S.meta.years) || [];
    return `<div class="m-filters">
      <select id="fYear" aria-label="연도">${years.map(y => `<option value="${y}"${S.year === y ? ' selected' : ''}>${y}년</option>`).join('')}<option value=""${S.year ? '' : ' selected'}>전체 기간</option></select>
      ${withKind ? `<select id="fKind" aria-label="경기 종류"><option value="">모든 경기</option>
        <option value="scrimmage"${S.filt.kind === 'scrimmage' ? ' selected' : ''}>청백전</option>
        <option value="opponent"${S.filt.kind === 'opponent' ? ' selected' : ''}>상대팀 경기</option></select>` : ''}
    </div>`;
  }
  function bindFilters() {
    const y = $('fYear'), k = $('fKind');
    if (y) y.onchange = () => { S.filt.year = y.value; route(); };
    if (k) k.onchange = () => { S.filt.kind = k.value; route(); };
  }

  // ---------- 경기 목록 ----------
  const kindTag = k => (k === 'opponent' ? '<span class="kind opp">상대팀</span>' : '<span class="kind">청백전</span>');
  function scoreRow(teams, score) {
    return `<div class="m-score"><span class="tm">${esc(teams[0])}</span>
      <span class="sc">${score[0]} : ${score[1]}</span><span class="tm r">${esc(teams[1])}</span></div>`;
  }
  // 경기 지우기 — 확인 창에 함께 지워지는 것(골·점수·하이라이트·라인업)을 개수까지 적는다.
  function delMsg(o) {
    const bits = [];
    if (o.goals) bits.push(`골 기록 ${o.goals}개`);
    if (o.manual) bits.push(`직접 입력한 점수 ${o.score[0]}:${o.score[1]}`);
    if (o.video) bits.push('하이라이트 영상 연결');
    if (o.players) bits.push(`라인업 선수 ${o.players}명`);
    return bits.length
      ? `이 경기를 삭제하면 ${bits.join(', ')}도 함께 삭제되고 순위표에서도 제외됩니다. 되돌릴 수 없습니다.`
      : '이 경기를 삭제하면 목록과 순위표에서 제외됩니다. 되돌릴 수 없습니다.';
  }
  // 골 기록·직접 점수·하이라이트가 있는 경기도 지울 수 있는 분 — 총무(열쇠)와 회장·운영단(직책)
  const canDeleteAll = () => !!(S.auth && (S.auth.admin || S.auth.canDeleteAll));
  const emptySummary = m => !m.goals && !m.manualScore && !m.video;     // 잘못 만든 빈 경기는 기록원도 지운다
  function matchCard(m) {
    const canDel = !!S.auth && (canDeleteAll() || emptySummary(m));
    return `<div class="m-card m-mcard">
        <a class="m-qmain" href="#m/${m.id}">
          <div class="t">${m.label}경기 ${kindTag(m.kind)}</div>
          ${scoreRow(m.teams, m.score)}
          <div class="sub"><span>선수 ${m.players}명</span><span>골 기록 ${m.goals}개</span>
            ${m.video ? '<span class="vid">하이라이트</span>' : ''}</div>
        </a>
        ${canDel ? `<button type="button" class="m-btn sm warn m-qdel" data-mdel="${m.id}" aria-label="${esc(md(m.date))} ${m.label}경기 삭제">삭제</button>` : ''}
      </div>`;
  }
  // 간단 기록도 목록에 같은 날짜 줄로 보여 준다 — 누르면 그 날짜를 열어 고치고, 옆의 「지우기」로 바로 지운다.
  function quickCard(q) {
    return `<div class="m-card m-qcard">
        <a class="m-qmain" href="#quick/${esc(q.date)}">
          <div class="t">간단 골·도움 ${kindTag(q.kind)}${q.detailed ? ' <span class="qk-dtag">자세한 경기 기록 있음</span>' : ''}</div>
          <div class="m-qsum"><b>골 ${q.goals}</b><span>도움 ${q.assists}</span></div>
          <div class="sub"><span>선수 ${q.players}명</span>${q.byLabel ? `<span>기록 ${esc(q.byLabel)}</span>` : ''}</div>
        </a>
        ${S.auth ? `<button type="button" class="m-btn sm warn m-qdel" data-qdel="${esc(q.date)}" aria-label="${esc(md(q.date))} 간단 기록 삭제">삭제</button>` : ''}
      </div>`;
  }
  async function showList() {
    const r = await api('GET', '/api/matches' + qs());
    if (S.meta) S.meta.years = r.years; S.year = r.year || '';
    const v = $('view');
    const rows = [
      ...r.matches.map(m => ({ date: m.date, html: matchCard(m) })),
      ...(r.quick || []).map(q => ({ date: q.date, html: quickCard(q) })),
    ].sort((a, b) => b.date.localeCompare(a.date));            // 날짜 내림차순 — 같은 날은 자세한 경기 → 간단 기록 순(안정 정렬)
    v.innerHTML = filters()
      + (S.auth && ['', 'latest', todayKst().slice(0, 4)].includes(S.filt.year) && !S.filt.kind ? startHtml(r.matches) : '')
      + (rows.length ? rows.map((x, i) => `${i && rows[i - 1].date === x.date ? '' : `<h3 class="b-h m-day">${x.date.slice(0, 4) === todayKst().slice(0, 4) ? '' : x.date.slice(0, 4) + '년 '}${md(x.date)}</h3>`}${x.html}`).join('')
        : `<p class="m-empty">아직 기록된 경기가 없습니다.</p>`);
    bindFilters();
    v.querySelectorAll('[data-mdel]').forEach(b => b.onclick = async () => {
      const id = Number(b.dataset.mdel);
      const hit = (r.matches || []).find(x => x.id === id);
      if (!hit) return;
      const ok = await askConfirm({
        title: hit.title,
        message: delMsg({ goals: hit.goals, manual: hit.manualScore, score: hit.score, video: hit.video, players: hit.players }),
        yes: '이 경기 삭제',
      });
      if (!ok) return;
      setBusy(b, true, '삭제하는 중…');
      try {
        await api('POST', `/api/matches/${id}/delete`);
        toast('경기를 삭제했습니다.');
        await showList();
      } catch (e) { toast(e.message); setBusy(b, false); }
    });
    v.querySelectorAll('[data-qdel]').forEach(b => b.onclick = async () => {
      const date = b.dataset.qdel;
      const hit = (r.quick || []).find(q => q.date === date);
      const ok = await askConfirm({
        title: `${md(date)} 간단 기록을 삭제하시겠습니까?`,
        message: '이 날 저장한 골·도움 기록이 삭제됩니다.' + (hit && hit.detailed ? ' 같은 날 자세한 경기 기록이 있어 그 기록이 다시 순위표에 반영됩니다.' : ''),
        yes: '삭제',
      });
      if (!ok) return;
      setBusy(b, true, '삭제하는 중…');
      try {
        await api('POST', '/api/match-goals/clear', { date });
        toast('간단 기록을 삭제했습니다.');
        await showList();
      } catch (e) { toast(e.message); setBusy(b, false); }
    });
    if ($('goBtn')) { $('newBtn').onclick = openNew; $('goBtn').onclick = () => start($('goBtn'), todayKst(), r.matches.filter(m => m.date === todayKst())); }
  }
  // 경기 시작: 그날 첫 경기는 자체전 보드의 두 팀으로(상대팀 경기 날은 스타팅 라인업으로), 다음 경기는 앞 경기 명단으로
  const lastOf = ms => ms.reduce((a, m) => (!a || m.label > a.label ? m : a), null);
  const startHtml = all => { const p = lastOf(all.filter(m => m.date === todayKst())); return `<div class="b-card m-start"><button type="button" class="primary" id="goBtn">오늘 ${p ? p.label + 1 : 1}경기 시작</button>
      <p class="m-help">${p ? `명단은 ${p.label}경기 선발 그대로입니다.` : S.meta.today ? `${esc(S.meta.today.opponent || '상대팀')} 경기로 만듭니다. ${S.meta.today.line ? '명단은 게시된 스타팅 라인업에서 가져옵니다.' : '게시된 스타팅 라인업이 없어 명단은 경기 화면에서 입력합니다.'}` : '명단은 자체전 팀 구성에서 가져옵니다.'}</p>
      <button type="button" class="b-link" id="newBtn">다른 날짜나 상대팀 경기 만들기</button><div id="newBox"></div></div>`; };
  async function start(btn, date, ms) {
    const p = lastOf(ms);
    btn.disabled = true;
    try {
      const r = await api('POST', '/api/matches', { date, label: p ? p.label + 1 : 1, ...(p ? { from: p.id } : { fromEvent: true, fromBoard: true, duration: S.meta.duration }) });
      location.hash = 'm/' + r.match.id;
    } catch (e) { toast(e.message); btn.disabled = false; }
  }

  function todayKst() {
    return new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  }
  function openNew() {
    const box = $('newBox');
    if (box.innerHTML) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="b-card m-edit">
      <h2>새 경기</h2>
      <div class="m-grid">
        <label>날짜<input type="date" id="nDate" value="${todayKst()}"></label>
        <label>경기 번호<input type="number" id="nLabel" min="1" max="20" value="1"></label>
      </div>
      <div class="m-field">경기 종류
        <div class="m-seg" id="nKind"><button type="button" class="on" data-k="scrimmage">청백전</button>
          <button type="button" data-k="opponent">상대팀 경기</button></div></div>
      <label class="m-field" id="nOppRow" hidden>상대 팀 이름<input id="nOpp" maxlength="30"></label>
      <label class="m-field">경기 시간(분)<input type="number" id="nDur" min="1" max="120" value="${S.meta.duration}"></label>
      <label class="m-check" id="nBoardRow"><input type="checkbox" id="nBoard" checked> 자체전 보드의 두 팀·자리를 라인업으로 가져오기</label>
      <p id="nErr" class="err" hidden></p>
      <div class="m-row"><button type="button" class="primary" id="nGo">만들기</button></div>
    </div>`;
    let kind = 'scrimmage';
    $('nKind').querySelectorAll('button').forEach(b => b.onclick = () => {
      kind = b.dataset.k;
      $('nKind').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      $('nOppRow').hidden = kind !== 'opponent';
      $('nBoardRow').hidden = kind !== 'scrimmage';
    });
    $('nGo').onclick = async () => {
      $('nErr').hidden = true;
      const btn = $('nGo'); setBusy(btn, true, '만드는 중…');
      try {
        const r = await api('POST', '/api/matches', {
          date: $('nDate').value, label: Number($('nLabel').value), kind,
          opponent: $('nOpp').value, duration: Number($('nDur').value),
          fromBoard: kind === 'scrimmage' && $('nBoard').checked,
        });
        if (r.bench && r.bench.length) toast(`벤치 ${r.bench.length}명은 라인업에 추가하지 않았습니다. 출전했다면 추가해 주세요.`);
        location.hash = 'm/' + r.match.id;
      } catch (e) { $('nErr').textContent = e.message; $('nErr').hidden = false; setBusy(btn, false); }
    };
  }

  // ---------- 경기 하나 ----------
  async function showMatch(id) {
    S.cur = await api('GET', '/api/matches/' + id);
    S.day = S.cur.day || [];
    renderMatch();
  }
  function renderMatch() {
    const m = S.cur, v = $('view');
    const teamsWithPlayers = m.kind === 'opponent' ? [0] : [0, 1];
    const goalsBy = {}, astBy = {};
    m.events.forEach(e => {
      if (e.scorer && !e.og) goalsBy[e.scorer] = (goalsBy[e.scorer] || 0) + 1;
      if (e.assist) astBy[e.assist] = (astBy[e.assist] || 0) + 1;
    });
    const lineupHtml = teamsWithPlayers.map(t => {
      const rows = m.lineup.filter(r => r.team === t);
      const mins = {};
      rows.forEach(r => { mins[r.member] = (mins[r.member] || 0) + r.minutes; });
      const seen = new Set();
      const items = rows.filter(r => !seen.has(r.member) && seen.add(r.member)).map(r => {
        const sub = rows.filter(x => x.member === r.member).map(x =>
          (x.in > 0 || x.out != null) ? `${x.in}′~${x.out != null ? x.out + '′' : ''}` : '').filter(Boolean).join(', ');
        const ic = tally(goalsBy[r.member], astBy[r.member]);
        return `<div class="m-pl">${badge(r.pos)}<span class="nm"><a href="#p/${encodeURIComponent(r.member)}">${esc(r.label)}</a></span>
          <span class="ic">${ic}</span><span class="mn">${mins[r.member]}분${sub ? ' · ' + sub : ''}</span></div>`;
      }).join('');
      return `<div class="b-card m-team"><h3><span style="color:${TEAM_COLOR[t]}">●</span>${esc(m.teams[t])}<small>${seen.size}명</small></h3>
        ${items || '<p class="m-help">라인업이 아직 없습니다.</p>'}</div>`;
    }).join('');
    const evHtml = m.events.length ? m.events.map(e => `
      <div class="m-ev">${e.minute != null ? `<span class="min">${e.minute}분</span>` : ''}
        <span class="dot" style="background:${TEAM_COLOR[e.team]}"></span>
        <span class="who">${e.scorerLabel ? esc(e.scorerLabel) : esc(m.teams[e.team])}${e.og ? ' (자책골)' : ''}
          <small>${esc(m.teams[e.team])} 득점${e.assistLabel ? ' · 도움 ' + esc(e.assistLabel) : ''}</small></span>
        ${S.auth ? `<button type="button" class="act" data-ev="${e.id}">수정</button>` : ''}
      </div>`).join('') : '<p class="m-help">골 기록이 아직 없습니다.</p>';

    const canDel = !!S.auth && (canDeleteAll() || emptyMatch(m));
    v.innerHTML = `<a class="m-back" href="#list">← 경기 목록</a>
      ${S.day.length > 1 ? `<nav class="m-games" aria-label="같은 날 경기">${S.day.map(d => `<a href="#m/${d.id}"${d.id === m.id ? ' class="on" aria-current="page"' : ''}>${d.label}경기</a>`).join('')}</nav>` : ''}
      <div class="m-hero"><div class="t">${md(m.date)} · ${m.label}경기 · ${m.kind === 'opponent' ? '상대팀 경기' : '청백전'} · ${m.duration}분</div>
        ${scoreRow(m.teams, m.score)}
        ${S.auth ? `<div class="m-goal">${[0, 1].map(t => `<button type="button" data-goal="${t}" aria-label="${esc(m.teams[t])} 골 기록">골 기록</button>`).join('')}</div>` : ''}
        ${m.manualScore ? `<div class="man">점수는 직접 입력한 값입니다 (골 기록 ${m.eventScore[0]}:${m.eventScore[1]})</div>` : ''}
        ${m.video ? `<a class="m-video" href="${esc(m.video)}" target="_blank" rel="noopener">하이라이트 보기</a>`
          : '<div class="m-novideo">하이라이트 영상이 등록되면 여기에 표시됩니다.</div>'}
      </div>
      ${S.auth ? `<div class="m-row m-actions"><button type="button" class="m-btn" id="editMeta" style="flex:1">경기 정보 수정</button>${canDel ? '<button type="button" class="m-btn warn" id="delMatch">이 경기 삭제</button>' : ''}</div>
        ${!canDel ? '<p class="m-help m-delnote">골 기록·직접 입력한 점수·하이라이트가 있는 경기는 총무·회장·운영단만 삭제할 수 있습니다.</p>' : ''}
        <div id="metaBox"></div>` : ''}
      ${m.note ? `<div class="b-card"><p>${esc(m.note)}</p></div>` : ''}
      <h3 class="b-h">골 기록</h3><div class="b-card">${evHtml}</div>
      ${S.auth && S.ev ? evForm() : ''}
      ${S.auth && lastOf(S.day) && lastOf(S.day).id === m.id ? `<div class="m-row"><button type="button" class="primary" id="nextBtn">${m.label + 1}경기 시작</button></div><p class="m-help">이 경기의 선발 명단을 그대로 가져갑니다.</p>` : ''}
      <h3 class="b-h">라인업 <small>교체 기록이 없으면 전 시간 출전으로 처리</small></h3>
      ${lineupHtml}
      ${S.auth ? '<div class="m-row"><button type="button" class="m-btn" id="editLineup" style="flex:1">라인업 수정</button></div><div id="lineupBox"></div>' : ''}`;

    if (!S.auth) return;
    if (S.ev) bindEvForm();
    v.querySelectorAll('[data-goal]').forEach(b => b.onclick = () => openGoal(Number(b.dataset.goal), b));
    if ($('nextBtn')) $('nextBtn').onclick = () => start($('nextBtn'), m.date, [{ id: m.id, label: m.label }]);
    v.querySelectorAll('[data-ev]').forEach(b => b.onclick = () => {
      const e = S.cur.events.find(x => x.id === Number(b.dataset.ev));
      S.ev = { id: e.id, team: e.team, scorer: e.scorer, assist: e.assist, minute: e.minute, og: e.og };
      renderMatch();
      $('evBox').scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    $('editLineup').onclick = openLineup;
    $('editMeta').onclick = openMeta;
    if ($('delMatch')) $('delMatch').onclick = async () => {
      const ok = await askConfirm({
        title: m.title,
        message: delMsg({ goals: m.events.length, manual: m.manual, score: m.score, video: m.video,
          players: new Set(m.lineup.map(r => r.member)).size }),
        yes: '이 경기 삭제',
      });
      if (!ok) return;
      const btn = $('delMatch'); setBusy(btn, true, '삭제하는 중…');
      try {
        await api('POST', `/api/matches/${m.id}/delete`);
        S.cur = null; S.day = []; S.ev = null;
        toast('경기를 삭제했습니다.');
        location.hash = 'list';
      } catch (e) { toast(e.message); setBusy(btn, false); }
    };
  }

  const emptyMatch = m => !m.events.length && !m.manual && !m.video;       // 잘못 만든 빈 경기는 기록원도 지울 수 있다

  // ---------- 골 적기: 넣은 선수 → 도움 준 선수. 이름만 누르면 저장된다 ----------
  let goalFrom = null;
  function closeGoal() { $('goalSheet').hidden = true; document.body.style.overflow = ''; if (goalFrom && goalFrom.isConnected) goalFrom.focus(); goalFrom = null; }
  function openGoal(team, from) {
    const m = S.cur, g = { team, og: false, scorer: null };
    goalFrom = from;
    const hasMembers = t => t === 0 || m.kind === 'scrimmage';
    const grid = (t, skip) => {
      const inTeam = [...new Set(m.lineup.filter(r => r.team === t).map(r => r.member))].filter(n => n !== skip);
      const other = new Set(m.lineup.filter(r => r.team !== t).map(r => r.member));
      const rest = S.meta.members.map(x => x.v).filter(n => n !== skip && !inTeam.includes(n) && !other.has(n));
      const btn = n => `<button type="button" data-n="${esc(n)}">${esc(label(n))}</button>`;
      return inTeam.length ? `<div class="m-names">${inTeam.map(btn).join('')}</div><details><summary>명단에 없는 회원</summary><div class="m-names">${rest.map(btn).join('')}</div></details>`
        : `<div class="m-names">${rest.map(btn).join('')}</div>`;
    };
    const save = async assist => {
      const box = $('goalBox');
      box.querySelectorAll('button').forEach(b => { b.disabled = true; });
      try {
        const r = await api('POST', `/api/matches/${m.id}/events`, { event: { team: g.team, scorer: g.scorer, assist, minute: null, og: g.og } });
        S.cur = r.match; S.ev = null; closeGoal(); renderMatch();
        toast(`${m.teams[g.team]} ${g.scorer ? label(g.scorer) + (g.og ? ' 자책골' : ' 골') : '골'}${assist ? ` · 도움 ${label(assist)}` : ''}`);
      } catch (e) {
        box.querySelectorAll('button').forEach(b => { b.disabled = false; });
        $('goalErr').textContent = e.message; $('goalErr').hidden = false;
      }
    };
    const draw = step => {
      const side = g.og ? 1 - g.team : g.team, ast = step === 'assist';
      $('goalBox').innerHTML = `<h2 id="goalTitle">${esc(m.teams[g.team])} ${ast ? '도움' : g.og ? '득점 (자책골)' : '득점'}</h2>
        <p class="m-help">${ast ? `${esc(label(g.scorer))} 골입니다. 도움을 기록한 선수를 눌러 주세요.` : !hasMembers(side) ? '상대 선수 이름은 입력하지 않습니다.' : g.og ? `자책골을 기록한 ${esc(m.teams[side])} 선수를 눌러 주세요.` : '득점한 선수를 눌러 주세요.'}</p>
        <p id="goalErr" class="err" role="alert" hidden></p>
        ${ast ? `<button type="button" class="ghost" id="gNone">도움 없음</button>${grid(g.team, g.scorer)}`
          : `${hasMembers(side) ? grid(side) : ''}<div class="m-row"><button type="button" class="ghost" id="gUnknown">${hasMembers(side) ? '득점자 확인 불가' : '골 저장'}</button>
              <button type="button" class="ghost" id="gOg">${g.og ? '자책골 아님' : '자책골'}</button></div>`}
        <button type="button" class="plainlink" id="gBack">${ast ? '득점자 다시 선택' : '닫기'}</button>`;
      $('goalBox').scrollTop = 0;
      $('goalBox').querySelectorAll('[data-n]').forEach(b => b.onclick = () => {
        if (ast) return save(b.dataset.n);
        g.scorer = b.dataset.n;
        if (g.og) return save(null);
        draw('assist');
      });
      if (ast) $('gNone').onclick = () => save(null);
      else { $('gUnknown').onclick = () => { g.scorer = null; save(null); }; $('gOg').onclick = () => { g.og = !g.og; draw(); }; }
      $('gBack').onclick = () => { if (!ast) return closeGoal(); g.scorer = null; draw(); };
      $('goalBox').focus();
    };
    $('goalSheet').hidden = false; document.body.style.overflow = 'hidden';
    draw();
  }
  $('goalSheet').addEventListener('click', e => { if (e.target.id === 'goalSheet') closeGoal(); });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!$('confirmSheet').hidden) { closeConfirm(false); return; }
    if (!$('goalSheet').hidden) closeGoal();
    if (!$('pickSheet').hidden) closePick();
  });

  // 골 고치기 칸. 득점자 목록은 그 팀 라인업이 먼저, 그다음 나머지 회원.
  function playerOptions(team, selected, blankText) {
    const m = S.cur;
    const inTeam = [...new Set(m.lineup.filter(r => r.team === team).map(r => r.member))];
    const rest = S.meta.members.map(x => x.v).filter(n => !inTeam.includes(n));
    const opt = n => `<option value="${esc(n)}"${n === selected ? ' selected' : ''}>${esc(label(n))}</option>`;
    return `<option value="">${blankText}</option>`
      + (inTeam.length ? `<optgroup label="${esc(m.teams[team])} 라인업">${inTeam.map(opt).join('')}</optgroup>` : '')
      + `<optgroup label="그 밖의 회원">${rest.map(opt).join('')}</optgroup>`;
  }
  const blankEv = () => ({ id: null, team: 0, scorer: null, assist: null, minute: null, og: false });
  function evForm() {
    const m = S.cur, e = S.ev || blankEv(), t = e.team, og = e.og;
    const scorerTeam = og ? 1 - t : t;
    const memberSide = k => k === 0 || m.kind === 'scrimmage';
    return `<div class="b-card m-edit" id="evBox"><h2>${e.id ? '골 기록 수정' : '골 추가'}</h2>
      <div class="m-field">점수를 얻은 팀
        <div class="m-seg" id="evTeam">${[0, 1].map(k => `<button type="button" data-t="${k}" class="${k === t ? 'on' : ''}">${esc(m.teams[k])}</button>`).join('')}</div></div>
      ${memberSide(scorerTeam) ? `<label class="m-field">${og ? '자책골 선수' : '득점'}<select id="evScorer">${playerOptions(scorerTeam, e.scorer, '확인 불가 / 미입력')}</select></label>` : '<p class="m-help">상대 선수 이름은 입력하지 않습니다.</p>'}
      ${memberSide(t) && !og ? `<label class="m-field">도움<select id="evAssist">${playerOptions(t, e.assist, '없음')}</select></label>` : ''}
      <div class="m-grid"><label>분 (확인 불가 시 빈칸)<input type="number" id="evMin" min="0" max="120" value="${e.minute != null ? e.minute : ''}"></label>
        <label class="m-check" style="align-self:end"><input type="checkbox" id="evOg"${og ? ' checked' : ''}> 자책골</label></div>
      <p id="evErr" class="err" hidden></p>
      <div class="m-row">${e.id ? '<button type="button" class="ghost" id="evCancel">취소</button><button type="button" class="m-btn warn" id="evDel">삭제</button>' : ''}
        <button type="button" class="primary" id="evGo">${e.id ? '저장' : '골 추가'}</button></div></div>`;
  }
  function bindEvForm() {
    // 지금 칸에 적힌 값. 팀·자책골을 바꾸면 득점자·도움 목록이 바뀌므로 그 둘만 비우고 다시 그린다.
    const read = () => ({
      ...(S.ev || blankEv()),
      scorer: $('evScorer') ? $('evScorer').value || null : null,
      assist: $('evAssist') ? $('evAssist').value || null : null,
      minute: $('evMin').value === '' ? null : Number($('evMin').value),
      og: $('evOg').checked,
    });
    const redraw = () => { renderMatch(); $('evBox').scrollIntoView({ block: 'center' }); };
    $('evTeam').querySelectorAll('button').forEach(b => b.onclick = () => {
      S.ev = { ...read(), team: Number(b.dataset.t), scorer: null, assist: null }; redraw();
    });
    $('evOg').onchange = () => { S.ev = { ...read(), scorer: null, assist: null }; redraw(); };
    const err = msg => { $('evErr').textContent = msg; $('evErr').hidden = false; };
    $('evGo').onclick = async () => {
      const e = read();
      const event = { team: e.team, scorer: e.scorer, assist: e.assist, minute: e.minute, og: e.og };
      const btn = $('evGo'); setBusy(btn, true, '저장 중…');
      try {
        const id = S.cur.id;
        const r = e.id
          ? await api('POST', `/api/matches/${id}/events/${e.id}`, { event })
          : await api('POST', `/api/matches/${id}/events`, { event });
        toast(e.id ? '수정했습니다.' : '골을 기록했습니다.');
        S.cur = r.match; S.ev = null; renderMatch();
      } catch (x) { err(x.message); setBusy(btn, false); }
    };
    if ($('evCancel')) $('evCancel').onclick = () => { S.ev = null; renderMatch(); };
    if ($('evDel')) $('evDel').onclick = async () => {
      const ok = await askConfirm({ title: '이 골 기록을 삭제하시겠습니까?', message: '점수와 득점·도움 기록이 이 경기에서 제외됩니다.', yes: '골 기록 삭제' });
      if (!ok) return;
      const btn = $('evDel'); setBusy(btn, true, '삭제하는 중…');
      try {
        const r = await api('POST', `/api/matches/${S.cur.id}/events/${S.ev.id}`, { remove: true });
        S.cur = r.match; S.ev = null; renderMatch(); toast('골 기록을 삭제했습니다.');
      } catch (x) { err(x.message); setBusy(btn, false); }
    };
  }

  // 라인업 고치기. 한 줄 = 한 번 뛴 구간. 들어간 분·나온 분은 교체한 사람만 적는다.
  function openLineup() {
    const m = S.cur;
    if ($('metaBox')) $('metaBox').innerHTML = '';
    S.edit = m.lineup.map(r => ({ member: r.member, team: r.team, pos: r.pos, in: r.in, out: r.out }));
    renderLineupEditor();
  }
  function renderLineupEditor() {
    const m = S.cur, box = $('lineupBox');
    const teams = m.kind === 'opponent' ? [0] : [0, 1];
    const posOpt = sel => `<option value="">-</option>` + C.POSITIONS.concat(C.isEither(sel) ? POS[sel] : []).map(p => `<option value="${p.id}"${p.id === sel ? ' selected' : ''}>${C.POS_CODE[p.id]} ${p.name}</option>`).join('');
    const memOpt = sel => `<option value="">선수 선택</option>` + S.meta.members.map(x => `<option value="${esc(x.v)}"${x.v === sel ? ' selected' : ''}>${esc(x.label)}</option>`).join('');
    box.innerHTML = `<div class="b-card m-edit"><h2>라인업 수정</h2>
      <p class="m-help">전 시간 출전한 선수는 분을 비워 두세요. 교체로 나갔으면 「나옴」, 들어왔으면 「들어감」에 분을 입력합니다. 다시 들어온 선수는 한 줄 더 추가합니다.</p>
      ${teams.map(t => `<h3 class="b-h" style="margin-top:14px"><span style="color:${TEAM_COLOR[t]}">●</span>${esc(m.teams[t])}</h3>
        <div class="m-lhead"><span>선수</span><span>포지션</span><span>들어감</span><span>나옴</span><span></span></div>
        ${S.edit.map((r, i) => r.team !== t ? '' : `<div class="m-lrow" data-i="${i}">
          <select data-f="member">${memOpt(r.member)}</select><select data-f="pos">${posOpt(r.pos)}</select>
          <input data-f="in" type="number" min="0" max="120" value="${r.in || ''}" placeholder="0">
          <input data-f="out" type="number" min="0" max="120" value="${r.out != null ? r.out : ''}" placeholder="끝">
          <button type="button" class="x" data-x="${i}" aria-label="이 줄 삭제">×</button></div>`).join('')}
        <button type="button" class="m-btn sm" data-add="${t}" style="margin-top:8px">＋ 선수 추가</button>`).join('')}
      <p id="luErr" class="err" hidden></p>
      <div class="m-row"><button type="button" class="ghost" id="luCancel">취소</button><button type="button" class="primary" id="luSave">저장</button></div></div>`;
    box.querySelectorAll('.m-lrow').forEach(row => {
      const i = Number(row.dataset.i);
      row.querySelectorAll('[data-f]').forEach(el => el.onchange = () => {
        const f = el.dataset.f;
        if (f === 'in' || f === 'out') S.edit[i][f] = el.value === '' ? (f === 'in' ? 0 : null) : Number(el.value);
        else S.edit[i][f] = el.value || null;
      });
    });
    box.querySelectorAll('[data-x]').forEach(b => b.onclick = () => { S.edit.splice(Number(b.dataset.x), 1); renderLineupEditor(); });
    box.querySelectorAll('[data-add]').forEach(b => b.onclick = () => {
      S.edit.push({ member: null, team: Number(b.dataset.add), pos: null, in: 0, out: null }); renderLineupEditor();
    });
    $('luCancel').onclick = () => { S.edit = null; box.innerHTML = ''; };
    $('luSave').onclick = async () => {
      const rows = S.edit.filter(r => r.member);
      const btn = $('luSave'); setBusy(btn, true, '저장 중…');
      try {
        const r = await api('POST', `/api/matches/${S.cur.id}/lineup`, { rows });
        S.cur = r.match; S.edit = null; renderMatch(); toast('라인업을 저장했습니다.');
      } catch (e) { $('luErr').textContent = e.message; $('luErr').hidden = false; setBusy(btn, false); }
    };
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function openMeta() {
    const m = S.cur, box = $('metaBox');
    if ($('lineupBox')) { $('lineupBox').innerHTML = ''; S.edit = null; }
    box.innerHTML = `<div class="b-card m-edit"><h2>경기 정보 수정</h2>
      <div class="m-grid"><label>날짜<input type="date" id="eDate" value="${esc(m.date)}"></label>
        <label>경기 번호<input type="number" id="eLabel" min="1" max="20" value="${m.label}"></label></div>
      <label class="m-field">경기 종류<select id="eKind"><option value="scrimmage"${m.kind === 'scrimmage' ? ' selected' : ''}>청백전</option>
        <option value="opponent"${m.kind === 'opponent' ? ' selected' : ''}>상대팀 경기</option></select></label>
      <label class="m-field" id="eOppRow">상대 팀 이름<input id="eOpp" maxlength="30" value="${esc(m.opponent)}"></label>
      <div class="m-grid" id="eNamesRow"><label>팀 이름 1<input id="eN0" maxlength="12" value="${esc(m.names[0])}"></label>
        <label>팀 이름 2<input id="eN1" maxlength="12" value="${esc(m.names[1])}"></label></div>
      <label class="m-field">경기 시간(분)<input type="number" id="eDur" min="1" max="120" value="${m.duration}"></label>
      <label class="m-check"><input type="checkbox" id="eMan"${m.manual ? ' checked' : ''}> 점수 직접 입력 (골 기록이 일부 누락된 경우)</label>
      <div class="m-grid" id="eScoreRow"><label>${esc(m.teams[0])}<input type="number" id="eS0" min="0" max="50" value="${m.manual ? m.manual[0] : m.score[0]}"></label>
        <label>${esc(m.teams[1])}<input type="number" id="eS1" min="0" max="50" value="${m.manual ? m.manual[1] : m.score[1]}"></label></div>
      <label class="m-field">메모<input id="eNote" maxlength="300" value="${esc(m.note)}"></label>
      <p id="eErr" class="err" hidden></p>
      <div class="m-row"><button type="button" class="ghost" id="eCancel">취소</button><button type="button" class="primary" id="eSave">저장</button></div></div>`;
    const sync = () => {
      const opp = $('eKind').value === 'opponent';
      $('eOppRow').hidden = !opp; $('eNamesRow').hidden = opp; $('eScoreRow').hidden = !$('eMan').checked;
    };
    $('eKind').onchange = sync; $('eMan').onchange = sync; sync();
    $('eCancel').onclick = () => { box.innerHTML = ''; };
    $('eSave').onclick = async () => {
      const kind = $('eKind').value;
      if (kind !== m.kind && kind === 'opponent' && m.lineup.some(r => r.team === 1)) {
        const ok = await askConfirm({
          title: '상대팀 경기로 변경하시겠습니까?',
          message: '두 번째 팀 라인업과 그 팀의 골 기록이 삭제됩니다.',
          yes: '변경',
        });
        if (!ok) return;
      }
      const btn = $('eSave'); setBusy(btn, true, '저장 중…');
      try {
        const r = await api('POST', `/api/matches/${m.id}/meta`, {
          date: $('eDate').value, label: Number($('eLabel').value), kind,
          opponent: $('eOpp').value, names: [$('eN0').value, $('eN1').value],
          duration: Number($('eDur').value), note: $('eNote').value,
          score: $('eMan').checked ? [Number($('eS0').value), Number($('eS1').value)] : null,
        });
        S.cur = r.match; renderMatch(); toast('저장했습니다.');
      } catch (e) { $('eErr').textContent = e.message; $('eErr').hidden = false; setBusy(btn, false); }
    };
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ---------- 순위 ----------
  const SORTS = [
    ['points', '공격포인트'], ['goals', '득점'], ['assists', '도움'], ['minutes', '출전시간'], ['apps', '출전'],
  ];
  async function showStats() {
    const r = await api('GET', '/api/match-stats' + qs());
    if (S.meta) S.meta.years = r.years; S.year = r.year || '';
    const key = S.sort;
    const rows = r.rows.slice().sort((a, b) => b[key] - a[key] || b.points - a.points || b.minutes - a.minutes
      || a.label.localeCompare(b.label, 'ko'));
    const col = (k, txt) => `<th class="${k === key ? 'hi' : ''}">${txt}</th>`;
    const td = (k, v) => `<td class="${k === key ? 'hi' : ''}">${v}</td>`;
    $('view').innerHTML = filters()
      + `<div class="m-sort">${SORTS.map(([k, t]) => `<button type="button" data-s="${k}" class="${k === key ? 'on' : ''}">${t}</button>`).join('')}</div>`
      + (rows.length ? `<table class="m-table"><thead><tr><th></th><th style="text-align:left">이름</th>
          ${col('apps', '출전')}${col('minutes', '분')}${col('goals', '골')}${col('assists', '도움')}${col('points', '포인트')}</tr></thead><tbody>
          ${rows.map((x, i) => `<tr><td class="rk">${i + 1}</td>
            <td class="nm"><a href="#p/${encodeURIComponent(x.member)}">${esc(x.label)}</a> ${badge(x.mainPos)}</td>
            ${td('apps', x.apps)}${td('minutes', x.minutes)}${td('goals', x.goals)}${td('assists', x.assists)}${td('points', x.points)}</tr>`).join('')}
          </tbody></table><p class="m-help" style="text-align:center">경기 ${r.matches}개 기준 · 이름을 누르면 개인 기록</p>`
        : '<p class="m-empty">이 기간에 등록된 기록이 없습니다.</p>')
      + (S.auth && S.auth.admin ? '<div id="recAdmin"></div>' : '');
    bindFilters();
    document.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { S.sort = b.dataset.s; showStats(); });
    if (S.auth && S.auth.admin) renderRecAdmin();
  }

  // 총무: 기록원 지정
  async function renderRecAdmin() {
    let r;
    try { r = await api('GET', '/api/matches/admin/recorders?key=' + encodeURIComponent(S.auth.key)); }
    catch (e) { return; }
    const chosen = new Set(r.recorders.map(x => x.v));
    $('recAdmin').innerHTML = `<div class="b-card m-edit" style="margin-top:16px"><h2>기록원 지정 (총무)</h2>
      <p class="m-help">지정된 회원은 본인 구글 계정으로 로그인해 경기를 입력할 수 있습니다. 자체전 보드의 감독·위임받은 분은 따로 지정하지 않아도 됩니다${r.coaches.length ? ` (지금: ${r.coaches.map(x => esc(x.label)).join(', ')})` : ''}.</p>
      <label class="m-field">기록원<select id="raSel" multiple size="6">${S.meta.members.map(x => `<option value="${esc(x.v)}"${chosen.has(x.v) ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label>
      <div class="m-row"><button type="button" class="primary" id="raSave">저장</button></div></div>`;
    $('raSave').onclick = async () => {
      const names = [...$('raSel').selectedOptions].map(o => o.value);
      try { await api('POST', '/api/matches/admin/recorders', { names }); toast('기록원을 저장했습니다.'); await loadMeta(); }
      catch (e) { toast(e.message); }
    };
  }

  // ---------- 간단 골·도움 기록 (#quick · #quick/날짜) ----------
  // 그날 참석 투표한 선수만 불러와 선수마다 골·도움을 [- 0 +]로 센다. 저장하면 이 날의 기록이 되어 순위표에 바로 뜬다.
  // 투표에 없던 선수는 「＋ 선수 추가」로 명부에서 넣는다.
  const fmtAt = iso => {
    const t = new Date(iso); if (!iso || Number.isNaN(t.getTime())) return '';
    try { return t.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }); }
    catch (e) { return ''; }
  };
  const qkOrder = (a, b) => (a.number == null ? Infinity : a.number) - (b.number == null ? Infinity : b.number)
    || String(a.label).localeCompare(String(b.label), 'ko');

  async function showQuick(date) {
    const r = await api('GET', '/api/match-goals' + (date ? '?date=' + encodeURIComponent(date) : ''));
    S.quick = r; S.qDirty = false;
    await loadQuickRank();
    drawQuick();
    bindQuick();
  }
  async function loadQuickRank() {
    const y = ((S.quick && S.quick.date) || '').slice(0, 4);
    try {
      const r = await api('GET', '/api/match-stats' + (y ? '?year=' + y : ''));
      S.quickRank = { year: y, rows: r.rows || [] };
    } catch (e) { S.quickRank = { year: y, rows: [], error: e.message }; }
  }
  function qkRow(p) {
    const on = !!S.auth;
    const head = `<div class="qk-who"><b class="qk-num">${p.number == null ? '–' : p.number}</b><span class="qk-nm">${esc(p.label)}</span>
        ${p.added ? '<i class="qk-tag">추가</i>' : ''}${on && p.added ? `<button type="button" class="qk-x" data-qx="${esc(p.member)}" aria-label="${esc(p.label)} 이 기록에서 제외">×</button>` : ''}</div>`;
    // 기록원이 아니면 읽기만: −/＋ 버튼 대신 숫자만 깔끔하게 보여 준다.
    if (!on) return `<div class="qk-row" data-m="${esc(p.member)}">${head}
      <div class="qk-ro"><span>골 <b>${p.goals || 0}</b></span><span>도움 <b>${p.assists || 0}</b></span></div></div>`;
    const ctr = (f, t) => `<div class="qk-ctr"><span class="qk-lb">${t}</span>
      <button type="button" class="qk-b" data-qm="${esc(p.member)}" data-qf="${f}" data-qd="-1" aria-label="${esc(p.label)} ${t} 하나 빼기"${!p[f] ? ' disabled' : ''}>−</button>
      <b class="qk-val" data-qv="${f}">${p[f]}</b>
      <button type="button" class="qk-b plus" data-qm="${esc(p.member)}" data-qf="${f}" data-qd="1" aria-label="${esc(p.label)} ${t} 하나 더하기">＋</button></div>`;
    return `<div class="qk-row" data-m="${esc(p.member)}">
      ${head}
      <div class="qk-ctrs">${ctr('goals', '골')}${ctr('assists', '도움')}</div></div>`;
  }
  // 간단 기록에서 뭔가 바꾸면 저장 전 상태를 한눈에 보이게 한다 (저장 버튼 문구·상태 문구만 바꾼다).
  function markQuickDirty() {
    if (!S.quick || S.qDirty) return;
    S.qDirty = true;
    const st = $('qkState');
    if (st) { st.textContent = '저장하지 않은 변경이 있습니다.'; st.className = 'qk-state qk-dirty'; }
    const btn = $('qSave');
    if (btn) btn.textContent = '수정한 내용 저장';
  }
  function drawQuick() {
    const q = S.quick; if (!q) return;
    const year = (q.date || '').slice(0, 4);
    const chips = (q.dates || []).map(d => `<button type="button" class="qk-chip${d.date === q.date ? ' on' : ''}" data-qdate="${esc(d.date)}">${+d.date.slice(5, 7)}/${+d.date.slice(8, 10)}${d.saved ? '<i>저장</i>' : ''}</button>`).join('');
    const when = q.event
      ? `${esc(q.event.title)}${q.event.time ? ' · ' + esc(q.event.time) : ''}${q.event.place ? ' · ' + esc(q.event.place) : ''} · 참석 투표 ${q.attendees.length}명`
      : '이 날은 일정·참석 투표가 없습니다.';
    $('view').innerHTML = `
      <div class="b-card qk-top">
        <h2>간단 골·도움 기록</h2>
        <p class="m-help">그날 참석 투표한 선수만 불러옵니다. 「−」「＋」로 골·도움을 입력하고 저장하면 ${esc(year)} 시즌 순위표에 바로 반영됩니다. 누락된 선수는 「＋ 선수 추가」로 명부에서 추가해 주세요.</p>
        <div class="qk-datebar"><label>날짜 <input type="date" id="qDate" value="${esc(q.date)}" max="${esc(q.today)}"></label></div>
        ${chips ? `<div class="m-sort qk-chips" aria-label="최근 경기 날짜">${chips}</div>` : ''}
        <p class="qk-when">${md(q.date)} · ${when}</p>
      </div>
      ${!S.auth ? `<div class="b-card qk-gate"><p class="m-help"><b>보기 전용입니다.</b> 기록원·운영단만 저장할 수 있습니다. 아래 <b>「기록하기」</b>${S.meta && S.meta.login ? '로 로그인한 뒤' : '에 이름과 전화번호 뒷 4자리를 입력하면'} 기록 모드가 됩니다.</p><button type="button" class="ghost" id="qkLogin">기록하기</button></div>` : ''}
      <div class="b-card qk-list" id="qkList">
        ${q.players.length ? q.players.map(qkRow).join('') : `<p class="m-help qk-none">${S.auth ? '이 날은 참석 투표한 선수도, 저장한 기록도 없습니다. 「＋ 선수 추가」로 명부에서 선수를 추가해 주세요.' : '이 날은 참석 투표한 선수도, 저장한 기록도 없습니다.'}</p>`}
        ${S.auth ? '<button type="button" class="m-btn qk-add" id="qAdd">＋ 선수 추가</button>' : ''}
      </div>
      ${q.detailed ? `<p class="m-help qk-note">${q.saved
        ? `이 날은 자세한 경기 기록(골 ${q.detailed.goals} · 도움 ${q.detailed.assists})도 있습니다. 순위표에는 이 간단 기록이 반영됩니다.`
        : `이 날 자세한 경기 기록(골 ${q.detailed.goals} · 도움 ${q.detailed.assists})이 있어 그대로 불러왔습니다. 저장하면 이 값이 간단 기록이 됩니다.`}</p>` : ''}
      ${S.auth ? `<div class="qk-save">
        <p class="qk-state${S.qDirty ? ' qk-dirty' : ''}" id="qkState">${S.qDirty ? '저장하지 않은 변경이 있습니다.' : q.saved ? `마지막 저장 ${esc(fmtAt(q.saved.at))}${q.saved.byLabel ? ' · ' + esc(q.saved.byLabel) : ''}` : '아직 저장하지 않았습니다.'}</p>
        <button type="button" class="primary" id="qSave">${S.qDirty ? '수정한 내용 저장' : '저장'}</button>
        ${q.saved ? '<button type="button" class="qk-clear" id="qClear">이 날 간단 기록 삭제</button>' : ''}
      </div>` : (q.saved ? `<p class="m-help qk-note">마지막 저장 ${esc(fmtAt(q.saved.at))}${q.saved.byLabel ? ' · ' + esc(q.saved.byLabel) : ''}</p>` : '')}
      <div id="qkRank"></div>`;
    drawQuickRank();
  }
  function drawQuickRank() {
    const box = $('qkRank'); if (!box) return;
    const rk = S.quickRank;
    if (!rk) { box.innerHTML = '<h3 class="b-h">시즌 순위</h3><p class="m-help">불러오는 중…</p>'; return; }
    const key = S.qSort;
    const rows = rk.rows.filter(x => x.goals + x.assists > 0)
      .sort((a, b) => b[key] - a[key] || b.points - a.points || b.goals - a.goals || a.label.localeCompare(b.label, 'ko'));
    const top = rows.slice(0, 15);
    const col = (k, t) => `<th class="${k === key ? 'hi' : ''}">${t}</th>`;
    const td = (k, v) => `<td class="${k === key ? 'hi' : ''}">${v}</td>`;
    box.innerHTML = `<h3 class="b-h">${esc(rk.year)} 시즌 순위 <small>득점 · 도움 · 공격포인트</small></h3>
      <div class="m-sort">${[['points', '공격포인트'], ['goals', '득점'], ['assists', '도움']].map(([k, t]) =>
        `<button type="button" data-qs="${k}" class="${k === key ? 'on' : ''}">${t}</button>`).join('')}</div>
      ${top.length ? `<table class="m-table"><thead><tr><th></th><th style="text-align:left">이름</th>${col('goals', '득점')}${col('assists', '도움')}${col('points', '공격포인트')}</tr></thead><tbody>
        ${top.map((x, i) => `<tr><td class="rk">${i + 1}</td><td class="nm"><a href="#p/${encodeURIComponent(x.member)}">${esc(x.label)}</a> ${badge(x.mainPos)}</td>
          ${td('goals', x.goals)}${td('assists', x.assists)}${td('points', x.points)}</tr>`).join('')}</tbody></table>
        <p class="m-help" style="text-align:center">${esc(rk.year)}년 기록 ${rows.length}명 기준${rows.length > top.length ? ' · 상위 15명' : ''}</p>`
        : `<p class="m-empty">${esc(rk.year)}년에 기록된 골·도움이 아직 없습니다.</p>`}
      <div class="m-row"><button type="button" class="ghost" id="qkStats">기록 순위 전체 보기</button></div>`;
    box.querySelectorAll('[data-qs]').forEach(b => b.onclick = () => { S.qSort = b.dataset.qs; drawQuickRank(); });
    $('qkStats').onclick = () => { S.filt.year = rk.year; S.filt.kind = ''; location.hash = 'stats'; };
  }
  function bindQuick() {
    const q = S.quick; if (!q) return;
    if ($('qkLogin')) $('qkLogin').onclick = () => $('recBtn').click();
    if ($('qDate')) $('qDate').onchange = async () => {
      const d = $('qDate').value;
      if (!d || d === q.date) return;
      if (!(await leaveQuick('지금 수정한 골·도움 내용이 사라집니다. 저장하지 않고 다른 날짜로 이동하시겠습니까?'))) { $('qDate').value = q.date; return; }
      location.hash = 'quick/' + d;
    };
    document.querySelectorAll('[data-qdate]').forEach(b => b.onclick = async () => {
      const d = b.dataset.qdate; if (d === q.date) return;
      if (!(await leaveQuick('지금 수정한 골·도움 내용이 사라집니다. 저장하지 않고 다른 날짜로 이동하시겠습니까?'))) return;
      location.hash = 'quick/' + d;
    });
    const list = $('qkList');
    if (list) list.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.id === 'qAdd') return openPick(b);
      if (b.dataset.qx) {
        q.players = q.players.filter(p => p.member !== b.dataset.qx);
        S.qDirty = true;
        drawQuick(); bindQuick();
        return;
      }
      if (!b.dataset.qf || b.disabled) return;
      const p = q.players.find(x => x.member === b.dataset.qm); if (!p) return;
      const f = b.dataset.qf;
      p[f] = Math.max(0, Math.min(20, (p[f] || 0) + Number(b.dataset.qd)));
      const row = b.closest('.qk-row');
      row.querySelector(`[data-qv="${f}"]`).textContent = p[f];
      row.querySelectorAll(`[data-qf="${f}"]`).forEach(x => { if (Number(x.dataset.qd) < 0) x.disabled = !p[f] || !S.auth; });
      markQuickDirty();
    };
    if ($('qSave')) $('qSave').onclick = saveQuick;
    if ($('qClear')) $('qClear').onclick = clearQuick;
  }
  async function saveQuick() {
    const q = S.quick, btn = $('qSave');
    if (!q.players.length) {
      toast('기록할 선수가 없습니다. 「＋ 선수 추가」로 선수를 추가해 주세요.');
      return;
    }
    setBusy(btn, true, '저장 중…');
    try {
      const players = q.players.map(p => ({ member: p.member, goals: p.goals || 0, assists: p.assists || 0 }));
      const r = await api('POST', '/api/match-goals', { date: q.date, players });
      S.quick = r; S.qDirty = false;
      await loadQuickRank();
      drawQuick(); bindQuick();
      const g = players.reduce((a, p) => a + p.goals, 0), a = players.reduce((s, p) => s + p.assists, 0);
      toast(`저장했습니다 · 골 ${g} · 도움 ${a}`);
    } catch (e) { toast(e.message); setBusy(btn, false); }
  }
  async function clearQuick() {
    const q = S.quick;
    const ok = await askConfirm({
      title: `${md(q.date)} 간단 기록을 삭제하시겠습니까?`,
      message: '이 날 저장한 골·도움 기록이 삭제됩니다.' + (q.detailed ? ' 같은 날 자세한 경기 기록이 있어 그 기록이 다시 순위표에 반영됩니다.' : ''),
      yes: '삭제',
    });
    if (!ok) return;
    const btn = $('qClear'); setBusy(btn, true, '삭제하는 중…');
    try {
      const r = await api('POST', '/api/match-goals/clear', { date: q.date });
      S.quick = r; S.qDirty = false;
      await loadQuickRank();
      drawQuick(); bindQuick();
      toast('간단 기록을 삭제했습니다.');
    } catch (e) { toast(e.message); setBusy($('qClear'), false); }
  }

  // 선수 추가 시트: 지금 목록에 없는 회원만 보여준다 (이름 검색)
  let pickFrom = null;
  function closePick() {
    $('pickSheet').hidden = true; document.body.style.overflow = '';
    if (pickFrom && pickFrom.isConnected) pickFrom.focus();
    pickFrom = null;
  }
  function openPick(from) {
    const q = S.quick; if (!q) return;
    pickFrom = from || null;
    const have = new Set(q.players.map(p => p.member));
    let filter = '';
    const draw = () => {
      const left = q.members.filter(m => !have.has(m.member) && (!filter || String(m.label).includes(filter)));
      $('pickBox').innerHTML = `<h2 id="pickTitle">선수 추가</h2>
        <p class="m-help">명부에서 추가할 선수를 선택해 주세요. 투표에 없었지만 당일 참석한 회원도 같은 방법으로 추가합니다.</p>
        <input id="pickSearch" type="search" placeholder="이름 검색" autocomplete="off" value="${esc(filter)}">
        ${left.length ? `<div class="m-names qk-pick">${left.map(m => `<button type="button" data-pm="${esc(m.member)}">${m.number == null ? '' : `<small>${m.number}번</small>`}${esc(m.label)}</button>`).join('')}</div>`
          : `<p class="m-help qk-none">${have.size >= q.members.length ? '명부의 모든 선수가 이미 목록에 있습니다.' : '찾는 선수가 없습니다.'}</p>`}
        <button type="button" class="plainlink" id="pickClose">닫기</button>`;
      const s = $('pickSearch');
      s.oninput = () => {
        filter = s.value.trim(); const pos = s.selectionStart;
        draw(); const s2 = $('pickSearch'); s2.focus();
        try { s2.setSelectionRange(pos, pos); } catch (e) { /* search 칸이면 무시 */ }
      };
      $('pickBox').querySelectorAll('[data-pm]').forEach(b => b.onclick = () => {
        const m = q.members.find(x => x.member === b.dataset.pm); if (!m) return;
        q.players.push({ ...m, goals: 0, assists: 0, added: true });
        q.players.sort(qkOrder);
        S.qDirty = true;
        closePick(); drawQuick(); bindQuick();
        toast(`${m.label} 님을 목록에 추가했습니다.`);
      });
      $('pickClose').onclick = closePick;
      $('pickBox').focus();
    };
    $('pickSheet').hidden = false; document.body.style.overflow = 'hidden';
    draw();
  }
  $('pickSheet').addEventListener('click', e => { if (e.target.id === 'pickSheet') closePick(); });

  // ---------- 개인 기록 ----------
  async function showPlayer(name) {
    const p = new URLSearchParams(qs().slice(1)); p.set('name', name);
    const r = await api('GET', '/api/match-stats/player?' + p.toString());
    if (S.meta) S.meta.years = r.years; S.year = r.year || '';
    $('view').innerHTML = `<a class="m-back" href="#stats">← 기록 순위</a>
      <div class="b-card"><h2>${esc(r.label)} ${badge(r.mainPos)}</h2>
        <p>${r.apps}경기${r.w + r.d + r.l ? ` · ${r.w}승 ${r.d}무 ${r.l}패` : ''}${r.og ? ` · 자책골 ${r.og}` : ''}</p></div>
      ${filters()}
      <div class="m-big"><div><b>${r.goals}</b><span>골</span></div><div><b>${r.assists}</b><span>도움</span></div>
        <div><b>${r.minutes}</b><span>출전 시간(분)</span></div><div><b>${r.apps}</b><span>출전</span></div></div>
      <h3 class="b-h">출전 경기</h3>
      ${r.games.length ? r.games.map(g => `<a class="m-card" href="${g.quick ? '#quick/' + encodeURIComponent(g.date) : '#m/' + g.id}">
        <div class="t">${esc(g.title)} ${g.result ? `<span class="m-res ${g.result}">${{ W: '승', D: '무', L: '패' }[g.result]}</span>` : ''}</div>
        <div class="sub">${g.quick ? '' : `<span>${g.score[0]}:${g.score[1]}</span><span>${g.minutes}분</span>${g.pos.map(badge).join('')}`}
          ${tally(g.goals, g.assists) ? `<span>${tally(g.goals, g.assists)}</span>` : g.quick ? '<span>골·도움 기록 없음</span>' : ''}
          ${g.video ? '<span class="vid">하이라이트</span>' : ''}</div></a>`).join('')
        : '<p class="m-empty">이 기간에 출전한 경기가 없습니다.</p>'}`;
    bindFilters();
  }

  // ---------- 기록원 확인 ----------
  function setMode() {
    const chip = $('modeChip');
    chip.hidden = !S.auth;
    if (S.auth) { chip.textContent = `기록 모드 · ${S.auth.label}`; chip.className = 'b-chip live'; }
    $('recBtn').hidden = !!(S.auth && S.auth.auto);          // 로그인만으로 기록할 수 있으면 켜고 끌 것이 없다
    $('recBtn').textContent = S.auth ? '기록 모드 끝내기' : '기록하기';
  }
  $('recBtn').onclick = () => {
    if (S.auth) {
      S.auth = null; sessionStorage.removeItem('hl_rec'); setMode(); route(); toast('기록 모드를 끝냈습니다.');
      return;
    }
    // 구글로 로그인해 승인된 기록원이면 번호 없이 바로 기록 모드
    if (S.meta && S.meta.me) {
      S.auth = { login: true };
      api('POST', '/api/matches/auth', {}).then(r => {
        S.auth = { login: true, admin: false, canDeleteAll: !!(S.meta && S.meta.canDeleteAll), label: r.label };
        sessionStorage.setItem('hl_rec', JSON.stringify(S.auth));
        setMode(); route(); toast('기록 모드입니다.');
      }).catch(e => { S.auth = null; toast(e.message); });
      return;
    }
    const sel = $('recName');
    const recs = (S.meta && S.meta.recorders) || [];
    sel.innerHTML = recs.length
      ? recs.map(x => `<option value="${esc(x.v)}">${esc(x.label)}</option>`).join('')
      : '<option value="">지정된 기록원이 없습니다</option>';
    // 구글 로그인이 켜져 있으면 이름·번호로는 못 들어온다 — 로그인 안내와 총무 칸만 보인다
    const viaLogin = !!(S.meta && S.meta.login);
    $('recLoginRow').hidden = !viaLogin;
    $('recNameRow').hidden = viaLogin;
    $('recCodeRow').hidden = viaLogin || !(S.meta && S.meta.needCode);
    $('recCode').value = ''; $('recKey').value = ''; $('recErr').hidden = true;
    $('recSheet').hidden = false;
  };
  $('recCancel').onclick = () => { $('recSheet').hidden = true; };
  $('recGo').onclick = async () => {
    const key = $('recKey').value.trim();
    if (!key && S.meta && S.meta.login) { location.href = '/account.html?next=%2Fmatches.html'; return; }
    const cand = key ? { key } : { name: $('recName').value, code: $('recCode').value.replace(/\D/g, '') };
    if (!key && !cand.name) { $('recErr').textContent = '이름을 선택해 주세요.'; $('recErr').hidden = false; return; }
    const prev = S.auth; S.auth = cand;
    try {
      const r = await api('POST', '/api/matches/auth', {});
      S.auth = { ...cand, admin: r.admin, canDeleteAll: !!(S.meta && S.meta.canDeleteAll), label: r.label };
      sessionStorage.setItem('hl_rec', JSON.stringify(S.auth));
      $('recSheet').hidden = true; setMode(); route(); toast('기록 모드입니다.');
    } catch (e) {
      S.auth = prev;
      $('recErr').textContent = e.message; $('recErr').hidden = false;
    }
  };

  // ---------- 시작 ----------
  // 하단 탭 — 메인 화면과 같은 바. 지금 있는 화면(경기 기록)이 활성이고, 나머지는 메인의 갈래로 간다.
  if (window.Frames && $('frTabs')) $('frTabs').innerHTML = window.Frames.pageTabs('matches');
  async function loadMeta() { 
    S.meta = await api('GET', '/api/matches/meta');
    // 로그인한 기록원은 따로 「기록하기」를 누르지 않아도 된다
    if (S.meta.login && !(S.auth && S.auth.key)) S.auth = S.meta.can ? { login: true, auto: true, admin: false, canDeleteAll: !!S.meta.canDeleteAll, label: label(S.meta.me) } : null;
  }
  loadMeta().then(() => { setMode(); route(); })
    .catch(e => { $('loadErr').textContent = e.message; $('loadErr').hidden = false; });
})();
