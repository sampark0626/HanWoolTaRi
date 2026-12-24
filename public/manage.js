// 관리 화면의 「회원 명부」와 「직책」 탭.  window.MG
// 열쇠(q)는 app.js 가 준다: 총무 비밀번호이거나, 로그인한 직책으로 들어왔으면 key=me.
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  async function call(path, q, body) {
    const r = await fetch(path + q, body === undefined ? { cache: 'no-store' }
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      .catch(() => { throw new Error('인터넷 연결을 확인하고 다시 눌러주세요.'); });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || '처리하지 못했습니다.');
    return j;
  }
  const hm = iso => new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

  // ---------- 회원 명부 ----------
  const R = { d: null, show: 'act', find: '', open: '' };
  const sizeName = id => ((R.d.sizes.find(s => s.id === id) || {}).name || '');

  function fields(m) {
    const opt = (l, cur, none) => `<option value="">${none}</option>` + l.map(([v, n]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(n)}</option>`).join('');
    return `<div class="evrow">
        <label>등번호 <input name="number" inputmode="numeric" maxlength="3" autocomplete="off" value="${m.number == null ? '' : m.number}"></label>
        <label>사이즈 <select name="size">${opt(R.d.sizes.map(s => [s.id, s.name]), m.size, '없음')}</select></label>
        <label>연령대 <select name="age">${opt(R.d.ages.map(a => [a, a]), m.age, '없음')}</select></label>
        <label>상태 <select name="active"><option value="true"${m.active ? ' selected' : ''}>활동</option><option value="false"${m.active ? '' : ' selected'}>휴면</option></select></label>
      </div><p class="err" role="alert" hidden></p>`;
  }
  function rows() {
    const f = R.find.trim();
    const l = R.d.members.filter(m => (R.show === 'all' || m.active === (R.show === 'act')) && (!f || m.label.includes(f) || String(m.number) === f));
    return l.map(m => `<li>
        <button type="button" class="mgrow${m.active ? '' : ' off'}" data-open="${esc(m.v)}" aria-expanded="${R.open === m.v}">
          <b>${m.number == null ? '—' : m.number}</b><span>${esc(m.label)}<small>${[m.size ? sizeName(m.size) : '사이즈 없음', m.age || '연령대 없음', ...(m.active ? [] : ['휴면'])].map(esc).join(' · ')}</small></span><i>${R.open === m.v ? '닫기' : '고치기'}</i></button>
        ${R.open === m.v ? `<form class="mgform evform" data-save="${esc(m.v)}">${fields(m)}<button type="submit" class="primary">저장</button></form>` : ''}</li>`).join('')
      || '<li class="note">찾는 회원이 없습니다.</li>';
  }
  function drawRoster(box) {
    const n = a => R.d.members.filter(m => m.active === a).length;
    const changed = R.d.members.filter(m => m.added || m.diff.length).length;
    box.innerHTML = `
      <p class="note">회원을 누르면 고칠 수 있습니다. 저장하면 등번호 신청, 자체전 보드, 일정에 바로 반영됩니다. 연락처와 생년은 이 사이트에 없습니다.</p>
      <div class="mgbar"><div class="seg" role="group" aria-label="보기">${[['act', `활동 ${n(true)}`], ['off', `휴면 ${n(false)}`], ['all', '전체']].map(([k, t]) =>
        `<button type="button" data-show="${k}" class="${R.show === k ? 'on' : ''}" aria-pressed="${R.show === k}">${t}</button>`).join('')}</div>
        <input id="mgFind" class="adinput" type="search" placeholder="이름이나 등번호로 찾기" aria-label="회원 찾기" value="${esc(R.find)}"></div>
      <ul class="mglist" id="mgList">${rows()}</ul>
      <details class="mgmore" id="mgAdd"><summary>새 회원 넣기</summary><form class="evform" data-add="1">
        <label>이름 <input name="name" maxlength="20" autocomplete="off" list="mgNew" required></label>
        <datalist id="mgNew">${R.d.newcomers.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
        ${R.d.newcomers.length ? `<p class="note">가입했지만 명부에 없는 분: ${R.d.newcomers.map(esc).join(', ')}</p>` : ''}
        ${fields({ number: null, size: null, age: null, active: true })}<button type="submit" class="primary">명부에 넣기</button></form></details>
      ${R.d.log.length ? `<details class="mgmore"><summary>고친 기록</summary><ul class="mglog">${R.d.log.map(l => `<li><time>${hm(l.at)}</time> ${esc(l.text)} <small>${esc(l.by)}</small></li>`).join('')}</ul></details>` : ''}
      <h3 class="sub">총무 장부로 옮기기</h3>
      <p class="note">${changed ? `총무 PC의 명부와 다른 회원이 ${changed}명입니다. 복사해 members/adjustments.csv 에 붙여 넣으면 장부도 같아집니다.` : '총무 PC의 명부와 다른 것이 없습니다.'}</p>
      ${changed ? '<button type="button" class="ghost" id="mgCopy">보정 줄 복사하기</button>' : ''}`;
  }
  // adjustments.csv 형식(type,name,value,note)
  function lines() {
    const why = `사이트 명부에서 고침 (${new Date().toLocaleDateString('sv-SE')})`, out = [];
    for (const m of R.d.members) {
      if (m.added) out.push(`add,${m.v},,${why}`);
      for (const k of m.diff) {
        if (k === 'active') out.push(`${m.active ? 'active' : 'dormant'},${m.v},,${why}`);
        else out.push(`${k},${m.v},${m[k] == null ? (k === 'number' ? '-' : '') : m[k]},${why}`);
      }
    }
    return out.join('\n');
  }
  async function roster(box, q) {
    if (!box.dataset.ready) {
      box.dataset.ready = '1';
      box.addEventListener('click', async e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.show) { R.show = b.dataset.show; R.open = ''; drawRoster(box); }
        else if (b.dataset.open) { R.open = R.open === b.dataset.open ? '' : b.dataset.open; box.querySelector('#mgList').innerHTML = rows(); }
        else if (b.id === 'mgCopy') {
          try { await navigator.clipboard.writeText(lines()); b.textContent = '복사했습니다'; }
          catch (x) { const t = document.createElement('textarea'); t.className = 'adinput'; t.rows = 8; t.value = lines(); b.replaceWith(t); t.select(); }
        }
      });
      box.addEventListener('input', e => { if (e.target.id === 'mgFind') { R.find = e.target.value; R.open = ''; box.querySelector('#mgList').innerHTML = rows(); } });
      box.addEventListener('submit', async e => {
        e.preventDefault();
        const f = e.target, btn = f.querySelector('.primary'), err = f.querySelector('.err'), v = Object.fromEntries(new FormData(f));
        btn.disabled = true; err.hidden = true;
        try {
          R.d = await call('/api/roster/' + (f.dataset.add ? 'add' : 'save'), box.dataset.q, f.dataset.add ? v : { ...v, member: f.dataset.save });
          R.open = '';
          if (f.dataset.add) R.show = v.active === 'true' ? 'act' : 'off';
          drawRoster(box);
        } catch (x) { err.textContent = x.message; err.hidden = false; btn.disabled = false; }
      });
    }
    box.dataset.q = q;
    if (!R.d) box.innerHTML = '<p class="note">불러오는 중…</p>';
    try { R.d = await call('/api/roster', q); drawRoster(box); }
    catch (e) { box.innerHTML = `<p class="note">${esc(e.message)}</p>`; }
  }

  // ---------- 직책 ----------
  const WHAT = {
    president: '모든 권한을 가집니다.',
    ops: '가입 승인, 회원 명부 보기와 고치기, 글쓰기',
    coach: '가입 승인, 한울·타리 두 팀의 선수 명단과 포메이션 고치기, 글쓰기',
    officer: '부회장·고문처럼 위에 없는 임원. 가입 승인, 글쓰기',
  };
  let P = null;
  function drawRoles(box) {
    const lab = v => (P.members.find(m => m.v === v) || { label: v }).label;
    box.innerHTML = `<p class="note">본인 전화번호가 확인된 분에게만 권한이 열립니다. 한 분이 여러 직책을 가질 수 있습니다.</p><p class="err" role="alert" id="mgRoleErr" hidden></p>`
      + P.kinds.map(k => `<section class="frcard mgrole"><header><h3>${esc(k.name)}</h3><span>${P.roles[k.id].length}명</span></header>
        <p class="frhelp">${WHAT[k.id]}</p>
        <ul>${P.roles[k.id].map(v => `<li><span>${esc(lab(v))}</span><button type="button" data-off="${esc(v)}" data-k="${k.id}">빼기</button></li>`).join('')}</ul>
        <select data-add="${k.id}" aria-label="${esc(k.name)} 넣기"><option value="">회원에서 골라 넣기</option>${P.members.filter(m => !P.roles[k.id].includes(m.v)).map(m => `<option value="${esc(m.v)}">${esc(m.label)}</option>`).join('')}</select></section>`).join('');
  }
  async function setRole(box, k, v, on) {
    const next = { ...P.roles, [k]: on ? [...P.roles[k], v] : P.roles[k].filter(x => x !== v) };
    try { P.roles = (await call('/api/roles', box.dataset.q, { roles: next })).roles; drawRoles(box); }
    catch (e) { drawRoles(box); const m = box.querySelector('#mgRoleErr'); m.textContent = e.message; m.hidden = false; m.scrollIntoView({ block: 'center' }); }
  }
  async function roles(box, q) {
    if (!box.dataset.ready) {
      box.dataset.ready = '1';
      box.addEventListener('click', e => { const b = e.target.closest('[data-off]'); if (b) setRole(box, b.dataset.k, b.dataset.off, false); });
      box.addEventListener('change', e => { if (e.target.dataset.add && e.target.value) setRole(box, e.target.dataset.add, e.target.value, true); });
    }
    box.dataset.q = q;
    try { P = await call('/api/roles', q); drawRoles(box); }
    catch (e) { box.innerHTML = `<p class="note">${esc(e.message)}</p>`; }
  }

  // ---------- 메인의 「관리」 카드 ----------
  function card(me) {
    if (!me || !(me.roles || []).length) {
      return me && me.admin ? `<section class="frcard mgcard"><header><h3>관리</h3></header>
        <button type="button" class="ghost" data-mg="approve">가입 승인</button></section>` : '';
    }
    const caps = me.caps || [], all = caps.includes('all');
    const head = `<section class="frcard mgcard"><header><h3>관리</h3><span>${me.roles.map(esc).join(' · ')}</span></header>`;
    if (!caps.length) return head + `<p class="frhelp">${me.phoneWait ? '전화번호가 명부와 달라 확인을 기다립니다. 총무나 회장이 「가입 승인」에서 번호를 확인하면 열립니다.'
      : '전화번호를 확인하면 관리 기능이 열립니다.'}</p>${me.phoneWait ? '' : '<button type="button" class="primary" data-mg="phone">전화번호 확인하기</button>'}</section>`;
    const b = (c, k, t) => (all || caps.includes(c) ? `<button type="button" class="ghost" data-mg="${k}">${t}</button>` : '');
    return head + `<div class="mgbtns">${b('approve', 'approve', '가입 승인')}${b('roster', 'roster', '회원 명부')}${b('teams', 'board', '팀·포메이션')}${b('all', 'roles', '직책 정하기')}${b('all', 'kit', '전체 관리')}</div></section>`;
  }

  window.MG = { roster, roles, card };
})();
