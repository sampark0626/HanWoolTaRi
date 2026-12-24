// 구글 로그인 → 이름·전화번호 → 이름이 명부에 있으면 바로 승인, 없으면 신규 회원으로 보고 임원진 승인.
// 가입 승인은 첫 화면의 관리 화면(「할 일」)에서 한다.
// ?next=/경로 로 들어오면 로그인·승인을 마친 뒤 그 화면으로 돌아간다(같은 사이트 경로만).
// 로그인 상태는 서버가 주는 쿠키(HttpOnly)로 남는다 — 이 화면은 상태를 보여 주고 활동명을 받을 뿐이다.
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const S = { cfg: null, me: null, justDone: false };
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
        ${me.phoneOk ? '' : `<div class="aphone"><p><b>${me.phoneWait ? '전화번호 바뀜' : '전화번호 확인'}</b></p><p class="m-help">${me.phoneWait
          ? '적으신 번호가 명부와 달라 새 번호로 고칠 예정입니다. 총무가 명부에 옮기면 내 회비가 보입니다. 잘못 적으셨으면 다시 적어주세요.' : '한 번만 확인하면 내 회비를 볼 수 있습니다.'}</p><div id="phSlot"></div></div>`}
        ${NEXT ? `<a class="primary linkbtn" href="${esc(NEXT)}">돌아가기</a>` : '<a class="primary linkbtn" href="/#enter">입장하기</a>'}
        <a class="ghost linkbtn" href="/matches.html#p/${encodeURIComponent(memberKey)}">내 기록 보기</a>
        <a class="ghost linkbtn" style="margin-top:8px" href="/matches.html">경기 기록</a>
        ${me.admin ? '<a class="ghost linkbtn" style="margin-top:8px" href="/#manage">관리 화면</a>' : ''}
        <button type="button" class="ghost" id="logout">로그아웃</button></div>`;
      $('logout').onclick = logout;
      if ($('phSlot')) window.SignIn.mountPhone($('phSlot'), { onMe: x => { S.me = x; render(); toast(x.phoneOk ? '전화번호를 확인했습니다.' : '새 번호를 총무에게 보냈습니다.'); } });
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

  // ---------- 시작 ----------
  Promise.all([api('GET', '/api/auth/config'), api('GET', '/api/auth/me')])
    .then(([cfg, me]) => {
      S.cfg = cfg; S.me = me.me; render();
    })
    .catch(e => showErr(e.message));
})();
