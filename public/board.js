// 자체전 포메이션 보드 화면.
//   ① 내 포지션  회원이 자기 자리를 1~3개 고른다. 활동 회원은 밝게, 휴면은 어둡게.
//   ② 팀 구성    일요일에 두 감독이 감독 모드로 들어와 한 명씩 번갈아 고른다(연령대 비율 맞춤) → 최종 확정.
//   ③ 포메이션   정해진 전술에서 출발해 말을 어디로든 끌어 놓는다. 보기는 누구나, 짜기는 그 팀 감독만.
(() => {
  const C = window.BoardCore;
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const p2 = n => String(n).padStart(2, '0');
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

  // 저장소가 막힌 브라우저(사생활 보호 모드 등)에서도 화면은 떠야 한다.
  const ss = {
    get(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* 무시 */ } },
    del(k) { try { sessionStorage.removeItem(k); } catch (e) { /* 무시 */ } },
  };

  const POS = C.POS_BY;
  const GCLS = { 골키퍼: 'g-gk', 수비: 'g-df', 미드필드: 'g-mf', 공격: 'g-fw' };
  const GROUPS = ['골키퍼', '수비', '미드필드', '공격'];
  const gOf = id => GCLS[POS[id].group];
  const splitLabel = l => { const m = /^(.*?)\s*\((.*)\)\s*$/.exec(l); return m ? [m[1], m[2]] : [l, '']; };
  const badges = pos => pos && pos.length
    ? `<span class="pbs">${pos.map((p, i) => `<i class="pb ${gOf(p)}${i ? ' s' : ''}" title="${POS[p].name}">${C.POS_CODE[p]}</i>`).join('')}</span>`
    : '<span class="nopos">미입력</span>';
  const hm = iso => {
    const t = new Date(iso);
    return `${t.getMonth() + 1}/${t.getDate()} ${p2(t.getHours())}:${p2(t.getMinutes())}`;
  };

  const S = {
    data: null, byV: {}, tab: 'pos',
    show: 'all', posFilter: '', poolFilter: '',
    me: null,                         // 감독 로그인 {name, code} — 구글 로그인이 켜져 있으면 {name}만
    loginMe: null,                    // 구글 로그인한 승인 회원 이름 (로그인이 켜져 있을 때)
    admin: ss.get('kitKey') || '',    // 투표 집계 화면과 같은 열쇠를 쓴다
    adminOk: false, actTeam: 0,
    full: false, as: '총무',          // full: 총무·회장(모든 조작) · 아니면 감독 직책(두 팀의 명단·포메이션만)
    caps: [], roster: false,          // 로그인한 분의 권한 · 선수 명단을 고치는 중인지
    mine: null,                       // 내 팀의 이번 라운드 지명 상태
    team: 0, teamInit: false,
    fm: [null, null], dirty: [false, false], ver: [0, 0], chain: [Promise.resolve(), Promise.resolve()],
    timers: [null, null], sel: null, busy: 0,
  };
  try { S.me = JSON.parse(ss.get('boardCoach') || 'null'); } catch (e) { S.me = null; }

  // 회원 페이지의 「감독」 탭 안에 들어갈 때 쓰는 모드. 감독·총무 로그인은 부모 페이지가
  // sessionStorage(boardCoach / kitKey)에 미리 넣어 두므로 여기서 다시 묻지 않는다.
  //   ?embed=1  머리글·바닥글·감독 나가기를 감춘다    ?tab=pos|draft|form  처음 탭
  //   ?team=0|1 총무가 한 팀을 대신 조작할 때 볼 팀
  const QS = new URLSearchParams(location.search);
  const EMBED = QS.get('embed') === '1';
  if (EMBED) document.body.classList.add('embed');
  if (['pos', 'draft', 'form'].includes(QS.get('tab'))) S.tab = QS.get('tab');
  if (QS.get('team') === '0' || QS.get('team') === '1') {
    S.actTeam = S.team = +QS.get('team'); S.teamInit = true;
  }

  // isAdmin: 두 팀을 모두 고칠 수 있다(총무·회장·감독 직책). isFull: 그 밖의 조작(시작·마감·대신 뽑기)까지 한다.
  const isAdmin = () => !!(S.admin && S.adminOk);
  const isFull = () => isAdmin() && S.full;
  // 구글 로그인이 켜져 있으면 감독·회원 확인은 로그인으로 한다(번호를 묻지 않는다).
  const loginOn = () => !!(S.data && S.data.login);
  const toLogin = () => { location.href = '/account.html?next=' + encodeURIComponent(location.pathname + location.search); };
  async function readLogin() {
    try {
      const r = await fetch('/api/auth/me', { cache: 'no-store' });
      const j = await r.json();
      const a = j && j.me;
      S.loginMe = a && a.status === 'approved' ? (a.member || a.name) : null;
      S.caps = (a && a.caps) || [];
    } catch (e) { S.loginMe = null; }
  }
  // 이 이름이 감독이거나 위임받은 팀. 아니면 -1. 위임받은 분은 그 팀의 감독과 같은 일을 한다.
  const teamOfName = (d, n) => {
    const c = d.coaches.findIndex(x => x && x.v === n);
    if (c >= 0) return c;
    const dl = d.delegates || [[], []];
    return dl[0].some(x => x.v === n) ? 0 : dl[1].some(x => x.v === n) ? 1 : -1;
  };
  const coachTeam = () => (S.data && S.me ? teamOfName(S.data, S.me.name) : -1);
  // 진짜 감독인가 (위임받은 분이 아니라). 위임·해제는 진짜 감독과 총무만 한다.
  const isRealCoach = () => !!(S.data && S.me && S.data.coaches.some(x => x && x.v === S.me.name));
  const actTeam = () => (isAdmin() && !isFull() ? Math.max(coachTeam(), 0) : isAdmin()
    ? (S.data && S.data.phase === 'draft' && S.data.turn != null ? S.data.turn : S.actTeam)
    : coachTeam());
  const canEdit = t => isAdmin() || coachTeam() === t;
  const lab = v => (S.byV[v] ? S.byV[v].label : v);
  const kq = () => '?key=' + encodeURIComponent(S.admin);

  // ---------- 통신 ----------
  async function api(path, body) {
    const opt = body === undefined ? { cache: 'no-store' } : {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    };
    const r = await fetch(path, opt);
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && j.login && body === undefined && !EMBED) location.replace('/');      // 로그인하지 않으면 볼 수 없다
    if (!r.ok) { const e = new Error(j.error || '요청이 실패했습니다.'); e.status = r.status; throw e; }
    return j;
  }
  // 감독 요청: 총무 열쇠가 있으면 열쇠로, 아니면 이름+번호로 매번 확인받는다.
  function coachCall(path, extra, team) {
    // 감독 직책은 명단·포메이션만 두 팀 다 된다. 뽑기·확정·위임은 그 팀 감독 본인으로 한다.
    if (isFull() || (isAdmin() && /\/(mine|formation|publish|name)$/.test(path))) return api(path + kq(), { ...extra, team });
    if (loginOn()) return api(path, { ...extra });          // 로그인 쿠키로 확인
    return api(path, { ...extra, name: S.me.name, code: S.me.code });
  }

  let toastTimer = null;
  function toast(msg) {
    const el = $('toast'); el.textContent = msg; el.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
  }

  // ---------- 불러오기 ----------
  async function load() {
    try {
      const d = await api('/api/board');
      S.data = d;
      S.byV = Object.fromEntries(d.members.map(m => [m.v, m]));
      if (d.login) {
        if (S.loginMe === null && !S.loginRead) { S.loginRead = true; await readLogin(); }
        S.me = S.loginMe ? { name: S.loginMe } : null;       // 감독인지는 coachTeam()이 이름으로 본다
      }
      if (!S.teamInit) { S.teamInit = true; const ct = coachTeam(); if (ct >= 0) S.team = ct; }
      if (!d.login && S.me && coachTeam() < 0 && d.phase !== 'setup') logoutCoach(true);
      $('loadErr').hidden = true;
      await refreshMine();
      // 내가 짜는 팀은 저장해 둔 것을, 나머지는 게시된 것을 보여준다
      for (let t = 0; t < 2; t++) {
        if (S.dirty[t]) continue;
        const f = (S.mine && S.mine.drafts && S.mine.drafts[t]) || d.formation[t];
        S.fm[t] = { id: f.id, pieces: JSON.parse(JSON.stringify(f.pieces)), note: f.note || '', at: f.at };
      }
      // 바뀐 게 없으면 다시 그리지 않는다 — 눌렀다 떼는 사이에 버튼이 새로 만들어져 클릭이 사라지는 걸 막는다.
      const sig = JSON.stringify([d, S.mine, isAdmin(), S.actTeam, S.me && S.me.name, S.dirty]);
      if (sig === S.sig) return;
      S.sig = sig;
      render();
    } catch (e) {
      $('loadErr').textContent = e.message || '불러오지 못했습니다.';
      $('loadErr').hidden = false;
      $('phase').textContent = '연결 안 됨';
    }
  }

  async function refreshMine() {
    S.mine = null;
    if (!S.data || S.data.phase === 'setup') return;
    const t = actTeam();
    if (t < 0) return;
    try {
      S.mine = await coachCall('/api/board/mine', {}, t);
      if (isAdmin() && !isFull() && coachTeam() < 0) S.mine.myTurn = S.mine.canUndo = false;     // 이번 자체전 감독이 아니면 뽑지는 않는다
    }
    catch (e) { if (e.status === 403 && !isAdmin()) logoutCoach(true); }
  }

  function logoutCoach(quiet) {
    if (loginOn()) { S.mine = null; return; }            // 로그인 상태는 계정 화면에서 바꾼다
    S.me = null; ss.del('boardCoach'); S.mine = null;
    if (!quiet) toast('로그아웃했습니다.');
  }

  // ---------- 그리기 ----------
  function render() {
    if (!S.data) return;
    const d = S.data;
    const chip = $('phase');
    chip.className = 'b-chip' + (d.phase === 'draft' || d.phase === 'review' ? ' live' : d.phase === 'done' ? ' done' : '');
    chip.textContent = d.phase === 'draft' ? `팀 구성 중 · ${d.picks + 1}번째`
      : d.phase === 'review' ? '확정 대기' : d.phase === 'done' ? '팀 확정' : '준비 중';
    $('modeTag').hidden = !isAdmin();
    $('modeTag').textContent = `${S.as} 모드`;
    $('adminBtn').hidden = isAdmin() && !isFull();       // 감독 직책에는 총무 메뉴가 없다
    document.querySelectorAll('.b-tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
    for (const k of ['pos', 'draft', 'form']) $('pane-' + k).classList.toggle('on', S.tab === k);
    if (S.tab === 'pos') renderPos();
    else if (S.tab === 'draft') renderDraft();
    else renderForm();
  }

  // ===== ① 포지션 =====
  function memHtml(m) {
    const [main, sub] = splitLabel(m.label);
    const g = m.pos ? gOf(m.pos[0]) : '';
    const cls = (m.active ? 'act' : 'off') + (m.active && !m.pos ? ' none' : '') + (m.active && g ? ' ' + g : '');
    return `<button type="button" class="b-mem ${cls}" data-act="mem" data-v="${esc(m.v)}"
        aria-label="${esc(m.label)}${m.active ? '' : ' (휴면)'}">
      <span class="ic"><b>${esc(main)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>
      ${m.active ? badges(m.pos) : '<span class="tag">휴면</span>'}</button>`;
  }

  // 포지션 입력 기간 안내
  const dayLabel = iso => {
    const t = new Date(iso);
    return `${t.getMonth() + 1}/${t.getDate()}(${'일월화수목금토'[t.getDay()]}) ${p2(t.getHours())}:${p2(t.getMinutes())}`;
  };
  function windowBanner(d) {
    const w = d.window || {};
    const range = w.from || w.to ? `${w.from ? dayLabel(w.from) : '지금'} ~ ${w.to ? dayLabel(w.to) : '제한 없음'}` : '';
    if (d.positionsState === 'before')
      return `<div class="b-strip warn"><span>아직 입력 기간이 아닙니다. <b>${range}</b>${isFull() ? ' (총무는 지금도 입력할 수 있습니다)' : ''}</span></div>`;
    if (d.positionsState === 'after')
      return `<div class="b-strip warn"><span>포지션 입력이 마감되었습니다. (${range})${isFull() ? ' 총무는 지금도 수정할 수 있습니다.' : ''}</span></div>`;
    return range ? `<div class="b-strip"><span>지금 입력할 수 있습니다. 마감 <b>${w.to ? dayLabel(w.to) : '없음'}</b></span></div>` : '';
  }

  function renderPos() {
    const d = S.data, ms = d.members;
    const act = ms.filter(m => m.active), off = ms.filter(m => !m.active);
    const filled = act.filter(m => m.pos).length;
    const count = id => act.filter(m => C.posIndex(m.pos, id) >= 0).length;

    let list = ms.filter(m => S.show === 'all' || (S.show === 'act' ? m.active : !m.active));
    if (S.posFilter) {
      list = list.filter(m => C.posIndex(m.pos, S.posFilter) >= 0)
        .sort((a, b) => C.posIndex(a.pos, S.posFilter) - C.posIndex(b.pos, S.posFilter));
    } else {
      list = [...list].sort((a, b) => (b.active - a.active));
    }

    $('pane-pos').innerHTML = windowBanner(d) + `
      <div class="b-card">
        <h2>내 포지션 입력</h2>
        <p>아래에서 <b>본인 아이콘</b>을 눌러 가능한 포지션을 1~3개 선택해 주세요.
           감독들이 일요일에 이 결과를 보고 팀을 구성합니다. 다시 눌러 수정하면 마지막 선택이 반영됩니다.</p>
        <div class="b-legend">
          <span><i class="dot on"></i>활동 회원 (밝게)</span><span><i class="dot off"></i>휴면 (어둡게 · 지명 대상 아님)</span>
          <span><i class="dot none"></i>미입력</span>
        </div>
        <p class="b-keys">밝은 아이콘의 색은 <b style="background:var(--gk)">GK</b><b style="background:var(--df)">수비</b><b style="background:var(--mf)">미드</b><b style="background:var(--fw)">공격</b> 주 포지션을 뜻합니다.</p>
      </div>
      <div class="b-prog">활동 회원 ${act.length}명 중 <b>${filled}명</b>이 입력했습니다
        <div class="b-bar2"><i style="width:${act.length ? Math.round(filled / act.length * 100) : 0}%"></i></div></div>
      <div class="b-seg">
        <button type="button" data-act="show" data-s="all" class="${S.show === 'all' ? 'on' : ''}">전체 ${ms.length}</button>
        <button type="button" data-act="show" data-s="act" class="${S.show === 'act' ? 'on' : ''}">활동 ${act.length}</button>
        <button type="button" data-act="show" data-s="off" class="${S.show === 'off' ? 'on' : ''}">휴면 ${off.length}</button>
      </div>
      <div class="b-poschips" aria-label="포지션별 보기">
        ${C.POSITIONS.map(p => `<button type="button" data-act="pf" data-p="${p.id}"
          class="b-pc${S.posFilter === p.id ? ' on' : ''}"><i class="pb ${gOf(p.id)}" title="${p.name}">${C.POS_CODE[p.id]}</i><b>${count(p.id)}</b></button>`).join('')}
      </div>
      ${list.length ? `<div class="b-grid">${list.map(memHtml).join('')}</div>`
        : '<p class="b-empty">조건에 맞는 회원이 없습니다.</p>'}`;
  }

  // 포지션 고르기 시트
  let ps = null;
  function openPos(v) {
    const m = S.byV[v]; if (!m) return;
    if (!S.data.positionsOpen && !isFull()) { toast(S.data.positionsState === 'before' ? '아직 입력 기간이 아닙니다.' : '포지션 입력이 마감되었습니다.'); return; }
    if (loginOn() && !isFull()) {
      if (!S.loginMe) { toast('구글로 로그인한 뒤 본인 포지션을 선택할 수 있습니다.'); return; }
      if (v !== S.loginMe) { toast('본인 포지션만 선택할 수 있습니다.'); return; }
    }
    ps = { v, sel: (m.pos || []).filter(p => !C.isEither(p)), split: (m.pos || []).filter(C.isEither), foot: m.foot || '' };
    $('psTitle').textContent = `${m.label} 님의 포지션`;
    $('psCode').value = '';
    $('psAuth').hidden = !(S.data.needCode && !isFull());
    $('psErr').hidden = true; $('psForce').hidden = true; $('psSave').disabled = false;
    $('psAdmin').hidden = !isFull();
    $('psToggle').textContent = m.active ? '휴면으로 표시' : '활동으로 표시';
    $('psClear').hidden = !m.pos;
    buildPosGrid();
    $('posSheet').hidden = false; document.body.style.overflow = 'hidden'; S.busy++;
  }
  function closePos() {
    if ($('posSheet').hidden) return;
    $('posSheet').hidden = true; document.body.style.overflow = ''; S.busy = Math.max(0, S.busy - 1); ps = null;
  }
  function buildPosGrid() {
    $('psGrid').innerHTML = (ps.split.length ? `<p class="b-split">전에 선택한 ${ps.split.map(p => POS[p].name).join('·')} 자리가 좌우로 나뉘었습니다. 다시 선택해 주세요.</p>` : '') + GROUPS.map(g => `<div class="b-pg"><h5>${g}</h5><div>
      ${C.POSITIONS.filter(p => p.group === g).map(p => {
        const at = ps.sel.indexOf(p.id);
        return `<button type="button" class="b-pbtn ${gOf(p.id)}${at >= 0 ? ' on' : ''}" data-p="${p.id}">
          <span class="rk">${at + 1}</span><b>${C.POS_CODE[p.id]}</b><small>${p.name}</small></button>`;
      }).join('')}</div></div>`).join('') +
      `<div class="b-pg"><h5>주발</h5><div class="b-feet">
        ${C.FEET.map(f => `<button type="button" class="b-fbtn${ps.foot === f.id ? ' on' : ''}" data-f="${f.id}">${f.name}</button>`).join('')}
      </div></div>`;
  }
  function psError(msg) { $('psErr').textContent = msg; $('psErr').hidden = !msg; }
  async function savePos(force) {
    if (!ps.sel.length) return psError('포지션을 1개 이상 선택해 주세요.');
    const code = $('psCode').value.trim();
    if (S.data.needCode && !isFull() && !/^\d{4}$/.test(code)) return psError('전화번호 뒷 4자리를 입력해 주세요.');
    psError(''); $('psSave').disabled = true; $('psForce').disabled = true;
    try {
      const j = await api('/api/board/positions' + (isFull() ? kq() : ''),
        { member: ps.v, positions: ps.sel, foot: ps.foot || null, code, confirm: force === true });
      if (j.mismatch) {
        psError('입력하신 번호가 기존 기록과 다릅니다. 다시 확인해 주세요. 맞는 번호라면 아래 버튼으로 그대로 저장할 수 있습니다.');
        $('psForce').hidden = false;
        return;
      }
      const who = lab(ps.v);
      closePos(); toast(`${who} 님 포지션을 저장했습니다.`); load();
    } catch (e) { psError(e.message); }
    finally { $('psSave').disabled = false; $('psForce').disabled = false; }
  }

  // ===== ② 팀 구성 =====
  const ruleHtml = d => `
    <details class="b-card b-rule"><summary>선택 규칙 안내</summary><ol>
      <li>일요일 경기에서 두 감독이 <b>감독 모드</b>로 들어와 <b>한 명씩 번갈아</b> 선택합니다. 선공은 추첨(또는 총무 지정)입니다.</li>
      ${d.ageOn ? `<li><b>연령대 비율</b>을 맞춥니다. 활동 회원 전체의 연령대 비율을 두 팀이 똑같이 나눠 갖도록, 한 팀이 한 연령대에서
        가져갈 수 있는 인원은 그 연령대 활동 회원의 절반(홀수면 올림)까지입니다. 팀 인원도 한 명 넘게 차이 나지 않게 같이 맞춥니다.</li>
      <li>선택할 수 있는 선수가 없는 감독은 차례를 건너뜁니다.</li>` : ''}
      <li>모두 선택하면 두 감독이 각각 <b>최종 확정</b>을 누릅니다. 둘 다 확정하면 팀이 잠깁니다.</li>
      <li>방금 선택한 선수는 상대 감독이 선택하기 전이면 되돌릴 수 있습니다.</li>
    </ol></details>`;

  function coachStrip(d) {
    if (!d.coaches[0]) return '';
    if (isAdmin() && !isFull())
      return `<div class="b-strip coach"><span>감독 모드 · 두 팀의 선수 명단과 포메이션을 수정할 수 있습니다</span></div>`;
    if (isAdmin()) {
      const note = d.phase === 'draft' ? `지금 ${d.names[d.turn]} 차례를 대신 조작합니다` : '모든 화면을 볼 수 있고 두 팀을 대신 조작할 수 있습니다';
      return `<div class="b-strip warn"><span>${S.as} 모드 — ${esc(note)}</span></div>`;
    }
    const t = coachTeam();
    if (t >= 0) {
      return `<div class="b-strip coach" style="--tc:${d.colors[t]}"><span>✓ ${isRealCoach() ? '감독' : '보조 감독(위임)'} 모드 · ${esc(d.names[t])} ${esc(lab(S.me.name))}님</span>
        ${EMBED || d.login ? '' : '<button type="button" class="b-mini" data-act="logout">나가기</button>'}</div>`;
    }
    if (EMBED) return '';          // 임베드에서는 감독 로그인을 다시 묻지 않는다
    if (d.login) {
      return S.loginMe ? '' : `<div class="b-strip"><span>감독이나 본인 포지션은 구글로 로그인한 뒤 변경할 수 있습니다.</span>
      <button type="button" class="b-mini pri" data-act="googleLogin">로그인</button></div>`;
    }
    return `<div class="b-strip"><span>감독 모드로 들어가기</span>
      <button type="button" class="b-mini pri" data-act="coachLogin">감독 모드</button></div>`;
  }

  const fixedOf = d => d.fixed || [[], []];
  const isFixed = (d, v) => fixedOf(d).some(l => l.includes(v));
  // 메모에서 붙여넣은 이름을 명부의 회원으로 바꾼다. 같은 이름이 둘이면 활동 회원이 한 명일 때만 그 회원으로 본다.
  function readNames(text) {
    const out = [], bad = [];
    for (const w of String(text).split(/[\s,·]+/).filter(Boolean)) {
      const ms = S.data.members;
      let hit = ms.filter(m => m.v === w || m.label === w);
      if (!hit.length) hit = ms.filter(m => m.v.replace(/[A-Z]$/, '') === w);
      if (hit.length > 1) hit = hit.filter(m => m.active);
      if (hit.length === 1) out.push(hit[0].v); else bad.push(w);
    }
    return { out, bad };
  }

  const bandTag = v => (S.mine && S.mine.bands && S.mine.bands[v]) ? `<i class="bandtag">${esc(S.mine.bands[v])}</i>` : '';

  function teamCard(d, t) {
    const members = d.teams[t];
    // 포메이션을 짠 팀이면 스타팅은 이름 왼쪽에 초록불, 나머지는 빈 동그라미 — 말로 가르지 않는다.
    const started = new Set(Object.keys(((d.formation || [])[t] || {}).pieces || {}));
    const rows = members.map(v => {
      const m = S.byV[v] || { label: v, pos: null };
      const isCo = d.coaches[t] && d.coaches[t].v === v;
      return `<li>${started.size ? `<i class="sdot${started.has(v) ? ' on' : ''}"></i>` : ''}<span class="nm1">${esc(m.label)}</span>${isCo ? '<span class="co">감독</span>' : isFixed(d, v) ? '<span class="fx">고정</span>' : ''}${bandTag(v)}
        ${badges(m.pos)}${isFull() && !isCo && !isFixed(d, v) && d.phase === 'draft' ? `<button type="button" class="x" data-act="release" data-v="${esc(v)}">선택 취소</button>` : ''}</li>`;
    }).join('');
    const turn = d.phase === 'draft' && d.turn === t ? ' turn' : '';
    return `<div class="b-team${turn}" style="--tc:${d.colors[t]}">
      <h3>${esc(d.names[t])}${turn ? ' <em class="now">선택 중</em>' : ''}<small>${d.coaches[t] ? `감독 ${esc(d.coaches[t].label)} · ` : ''}${members.length}명</small></h3>
      ${rows ? `<ul>${rows}</ul>` : '<p class="none">아직 팀원이 없습니다.</p>'}</div>`;
  }

  // 연령대별 두 팀 인원 — 감독·총무에게만 보인다(서버가 감독 요청에만 내려준다).
  function balanceCard(d) {
    const m = S.mine;
    if (!m || !m.balance || d.phase === 'done') return '';
    const on = m.ageOn;
    const rows = m.balance.map(r => {
      const full = [0, 1].map(t => r.counts[t] >= r.cap);
      return `<tr><th>${esc(r.band)}</th><td>${r.total}</td><td>${r.cap}</td>
        <td class="${full[0] ? 'full' : ''}">${r.counts[0]}</td><td class="${full[1] ? 'full' : ''}">${r.counts[1]}</td></tr>`;
    }).join('');
    return `<details class="b-card b-bal"${on ? ' open' : ''}><summary>연령대 비율 ${on ? '' : '(맞춤 꺼짐)'}</summary>
      <table><thead><tr><th>연령대</th><th>활동</th><th>정원</th><th style="color:${d.colors[0]}">${esc(d.names[0])}</th><th style="color:${d.colors[1]}">${esc(d.names[1])}</th></tr></thead>
      <tbody>${rows}</tbody></table>
      <p class="b-balnote">정원 = 활동 회원의 절반(홀수면 올림). 정원이 찬 칸은 굵게 표시됩니다. 인원을 맞추기 위해 홀수 연령대의 "한 명 더"는 팀당 ${m.extra.max}곳까지입니다.</p></details>`;
  }

  function renderDraft() {
    const d = S.data;
    const t = actTeam();
    const mine = S.mine;
    const poolSet = d.pool;
    const fx = fixedOf(d);
    const activeN = d.members.filter(m => m.active).length;
    let status = '';

    if (d.phase === 'setup') {
      status = `<div class="b-card"><h2>일요일에 열립니다</h2>
        <p>${d.coaches[0]
          ? `감독이 정해졌습니다. <b>${esc(d.names[0])}</b> ${esc(d.coaches[0].label)} · <b>${esc(d.names[1])}</b> ${esc(d.coaches[1].label)}.`
          : '아직 감독이 정해지지 않았습니다.'}
           일요일 경기에서 두 감독이 감독 모드로 들어와 한 명씩 번갈아 팀을 구성합니다.</p>
        ${fx.flat().length ? `<p>고정팀 ${fx.flat().length}명을 제외한 <b>${poolSet.length}명</b>이 선택 대상입니다.</p>` : ''}
        <p>그 전에 <b>① 내 포지션</b>에서 포지션을 입력해 주세요. 활동 회원 ${activeN}명 중 ${d.members.filter(m => m.active && m.pos).length}명이 입력했습니다.</p></div>`;
    } else if (d.phase === 'draft') {
      const mt = mine && mine.myTurn;
      status = `<div class="b-card turn${mt ? ' myturn' : ''}"><h2>${d.picks + 1}번째 선택 — ${esc(d.names[d.turn])} 차례</h2>
        <p>${mt ? '<b>지금 내 차례입니다.</b> 아래 남은 선수에서 한 명을 선택해 주세요.'
          : `${esc(d.coaches[d.turn].label)} 감독이 선택하는 중입니다. 남은 선수 ${poolSet.length}명.`}</p>
        <div class="b-round">${[0, 1].map(i => `<div class="b-co${d.turn === i ? ' ok' : ''}" style="--tc:${d.colors[i]}"><small>${esc(d.names[i])}${d.first === i ? ' · 선공' : ''}</small>
          <b>${esc(d.coaches[i].label)}</b><em>${d.turn === i ? '선택 중' : '대기'} · ${d.teams[i].length}명</em></div>`).join('')}</div>
        ${mine && mine.canUndo ? `<button type="button" class="ghost" data-act="undo" style="margin-top:12px">방금 선택한 선수 되돌리기</button>` : ''}</div>`;
    } else if (d.phase === 'review') {
      const btns = [0, 1].map(i => {
        const can = isFull() || coachTeam() === i;
        return `<div class="b-co${d.confirmed[i] ? ' ok' : ''}" style="--tc:${d.colors[i]}"><small>${esc(d.names[i])}</small>
          <b>${esc(d.coaches[i].label)}</b><em>${d.confirmed[i] ? '확정 ✓' : '확정 전'} · ${d.teams[i].length}명</em>
          ${can ? `<button type="button" class="b-mini ${d.confirmed[i] ? '' : 'pri'}" data-act="confirm" data-t="${i}" data-v="${d.confirmed[i] ? 0 : 1}" style="margin-top:8px">${d.confirmed[i] ? '확정 취소' : '최종 확정'}</button>` : ''}</div>`;
      }).join('');
      status = `<div class="b-card turn"><h2>선택이 완료되었습니다</h2>
        <p>팀을 확인하고 두 감독이 각각 <b>최종 확정</b>을 누르면 팀이 잠깁니다.${poolSet.length ? ` (팀이 없는 활동 회원 ${poolSet.length}명)` : ''}</p>
        <div class="b-round">${btns}</div>
        ${mine && mine.canUndo ? `<button type="button" class="ghost" data-act="undo" style="margin-top:12px">방금 선택한 선수 되돌리기</button>` : ''}</div>`;
    } else {
      status = `<div class="b-card"><h2>팀이 확정되었습니다</h2>
        <p>${esc(d.names[0])} ${d.teams[0].length}명 · ${esc(d.names[1])} ${d.teams[1].length}명.
           <b>③ 포메이션</b> 탭에서 감독이 구성한 라인업을 볼 수 있습니다.</p></div>`;
    }

    if (S.roster && isAdmin() && d.phase !== 'setup') {
      $('pane-draft').innerHTML = coachStrip(d) + rosterEdit(d);
      return;
    }
    const editBtn = isAdmin() && d.phase !== 'setup'
      ? '<button type="button" class="ghost b-editbtn" data-act="roster" data-on="1">선수 명단 수정</button>' : '';
    // 시작 전에는 고정팀만 미리 보여준다.
    const pre = { ...d, teams: [0, 1].map(t => [d.coaches[t] && d.coaches[t].v, ...fx[t]].filter(Boolean)) };
    const teams = d.phase === 'setup' ? (fx.flat().length ? `<div class="b-teams">${teamCard(pre, 0)}${teamCard(pre, 1)}</div>` : '') : editBtn + `<div class="b-teams">${teamCard(d, 0)}${teamCard(d, 1)}</div>`;

    // 남은 선수
    let pool = '';
    if (d.phase === 'draft' || (d.phase === 'review' && poolSet.length)) {
      let list = poolSet.map(v => S.byV[v]).filter(Boolean);
      if (S.poolFilter) {
        list = list.filter(m => C.posIndex(m.pos, S.poolFilter) >= 0)
          .sort((a, b) => C.posIndex(a.pos, S.poolFilter) - C.posIndex(b.pos, S.poolFilter));
      } else {
        list = [...list].sort((a, b) => (!!b.pos - !!a.pos));
      }
      const myTurn = d.phase === 'draft' && mine && mine.myTurn;
      const rows = list.map(m => {
        const [main, sub] = splitLabel(m.label);
        const why = mine && mine.blocked && mine.blocked[m.v];
        let btn = '';
        if (myTurn) {
          btn = why
            ? `<span class="blockedtag">${why === 'band' ? '정원 참' : '인원 균형'}</span>`
            : `<button type="button" class="b-mini pri" data-act="pick" data-v="${esc(m.v)}">선택</button>`;
        }
        return `<div class="b-row${why && myTurn ? ' dim' : ''}">
          <span class="ic"><b>${esc(main)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>
          <div class="who"><b>${esc(m.label)}</b>${bandTag(m.v)}${badges(m.pos)}</div>${btn}</div>`;
      }).join('');
      pool = `<h2 class="b-h">남은 선수 <small>${poolSet.length}명${S.poolFilter ? ` · ${C.POS_CODE[S.poolFilter]} 보기` : ''}</small></h2>
        <div class="b-poschips">
          <button type="button" data-act="pool" data-p="" class="b-pc${S.poolFilter ? '' : ' on'}">전체</button>
          ${C.POSITIONS.map(p => `<button type="button" data-act="pool" data-p="${p.id}"
            class="b-pc${S.poolFilter === p.id ? ' on' : ''}"><i class="pb ${gOf(p.id)}" title="${p.name}">${C.POS_CODE[p.id]}</i></button>`).join('')}
        </div>
        ${rows ? `<div class="b-pool">${rows}</div>` : '<p class="b-empty">조건에 맞는 선수가 없습니다.</p>'}`;
    }

    const logs = d.log.length ? `<details class="b-card"><summary style="cursor:pointer;font-weight:900;font-size:14px">진행 기록 (${d.log.length})</summary>
      <ul class="b-log">${d.log.map(l => `<li><time>${hm(l.t)}</time><span class="${l.kind}">${esc(l.text)}</span></li>`).join('')}</ul></details>` : '';

    $('pane-draft').innerHTML = coachStrip(d) + status + balanceCard(d) + (d.phase === 'setup' ? '' : ruleHtml(d)) + teams + pool +
      (d.phase === 'setup' ? ruleHtml(d) : '') + `<div style="height:14px"></div>` + logs;
  }

  // 선수 명단 고치기: 두 팀과 남은 회원을 한 줄씩 놓고, 팀을 옮기거나 빼거나 넣는다. 누르면 바로 저장된다.
  function rosterEdit(d) {
    const row = (v, btns) => {
      const m = S.byV[v] || { label: v, pos: null };
      return `<div class="b-row"><div class="who"><b>${esc(m.label)}</b>${bandTag(v)}${badges(m.pos)}</div>${btns}</div>`;
    };
    const to = (v, t, txt) => `<button type="button" class="b-mini" data-act="move" data-v="${esc(v)}" data-to="${t}"${t === '' ? '' : ` style="border-color:${d.colors[t]}"`}>${esc(txt)}</button>`;
    const sec = t => `<h2 class="b-h">${esc(d.names[t])} <small>${d.teams[t].length}명</small></h2><div class="b-pool">${
      d.teams[t].map(v => row(v, d.coaches[t] && d.coaches[t].v === v ? '<span class="nopos">감독</span>'
        : to(v, 1 - t, '→ ' + d.names[1 - t]) + to(v, '', '제외'))).join('')}</div>`;
    const by = (a, b) => lab(a).localeCompare(lab(b), 'ko');
    return `<div class="b-card"><h2>선수 명단 수정</h2><p>누르는 즉시 저장되고 회원 화면의 명단도 바뀝니다. 팀을 옮긴 선수는 후보로 들어가니, 포메이션에서 자리를 정하고 다시 게시해 주세요.</p>
        <button type="button" class="primary b-editbtn" data-act="roster" data-on="0">수정 완료</button></div>`
      + sec(0) + sec(1) + `<h2 class="b-h">팀이 없는 활동 회원 <small>${d.pool.length}명</small></h2>${
        d.pool.length ? `<div class="b-pool">${[...d.pool].sort(by).map(v => row(v, to(v, 0, d.names[0]) + to(v, 1, d.names[1]))).join('')}</div>`
          : '<p class="b-empty">모두 팀에 들어가 있습니다.</p>'}`;
  }
  async function movePlayer(v, to) {
    try {
      await api('/api/board/admin/move' + kq(), { player: v, to: to === '' ? null : +to });
      toast(to === '' ? `${lab(v)} 님을 팀에서 제외했습니다.` : `${lab(v)} 님을 ${S.data.names[+to]}에 추가했습니다.`);
    } catch (e) { toast(e.message); }
    S.sig = null;
    await load();
  }

  // 감독 모드 동작. 총무는 지금 차례인 팀을 대신한다.
  async function coachDo(path, extra, okMsg) {
    try {
      const j = await coachCall(path, extra, actTeam());
      S.mine = j;
      if (okMsg) toast(okMsg);
    } catch (e) { toast(e.message); }
    S.sig = null;
    load();
  }
  const pickPlayer = v => coachDo('/api/board/pick', { player: v }, `${lab(v)} 님을 선택했습니다.`);

  // 감독 확인 시트
  let csPick = '';
  function openCoach() {
    const d = S.data;
    csPick = '';
    const who = [];
    [0, 1].forEach(t => {
      who.push({ v: d.coaches[t].v, label: d.coaches[t].label, sub: `${d.names[t]} 감독` });
      ((d.delegates || [[], []])[t] || []).forEach(x => who.push({ v: x.v, label: x.label, sub: `${d.names[t]} 위임` }));
    });
    $('csWho').innerHTML = who.map(x => `<button type="button" data-n="${esc(x.v)}">
      ${esc(x.label)}<small>${esc(x.sub)}</small></button>`).join('');
    $('csCode').value = ''; $('csErr').hidden = true;
    $('coachSheet').hidden = false; document.body.style.overflow = 'hidden'; S.busy++;
  }
  function closeCoach() {
    if ($('coachSheet').hidden) return;
    $('coachSheet').hidden = true; document.body.style.overflow = ''; S.busy = Math.max(0, S.busy - 1);
  }
  async function coachLogin() {
    const code = $('csCode').value.trim();
    const err = m => { $('csErr').textContent = m; $('csErr').hidden = false; };
    if (!csPick) return err('감독 이름을 선택해 주세요.');
    if (!/^\d{4}$/.test(code)) return err('전화번호 뒷 4자리를 입력해 주세요.');
    $('csGo').disabled = true;
    try {
      await api('/api/board/mine', { name: csPick, code });
      S.me = { name: csPick, code };
      ss.set('boardCoach', JSON.stringify(S.me));
      closeCoach(); toast('감독으로 확인했습니다.');
      S.team = coachTeam() >= 0 ? coachTeam() : S.team;
      load();
    } catch (e) { err(e.message); }
    finally { $('csGo').disabled = false; }
  }

  // ===== ③ 포메이션 =====
  const LINES = `<svg class="lines" viewBox="0 0 680 1050" preserveAspectRatio="none" aria-hidden="true">
    <g fill="none" stroke="rgba(255,255,255,.72)" stroke-width="3">
      <rect x="20" y="20" width="640" height="1010"/><line x1="20" y1="525" x2="660" y2="525"/>
      <circle cx="340" cy="525" r="91.5"/>
      <rect x="138.5" y="20" width="403" height="165"/><rect x="248.5" y="20" width="183" height="55"/>
      <rect x="138.5" y="865" width="403" height="165"/><rect x="248.5" y="975" width="183" height="55"/>
      <path d="M266.9 185 A91.5 91.5 0 0 0 413.1 185"/><path d="M266.9 865 A91.5 91.5 0 0 1 413.1 865"/>
      <path d="M20 40 A20 20 0 0 0 40 20"/><path d="M640 20 A20 20 0 0 0 660 40"/>
      <path d="M20 1010 A20 20 0 0 1 40 1030"/><path d="M640 1030 A20 20 0 0 1 660 1010"/>
    </g>
    <g fill="rgba(255,255,255,.8)"><circle cx="340" cy="525" r="4"/><circle cx="340" cy="130" r="4"/><circle cx="340" cy="920" r="4"/></g>
  </svg>`;

  const posOf = v => (S.byV[v] && S.byV[v].pos) || [];
  const footOf = v => (S.byV[v] && S.byV[v].foot) || null;
  const onField = t => Object.keys(S.fm[t].pieces);

  function tokHtml(n, p, t) {
    const m = S.byV[n] || { label: n, pos: null };
    const [main, sub] = splitLabel(m.label);
    const first = m.pos ? m.pos[0] : '';
    return `<div class="tok${first === 'GK' ? ' gk' : ''}${S.sel === n ? ' sel' : ''}" data-n="${esc(n)}"
      style="left:${p.x * 100}%;top:${p.y * 100}%"><span class="c${C.isEither(first) ? ' two' : ''}">${C.POS_CODE[first] || '·'}</span>
      <span class="l">${esc(main)}${sub ? `<small>${esc(sub)}</small>` : ''}</span></div>`;
  }

  // 고른 선수를 화살표로 조금씩 옮긴다. 폰에서 끌면 손가락에 가려 세밀하게 맞추기 어렵다.
  const NUDGE = `<div class="b-nudge"><span>자리 미세 조정</span>${[['왼쪽', -1, 0, '←'], ['위로', 0, -1, '↑'], ['아래로', 0, 1, '↓'], ['오른쪽', 1, 0, '→']]
    .map(([n, x, y, a]) => `<button type="button" data-act="nudge" data-x="${x}" data-y="${y}" aria-label="${n}">${a}</button>`).join('')}</div>`;
  function nudge(dx, dy) {
    const t = S.team, p = S.sel && S.fm[t].pieces[S.sel];
    if (!p || !canEdit(t)) return;
    placeAt(t, S.sel, p.x + dx * .01, p.y + dy * .0065);        // 가로·세로가 화면에서 같은 거리로 움직이게
    // 통째로 다시 그리면 연달아 누를 때 버튼이 바뀐다. 말만 옮긴다.
    const el = [...document.querySelectorAll('#pitch .tok')].find(x => x.dataset.n === S.sel), q = S.fm[t].pieces[S.sel];
    if (el) { el.style.left = q.x * 100 + '%'; el.style.top = q.y * 100 + '%'; }
  }

  function renderForm() {
    // 메모·팀 이름을 쓰는 중에는 건드리지 않는다
    if (document.activeElement && ['fmNote', 'fmName', 'dgSel'].includes(document.activeElement.id)) return;
    const d = S.data, t = S.team, pane = $('pane-form');
    const seg = `<div class="b-seg">${[0, 1].map(i => `<button type="button" data-act="team" data-t="${i}" class="${t === i ? 'on' : ''}">
      ${esc(d.names[i])}${d.coaches[i] ? ' · ' + esc(d.coaches[i].label) : ''}</button>`).join('')}</div>`;
    if (d.phase === 'setup' || !d.teams[t].length) {
      pane.innerHTML = seg + `<div class="b-empty">아직 팀이 정해지지 않았습니다.<br>② 팀 구성이 진행되면 여기서 포메이션을 볼 수 있습니다.</div>`;
      return;
    }
    const f = S.fm[t], edit = canEdit(t), team = d.teams[t];
    if (S.sel && !team.includes(S.sel)) S.sel = null;
    const bench = team.filter(v => !(v in f.pieces))
      .sort((a, b) => (!!posOf(b).length - !!posOf(a).length));
    const color = d.colors[t];

    const head = edit
      ? `<div class="b-fhead"><label for="fmSel">포메이션</label>
          <select id="fmSel" class="b-fsel" style="--tc:${color}">${C.FORMATIONS.map(x =>
            `<option value="${x.id}"${x.id === f.id ? ' selected' : ''}>${x.id}</option>`).join('')}</select>
          <button type="button" class="b-mini" data-act="auto">자동 배치</button>
          <button type="button" class="b-mini" data-act="clear">초기화</button></div>
        <p class="b-fhint">선수나 빈 자리를 <b>누르면</b> 적합한 순서로 목록이 표시됩니다. 끌어서 원하는 위치로 옮길 수도 있습니다.
          선수를 선택한 뒤 아래 화살표로 <b>조금씩</b> 옮깁니다.</p>`
      : `<div class="b-fhead"><b>${esc(f.id)}</b><span>감독이 구성한 라인업입니다</span></div>`;
    const shareRow = `<div class="b-sharerow">${isAdmin() ? '<button type="button" class="b-mini" data-act="roster" data-on="1">선수 명단 수정</button>' : ''}<button type="button" class="b-mini" data-act="share">라인업 이미지 공유</button></div>`;
    const chips = '';

    const def = C.FORMATION_BY_ID[f.id];
    const slots = def.slots.map((s, i) => `<i class="fslot" data-act="slot" data-si="${i}" style="left:${s.x * 100}%;top:${s.y * 100}%">${C.POS_CODE[s.role]}</i>`).join('');
    const toks = Object.entries(f.pieces).map(([n, p]) => tokHtml(n, p, t)).join('');
    const pitch = `<div class="b-pitch${edit ? '' : ' ro'}" id="pitch" style="--tc:${color}">${LINES}${slots}${toks}</div>`;

    let sel = '<div class="b-sel hint">선수를 누르면 정보가 나옵니다.</div>';
    if (S.sel) {
      const m = S.byV[S.sel], on = S.sel in f.pieces;
      sel = `<div class="b-sel"><div class="who"><b>${esc(m.label)}</b>${badges(m.pos)}</div>
        ${edit ? (on ? `<button type="button" class="b-mini" data-act="tobench">후보로</button>`
          : `<button type="button" class="b-mini pri" data-act="tofield">필드에 배치</button>`) : ''}${edit && on ? NUDGE : ''}</div>`;
    }

    const benchHtml = `<div class="b-bench" id="bench"><h4>후보 ${bench.length}명${edit ? ' (끌어서 필드에 배치하고, 필드의 선수를 여기로 끌면 후보로)' : ''}</h4>
      <div class="bl">${bench.map(v => `<span class="bn${S.sel === v ? ' sel' : ''}" data-n="${esc(v)}">${esc(lab(v))}${badges(posOf(v))}</span>`).join('') ||
        '<span class="nopos">후보 선수가 없습니다</span>'}</div></div>`;

    const note = edit
      ? `<textarea id="fmNote" class="b-note" maxlength="300" placeholder="작전 메모 — 예) 좌측 풀백은 오버래핑, 세트피스는 ○○가 맡기">${esc(f.note)}</textarea>`
      : (f.note ? `<div class="b-notero">${esc(f.note)}</div>` : '');
    const saved = `<div class="b-save" id="saveState">${f.at ? '마지막 저장 ' + hm(f.at) : (edit ? '아직 저장된 라인업이 없습니다.' : '감독이 아직 라인업을 게시하지 않았습니다.')}</div>`;

    // 팀 이름은 감독이 직접 바꾼다 (총무는 어느 팀이든). 읽기만 하는 사람에게는 보이지 않는다.
    const nameRow = edit
      ? `<div class="b-rename"><label for="fmName">팀 이름</label>
          <input id="fmName" type="text" maxlength="12" autocomplete="off" value="${esc(d.names[t])}">
          <button type="button" class="b-mini pri" data-act="rename">변경</button></div>` : '';

    // 감독 위임 — 진짜 감독과 총무에게만 보인다. 위임받은 분은 다시 위임하지 못한다.
    let deleg = '';
    if (edit && (isFull() || (isRealCoach() && coachTeam() === t))) {
      const dl = (d.delegates || [[], []])[t] || [];
      const cands = d.teams[t].filter(v => !(d.coaches[t] && d.coaches[t].v === v) && !dl.some(x => x.v === v));
      deleg = `<details class="b-deleg"${dl.length ? ' open' : ''}>
        <summary>감독 위임 <em>${dl.length ? dl.length + '명' : '없음'}</em></summary>
        <p>감독이 오지 못하거나 도움이 필요할 때 <b>팀원에게 감독 기능</b>(선수 선택·확정·포메이션·팀 이름)을 넘깁니다.
           위임받은 분은 「팀정보」에 <b>「팀 구성」</b>이 생깁니다. 언제든 해제할 수 있습니다.</p>
        <ul class="b-dlist">${dl.map(x => `<li><b>${esc(x.label)}</b>
          <button type="button" class="b-mini" data-act="undeleg" data-v="${esc(x.v)}">해제</button></li>`).join('') ||
          '<li class="none">아직 위임한 분이 없습니다.</li>'}</ul>
        <div class="b-dadd"><select id="dgSel"><option value="">팀원에서 선택</option>${cands.map(v =>
          `<option value="${esc(v)}">${esc(lab(v))}</option>`).join('')}</select>
          <button type="button" class="b-mini pri" data-act="deleg">위임</button></div></details>`;
    }

    const pub = edit ? `<div class="b-pub" id="pubBar">${pubHtml(t)}</div>` : '';
    pane.innerHTML = seg + pub + nameRow + deleg + head + shareRow + chips + pitch + sel + benchHtml + note + saved;
    // 읽기만 하는 화면에서는 후보 이름을 희망 포지션 자리에 작게 보여준다. 편집 화면에서는 눌러야 하는
    // 자리와 겹치지 않도록 후보 목록으로만 보인다.
    if (!edit && window.LU) requestAnimationFrame(() => LU.decoratePitch($('pitch'), S.data, t, f.pieces, 'board'));
  }

  // ----- 게시 -----
  // 저장은 자동이고, 회원에게 보이는 것은 「게시하기」를 누른 때의 모습이다.
  function pubHtml(t) {
    const p = ((S.mine && S.mine.drafts && S.mine.drafts[t]) || {}).pub || { at: null, changed: false };
    const changed = p.changed || (p.at && S.dirty[t]);
    if (p.at && !changed) return `<p><b>게시했습니다</b><span>${hm(p.at)} · 회원에게 이 모습이 보입니다</span></p>`;
    return `<p><b>${p.at ? '수정한 내용을 아직 게시하지 않았습니다' : '아직 게시하지 않았습니다'}</b>
      <span>${p.at ? '회원에게는 전에 게시한 모습이 보입니다' : '회원에게는 보이지 않습니다'}</span></p>
      <button type="button" class="b-mini pri" data-act="publish">${p.at ? '다시 게시' : '게시하기'}</button>`;
  }
  const paintPub = t => { const el = $('pubBar'); if (el && S.team === t) el.innerHTML = pubHtml(t); };
  const setPub = (t, pub) => { if (S.mine && S.mine.drafts && S.mine.drafts[t]) S.mine.drafts[t].pub = pub; paintPub(t); };
  async function publishTeam() {
    const t = S.team;
    if (!canEdit(t)) return;
    if (S.dirty[t]) { clearTimeout(S.timers[t]); flush(t); }
    await S.chain[t];                              // 방금 옮긴 말까지 저장된 뒤에 게시한다
    if (S.dirty[t]) return toast('저장이 완료되지 않았습니다. 잠시 후 다시 눌러 주세요.');
    try {
      const j = await coachCall('/api/board/publish', {}, t);
      setPub(t, j.pub);
      toast('게시했습니다. 회원에게 보입니다.');
      S.sig = null; load();
    } catch (e) { toast(e.message); }
  }

  // ----- 편집 -----
  const setSave = txt => { const el = $('saveState'); if (el) el.textContent = txt; };

  function touch(t) {
    S.dirty[t] = true; S.ver[t]++;
    paintPub(t);
    setSave('저장 중…');
    clearTimeout(S.timers[t]);
    S.timers[t] = setTimeout(() => flush(t), 350);
  }
  function flush(t) {
    S.chain[t] = S.chain[t].then(async () => {
      const v = S.ver[t], f = S.fm[t];
      try {
        const j = await coachCall('/api/board/formation',
          { formation: f.id, pieces: f.pieces, note: f.note }, t);
        f.at = j.formation.at;
        if (S.ver[t] === v) S.dirty[t] = false;
        setPub(t, j.pub);
        if (S.team === t) setSave('저장됨 ' + hm(f.at));
      } catch (e) {
        S.dirty[t] = false; toast(e.message);
        if (e.status === 403 && !isAdmin()) logoutCoach(true);
        load();
      }
    });
  }

  function placeAt(t, name, x, y) {
    const f = S.fm[t], on = onField(t);
    if (!(name in f.pieces) && on.length >= C.FIELD_MAX) {          // 필드가 가득 — 가장 가까운 선수와 교체
      let best = null, bd = 9;
      for (const n of on) {
        const p = f.pieces[n], dd = Math.hypot(p.x - x, p.y - y);
        if (dd < bd) { bd = dd; best = n; }
      }
      delete f.pieces[best];
      toast(`${lab(best)} ↔ ${lab(name)} 교체`);
    }
    f.pieces[name] = { x: Math.round(clamp(x, .03, .97) * 1000) / 1000, y: Math.round(clamp(y, .03, .97) * 1000) / 1000 };
    touch(t);
  }

  // 비어 있는 슬롯 중 이 선수에게 가장 잘 맞는 자리에 올린다.
  function placeBest(t, name) {
    const f = S.fm[t];
    if (onField(t).length >= C.FIELD_MAX) {
      toast('필드가 가득 찼습니다. 선수를 후보로 보내거나, 후보 선수를 필드의 선수 위로 끌어 교체해 주세요.');
      return;
    }
    const taken = Object.values(f.pieces);
    const free = C.FORMATION_BY_ID[f.id].slots.filter(s => !taken.some(p => Math.hypot(p.x - s.x, p.y - s.y) < .07));
    let best = { x: .5, y: .5 }, bc = Infinity;
    for (const s of free) { const c = C.fitCost(posOf(name), s.role, footOf(name)); if (c < bc) { bc = c; best = s; } }
    f.pieces[name] = { x: best.x, y: best.y };
    touch(t);
  }

  function toBench(t, name) { delete S.fm[t].pieces[name]; touch(t); }

  // 포메이션을 바꾸면 지금 필드에 있는 선수들을 새 모양에 다시 앉힌다. 벤치는 그대로.
  function changeFormation(t, id) {
    const f = S.fm[t], cur = onField(t);
    f.id = id;
    // 필드에 선수가 있으면 새 모양에 다시 앉힌다. 비어 있으면(처음이거나 초기화한 뒤) 이름만 바꾼다 —
    // 채우는 일은 「자동 배치」나 자리를 눌러 직접 한다.
    if (cur.length) f.pieces = C.autoLayout(id, cur, posOf, footOf);
    touch(t);
  }

  // 라인업을 모두 비운다 — 선수는 전부 벤치로. 포메이션과 메모는 그대로 둔다.
  function clearLineup() {
    const t = S.team;
    if (!canEdit(t)) return;
    if (!onField(t).length) return toast('비울 선수가 없습니다.');
    if (!confirm('라인업을 모두 비우시겠습니까?\n선수는 모두 후보로 이동합니다. (포메이션과 메모는 그대로입니다)')) return;
    S.fm[t].pieces = {}; S.sel = null; touch(t); renderForm();
    toast('라인업을 비웠습니다.');
  }

  // ----- 자리·선수 시트: 눌러서 「적합한 순서」로 고른다 -----
  // 모바일에서는 말을 끄는 것보다 누르는 편이 쉽다. 말이나 빈 자리를 누르면 그 자리에 어울리는 선수
  // 순서로, 벤치 선수를 누르면 그 선수에게 어울리는 자리 순서로 목록이 뜬다. 고르면 바로 앉는다.
  // 적합도는 core.js 의 fitCost(포지션 순위·가까운 자리·주발)를 그대로 쓴다. 끌기도 그대로 된다.
  const SLOT_NEAR = .1;                          // 말이 자리에서 이만큼 안이면 그 자리에 선 것으로 본다
  let sh = null;                                 // 열려 있는 시트 {t, mode: 'slot'|'player', ...}
  const slotsOf = t => C.FORMATION_BY_ID[S.fm[t].id].slots;
  const occupantAt = (t, s, except) => onField(t).find(n => n !== except &&
    Math.hypot(S.fm[t].pieces[n].x - s.x, S.fm[t].pieces[n].y - s.y) < SLOT_NEAR);
  function nearestSlot(t, p) {
    let bi = -1, bd = SLOT_NEAR;
    slotsOf(t).forEach((s, i) => { const dd = Math.hypot(s.x - p.x, s.y - p.y); if (dd < bd) { bd = dd; bi = i; } });
    return bi;
  }
  const slotName = C.slotName;
  function fitTag(name, c) {
    if (!posOf(name).length) return ['포지션 미입력', 'weak'];
    if (c < .5) return ['주 포지션', 'good'];
    if (c < 1.5) return ['부 포지션', 'good'];
    if (c < 2.5) return ['3순위 포지션', 'good'];
    if (c < 5) return ['비슷한 자리', 'ok'];
    return ['경험 없는 자리', 'weak'];
  }
  function showSlotSheet() {
    if (!sh.shown) { sh.shown = true; S.busy++; }
    $('slotSheet').hidden = false; document.body.style.overflow = 'hidden';
  }
  function closeSlot() {
    if ($('slotSheet').hidden) return;
    $('slotSheet').hidden = true; document.body.style.overflow = '';
    S.busy = Math.max(0, S.busy - 1); sh = null;
  }

  // 이 자리에 누구를 세울까 — 어울리는 선수 순서
  function openSlotSheet(t, si) {
    const f = S.fm[t], slot = slotsOf(t)[si], occ = occupantAt(t, slot);
    const onF = n => (n in f.pieces ? 1 : 0);
    const rows = S.data.teams[t].map(n => ({ n, c: C.fitCost(posOf(n), slot.role, footOf(n)) }))
      .sort((a, b) => a.c - b.c || onF(a.n) - onF(b.n) || lab(a.n).localeCompare(lab(b.n), 'ko'));
    const where = n => {
      if (n === occ) return '지금 이 자리';
      if (!(n in f.pieces)) return '후보';
      const k = nearestSlot(t, f.pieces[n]);
      return k >= 0 ? `필드 · ${C.POS_CODE[slotsOf(t)[k].role]}` : '필드';
    };
    $('slTitle').textContent = `${C.POS_CODE[slot.role]} 자리`;
    $('slHelp').textContent = '이 자리에 적합한 순서입니다. 누르면 바로 배치됩니다. 이미 필드에 있는 선수는 서로 자리를 바꿉니다.';
    $('slList').innerHTML = rows.map(({ n, c }) => {
      const [tx, cl] = fitTag(n, c);
      return `<button type="button" class="b-srow${n === occ ? ' cur' : ''}" data-n="${esc(n)}">
        <span class="nm"><b>${esc(lab(n))}</b>${badges(posOf(n))}</span>
        <span class="st">${esc(where(n))}</span><span class="ft ${cl}">${tx}</span></button>`;
    }).join('');
    $('slOut').hidden = !occ;
    $('slMove').hidden = !occ;
    $('slOut').textContent = occ ? `${lab(occ)} 님을 후보로` : '';
    sh = { t, mode: 'slot', si, occ };
    showSlotSheet();
  }

  // 이 선수를 어디에 세울까 — 어울리는 자리 순서
  function openPlayerSheet(t, name) {
    const f = S.fm[t];
    const mine = f.pieces[name] ? nearestSlot(t, f.pieces[name]) : -1;
    const rows = slotsOf(t).map((s, i) => ({ i, s, c: C.fitCost(posOf(name), s.role, footOf(name)), occ: occupantAt(t, s, name) }))
      .sort((a, b) => a.c - b.c || (!!a.occ - !!b.occ) || a.i - b.i);
    $('slTitle').textContent = `${lab(name)} 님의 자리를 선택해 주세요`;
    $('slHelp').textContent = '이 선수에게 적합한 자리 순서입니다. 이미 배치된 선수가 있으면 자리를 서로 바꿉니다.';
    $('slList').innerHTML = rows.map(({ i, s, c, occ }) => {
      const [tx, cl] = fitTag(name, c);
      return `<button type="button" class="b-srow${i === mine ? ' cur' : ''}" data-si="${i}">
        <span class="nm"><b>${C.POS_CODE[s.role]}</b><span class="sub">${esc(slotName(s.role))}</span></span>
        <span class="st">${i === mine ? '지금 이 자리' : occ ? esc(lab(occ)) + ' 있음' : '비어 있음'}</span>
        <span class="ft ${cl}">${tx}</span></button>`;
    }).join('');
    $('slOut').hidden = $('slMove').hidden = !(name in f.pieces);
    $('slOut').textContent = `${lab(name)} 님을 후보로`;
    sh = { t, mode: 'player', name };
    showSlotSheet();
  }

  // 선수를 자리에 앉힌다. 그 자리에 다른 선수가 있으면: 앉히는 선수가 필드에 있었으면 서로 자리를 바꾸고,
  // 벤치에 있었으면 있던 선수가 벤치로 간다. 필드가 가득이면 placeAt 이 가장 가까운 선수와 교체한다.
  function assignSlot(t, name, slot) {
    const f = S.fm[t];
    const occ = occupantAt(t, slot, name), prev = f.pieces[name];
    if (occ) {
      if (prev) { f.pieces[occ] = { x: prev.x, y: prev.y }; toast(`${lab(name)} ↔ ${lab(occ)} 자리 교환`); }
      else { delete f.pieces[occ]; toast(`${lab(occ)} → 후보`); }
      f.pieces[name] = { x: slot.x, y: slot.y }; touch(t);
    } else if (!prev && onField(t).length >= C.FIELD_MAX) {
      placeAt(t, name, slot.x, slot.y);
    } else {
      f.pieces[name] = { x: slot.x, y: slot.y }; touch(t);
    }
  }
  function autoAll(t) {
    const f = S.fm[t];
    f.pieces = C.autoLayout(f.id, S.data.teams[t], posOf, footOf);
    touch(t);
  }

  // ----- 끌기 -----
  let drag = null, ghost = null;
  const pitchEl = () => $('pitch');
  const inRect = (el, x, y) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  };
  const xy = e => {
    const r = pitchEl().getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };

  $('pane-form').addEventListener('pointerdown', e => {
    const el = e.target.closest('.tok, .bn');
    if (!el) return;
    drag = { name: el.dataset.n, el, bench: el.classList.contains('bn'), id: e.pointerId,
      sx: e.clientX, sy: e.clientY, moved: false, edit: canEdit(S.team), t: S.team };
    try { el.setPointerCapture(e.pointerId); } catch (err) { /* 무시 */ }
  });

  $('pane-form').addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id || !drag.edit) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 6) return;
    if (!drag.moved) { drag.moved = true; S.busy++; drag.el.classList.add('drag'); }
    if (drag.bench) {
      if (!ghost) {
        ghost = document.createElement('div');
        ghost.className = 'ghost-chip';
        ghost.style.setProperty('--tc', S.data.colors[drag.t]);
        ghost.textContent = lab(drag.name);
        document.body.appendChild(ghost);
      }
      ghost.style.left = e.clientX + 'px'; ghost.style.top = e.clientY + 'px';
    } else {
      const p = xy(e);
      drag.x = clamp(p.x, .03, .97); drag.y = clamp(p.y, .03, .97);
      drag.el.style.left = drag.x * 100 + '%'; drag.el.style.top = drag.y * 100 + '%';
      $('bench').classList.toggle('over', inRect($('bench'), e.clientX, e.clientY));
    }
  });

  function endDrag(e, cancel) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (ghost) { ghost.remove(); ghost = null; }
    if (d.moved) S.busy = Math.max(0, S.busy - 1);
    if (cancel) { renderForm(); return; }
    if (!d.moved) {                                   // 그냥 눌렀다
      // 고칠 수 있는 사람이 말이나 벤치 선수를 누르면 「어울리는 순서」 목록을 연다.
      if (d.edit) {
        const p = d.bench ? null : S.fm[d.t].pieces[d.name];
        const k = p ? nearestSlot(d.t, p) : -1;
        if (d.bench || k >= 0) {
          S.sel = d.name; renderForm();
          if (d.bench) openPlayerSheet(d.t, d.name); else openSlotSheet(d.t, k);
          return;
        }
      }
      S.sel = S.sel === d.name ? null : d.name; renderForm(); return;
    }
    if (d.bench) {
      if (inRect(pitchEl(), e.clientX, e.clientY)) { const p = xy(e); placeAt(d.t, d.name, p.x, p.y); }
    } else if (inRect($('bench'), e.clientX, e.clientY)) {
      toBench(d.t, d.name);
    } else {
      S.fm[d.t].pieces[d.name] = { x: Math.round(d.x * 1000) / 1000, y: Math.round(d.y * 1000) / 1000 };
      S.sel = d.name;                      // 바로 이어서 화살표로 맞출 수 있게
      touch(d.t);
    }
    renderForm();
  }
  $('pane-form').addEventListener('pointerup', e => endDrag(e, false));
  $('pane-form').addEventListener('pointercancel', e => endDrag(e, true));

  $('pane-form').addEventListener('input', e => {
    if (e.target.id !== 'fmNote') return;
    S.fm[S.team].note = e.target.value; touch(S.team);
  });
  $('pane-form').addEventListener('focusout', e => { if (e.target.id === 'fmNote') renderForm(); });

  // ===== 총무 =====
  // 다가오는 토요일 하루 (오늘이 토요일이면 오늘). datetime-local 값(브라우저 시간대 = 한국)으로 돌려준다.
  const localInput = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
  function nextSaturday() {
    const t = new Date(); t.setHours(0, 0, 0, 0);
    t.setDate(t.getDate() + ((6 - t.getDay() + 7) % 7));
    const end = new Date(t); end.setDate(end.getDate() + 1);
    return { from: t, to: end };
  }

  function adminHtml() {
    const d = S.data;
    if (!isAdmin()) {
      return `<p>비밀번호를 입력하면 총무 기능이 열립니다. (유니폼 투표 집계 화면과 같은 비밀번호)</p>
        <div class="b-form"><label for="asKey">비밀번호</label><input id="asKey" type="password" autocomplete="off"></div>
        <p id="asErr" class="err" hidden></p>
        <button type="button" class="primary" data-act="asLogin" style="margin-top:12px">열기</button>`;
    }
    const opt = sel => '<option value="">선택</option>' + d.members.map(m =>
      `<option value="${esc(m.v)}"${m.v === sel ? ' selected' : ''}>${esc(m.label)}${m.active ? '' : ' (휴면)'}</option>`).join('');
    const w = d.window || {};
    const sat = nextSaturday();
    const ageWarn = S.adminInfo && !S.adminInfo.ageOn
      ? '<p class="err" style="margin:0 0 10px">연령대 정보(AGE 환경변수)가 없어서 연령대 비율 맞춤이 꺼져 있습니다.</p>' : '';

    const hub = `<div class="b-adminblock"><h4>모든 화면 보기</h4><div class="b-adminrow">
        <a class="b-mini" href="/results.html">유니폼 투표 집계</a>
        <a class="b-mini" href="/">유니폼 투표 화면</a></div>
        <p style="font-size:13.5px;color:var(--mute);line-height:1.6;margin-top:8px">이 보드의 ①②③ 탭은 총무에게 모두 열려 있고, 두 팀을 대신 조작할 수 있습니다.
          팀 구성 탭에서는 연령대와 지금 차례인 팀의 선택 버튼이 보입니다.</p></div>`;

    const win = `<div class="b-adminblock b-form"><h4>회원 포지션 입력 기간 (토요일 하루)</h4>
        <p style="font-size:13.5px;color:var(--mute);line-height:1.6">기간 밖에는 회원이 입력할 수 없습니다. 비워 두면 항상 열려 있습니다. 총무는 언제든 입력할 수 있습니다.</p>
        <div class="two stack"><div><label for="asWF">시작</label><input id="asWF" type="datetime-local" value="${w.from ? localInput(new Date(w.from)) : ''}"></div>
        <div><label for="asWT">마감</label><input id="asWT" type="datetime-local" value="${w.to ? localInput(new Date(w.to)) : ''}"></div></div>
        <div class="b-adminrow" style="margin-top:10px">
          <button type="button" class="b-mini pri" data-act="asWin">기간 저장</button>
          <button type="button" class="b-mini" data-act="asWinSat">토요일 하루로 (${sat.from.getMonth() + 1}/${sat.from.getDate()})</button>
          <button type="button" class="b-mini" data-act="asWinOpen">항상 열기</button></div></div>`;

    let flow = '';
    if (d.phase === 'setup') {
      flow = `<div class="b-adminblock b-form"><h4>감독 두 명 지정</h4>
        <div class="two"><div><label for="asC0">${esc(d.names[0])} 감독</label><select id="asC0">${opt(d.coaches[0] && d.coaches[0].v)}</select></div>
        <div><label for="asC1">${esc(d.names[1])} 감독</label><select id="asC1">${opt(d.coaches[1] && d.coaches[1].v)}</select></div></div>
        <div class="two"><div><label for="asN0">팀 이름</label><input id="asN0" type="text" maxlength="12" value="${esc(d.names[0])}"></div>
        <div><label for="asN1">팀 이름</label><input id="asN1" type="text" maxlength="12" value="${esc(d.names[1])}"></div></div>
        <div class="two"><div><label for="asK0">팀 색</label><input id="asK0" type="color" value="${esc(d.colors[0])}"></div>
        <div><label for="asK1">팀 색</label><input id="asK1" type="color" value="${esc(d.colors[1])}"></div></div>
        <button type="button" class="primary" data-act="asSetup" style="margin-top:12px">감독 저장</button>
        <p style="font-size:13.5px;color:var(--mute);line-height:1.6;margin-top:8px">지정된 감독은 본인 이름과 전화번호 뒷 4자리로 <b>감독 모드</b>에 들어옵니다.</p></div>
        <div class="b-adminblock b-form"><h4>고정팀</h4>
        <p style="font-size:13.5px;color:var(--mute);line-height:1.6;margin-bottom:10px">팀이 정해진 회원의 이름을 띄어쓰기나 줄바꿈으로 구분해 입력해 주세요. 감독은 나머지 회원만 선택합니다. 처음으로 되돌려도 고정팀은 유지됩니다.</p>
        ${[0, 1].map(t => `<label for="asF${t}">${esc(d.names[t])} 고정 선수</label><textarea id="asF${t}" rows="4">${esc(fixedOf(d)[t].map(lab).join(' '))}</textarea>`).join('')}
        <p id="asFErr" class="err" hidden></p>
        <button type="button" class="primary" data-act="asFixed" style="margin-top:12px" ${d.coaches[0] ? '' : 'disabled'}>고정팀 저장</button></div>
        <div class="b-adminblock b-form"><h4>일요일: 팀 구성 시작</h4>
        ${ageWarn}
        <p style="font-size:13.5px;color:var(--mute);line-height:1.6;margin-bottom:10px">고정팀과 휴면 회원을 제외한 ${d.pool.length}명이 선택 대상입니다. 시작하면 감독을 변경할 수 없습니다.</p>
        <label for="asFirst">선공</label>
        <select id="asFirst"><option value="">추첨 (기본)</option>
          <option value="0">${esc(d.names[0])}</option><option value="1">${esc(d.names[1])}</option></select>
        <button type="button" class="primary" data-act="asStart" style="margin-top:12px" ${d.coaches[0] ? '' : 'disabled'}>팀 구성 시작</button></div>`;
    } else {
      flow = `<div class="b-adminblock"><h4>진행 (${{ draft: '선택 중', review: '확정 대기', done: '확정됨' }[d.phase]})</h4><div class="b-adminrow">
        ${d.phase === 'draft' ? '<button type="button" class="b-mini" data-act="asFinish">여기서 선택 마감 (남은 선수는 팀 없음)</button>' : ''}
        ${d.phase === 'review' || d.phase === 'done' ? '<button type="button" class="b-mini" data-act="asReopen">한 단계 되돌리기</button>' : ''}
        <button type="button" class="b-mini danger" data-act="asReset">처음으로 되돌리기</button></div>
        <p style="font-size:13.5px;color:var(--mute);line-height:1.6;margin-top:8px">팀 구성 탭에서 각 팀원의 <b>선택 취소</b>를 누르면 한 명씩 선수 목록으로 돌릴 수 있습니다. 지금 차례인 팀의 선택·되돌리기·확정은 총무가 대신할 수 있습니다.</p></div>`;
    }
    const bal = d.phase === 'setup' || d.phase === 'draft'
      ? `<div class="b-adminblock"><h4>연령대 비율 맞춤</h4><div class="b-adminrow">
          <button type="button" class="b-mini ${d.ageOn ? 'pri' : ''}" data-act="asBal" data-on="1">켜기</button>
          <button type="button" class="b-mini ${d.ageOn ? '' : 'pri'}" data-act="asBal" data-on="0">끄기</button></div></div>` : '';
    return hub + win + flow + bal + `<div class="b-adminblock"><h4>번호가 달라 표시만 남은 포지션 입력</h4><p id="asFlags" style="font-size:13.5px;color:var(--mute)">확인 중…</p></div>
      <div class="b-adminblock"><button type="button" class="ghost" data-act="asLogout" style="margin:0">총무 모드 끝내기</button></div>`;
  }
  async function openAdmin() {
    $('asBody').innerHTML = adminHtml();
    $('adminSheet').hidden = false; document.body.style.overflow = 'hidden'; S.busy++;
    if (isAdmin()) { loadFlags(); loadAdminInfo(); }
  }
  function closeAdmin() {
    if ($('adminSheet').hidden) return;
    $('adminSheet').hidden = true; document.body.style.overflow = ''; S.busy = Math.max(0, S.busy - 1);
  }
  async function loadFlags() {
    try {
      const j = await api('/api/board/admin/flags' + kq());
      const el = $('asFlags');
      if (el) el.textContent = j.flagged.length ? j.flagged.map(lab).join(', ') : '없습니다.';
    } catch (e) { /* 표시만 못 할 뿐이다 */ }
  }
  async function loadAdminInfo() {
    try {
      S.adminInfo = await api('/api/board/admin/check' + kq());
      if (!$('adminSheet').hidden && S.adminInfo && !S.adminInfo.ageOn) $('asBody').innerHTML = adminHtml();
    } catch (e) { /* 안내만 못 보일 뿐이다 */ }
  }
  async function adminCheck(key, byRole) {
    S.adminInfo = await api('/api/board/admin/check?key=' + encodeURIComponent(key));
    S.admin = key; S.adminOk = true; S.full = S.adminInfo.full !== false; S.as = S.adminInfo.as || '총무';
    if (!byRole) ss.set('kitKey', key);
  }
  async function adminDo(path, body, okMsg, qs) {
    try {
      await api(path + kq() + (qs || ''), body || {});
      toast(okMsg);
      await load();
      if (!$('adminSheet').hidden) { $('asBody').innerHTML = adminHtml(); loadFlags(); }
    } catch (e) { toast(e.message); }
  }

  // ---------- 이벤트 ----------
  document.querySelector('.b-tabs').addEventListener('click', e => {
    const b = e.target.closest('button[data-tab]'); if (!b) return;
    S.tab = b.dataset.tab; render(); window.scrollTo(0, 0);
  });

  $('main').addEventListener('click', async e => {
    const el = e.target.closest('[data-act]'); if (!el) return;
    const a = el.dataset.act, d = S.data;
    if (a === 'mem') openPos(el.dataset.v);
    else if (a === 'show') { S.show = el.dataset.s; renderPos(); }
    else if (a === 'pf') { S.posFilter = S.posFilter === el.dataset.p ? '' : el.dataset.p; renderPos(); }
    else if (a === 'pool') { S.poolFilter = el.dataset.p; renderDraft(); }
    else if (a === 'coachLogin') openCoach();
    else if (a === 'googleLogin') toLogin();
    else if (a === 'logout') { logoutCoach(); render(); }
    else if (a === 'pick') pickPlayer(el.dataset.v);
    else if (a === 'undo') coachDo('/api/board/undo', {}, '되돌렸습니다.');
    else if (a === 'confirm') {
      const t = +el.dataset.t, v = el.dataset.v === '1';
      try { await coachCall('/api/board/confirm', { value: v }, t); toast(v ? '최종 확정했습니다.' : '확정을 취소했습니다.'); }
      catch (err) { toast(err.message); }
      S.sig = null; load();
    }
    else if (a === 'release') {
      if (!confirm(`${lab(el.dataset.v)} 님의 선택을 취소하고 선수 목록으로 되돌리시겠습니까?`)) return;
      adminDo('/api/board/admin/release', { player: el.dataset.v }, '선수 목록으로 되돌렸습니다.');
    }
    else if (a === 'roster') { S.roster = el.dataset.on === '1'; S.tab = S.roster ? 'draft' : 'form'; render(); window.scrollTo(0, 0); }
    else if (a === 'move') { el.disabled = true; movePlayer(el.dataset.v, el.dataset.to); }
    else if (a === 'nudge') nudge(+el.dataset.x, +el.dataset.y);
    else if (a === 'team') { S.team = +el.dataset.t; S.sel = null; renderForm(); }
    else if (a === 'fm') { if (canEdit(S.team)) { changeFormation(S.team, el.dataset.f); renderForm(); } }
    else if (a === 'auto') { if (canEdit(S.team)) { autoAll(S.team); renderForm(); toast('포지션에 따라 자동으로 배치했습니다. 끌어서 조정해 주세요.'); } }
    else if (a === 'rename') renameTeam();
    else if (a === 'clear') clearLineup();
    else if (a === 'publish') publishTeam();
    else if (a === 'share') {
      const f = S.fm[S.team];
      if (window.LU && f) LU.openShare(LU.fromBoard(S.data, S.team, f.pieces, f.id));
    }
    else if (a === 'deleg') delegateTo(true, $('dgSel') && $('dgSel').value);
    else if (a === 'undeleg') delegateTo(false, el.dataset.v);
    else if (a === 'slot') { if (canEdit(S.team)) openSlotSheet(S.team, +el.dataset.si); }
    else if (a === 'tobench') { toBench(S.team, S.sel); renderForm(); }
    else if (a === 'tofield') { placeBest(S.team, S.sel); renderForm(); }
    void d;
  });

  $('adminBtn').addEventListener('click', openAdmin);
  $('asClose').addEventListener('click', closeAdmin);
  $('adminSheet').addEventListener('click', async e => {
    if (e.target.id === 'adminSheet') return closeAdmin();
    const el = e.target.closest('[data-act]'); if (!el) return;
    const a = el.dataset.act, d = S.data;
    if (a === 'asLogin') {
      const key = $('asKey').value.trim(); if (!key) return;
      try { await adminCheck(key); await load(); $('asBody').innerHTML = adminHtml(); loadFlags(); }
      catch (err) { const m = $('asErr'); m.textContent = err.message; m.hidden = false; }
    } else if (a === 'asLogout') {
      S.admin = ''; S.adminOk = false; ss.del('kitKey'); closeAdmin(); toast('총무 모드를 껐습니다.'); load();
    } else if (a === 'asSetup') {
      const c0 = $('asC0').value, c1 = $('asC1').value;
      adminDo('/api/board/admin/setup', {
        coaches: [c0, c1], names: [$('asN0').value, $('asN1').value], colors: [$('asK0').value, $('asK1').value],
      }, '감독을 저장했습니다.');
    } else if (a === 'asFixed') {
      const r = [readNames($('asF0').value), readNames($('asF1').value)], bad = [...r[0].bad, ...r[1].bad];
      const m = $('asFErr');
      m.hidden = !bad.length;
      if (bad.length) { m.textContent = `명부에서 확인할 수 없는 이름입니다: ${bad.join(', ')}`; return; }
      adminDo('/api/board/admin/fixed', { teams: r.map(x => x.out) }, '고정팀을 저장했습니다.');
    } else if (a === 'asStart') {
      const fv = $('asFirst').value;
      if (confirm(`${d.pool.length}명을 대상으로 팀 구성을 시작하시겠습니까?\n시작하면 감독을 변경할 수 없습니다.`))
        adminDo('/api/board/admin/start', fv === '' ? {} : { first: +fv }, '팀 구성을 시작했습니다.');
    } else if (a === 'asWin') {
      const iso = v => (v ? new Date(v).toISOString() : null);
      adminDo('/api/board/admin/window', { from: iso($('asWF').value), to: iso($('asWT').value) }, '입력 기간을 저장했습니다.');
    } else if (a === 'asWinSat') {
      const sat = nextSaturday();
      adminDo('/api/board/admin/window', { from: sat.from.toISOString(), to: sat.to.toISOString() }, '토요일 하루로 정했습니다.');
    } else if (a === 'asWinOpen') {
      adminDo('/api/board/admin/window', {}, '입력 기간 제한을 해제했습니다.');
    } else if (a === 'asBal') {
      adminDo('/api/board/admin/balance', { on: el.dataset.on === '1' }, el.dataset.on === '1' ? '연령대 비율 맞춤을 켰습니다.' : '연령대 비율 맞춤을 껐습니다.');
    } else if (a === 'asFinish') {
      if (confirm('지금 마감하시겠습니까? 남은 선수는 팀이 없는 채로 끝납니다. (나중에 다시 열 수 있습니다)'))
        adminDo('/api/board/admin/finish', {}, '마감했습니다.');
    } else if (a === 'asReopen') adminDo('/api/board/admin/reopen', {}, '다시 열었습니다.');
    else if (a === 'asReset') {
      if (confirm('팀 구성과 포메이션을 모두 삭제하고 처음으로 되돌리시겠습니까?\n회원이 입력한 포지션은 남습니다.'))
        adminDo('/api/board/admin/reset', {}, '처음으로 되돌렸습니다.', '&confirm=yes');
    }
  });

  // 포지션 시트
  $('psGrid').addEventListener('click', e => {
    const f = e.target.closest('.b-fbtn');
    if (f) {                                   // 주발 — 같은 것을 다시 누르면 해제
      ps.foot = ps.foot === f.dataset.f ? '' : f.dataset.f;
      psError(''); $('psForce').hidden = true;
      buildPosGrid();
      return;
    }
    const b = e.target.closest('.b-pbtn'); if (!b) return;
    const id = b.dataset.p, at = ps.sel.indexOf(id);
    if (at >= 0) ps.sel.splice(at, 1);
    else { if (ps.sel.length >= C.MAX_POS) ps.sel.shift(); ps.sel.push(id); }
    psError(''); $('psForce').hidden = true;
    buildPosGrid();
  });
  $('psSave').addEventListener('click', () => savePos(false));
  $('psForce').addEventListener('click', () => savePos(true));
  $('psCode').addEventListener('keydown', e => { if (e.key === 'Enter') savePos(false); });
  $('psClose').addEventListener('click', closePos);
  $('posSheet').addEventListener('click', e => { if (e.target.id === 'posSheet') closePos(); });
  $('psToggle').addEventListener('click', async () => {
    const m = S.byV[ps.v];
    try { await api('/api/board/admin/active' + kq(), { member: ps.v, active: !m.active }); toast(m.active ? '휴면으로 표시했습니다.' : '활동으로 표시했습니다.'); closePos(); load(); }
    catch (e) { psError(e.message); }
  });
  $('psClear').addEventListener('click', async () => {
    if (!confirm(`${lab(ps.v)} 님의 포지션 입력을 삭제하시겠습니까?`)) return;
    try { await api('/api/board/admin/position-delete' + kq(), { member: ps.v }); toast('삭제했습니다.'); closePos(); load(); }
    catch (e) { psError(e.message); }
  });

  // 감독 시트
  $('csWho').addEventListener('click', e => {
    const b = e.target.closest('button[data-n]'); if (!b) return;
    csPick = b.dataset.n;
    $('csWho').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    $('csCode').focus();
  });
  $('csGo').addEventListener('click', coachLogin);
  $('csCode').addEventListener('keydown', e => { if (e.key === 'Enter') coachLogin(); });
  $('csClose').addEventListener('click', closeCoach);
  $('coachSheet').addEventListener('click', e => { if (e.target.id === 'coachSheet') closeCoach(); });

  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    closePos(); closeCoach(); closeAdmin(); closeSlot();
  });

  // 감독 위임·해제 — 그 팀 감독과 총무만. 서버가 위임받은 분의 요청은 거절한다.
  async function delegateTo(on, who) {
    const t = S.team;
    if (!canEdit(t) || !(isAdmin() || isRealCoach())) return;
    if (!who) return toast('위임할 팀원을 선택해 주세요.');
    const msg = on
      ? `${lab(who)} 님에게 감독 기능을 위임하시겠습니까?\n선수 선택·확정·포메이션·팀 이름을 같이 할 수 있게 됩니다.`
      : `${lab(who)} 님의 위임을 해제하시겠습니까?`;
    if (!confirm(msg)) return;
    try {
      await coachCall('/api/board/delegate', { who, on }, t);
      toast(on ? `${lab(who)} 님에게 위임했습니다.` : '위임을 해제했습니다.');
      S.sig = null; await load();
    } catch (e) { toast(e.message); }
  }

  // 팀 이름 바꾸기 — 감독은 자기 팀, 총무는 보고 있는 팀. 상대 팀과 같으면 서버가 거부한다.
  async function renameTeam() {
    const t = S.team;
    if (!canEdit(t) || !$('fmName')) return;
    const v = $('fmName').value.trim();
    if (!v) return toast('팀 이름을 입력해 주세요.');
    if (v === S.data.names[t]) return toast('변경된 이름이 없습니다.');
    try {
      await coachCall('/api/board/name', { teamName: v }, t);
      $('fmName').blur();
      toast('팀 이름을 변경했습니다.');
      S.sig = null;
      await load();
    } catch (e) { toast(e.message); }
  }
  document.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target && e.target.id === 'fmName') { e.preventDefault(); renameTeam(); }
  });

  // 포메이션 드롭다운 · 시트 안의 눌림
  $('pane-form').addEventListener('change', e => {
    if (e.target.id !== 'fmSel' || !canEdit(S.team)) return;
    changeFormation(S.team, e.target.value); renderForm();
  });
  $('slList').addEventListener('click', e => {
    const b = e.target.closest('.b-srow'); if (!b || !sh || !canEdit(sh.t)) return;
    const t = sh.t;
    if (sh.mode === 'slot') { assignSlot(t, b.dataset.n, slotsOf(t)[sh.si]); S.sel = b.dataset.n; }
    else { assignSlot(t, sh.name, slotsOf(t)[+b.dataset.si]); S.sel = sh.name; }
    closeSlot(); renderForm();
  });
  $('slOut').addEventListener('click', () => {
    if (!sh || !canEdit(sh.t)) return;
    toBench(sh.t, sh.mode === 'slot' ? sh.occ : sh.name);
    S.sel = null; closeSlot(); renderForm();
  });
  // 자리를 바꾸지 않고 지금 자리에서 조금씩 옮기기: 시트를 닫고 그 선수를 고른 채로 둔다
  $('slMove').addEventListener('click', () => {
    if (!sh) return;
    S.sel = sh.mode === 'slot' ? sh.occ : sh.name;
    closeSlot(); renderForm();
    const n = document.querySelector('.b-nudge'); if (n) n.scrollIntoView({ block: 'center' });
  });
  $('slClose').addEventListener('click', closeSlot);
  $('slotSheet').addEventListener('click', e => { if (e.target.id === 'slotSheet') closeSlot(); });

  // 유니폼 투표를 막 끝낸 회원이면 본인 포지션 시트를 바로 연다 (같은 날 한 번에 끝내도록).
  function openFromVote() {
    let who = null, code = '';
    try {
      who = sessionStorage.getItem('boardMember'); code = sessionStorage.getItem('boardCode') || '';
      sessionStorage.removeItem('boardMember'); sessionStorage.removeItem('boardCode');
    } catch (e) { /* 무시 */ }
    if (!who || !S.data || !S.byV[who]) return;
    if (!S.data.positionsOpen && !isAdmin()) return;
    S.tab = 'pos'; render();
    openPos(who);
    if (/^\d{4}$/.test(code)) $('psCode').value = code;
  }

  // ---------- 시작 ----------
  (async function boot() {
    if (S.admin) {
      try { await adminCheck(S.admin); } catch (e) { S.admin = ''; S.adminOk = false; ss.del('kitKey'); }
    }
    if (!S.admin) {                        // 감독·회장 직책이면 비밀번호 없이 두 팀을 고칠 수 있다
      S.loginRead = true;
      await readLogin();
      if (S.caps.includes('teams')) try { await adminCheck('me', true); } catch (e) { S.admin = ''; }
    }
    await load();
    // 다른 사람(상대 감독, 총무)이 바꾼 걸 따라간다. 끌거나 입력하는 중에는 건드리지 않는다.
    const tick = () => {
      if (!document.hidden && !S.busy && !drag && !S.dirty[0] && !S.dirty[1]) load();
      const live = S.data && (S.data.phase === 'draft' || S.data.phase === 'review');
      setTimeout(tick, live ? 3000 : 7000);
    };
    setTimeout(tick, 5000);
    openFromVote();
    document.addEventListener('visibilitychange', () => { if (!document.hidden && !S.busy && !drag) load(); });
  })();
})();
