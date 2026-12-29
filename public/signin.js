// 로그인 · 가입 조각. 첫 화면(app.js)과 계정 화면(account.js)이 같이 쓴다.
//   구글 버튼 한 번 → (처음이면) 이름과 전화번호 → 끝. 이름이 명부에 있으면 그 자리에서 승인된다.
// 화면은 상자 하나만 그린다. 승인된 뒤에 어디로 갈지는 부른 쪽이 onMe 에서 정한다.
(() => {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  // 구글은 다른 앱 안에 뜨는 브라우저의 로그인을 막는다(disallowed_useragent). 회원 대부분은 카톡 링크로 들어온다.
  function inApp(ua) {
    if (/KAKAOTALK/i.test(ua)) return 'kakao';
    return /NAVER\(inapp|Instagram|FBAN|FBAV|\bLine\/|DaumApps|; wv\)/i.test(ua) ? 'other' : '';
  }
  const outUrl = href => 'kakaotalk://web/openExternal?url=' + encodeURIComponent(href);

  async function post(path, body) {
    let r;
    try {
      r = await fetch(path, { method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    } catch (e) { throw new Error('인터넷 연결을 확인하고 다시 눌러 주세요.'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || '잠시 후 다시 시도해 주세요.'); e.data = j; throw e; }
    return j;
  }

  // 전화번호 칸: 숫자만 남겨 010-1234-5678 꼴로 보여 준다. 지우거나 붙여넣어도 자연스럽게.
  // +82 10-… 로 붙여넣은 것도 0으로 시작하는 국내 번호로 맞춘다.
  function formatPhone(raw) {
    let d = String(raw == null ? '' : raw).replace(/\D/g, '');
    if (/^82(?=10)/.test(d)) d = '0' + d.slice(2);
    d = d.slice(0, 11);
    return d.length <= 3 ? d
      : d.length <= 7 ? `${d.slice(0, 3)}-${d.slice(3)}`
        : `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
  }
  // 입력 칸에 붙인다. 하이픈을 지우거나 글자 사이에 넣어도 숫자 차례대로 제자리를 찾아 준다.
  function phoneInput(input) {
    if (!input) return input;
    const fit = () => {
      const v = input.value, next = formatPhone(v);
      if (next === v) return;
      const pos = input.selectionStart;
      input.value = next;
      if (typeof pos !== 'number') return;
      if (pos >= v.length) { try { input.setSelectionRange(next.length, next.length); } catch (e) { /* 무시 */ } return; }
      const n = v.slice(0, pos).replace(/\D/g, '').length;      // 커서 앞에 있던 숫자 수
      let i = 0, c = 0;
      while (i < next.length && c < n) { if (/\d/.test(next[i])) c++; i++; }
      try { input.setSelectionRange(i, i); } catch (e) { /* 무시 */ }
    };
    input.addEventListener('input', fit);
    input.addEventListener('change', fit);     // 자동완성·붙여넣기 뒤
    fit();
    return input;
  }

  let script = null;                       // 구글 스크립트는 한 번만 부른다
  const loadGoogle = () => script || (script = new Promise((ok, no) => {
    if (window.google && window.google.accounts) return ok();
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = ok; s.onerror = () => { script = null; no(new Error('구글 로그인 버튼을 불러오지 못했습니다. 화면을 새로 열어 주세요.')); };
    document.head.appendChild(s);
  }));

  // box: 그릴 자리.  o: { me, onMe(me) }
  function mount(box, o) {
    const me = o.me;
    const err = m => { const p = box.querySelector('.sgerr'); if (p) { p.textContent = m; p.hidden = !m; } };
    const paint = html => { box.innerHTML = `<div class="sgbox${me ? '' : ' sgin'}">${html}<p class="sgload" role="status" aria-live="polite" hidden></p><p class="sgerr" role="alert" hidden></p></div>`; };
    // 구글 팝업이 닫힌 뒤 서버가 확인을 마칠 때까지(잠긴 서버가 깨어나는 동안 몇 초 걸린다)
    // 진행 중임을 보여 주고, 그 사이에는 버튼을 다시 누르지 못하게 한다.
    let busy = false;
    const wait = on => {
      const b = box.querySelector('.sgbox'); if (!b) return;
      b.classList.toggle('busy', on);
      box.querySelectorAll('button[data-sg]').forEach(x => { x.disabled = on; });
      const p = box.querySelector('.sgload'); if (p) { p.textContent = on ? '로그인 확인 중…' : ''; p.hidden = !on; }
    };

    async function google(resp) {
      if (busy) return;                      // 확인하는 동안 또 누른 것은 무시
      if (!resp || !resp.credential) { err('구글 로그인 정보를 받지 못했습니다. 다시 눌러 주세요.'); return; }
      err('');
      busy = true; wait(true);
      try {
        const r = await post('/api/auth/google', { credential: resp.credential });
        busy = false; wait(false);
        o.onMe({ ...r.me, suggest: r.suggest || '' });
      } catch (e) { busy = false; wait(false); err(e.message); }
    }

    if (!me) {
      const app = inApp(navigator.userAgent);
      if (app === 'kakao') {
        paint(`<p>카카오톡 안에서는 구글 로그인이 되지 않습니다. 인터넷 브라우저로 옮겨서 열어 드립니다.</p>
          <a class="primary linkbtn" href="${esc(outUrl(location.href))}">브라우저로 열기</a>
          <p class="sghelp">열리지 않으면 화면 구석의 메뉴에서 「다른 브라우저로 열기」를 눌러 주세요.</p>`);
        // 처음 한 번은 누르지 않아도 넘긴다. 되돌아왔을 때 또 튕기지 않게 이 탭에서 한 번만.
        try {
          if (!sessionStorage.getItem('sgOut')) { sessionStorage.setItem('sgOut', '1'); location.href = outUrl(location.href); }
        } catch (e) { /* 저장이 막혀 있으면 버튼으로 연다 */ }
        return;
      }
      // 로그인과 회원가입은 같은 구글 확인이다. 처음 오는 분이 헤매지 않게 입구와 안내만 나눈다 (총무 요청 2026-12-24).
      const ready = Promise.all([fetch('/api/auth/config').then(r => r.json()), loadGoogle()]).then(([cfg]) => {
        window.google.accounts.id.initialize({ client_id: cfg.clientId, callback: google, ux_mode: 'popup' });
      });
      const draw = join => {
        paint(`${app ? '<p>이 앱 안에서는 구글 로그인이 막힐 수 있습니다. 안 되면 메뉴에서 「다른 브라우저로 열기」를 눌러 주세요.</p>' : ''}
          ${join ? `<h3>가입 방법</h3>
            <ol class="sgsteps"><li>아래에서 구글 계정을 선택합니다</li><li>이름과 전화번호를 입력합니다</li><li>승인 결과와 직책을 바로 알려드립니다</li></ol>
            <div class="sggoogle"></div>
            <p class="sghelp">명부에 있는 이름이면 바로 가입되고, 없으면 신규 회원으로 보고 임원진이 확인한 뒤 승인합니다.</p>
            <button type="button" class="plainlink" data-sg="mode">이미 가입했습니다</button>`
            : `<button type="button" class="primary" data-sg="mode">가입하기</button>
            <p class="sghelp">구글 계정을 선택하고 이름과 전화번호만 입력하면 됩니다.</p>
            <div class="sgjoin"><p>이미 가입하신 경우</p><div class="sggoogle"></div></div>`}`);
        box.querySelector('[data-sg="mode"]').onclick = () => draw(!join);
        const slot = box.querySelector('.sggoogle');
        ready.then(() => {
          if (!slot.isConnected) return;     // 기다리는 사이 화면이 바뀌었다
          window.google.accounts.id.renderButton(slot, { theme: 'outline', size: 'large',
            text: join ? 'signup_with' : 'signin_with', locale: 'ko', width: Math.min(400, slot.clientWidth || 280) });
        }).catch(e => { if (slot.isConnected) err(e.message); });
      };
      draw(false);
      return;
    }

    if (me.status === 'pending' && !o.edit) {
      paint(`${result(me)}
        <button type="button" class="primary" data-sg="again">승인 여부 확인</button>
        <button type="button" class="plainlink" data-sg="edit">이름·번호 다시 입력</button>`);
      box.querySelector('[data-sg="edit"]').onclick = () => mount(box, { ...o, edit: true });
      box.querySelector('[data-sg="again"]').onclick = async () => {
        try {
          const j = await (await fetch('/api/auth/me', { cache: 'no-store' })).json();
          if (j.me && j.me.status === 'pending') err('아직 승인 전입니다.'); else o.onMe(j.me && { ...j.me, joined: 'approved' });
        } catch (e) { err('인터넷 연결을 확인하고 다시 눌러 주세요.'); }
      };
      return;
    }

    // 이름과 전화번호
    paint(`<form><label>실명<input name="name" maxlength="20" autocomplete="name" enterkeyhint="next"
        value="${esc(me.name || me.suggest || '')}"></label>
      <label>전화번호<input name="phone" type="tel" inputmode="numeric" maxlength="20" autocomplete="tel-national" placeholder="010-0000-0000"></label>
      <button type="submit" class="primary">가입하기</button></form>
      <p class="sghelp">명부에 있는 이름이면 바로 가입됩니다. 전화번호는 현재 사용하는 번호를 입력해 주세요. 명부와 다르면 확인한 뒤 이 번호로 수정합니다.</p>
      <div class="sgwho" hidden></div>
      ${me.status === 'rejected' ? '<p class="sghelp">지난 신청은 승인되지 않았습니다. 이름을 확인하고 다시 신청해 주세요.</p>' : ''}`);
    const f = box.querySelector('form'), btn = f.querySelector('button');
    phoneInput(f.elements.phone);
    const send = async member => {
      const name = f.elements.name.value.trim();
      if (!name) { err('이름을 입력해 주세요.'); f.elements.name.focus(); return; }
      const phone = f.elements.phone.value.trim();
      if (!phone) { err('전화번호를 입력해 주세요.'); f.elements.phone.focus(); return; }
      btn.disabled = true; err('');
      try { const r = await post('/api/auth/name', { name, phone, member }); o.onMe({ ...r.me, joined: r.auto ? 'auto' : 'wait' }); }
      catch (e) {
        btn.disabled = false;
        const c = (e.data || {}).needChoice, w = box.querySelector('.sgwho');
        if (!c) { err(e.message); return; }
        // 이름이 같은 활동 회원이 둘 이상일 때만. 누르면 바로 끝난다.
        w.innerHTML = '<p>이름이 같은 분이 있습니다. 본인을 선택해 주세요.</p>'
          + c.map(x => `<button type="button" class="ghost" data-v="${esc(x.v)}">${esc(x.label)}</button>`).join('');
        w.hidden = false;
        w.querySelectorAll('button').forEach(b => { b.onclick = () => send(b.dataset.v); });
      }
    };
    f.onsubmit = e => { e.preventDefault(); send(); };
  }

  // 가입 결과: 승인됐는지, 직책이 무엇인지, 번호가 확인됐는지 (총무 요청 2026-12-25)
  //   joined: 'auto' 방금 자동 승인 · 'approved' 기다리다 승인됨 · 없으면 전에 가입한 회원
  function result(me, joined) {
    const roles = me.roles || [], wait = me.status === 'pending';
    const row = (k, v, help, cls) => `<div><dt>${k}</dt><dd${cls ? ` class="${cls}"` : ''}>${esc(v)}${help ? `<small>${esc(help)}</small>` : ''}</dd></div>`;
    if (wait) return `<dl class="sgres">${row('이름', me.name)}${row('가입 승인', '승인 대기 중', me.reason, 'wait')}${row('직책', '승인 후 안내해 드립니다')}</dl>`;
    const role = !roles.length ? '메인, 내정보, 팀정보를 이용할 수 있습니다.'
      : me.phoneOk ? '메인 상단의 「관리」에서 관리 메뉴를 이용할 수 있습니다.' : '전화번호가 확인되면 관리 메뉴가 열립니다.';
    return `<dl class="sgres">${row('가입 승인', joined === 'auto' ? '자동 승인되었습니다' : joined === 'approved' ? '임원진이 승인했습니다' : '승인된 회원입니다', '', 'ok')}
      ${row('직책', roles.length ? roles.join(' · ') : '일반 회원', role)}
      ${me.phoneOk ? row('전화번호', '확인되었습니다', '', 'ok') : row('전화번호', me.phoneWait ? '명부와 다릅니다' : '아직 확인하지 않았습니다',
        me.phoneWait ? '잘못 입력하셨으면 다시 입력해 주세요. 번호가 바뀌었으면 ' + (roles.length ? '회장이나 총무가' : '임원진이') + ' 확인한 뒤 내 회비가 열립니다.' : '한 번 확인하면 내 회비가 열립니다.', 'wait')}</dl>`;
  }

  // 번호를 묻기 전에 가입한 회원이 번호만 한 번 확인한다 (계정 화면)
  function mountPhone(box, o) {
    box.innerHTML = `<div class="sgbox"><form><label>전화번호<input name="phone" type="tel" inputmode="numeric" maxlength="20" autocomplete="tel-national" placeholder="010-0000-0000"></label>
      <button type="submit" class="primary">번호 확인</button></form>
      <p class="sgerr" role="alert" hidden></p></div>`;
    const f = box.querySelector('form'), p = box.querySelector('.sgerr'), btn = f.querySelector('button');
    phoneInput(f.elements.phone);
    f.onsubmit = async e => {
      e.preventDefault(); btn.disabled = true; p.hidden = true;
      try {
        const x = (await post('/api/auth/phone', { phone: f.elements.phone.value })).me;
        if (x.phoneOk) return o.onMe(x);
        btn.disabled = false; p.textContent = '이 번호도 명부와 다릅니다. 번호가 바뀌었으면 확인을 거친 뒤 열립니다.'; p.hidden = false;
      }
      catch (x) { btn.disabled = false; p.textContent = x.message; p.hidden = false; }
    };
  }

  const api = { mount, mountPhone, result, inApp, outUrl, formatPhone, phoneInput };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.SignIn = api;
})();
