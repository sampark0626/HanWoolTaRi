// 구글 로그인 → 활동명(실명) → 명단에 있으면 자동 승인(전화 뒷 4자리), 없으면 총무 승인.
// 로그인 상태는 서버가 주는 쿠키(HttpOnly)로 남는다 — 이 화면은 상태를 보여 주고 활동명을 받을 뿐이다.
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const S = { cfg: null, me: null, step: null, adminKey: null };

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
    if (!me) {
      v.innerHTML = `<div class="b-card"><h2>구글로 로그인</h2>
        <p>한 번 로그인하면 이 폰에서는 계속 로그인 상태로 남습니다.</p>
        <div id="gbtn" style="margin-top:14px"></div></div>`;
      drawGoogleButton();
      return;
    }
    if (me.status === 'approved') {
      const who = me.memberLabel || me.name;
      const memberKey = me.member || me.name;
      v.innerHTML = `<div class="b-card"><h2>${esc(who)} 님</h2>
        <p>한울타리 회원으로 확인됐습니다.</p><p class="m-help">${esc(me.email || '')}</p>
        <a class="primary linkbtn" href="/matches.html#p/${encodeURIComponent(memberKey)}">내 기록 보기</a>
        <a class="ghost linkbtn" style="margin-top:8px" href="/matches.html">경기 기록</a>
        <button type="button" class="ghost" id="logout">로그아웃</button></div>`;
      $('logout').onclick = logout;
      return;
    }
    if (me.status === 'pending' && S.step !== 'edit') {
      v.innerHTML = `<div class="b-card"><h2>총무 확인을 기다리는 중</h2>
        <p>활동명: <b>${esc(me.name)}</b></p><p class="m-help">${esc(me.reason || '')}</p>
        <p class="m-help">승인되면 이 화면이 바로 바뀝니다. 다시 열어 확인해 주세요.</p>
        <button type="button" class="ghost" id="editName">활동명 다시 적기</button>
        <button type="button" class="ghost" id="logout">로그아웃</button></div>`;
      $('editName').onclick = () => { S.step = 'edit'; render(); };
      $('logout').onclick = logout;
      return;
    }
    nameForm();
  }

  // 활동명 입력. 명단에 있는 이름이면 서버가 번호(또는 동명이인 고르기)를 되묻는다.
  function nameForm(extra = {}) {
    const me = S.me;
    $('view').innerHTML = `<div class="b-card"><h2>활동명 정하기</h2>
      <p>활동명은 <b>실명</b>으로 적어 주세요. 명단에 있는 이름이면 바로 승인되고, 없으면 총무가 확인합니다.</p>
      ${me.status === 'rejected' ? '<p class="err">이전 신청은 승인되지 않았습니다. 총무에게 문의하거나 다시 신청해 주세요.</p>' : ''}
      <label class="m-field">활동명 (실명)<input id="nm" maxlength="20" autocomplete="name" value="${esc(extra.name || me.name || '')}"></label>
      ${extra.choices ? `<div class="m-field">같은 이름의 회원이 여럿입니다. 본인을 골라 주세요.
        ${extra.choices.map((c, i) => `<label class="m-check"><input type="radio" name="who" value="${esc(c.v)}"${i === 0 ? ' checked' : ''}> ${esc(c.label)}</label>`).join('')}</div>` : ''}
      ${extra.needCode ? `<label class="m-field">본인 확인 — 전화번호 뒷 4자리
        <input id="code" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="0000"></label>` : ''}
      <p id="fErr" class="err" hidden></p>
      <div class="m-row"><button type="button" class="primary" id="go">${extra.needCode ? '확인' : '다음'}</button></div>
      ${extra.needCode ? '<button type="button" class="ghost" id="skip">번호를 모르겠어요 — 총무 확인으로 신청</button>' : ''}
      <button type="button" class="ghost" id="logout">로그아웃</button></div>`;
    const send = async skipCode => {
      const body = { name: $('nm').value };
      const picked = document.querySelector('input[name="who"]:checked');
      if (picked) body.member = picked.value;
      else if (extra.member) body.member = extra.member;
      if ($('code') && !skipCode) body.code = $('code').value;
      if (skipCode) body.skipCode = true;
      try {
        const r = await api('POST', '/api/auth/name', body);
        S.me = r.me; S.step = null; render();
        toast(r.auto ? '명단에서 확인돼 바로 승인됐습니다.' : '신청했습니다. 총무가 확인하면 승인됩니다.');
      } catch (e) {
        const d = e.data || {};
        if (d.needChoice) return nameForm({ name: body.name, choices: d.needChoice });
        if (d.needCode && !$('code')) return nameForm({ name: body.name, needCode: true, member: d.member, choices: extra.choices });
        $('fErr').textContent = e.message; $('fErr').hidden = false;
      }
    };
    $('go').onclick = () => send(false);
    if ($('skip')) $('skip').onclick = () => send(true);
    $('logout').onclick = logout;
  }

  async function logout() {
    await api('POST', '/api/auth/logout').catch(() => {});
    if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect();
    S.me = null; S.step = null; render();
  }

  // 구글 로그인 버튼 (Google Identity Services)
  function drawGoogleButton() {
    const go = () => {
      google.accounts.id.initialize({ client_id: S.cfg.clientId, callback: onCredential, ux_mode: 'popup' });
      google.accounts.id.renderButton($('gbtn'), { theme: 'outline', size: 'large', text: 'signin_with', locale: 'ko', width: 280 });
    };
    if (window.google && google.accounts) return go();
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.onload = go;
    s.onerror = () => showErr('구글 로그인 화면을 불러오지 못했습니다. 잠시 뒤에 다시 열어 주세요.');
    document.head.appendChild(s);
  }
  async function onCredential(resp) {
    try {
      const r = await api('POST', '/api/auth/google', { credential: resp.credential });
      S.me = r.me; render();
    } catch (e) { showErr(e.message); }
  }

  // ---------- 총무 ----------
  $('adminBtn').onclick = () => {
    if (S.adminKey) { $('admin').hidden = !$('admin').hidden; return; }
    $('admin').hidden = false;
    $('admin').innerHTML = `<div class="b-card m-edit"><h2>총무 — 가입 승인</h2>
      <label class="m-field">총무 비밀번호<input id="ak" type="password" autocomplete="off"></label>
      <p id="aErr" class="err" hidden></p>
      <div class="m-row"><button type="button" class="primary" id="aGo">열기</button></div></div>`;
    $('aGo').onclick = () => { S.adminKey = $('ak').value.trim(); loadAdmin(); };
  };
  const STATUS_TXT = { pending: '대기', new: '활동명 전', approved: '승인', rejected: '거절' };
  async function loadAdmin() {
    let r;
    try { r = await api('GET', '/api/auth/admin/accounts?key=' + encodeURIComponent(S.adminKey)); }
    catch (e) {
      S.adminKey = null;
      if ($('aErr')) { $('aErr').textContent = e.message; $('aErr').hidden = false; } else toast(e.message);
      return;
    }
    const opt = sel => '<option value="">명단 밖 새 회원</option>'
      + r.roster.map(x => `<option value="${esc(x.v)}"${x.v === sel ? ' selected' : ''}>${esc(x.label)}</option>`).join('');
    $('admin').innerHTML = `<div class="b-card m-edit"><h2>총무 — 가입 승인</h2>
      <p class="m-help">대기 ${r.accounts.filter(a => a.status === 'pending').length}명 · 승인 ${r.accounts.filter(a => a.status === 'approved').length}명</p>
      ${r.accounts.length ? r.accounts.map(a => `<div class="m-pl" style="flex-wrap:wrap">
        <span class="nm">${esc(a.name || '(활동명 전)')} <small class="m-help">${esc(STATUS_TXT[a.status] || a.status)}${a.decided_by === 'auto' ? ' · 자동' : ''}</small><br>
          <small class="m-help">${esc(a.email || '')}${a.reason ? ' · ' + esc(a.reason) : ''}</small></span>
        ${a.status === 'pending' || a.status === 'rejected' ? `<select data-m="${esc(a.sub)}" style="max-width:150px">${opt(a.member)}</select>
          <button type="button" class="m-btn sm dark" data-act="approve" data-s="${esc(a.sub)}">승인</button>` : ''}
        ${a.status === 'pending' ? `<button type="button" class="m-btn sm warn" data-act="reject" data-s="${esc(a.sub)}">거절</button>` : ''}
        ${a.status === 'approved' ? `<button type="button" class="m-btn sm warn" data-act="unlink" data-s="${esc(a.sub)}">연결 해제</button>` : ''}
      </div>`).join('') : '<p class="m-help">아직 로그인한 계정이 없습니다.</p>'}</div>`;
    $('admin').querySelectorAll('[data-act]').forEach(b => b.onclick = async () => {
      const act = b.dataset.act, sub = b.dataset.s;
      if (act !== 'approve' && !confirm(act === 'reject' ? '이 신청을 거절할까요?' : '이 계정의 연결을 풀까요? 활동명을 다시 정해야 합니다.')) return;
      const body = { sub, action: act };
      const sel = [...$('admin').querySelectorAll('select[data-m]')].find(x => x.dataset.m === sub);
      if (act === 'approve' && sel) body.member = sel.value || null;
      try {
        await api('POST', '/api/auth/admin/decide?key=' + encodeURIComponent(S.adminKey), body);
        toast({ approve: '승인했습니다.', reject: '거절했습니다.', unlink: '연결을 풀었습니다.' }[act]);
        loadAdmin();
      } catch (e) { toast(e.message); }
    });
  }

  // ---------- 시작 ----------
  Promise.all([api('GET', '/api/auth/config'), api('GET', '/api/auth/me')])
    .then(([cfg, me]) => { S.cfg = cfg; S.me = me.me; render(); })
    .catch(e => showErr(e.message));
})();
