// 관리 화면의 「할 일」 · 「회원」 · 「직책」.  window.MG
// 열쇠(q)는 app.js 가 준다: 총무 비밀번호이거나, 로그인한 직책으로 들어왔으면 key=me.
// 무엇을 할 수 있는지는 서버가 정한다. 여기서는 할 수 없는 것을 보이지 않게 할 뿐이다.
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  async function call(path, q, body) {
    const r = await fetch(path + q, body === undefined ? { cache: 'no-store' }
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      .catch(() => { throw new Error('인터넷 연결을 확인하고 다시 눌러 주세요.'); });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || '처리하지 못했습니다.');
    return j;
  }
  const hm = iso => new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  const tel = p => String(p || '').replace(/^(\d{3})(\d{3,4})(\d{4})$/, '$1-$2-$3');
  // 복사. 막힌 브라우저에서는 글상자를 펼쳐 손으로 복사하게 한다
  async function copy(btn, text) {
    const was = btn.textContent;
    try { await navigator.clipboard.writeText(text); btn.textContent = '복사했습니다'; setTimeout(() => { btn.textContent = was; }, 2000); }
    catch (x) { const t = document.createElement('textarea'); t.className = 'adinput'; t.rows = 6; t.value = text; btn.replaceWith(t); t.select(); }
  }
  const site = () => location.origin;
  const inviteText = names => `한울타리 FC 사이트 가입 안내\n\n${names.join(', ')} 님, 아래 주소에서 구글로 로그인하고 이름과 전화번호를 입력하시면 바로 가입됩니다.\n${site()}`;

  // ---------- 함께 쓰는 자료 ----------
  const D = { q: '', caps: [], full: false, roster: null, acc: null, ev: null, ideas: null, con: null };
  const can = c => D.full || D.caps.includes(c);
  const use = (q, me) => { D.q = q; D.full = q !== '?key=me' || ((me && me.caps) || []).includes('all'); D.caps = (me && me.caps) || []; };
  const get = (path, ok) => (ok ? call(path, D.q) : Promise.resolve(null));
  async function loadAcc() { D.acc = await get('/api/auth/admin/accounts', can('approve')); }
  async function loadRoster() { D.roster = await get('/api/roster', can('members')); }
  const labelOf = v => ((D.roster && D.roster.members.find(m => m.v === v)) || {}).label || v;
  const accOf = v => (D.acc ? D.acc.accounts.find(a => a.status === 'approved' && (a.member || a.name) === v) : null);

  // 총무 PC 명부로 옮길 줄 — adjustments.csv 형식(type,name,value,note)
  const changed = () => D.roster.members.filter(m => m.added || m.diff.length);
  function lines() {
    const why = `사이트 명부에서 수정 (${new Date().toLocaleDateString('sv-SE')})`, out = [];
    for (const m of D.roster.members) {
      if (m.added) out.push(`add,${m.v},,${why}`);
      for (const k of m.diff) {
        if (k === 'active') out.push(`${m.active ? 'active' : 'dormant'},${m.v},,${why}`);
        else out.push(`${k},${m.v},${m[k] == null ? (k === 'number' ? '-' : '') : m[k]},${why}`);
      }
    }
    return out.join('\n');
  }
  async function decide(sub, action, extra) { await call('/api/auth/admin/decide', D.q, { sub, action, ...extra }); }
  const errIn = (el, e) => { const p = el.querySelector('.err'); if (p) { p.textContent = e.message; p.hidden = false; } else window.alert(e.message); };

  // ---------- 할 일 ----------
  const notAnswered = e => D.ev.members.filter(m => m.active && !(e.replies[m.v] || {}).s);
  function todoCard(title, n, body, id) {
    return `<section class="frcard mgtodo"${id ? ` id="${id}"` : ''}><header><h3>${title}</h3><span>${n}</span></header>${body}<p class="err" role="alert" hidden></p></section>`;
  }
  function drawTodo(box) {
    const out = [], a = D.acc ? D.acc.accounts : [];
    const pend = a.filter(x => x.status === 'pending');
    if (pend.length) {
      const opt = sel => '<option value="">명부에 없는 새 회원</option>' + D.acc.roster.map(x => `<option value="${esc(x.v)}"${x.v === sel ? ' selected' : ''}>${esc(x.label)}</option>`).join('');
      out.push(todoCard('가입 승인', pend.length + '명', `<ul class="mgrows">${pend.map(x => `<li data-sub="${esc(x.sub)}">
        <p class="mgwho"><b>${esc(x.name)}</b> ${esc(tel(x.phone))}<small>${esc(x.email || '')}</small></p><p class="frhelp">${esc(x.reason || '')}</p>
        <label class="mgsel">명부에서 회원 선택<select>${opt(x.member)}</select></label>
        <div class="mgacts"><button type="button" class="primary" data-do="approve">승인</button><button type="button" class="ghost" data-do="reject">거절</button></div></li>`).join('')}</ul>`));
    }
    const diff = a.filter(x => x.status === 'approved' && x.phone);
    if (diff.length) {
      out.push(todoCard('전화번호가 명부와 다름', diff.length + '명', `<p class="frhelp">본인에게 확인하고 총무 PC 명부에 옮긴 뒤 「반영 완료」를 눌러 주세요. 반영 후 해당 회원의 회비와 관리 기능이 열립니다.</p>
        <ul class="mgrows">${diff.map(x => `<li data-sub="${esc(x.sub)}"><p class="mgwho"><b>${esc(x.memberLabel || x.name)}</b> ${x.phoneSeen ? `<a href="tel:${esc(x.phone)}">${esc(tel(x.phone))}</a>` : esc(x.phone)}</p>
          <div class="mgacts">${x.phoneSeen ? `<button type="button" class="ghost" data-copy="${esc(`phone,${x.member || x.name},${tel(x.phone)},본인이 가입하며 입력한 번호`)}">명부용 줄 복사</button>` : ''}
          <button type="button" class="ghost" data-do="filed">반영 완료</button></div></li>`).join('')}</ul>
        ${diff.some(x => !x.phoneSeen) ? '<p class="frhelp">번호 전체는 연락처를 볼 수 있는 분에게만 보입니다.</p>' : ''}`));
    }
    const nw = D.roster ? D.roster.newcomers : [];
    if (nw.length && can('roster'))
      out.push(todoCard('명부에 추가할 새 회원', nw.length + '명', `<p class="frhelp">가입은 승인되었지만 회원 명부에는 아직 없습니다.</p><ul class="mgrows">${nw.map(n => `<li data-sub="${esc((accOf(n) || {}).sub || '')}"><p class="mgwho"><b>${esc(n)}</b></p>
        <div class="mgacts"><button type="button" class="primary" data-addnew="${esc(n)}">명부에 추가</button><button type="button" class="ghost" data-do="unlink">가입 취소</button></div></li>`).join('')}</ul>`));
    const e = D.ev && D.ev.upcoming.find(x => x.status !== 'cancelled');
    if (e) {
      const l = notAnswered(e);
      if (l.length) out.push(todoCard('참석 여부 미응답 회원', l.length + '명', `<p class="frhelp"><b>${esc(e.title)}</b> ${esc(window.Schedule.when(e))} · 참석 ${e.yes}명, 불참 ${e.no}명</p>
        <details class="mgnames"><summary>이름 보기</summary><p>${l.map(m => esc(m.label)).join(', ')}</p></details>
        <button type="button" class="ghost" data-txt="answer">안내 문구 복사</button>`));
    }
    const fresh = D.ideas ? D.ideas.ideas.filter(x => x.state === 'new').length : 0;
    if (fresh) out.push(todoCard('새 건의', fresh + '건', '<button type="button" class="ghost" data-open="idea">건의함 열기</button>'));
    if (D.roster) {
      const no = D.roster.members.filter(m => m.active && m.join === 'no');
      if (no.length) out.push(todoCard('아직 가입하지 않은 활동 회원', no.length + '명', `<details class="mgnames"><summary>이름 보기</summary><p>${no.map(m => esc(m.label)).join(', ')}</p></details>
        <button type="button" class="ghost" data-txt="invite">가입 안내 문구 복사</button>`));
      const ch = can('roster') ? changed() : [];
      if (ch.length) out.push(todoCard('총무 PC 명부로 옮길 변경', ch.length + '명', `<p class="frhelp">복사해서 members/adjustments.csv 에 붙여 넣으면 PC 명부도 같아집니다.</p>
        <details class="mgnames"><summary>이름 보기</summary><p>${ch.map(m => esc(m.label)).join(', ')}</p></details>
        <button type="button" class="ghost" data-txt="lines">옮길 줄 복사</button>`));
    }
    if (box.count) box.count(out.length);
    box.innerHTML = out.join('') || '<p class="mgempty">처리할 일이 없습니다.</p>';
  }
  async function todo(box, q, me, o) {
    use(q, me);
    if (!box.dataset.ready) {
      box.dataset.ready = '1';
      box.addEventListener('click', async ev => {
        const b = ev.target.closest('button'); if (!b) return;
        const card = b.closest('.mgtodo');
        if (b.dataset.copy) return copy(b, b.dataset.copy);
        if (b.dataset.open) return box.go(b.dataset.open);
        if (b.dataset.addnew) return box.go('roster', b.dataset.addnew);
        if (b.dataset.txt === 'lines') return copy(b, lines());
        if (b.dataset.txt === 'invite') return copy(b, inviteText(D.roster.members.filter(m => m.active && m.join === 'no').map(m => m.label)));
        if (b.dataset.txt === 'answer') {
          const e = D.ev.upcoming.find(x => x.status !== 'cancelled');
          return copy(b, `${e.title} ${window.Schedule.when(e)}${e.place ? ' · ' + e.place : ''}\n\n${notAnswered(e).map(m => m.label).join(', ')} 님, 참석 여부를 선택해 주세요.\n${site()}`);
        }
        if (!b.dataset.do) return;
        const li = b.closest('li'), act = b.dataset.do;
        const ask = { reject: '이 가입 신청을 거절하시겠습니까?', filed: '본인 확인과 PC 명부 반영을 마치셨습니까? 확인하면 이 회원의 회비 화면이 열립니다.', unlink: '이 회원의 가입을 취소하시겠습니까? 다시 들어오려면 이름과 번호를 새로 입력해야 합니다.' }[act];
        if (ask && !window.confirm(ask)) return;
        b.disabled = true;
        try {
          await decide(li.dataset.sub, act, act === 'approve' ? { member: li.querySelector('select').value || null } : {});
          await Promise.all([loadAcc(), loadRoster()]); drawTodo(box);
        } catch (e) { b.disabled = false; errIn(card, e); }
      });
    }
    box.go = o.go; box.count = o.count;
    box.innerHTML = '<p class="note">불러오는 중…</p>';
    try {
      await Promise.all([loadAcc(), loadRoster(), get('/api/events/admin/list', can('events')).then(j => { D.ev = j; }), get('/api/ideas/admin/list', can('idea')).catch(() => null).then(j => { D.ideas = j; })]);
      drawTodo(box);
    } catch (e) { box.innerHTML = `<p class="note">${esc(e.message)}</p>`; }
  }

  // ---------- 회원 ----------
  const R = { show: 'act', find: '', sort: 'name', open: '', multi: false, sel: new Set(), seen: {}, add: '' };
  const JOIN = { yes: ['가입함', 'ok'], wait: ['승인 대기', 'wait'], no: ['미가입', 'no'] };
  const PHONE = { ok: ['확인됨', 'ok'], diff: ['명부와 다름', 'wait'], no: ['확인 전', 'no'], none: ['명부에 없음', 'no'] };
  const FILTER = {
    act: ['활동', m => m.active], nojoin: ['미가입', m => m.active && m.join !== 'yes'],
    phone: ['번호 확인 필요', m => m.join === 'yes' && m.phone !== 'ok'], off: ['휴면', m => !m.active], all: ['전체', () => true],
  };
  const SORT = {
    name: ['이름순', (a, b) => a.label.localeCompare(b.label, 'ko')],
    number: ['등번호순', (a, b) => (a.number == null ? 1e4 : a.number) - (b.number == null ? 1e4 : b.number)],
    join: ['미가입 회원 우선', (a, b) => 'nwy'.indexOf(a.join[0]) - 'nwy'.indexOf(b.join[0]) || a.label.localeCompare(b.label, 'ko')],
  };
  const sizeName = id => ((D.roster.sizes.find(s => s.id === id) || {}).name || '');
  const tag = ([t, c]) => `<span class="mgtag ${c}">${t}</span>`;

  function fields(m) {
    const opt = (l, cur, none) => `<option value="">${none}</option>` + l.map(([v, n]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(n)}</option>`).join('');
    return `<div class="evrow">
        <label>등번호 <input name="number" inputmode="numeric" maxlength="3" autocomplete="off" value="${m.number == null ? '' : m.number}"></label>
        <label>사이즈 <select name="size">${opt(D.roster.sizes.map(s => [s.id, s.name]), m.size, '없음')}</select></label>
        <label>연령대 <select name="age">${opt(D.roster.ages.map(a => [a, a]), m.age, '없음')}</select></label>
        <label>상태 <select name="active"><option value="true"${m.active ? ' selected' : ''}>활동</option><option value="false"${m.active ? '' : ' selected'}>휴면</option></select></label>
      </div><p class="err" role="alert" hidden></p>`;
  }
  function contactBox(m) {
    const c = D.con; if (!c) return '';
    if (!c.can) return can('contact') || D.full ? `<p class="frhelp">연락처: ${esc(c.why)}</p>` : '';
    const s = R.seen[m.v];
    if (s) return `<dl class="mgcon"><dt>전화번호</dt><dd>${s.phone ? `<a href="tel:${esc(s.phone)}">${esc(tel(s.phone))}</a>` : '없음'}</dd><dt>생년월일</dt><dd>${/^\d{4}$/.test(s.birth) ? esc(s.birth) + '년생' : esc(s.birth) || '없음'}</dd></dl>`;
    return c.has[m.v] ? '<button type="button" class="ghost" data-see="1">연락처 보기</button><p class="frhelp">열람 기록이 저장됩니다.</p>' : '<p class="frhelp">등록한 연락처가 없습니다.</p>';
  }
  function detail(m) {
    const a = accOf(m.v);
    return `<div class="mgdetail" data-v="${esc(m.v)}">
      ${contactBox(m)}
      ${can('roster') ? `<form class="mgform evform" data-save="${esc(m.v)}">${fields(m)}<button type="submit" class="primary">저장</button></form>` : ''}
      <div class="mgacts">${D.full ? '<button type="button" class="ghost" data-page="1">회원 화면 보기</button>' : ''}
        ${a ? '<button type="button" class="ghost" data-unlink="1">구글 연결 해제</button>' : ''}</div></div>`;
  }
  function rows() {
    const f = R.find.trim(), l = D.roster.members.filter(m => FILTER[R.show][1](m) && (!f || m.label.includes(f) || String(m.number) === f)).sort(SORT[R.sort][1]);
    if (!l.length) return '<p class="mgempty">찾는 회원이 없습니다.</p>';
    return `<table class="mgtable"><thead><tr>${R.multi ? '<th class="c"><span class="sr">선택</span></th>' : ''}<th>이름</th><th>구글 가입</th><th>전화번호</th><th>등번호</th><th>사이즈</th><th>연령대</th><th>상태</th></tr></thead><tbody>${l.map(m => {
      const on = R.open === m.v;
      return `<tr class="${m.active ? '' : 'off'}${on ? ' on' : ''}">
        ${R.multi ? `<td class="c"><input type="checkbox" data-pick="${esc(m.v)}" aria-label="${esc(m.label)} 선택"${R.sel.has(m.v) ? ' checked' : ''}></td>` : ''}
        <td class="n"><button type="button" data-open="${esc(m.v)}" aria-expanded="${on}">${esc(m.label)}${m.roles.length ? `<small>${m.roles.map(esc).join(', ')}</small>` : ''}</button></td>
        <td class="j">${tag(JOIN[m.join])}</td><td class="p">${m.join === 'yes' || m.phone === 'none' ? tag(PHONE[m.phone]) : '<span class="mgdash">–</span>'}</td>
        <td class="k">${m.number == null ? '<span class="mgdash">없음</span>' : `<b>${m.number}</b><i>번</i>`}</td><td class="s">${m.size ? esc(sizeName(m.size)) : '<span class="mgdash">–</span>'}</td>
        <td class="a">${m.age ? esc(m.age) : '<span class="mgdash">–</span>'}</td><td class="t">${m.active ? '활동' : '휴면'}</td></tr>
        ${on ? `<tr class="d"><td colspan="${R.multi ? 8 : 7}">${detail(m)}</td></tr>` : ''}`;
    }).join('')}</tbody></table>`;
  }
  const bulkBar = () => (R.multi ? `<div class="mgbulk"><b>${R.sel.size}명 선택</b><button type="button" class="ghost" data-bulk="invite"${R.sel.size ? '' : ' disabled'}>가입 안내 문구 복사</button>
      ${can('roster') ? `<button type="button" class="ghost" data-bulk="on"${R.sel.size ? '' : ' disabled'}>활동으로</button><button type="button" class="ghost" data-bulk="off"${R.sel.size ? '' : ' disabled'}>휴면으로</button>` : ''}<p class="err" role="alert" hidden></p></div>` : '');
  function drawList(box) { box.querySelector('#mgList').innerHTML = bulkBar() + rows(); }
  function drawRoster(box) {
    const ms = D.roster.members, c = D.con;
    box.innerHTML = `
      <div class="mgbar"><div class="mgchips" role="group" aria-label="보기">${Object.entries(FILTER).map(([k, [t, fn]]) =>
        `<button type="button" data-show="${k}" class="${R.show === k ? 'on' : ''}" aria-pressed="${R.show === k}">${t} <b>${ms.filter(fn).length}</b></button>`).join('')}</div>
        <div class="mgfind"><input id="mgFind" class="adinput" type="search" placeholder="이름이나 등번호로 찾기" aria-label="회원 찾기" value="${esc(R.find)}">
        <select id="mgSort" class="adinput" aria-label="순서">${Object.entries(SORT).map(([k, [t]]) => `<option value="${k}"${R.sort === k ? ' selected' : ''}>${t}</option>`).join('')}</select>
        <button type="button" class="ghost" id="mgMulti" aria-pressed="${R.multi}">${R.multi ? '선택 끝내기' : '여러 명 선택'}</button></div></div>
      <div id="mgList"></div>
      ${can('roster') ? `<details class="mgmore" id="mgAdd"${R.add ? ' open' : ''}><summary>새 회원 추가</summary><form class="evform" data-add="1">
        <label>이름 <input name="name" maxlength="20" autocomplete="off" value="${esc(R.add)}" required></label>
        ${fields({ number: null, size: null, age: null, active: true })}<button type="submit" class="primary">명부에 추가</button></form></details>` : ''}
      ${D.roster.log.length ? `<details class="mgmore"><summary>수정 기록</summary><ul class="mglog">${D.roster.log.map(l => `<li><time>${hm(l.at)}</time> ${esc(l.text)} <small>${esc(l.by)}</small></li>`).join('')}</ul></details>` : ''}
      ${c && c.can && c.edit ? `<details class="mgmore" id="mgCon"><summary>연락처 등록과 열람 기록</summary><div class="evform">
        <p class="frhelp">${c.at ? `${hm(c.at)}에 등록한 ${Object.keys(c.has).length}명의 연락처가 있습니다.` : '아직 등록한 연락처가 없습니다.'} 회장·운영단·임원 중 본인 확인을 받은 분만 한 명씩 볼 수 있습니다.</p>
        <form data-con="1"><label>연락처 파일 <small>총무 PC의 reports/contacts_upload.json</small><input type="file" name="file" accept=".json,application/json" required></label>
        <p class="err" role="alert" hidden></p><button type="submit" class="primary">등록</button></form>
        ${c.at ? '<button type="button" class="plainlink" id="mgConClear">등록한 연락처 모두 삭제</button>' : ''}
        <ul class="mglog" id="mgConLog"></ul></div></details>` : ''}`;
    drawList(box);
  }
  async function roster(box, q, me, o) {
    use(q, me);
    if (!box.dataset.ready) {
      box.dataset.ready = '1';
      box.addEventListener('click', async e => {
        const b = e.target.closest('button'); if (!b) return;
        const d = b.dataset, v = (b.closest('.mgdetail') || { dataset: {} }).dataset.v;
        if (d.show) { R.show = d.show; R.open = ''; R.sel.clear(); drawRoster(box); }
        else if (d.open) { R.open = R.open === d.open ? '' : d.open; R.seen = {}; drawList(box); }   // 다른 회원을 열면 앞 연락처는 치운다
        else if (b.id === 'mgMulti') { R.multi = !R.multi; R.sel.clear(); drawRoster(box); }
        else if (d.page) box.view(v);
        else if (d.see) {
          b.disabled = true;
          try { R.seen = { [v]: await call('/api/contacts/view', '', { member: v }) }; drawList(box); }
          catch (x) { b.disabled = false; b.nextElementSibling.textContent = x.message; }
        } else if (d.unlink) {
          if (!window.confirm(`${labelOf(v)} 님의 구글 계정 연결을 해제하시겠습니까? 다시 들어오려면 이름과 번호를 새로 입력해야 합니다.`)) return;
          try { await decide(accOf(v).sub, 'unlink'); await Promise.all([loadAcc(), loadRoster()]); drawRoster(box); } catch (x) { window.alert(x.message); }
        } else if (d.bulk) {
          const names = [...R.sel];
          if (d.bulk === 'invite') return copy(b, inviteText(names.map(labelOf)));
          if (!window.confirm(`${names.length}명을 ${d.bulk === 'on' ? '활동' : '휴면'}으로 변경하시겠습니까?`)) return;
          b.disabled = true;
          try { D.roster = await call('/api/roster/bulk', D.q, { members: names, active: d.bulk === 'on' }); R.sel.clear(); drawRoster(box); }
          catch (x) { b.disabled = false; errIn(b.closest('.mgbulk'), x); }
        } else if (b.id === 'mgConClear') {
          if (!window.confirm('사이트에 등록한 연락처를 모두 삭제하시겠습니까? PC 명부는 그대로입니다.')) return;
          try { await call('/api/contacts/clear', '', {}); D.con = await call('/api/contacts/status', ''); drawRoster(box); } catch (x) { window.alert(x.message); }
        }
      });
      box.addEventListener('input', e => {
        if (e.target.id === 'mgFind') { R.find = e.target.value; R.open = ''; drawList(box); }
      });
      box.addEventListener('change', e => {
        if (e.target.id === 'mgSort') { R.sort = e.target.value; drawList(box); }
        else if (e.target.dataset.pick) {
          const v = e.target.dataset.pick;
          if (e.target.checked) R.sel.add(v); else R.sel.delete(v);
          box.querySelector('.mgbulk').outerHTML = bulkBar();
        }
      });
      box.addEventListener('toggle', async e => {
        if (e.target.id !== 'mgCon' || !e.target.open) return;
        const l = await call('/api/contacts/log', '').catch(() => null), ul = box.querySelector('#mgConLog');
        if (l && ul) ul.innerHTML = l.log.map(x => `<li><time>${hm(x.at)}</time> ${esc(x.text)} <small>${esc(x.by)}</small></li>`).join('') || '<li>아직 열람 기록이 없습니다.</li>';
      }, true);
      box.addEventListener('submit', async e => {
        e.preventDefault();
        const f = e.target, btn = f.querySelector('.primary'), err = f.querySelector('.err');
        btn.disabled = true; err.hidden = true;
        try {
          if (f.dataset.con) {
            let doc; try { doc = JSON.parse(await f.elements.file.files[0].text()); } catch (x) { throw new Error('연락처 파일이 아닙니다.'); }
            await call('/api/contacts/upload', '', doc);
            D.con = await call('/api/contacts/status', '');
          } else {
            const v = Object.fromEntries(new FormData(f));
            D.roster = await call('/api/roster/' + (f.dataset.add ? 'add' : 'save'), D.q, f.dataset.add ? v : { ...v, member: f.dataset.save });
            R.open = ''; R.add = '';
            if (f.dataset.add) R.show = v.active === 'true' ? 'act' : 'off';
          }
          drawRoster(box);
        } catch (x) { err.textContent = x.message; err.hidden = false; btn.disabled = false; }
      });
    }
    box.view = o.view; R.seen = {};
    if (o.add) R.add = o.add;
    if (!D.roster) box.innerHTML = '<p class="note">불러오는 중…</p>';
    try {
      await Promise.all([loadRoster(), loadAcc(), call('/api/contacts/status', '').catch(() => null).then(c => { D.con = c; })]);
      drawRoster(box);
      if (o.add) box.querySelector('#mgAdd').scrollIntoView({ block: 'center' });
    } catch (e) { box.innerHTML = `<p class="note">${esc(e.message)}</p>`; }
  }

  // ---------- 직책 ----------
  const WHAT = {
    president: '모든 권한을 가집니다.',
    ops: '가입 승인, 회원 명부, 일정, 유니폼 신청, 회비 등록, 글쓰기, 연락처 보기',
    coach: '가입 승인, 한울·타리 두 팀의 선수 명단과 포메이션 수정, 글쓰기',
    officer: '부회장·고문처럼 위에 없는 임원. 가입 승인, 회원 명부 보기, 글쓰기, 연락처 보기',
  };
  const SEES = ['president', 'ops', 'officer'];       // 연락처를 볼 수 있는 직책
  let P = null;
  function trustOf(v) {
    const a = accOf(v);
    if (!a) return '<small>아직 가입 전</small>';
    if (!a.phoneOk) return '<small>전화번호 확인 전</small>';
    return a.trusted ? `<small>연락처 볼 수 있음</small><button type="button" class="plain" data-trust="0" data-t="${esc(v)}">닫기</button>`
      : `<button type="button" class="plain blue" data-trust="1" data-t="${esc(v)}">본인 확인</button>`;
  }
  function drawRoles(box) {
    const lab = v => (P.members.find(m => m.v === v) || { label: v }).label;
    box.innerHTML = `<p class="note">권한은 전화번호가 확인된 분에게만 열립니다. 연락처는 여기에 더해 「본인 확인」을 눌러 준 구글 계정에만 보입니다. 한 분이 여러 직책을 가질 수 있습니다.</p><p class="err" role="alert" id="mgRoleErr" hidden></p>
      <div class="mgroles">` + P.kinds.map(k => `<section class="frcard mgrole"><header><h3>${esc(k.name)}</h3><span>${P.roles[k.id].length}명</span></header>
        <p class="frhelp">${WHAT[k.id]}</p>
        <ul>${P.roles[k.id].map(v => `<li><span>${esc(lab(v))}</span>${SEES.includes(k.id) ? trustOf(v) : ''}<button type="button" data-off="${esc(v)}" data-k="${k.id}">제외</button></li>`).join('')}</ul>
        <select data-add="${k.id}" aria-label="${esc(k.name)} 추가"><option value="">회원에서 선택해 추가</option>${P.members.filter(m => !P.roles[k.id].includes(m.v)).map(m => `<option value="${esc(m.v)}">${esc(m.label)}</option>`).join('')}</select></section>`).join('') + '</div>';
  }
  const roleErr = (box, e) => { drawRoles(box); const m = box.querySelector('#mgRoleErr'); m.textContent = e.message; m.hidden = false; m.scrollIntoView({ block: 'center' }); };
  async function setRole(box, k, v, on) {
    const next = { ...P.roles, [k]: on ? [...P.roles[k], v] : P.roles[k].filter(x => x !== v) };
    try { P.roles = (await call('/api/roles', D.q, { roles: next })).roles; drawRoles(box); } catch (e) { roleErr(box, e); }
  }
  async function roles(box, q, me) {
    use(q, me);
    if (!box.dataset.ready) {
      box.dataset.ready = '1';
      box.addEventListener('click', async e => {
        const t = e.target.closest('[data-trust]'), b = e.target.closest('[data-off]');
        if (b) return setRole(box, b.dataset.k, b.dataset.off, false);
        if (!t) return;
        const a = accOf(t.dataset.t), on = t.dataset.trust === '1';
        if (!window.confirm(on ? `${a.memberLabel || a.name} 님이 사용하는 구글 계정이 맞습니까?\n\n${a.email}\n\n맞으면 이 계정에서 회원들의 전화번호와 생년월일을 볼 수 있습니다.` : '이 계정에서 연락처를 볼 수 없도록 변경하시겠습니까?')) return;
        try { await decide(a.sub, 'trust', { on }); await loadAcc(); drawRoles(box); } catch (x) { roleErr(box, x); }
      });
      box.addEventListener('change', e => { if (e.target.dataset.add && e.target.value) setRole(box, e.target.dataset.add, e.target.value, true); });
    }
    try { [P] = await Promise.all([call('/api/roles', q), loadAcc()]); drawRoles(box); }
    catch (e) { box.innerHTML = `<p class="note">${esc(e.message)}</p>`; }
  }

  // ---------- 메인 맨 위의 「관리」 ----------
  // 자주 쓰는 메뉴를 바로 연다. 볼 수 없는 메뉴는 넣지 않는다.
  const QUICK = [['todo', '할 일', 'approve'], ['roster', '회원 명부', 'members'], ['dues', '회비', 'dues'], ['cal', '일정·참석', 'events'], ['idea', '건의함', 'idea'], ['board', '팀·포메이션', 'teams']];
  function card(me) {
    if (!me || (!(me.roles || []).length && !me.admin)) return '';
    const caps = me.caps || [];
    const head = `<section class="mgcard"><header><h3>관리</h3><span>${(me.roles || []).map(esc).join(' · ')}</span></header>`;
    // 직책은 있는데 번호 확인이 안 끝난 분: 왜 안 열리는지 말하고 그 자리에서 적게 한다
    if (!caps.length && !me.admin) return head + `<p>${me.phoneWait
      ? '입력하신 전화번호가 명부와 달라 관리 메뉴가 닫혀 있습니다. 현재 사용하는 번호를 다시 입력해 주세요. 번호가 바뀌었으면 회장이 확인한 뒤 열립니다.'
      : '전화번호를 한 번 확인하면 관리 메뉴가 열립니다.'}</p><div id="mgPhone"></div></section>`;
    const list = QUICK.filter(([, , c]) => caps.includes('all') || caps.includes(c) || (c === 'approve' && me.admin));
    return head + `<div class="mgbtns">${list.map(([k, t]) => `<button type="button" data-mg="${k}">${t}</button>`).join('')}</div></section>`;
  }

  window.MG = { todo, roster, roles, card };
})();
