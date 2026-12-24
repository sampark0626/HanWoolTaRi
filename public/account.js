// 구글 로그인 → 회원가입 신청(실명) → 명부와 맞으면 바로 승인, 없으면 관리자 승인 (전화번호는 묻지 않는다).
// 관리자 = 가입 관리자(ACCOUNT_ADMINS, 구글 로그인으로) 또는 총무 비밀번호.
// ?next=/경로 로 들어오면 로그인·승인을 마친 뒤 그 화면으로 돌아간다(같은 사이트 경로만).
// 로그인 상태는 서버가 주는 쿠키(HttpOnly)로 남는다 — 이 화면은 상태를 보여 주고 활동명을 받을 뿐이다.
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const S = { cfg: null, me: null, adminKey: null, justDone: false };
  // 돌아갈 곳: 이 사이트 안의 경로만 받는다(//다른곳, http: 같은 건 버린다).
  const NEXT = (() => {
    const n = new URLSearchParams(location.search).get('next') || '';
    return /^\/(?![\/\\])[^\s]*$/.test(n) ? n : '';
  })();

  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast.h); toast.h = setTimeout(() => { t.hidden = true; }, 2600);
  }
  async function api(method, path, body) {
    const r = await fetch(path, {
      method, credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || '잠시 뒤에 다시 해주세요.'); e.data = j; e.status = r.status; throw e; }
    return j;
  }
  const showErr = msg => { $('err').textContent = msg; $('err').hidden = !msg; };

  // ---------- 화면 ----------
  function render() {
    const v = $('view'), me = S.me;
    showErr('');
    if (!S.cfg.enabled) {
      v.innerHTML = '<div class="b-card"><h2>구글 로그인 준비 중</h2><p>총무가 설정을 마치면 열립니다.</p></div>';
      return;
    }
    if (me && me.status === 'approved') {
      const who = me.memberLabel || me.name;
      const memberKey = me.member || me.name;
      // 방금 이 화면에서 로그인·신청을 마쳤으면 원래 화면으로 바로 돌아간다
      if (NEXT && S.justDone) { location.replace(NEXT); return; }
      v.innerHTML = `<div class="b-card"><h2>${esc(who)} 님</h2>
        <p>한울타리 회원으로 확인됐습니다.</p><p class="m-help">${esc(me.email || '')}</p>
        ${me.phoneOk ? '' : `<div class="aphone"><p><b>전화번호 확인</b></p><p class="m-help">${me.phoneWait
          ? '적으신 번호가 명부와 달라 총무가 확인하고 있습니다. 잘못 적으셨으면 다시 적어주세요.' : '한 번만 확인하면 내 회비를 볼 수 있습니다.'}</p><div id="phSlot"></div></div>`}
        ${NEXT ? `<a class="primary linkbtn" href="${esc(NEXT)}">돌아가기</a>` : '<a class="primary linkbtn" href="/#enter">입장하기</a>'}
        <a class="ghost linkbtn" href="/matches.html#p/${encodeURIComponent(memberKey)}">내 기록 보기</a>
        <a class="ghost linkbtn" style="margin-top:8px" href="/matches.html">경기 기록</a>
        ${me.admin ? '<button type="button" class="ghost" id="openAdmin">가입 승인 관리</button>' : ''}
        <button type="button" class="ghost" id="logout">로그아웃</button></div>`;
      $('logout').onclick = logout;
      if ($('phSlot')) window.SignIn.mountPhone($('phSlot'), { onMe: x => { S.me = x; render(); toast(x.phoneOk ? '전화번호를 확인했습니다.' : '총무에게 확인을 요청했습니다.'); } });
      if ($('openAdmin')) $('openAdmin').onclick = () => { $('admin').hidden = false; loadAdmin(); $('admin').scrollIntoView(); };
      return;
    }
    mountSignIn();
  }

  // 로그인·이름 적기·승인 대기는 첫 화면과 같은 조각을 쓴다 (signin.js)
  function mountSignIn() {
    const me = S.me;
    $('view').innerHTML = `<div class="b-card">${!me ? '' : `<h2>${me.status === 'pending' ? '승인을 기다리는 중' : '이름과 전화번호를 적어주세요'}</h2>`}
      <div id="sgSlot"></div>${me ? '<button type="button" class="ghost" id="logout">로그아웃</button>' : ''}</div>`;
    window.SignIn.mount($('sgSlot'), { me, onMe: x => { S.me = x; S.justDone = true; render(); } });
    if (me) $('logout').onclick = logout;
  }

  async function logout() {
    await api('POST', '/api/auth/logout').catch(() => {});
    if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect();
    S.me = null; render();
  }

  // ---------- 관리자 (가입 관리자 로그인 또는 총무 비밀번호) ----------
  const isLoginAdmin = () => !!(S.me && S.me.admin);
  const aq = () => (S.adminKey ? '?key=' + encodeURIComponent(S.adminKey) : '');
  $('adminBtn').onclick = () => {
    if (S.adminKey || isLoginAdmin()) {
      if ($('admin').hidden) { $('admin').hidden = false; loadAdmin(); } else $('admin').hidden = true;
      return;
    }
    $('admin').hidden = false;
    $('admin').innerHTML = `<div class="b-card"><h2>가입 승인</h2>
      <p class="m-help">가입 관리자는 구글로 로그인하면 바로 열립니다. 총무는 비밀번호로 열 수 있습니다.</p>
      <label class="m-field">총무 비밀번호<input id="ak" type="password" autocomplete="off"></label>
      <p id="aErr" class="err" hidden></p>
      <div class="m-row"><button type="button" class="primary" id="aGo">열기</button></div></div>`;
    $('aGo').onclick = () => { S.adminKey = $('ak').value.trim(); loadAdmin(); };
  };
  const STATUS_TXT = { pending: '대기', new: '활동명 전', approved: '승인', rejected: '거절' };
  async function loadAdmin() {
    let r;
    try { r = await api('GET', '/api/auth/admin/accounts' + aq()); }
    catch (e) {
      S.adminKey = null;
      if ($('aErr')) { $('aErr').textContent = e.message; $('aErr').hidden = false; } else toast(e.message);
      return;
    }
    const opt = sel => '<option value="">명부 밖 새 회원</option>'
      + r.roster.map(x => `<option value="${esc(x.v)}"${x.v === sel ? ' selected' : ''}>${esc(x.label)}</option>`).join('');
    const pend = r.accounts.filter(a => a.status === 'pending' || a.status === 'rejected');
    const wait = r.accounts.filter(a => a.status === 'approved' && a.phone);
    const done = r.accounts.filter(a => a.status === 'approved' && !a.phone);
    const fresh = r.accounts.filter(a => a.status === 'new');
    const tel = p => p.replace(/^(\d{3})(\d{3,4})(\d{4})$/, '$1-$2-$3');
    // members/adjustments.csv 에 그대로 붙이는 줄
    const phoneLine = a => `phone,${a.member || a.name},${tel(a.phone)},본인이 가입하며 적은 번호`;
    const row = a => `<div class="arow">
        <div class="ahead"><b>${esc(a.name || '(실명 전)')}</b><span class="chip c-${esc(a.status)}">${esc(STATUS_TXT[a.status] || a.status)}${a.decided_by === 'auto' ? ' · 명부 일치' : ''}${a.status === 'approved' && !a.phoneOk ? ' · 번호 확인 전' : ''}</span></div>
        <p class="asub">${esc(a.email || '')}${a.memberLabel && a.memberLabel !== a.name ? ' · 명부 ' + esc(a.memberLabel) : ''}</p>
        ${a.reason && a.status !== 'approved' ? `<p class="asub">${esc(a.reason)}</p>` : ''}
        ${a.phone ? `<p class="aphone1">${a.phoneOk ? '새 번호' : '적어 낸 번호'} <a href="tel:${esc(a.phone)}">${esc(tel(a.phone))}</a></p>` : ''}
        ${a.status === 'approved' && a.phone ? `<div class="aact">${a.phoneOk
          ? `<button type="button" class="abtn" data-copy="${esc(phoneLine(a))}">명부용 줄 복사</button><button type="button" class="abtn" data-act="filed" data-s="${esc(a.sub)}">명부에 옮겼음</button>`
          : `<button type="button" class="abtn pri" data-act="phone" data-s="${esc(a.sub)}">본인 번호 맞음</button>`}</div>` : ''}
        ${a.status === 'pending' || a.status === 'rejected' ? `<div class="aact">
          <select data-m="${esc(a.sub)}" aria-label="명부 이름">${opt(a.member)}</select>
          <button type="button" class="abtn pri" data-act="approve" data-s="${esc(a.sub)}">승인</button>
          ${a.status === 'pending' ? `<button type="button" class="abtn" data-act="reject" data-s="${esc(a.sub)}">거절</button>` : ''}</div>` : ''}
        ${a.status === 'approved' ? `<div class="aact"><button type="button" class="abtn" data-act="unlink" data-s="${esc(a.sub)}">연결 해제</button></div>` : ''}
      </div>`;
    $('admin').innerHTML = `<div class="b-card"><h2>가입 승인</h2>
      <p class="m-help">이름과 전화번호가 명부와 다르면 여기로 옵니다. <b>본인에게 확인한 뒤</b> 승인해 주세요. 승인하면 새 번호로 바뀝니다.</p>
      <h3 class="agrp">승인 대기 <b>${pend.length}</b></h3>
      ${pend.length ? pend.map(row).join('') : '<p class="m-help">기다리는 신청이 없습니다.</p>'}
      ${wait.length ? `<h3 class="agrp">전화번호 바뀜 <b>${wait.length}</b></h3>${wait.map(row).join('')}` : ''}
      <details class="agrp2"><summary>승인된 회원 ${done.length}명${fresh.length ? ` · 실명 전 ${fresh.length}명` : ''}</summary>
        ${done.map(row).join('')}${fresh.map(row).join('')}</details></div>`;
    $('admin').querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => {
      try { await navigator.clipboard.writeText(b.dataset.copy); toast('복사했습니다. members/adjustments.csv 에 붙여 넣으세요.'); }
      catch (e) { window.prompt('길게 눌러 복사하세요', b.dataset.copy); }
    });
    $('admin').querySelectorAll('[data-act]').forEach(b => b.onclick = async () => {
      const act = b.dataset.act, sub = b.dataset.s;
      const ask = { reject: '이 신청을 거절할까요?', filed: '명부에 새 번호를 옮기셨나요? 서버에서 이 번호를 지웁니다.', phone: '본인에게 확인한 번호가 맞나요?', unlink: '이 계정의 연결을 풀까요? 이름과 번호를 다시 적어야 합니다.' }[act];
      if (ask && !confirm(ask)) return;
      const body = { sub, action: act };
      const sel = [...$('admin').querySelectorAll('select[data-m]')].find(x => x.dataset.m === sub);
      if (act === 'approve' && sel) body.member = sel.value || null;
      try {
        await api('POST', '/api/auth/admin/decide' + aq(), body);
        toast({ approve: '승인했습니다.', reject: '거절했습니다.', unlink: '연결을 풀었습니다.', phone: '번호를 확인했습니다.', filed: '서버에서 번호를 지웠습니다.' }[act]);
        loadAdmin();
      } catch (e) { toast(e.message); }
    });
  }

  // ---------- 시작 ----------
  Promise.all([api('GET', '/api/auth/config'), api('GET', '/api/auth/me')])
    .then(([cfg, me]) => {
      S.cfg = cfg; S.me = me.me; render();
      // 가입 관리자가 #admin 으로 들어오면 승인 목록을 바로 연다 (홈의 「할 일」에서 온다)
      if (location.hash === '#admin' && isLoginAdmin()) { $('admin').hidden = false; loadAdmin(); }
    })
    .catch(e => showErr(e.message));
})();
