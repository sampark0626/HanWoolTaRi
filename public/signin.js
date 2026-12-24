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
    } catch (e) { throw new Error('인터넷 연결을 확인하고 다시 눌러주세요.'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || '잠시 뒤에 다시 해주세요.'); e.data = j; throw e; }
    return j;
  }

  let script = null;                       // 구글 스크립트는 한 번만 부른다
  const loadGoogle = () => script || (script = new Promise((ok, no) => {
    if (window.google && window.google.accounts) return ok();
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = ok; s.onerror = () => { script = null; no(new Error('구글 로그인 버튼을 불러오지 못했습니다. 화면을 새로 열어주세요.')); };
    document.head.appendChild(s);
  }));

  // box: 그릴 자리.  o: { me, onMe(me) }
  function mount(box, o) {
    const me = o.me;
    const err = m => { const p = box.querySelector('.sgerr'); if (p) { p.textContent = m; p.hidden = !m; } };
    const paint = html => { box.innerHTML = `<div class="sgbox${me ? '' : ' sgin'}">${html}<p class="sgerr" role="alert" hidden></p></div>`; };

    async function google(resp) {
      err('');
      try {
        const r = await post('/api/auth/google', { credential: resp.credential });
        o.onMe({ ...r.me, suggest: r.suggest || '' });
      } catch (e) { err(e.message); }
    }

    if (!me) {
      const app = inApp(navigator.userAgent);
      if (app === 'kakao') {
        paint(`<p>카카오톡 안에서는 구글 로그인이 되지 않습니다. 인터넷 브라우저로 옮겨서 열어 드립니다.</p>
          <a class="primary linkbtn" href="${esc(outUrl(location.href))}">브라우저로 열기</a>
          <p class="sghelp">열리지 않으면 화면 구석의 메뉴에서 「다른 브라우저로 열기」를 눌러주세요.</p>`);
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
        paint(`${app ? '<p>이 앱 안에서는 구글 로그인이 막힐 수 있습니다. 안 되면 메뉴에서 「다른 브라우저로 열기」를 눌러주세요.</p>' : ''}
          ${join ? `<h3>처음 오셨군요. 이렇게 가입합니다</h3>
            <ol class="sgsteps"><li>아래에서 구글 계정을 고릅니다</li><li>이름과 전화번호를 적고 「가입하기」를 누릅니다</li><li>「입장하기」를 누르면 끝입니다</li></ol>` : ''}
          <div class="sggoogle"></div>
          <p class="sghelp">${join ? '명부에 있는 이름이면 바로 가입되고, 없으면 신규 회원으로 보고 임원진이 확인한 뒤 승인합니다.' : '한 번 로그인하면 이 기기에서는 다시 묻지 않습니다.'}</p>
          ${join ? '<button type="button" class="plainlink" data-sg="mode">이미 가입했습니다</button>'
            : '<div class="sgjoin"><p>처음 오셨나요?</p><button type="button" class="ghost" data-sg="mode">회원가입</button></div>'}`);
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
      paint(`<p><b>${esc(me.name)}</b> 님으로 신청했습니다. ${esc(me.reason || '')}</p>
        <button type="button" class="primary" data-sg="again">승인됐는지 확인</button>
        <button type="button" class="plainlink" data-sg="edit">이름·번호 다시 적기</button>`);
      box.querySelector('[data-sg="edit"]').onclick = () => mount(box, { ...o, edit: true });
      box.querySelector('[data-sg="again"]').onclick = async () => {
        try {
          const j = await (await fetch('/api/auth/me', { cache: 'no-store' })).json();
          if (j.me && j.me.status === 'pending') err('아직 승인 전입니다.'); else o.onMe(j.me);
        } catch (e) { err('인터넷 연결을 확인하고 다시 눌러주세요.'); }
      };
      return;
    }

    // 이름과 전화번호
    paint(`<form><label>실명<input name="name" maxlength="20" autocomplete="name" enterkeyhint="next"
        value="${esc(me.name || me.suggest || '')}"></label>
      <label>전화번호<input name="phone" type="tel" inputmode="numeric" maxlength="20" autocomplete="tel-national" placeholder="010-0000-0000"></label>
      <button type="submit" class="primary">가입하기</button></form>
      <p class="sghelp">명부에 있는 이름이면 바로 가입됩니다. 전화번호는 지금 쓰는 번호를 적어주세요. 명부와 다르면 이 번호로 고칩니다.</p>
      <div class="sgwho" hidden></div>
      ${me.status === 'rejected' ? '<p class="sghelp">지난 신청은 승인되지 않았습니다. 이름을 확인하고 다시 신청해 주세요.</p>' : ''}`);
    const f = box.querySelector('form'), btn = f.querySelector('button');
    const send = async member => {
      const name = f.elements.name.value.trim();
      if (!name) { err('이름을 적어주세요.'); f.elements.name.focus(); return; }
      const phone = f.elements.phone.value.trim();
      if (!phone) { err('전화번호를 적어주세요.'); f.elements.phone.focus(); return; }
      btn.disabled = true; err('');
      try { o.onMe((await post('/api/auth/name', { name, phone, member })).me); }
      catch (e) {
        btn.disabled = false;
        const c = (e.data || {}).needChoice, w = box.querySelector('.sgwho');
        if (!c) { err(e.message); return; }
        // 이름이 같은 활동 회원이 둘 이상일 때만. 누르면 바로 끝난다.
        w.innerHTML = '<p>이름이 같은 분이 있습니다. 본인을 눌러주세요.</p>'
          + c.map(x => `<button type="button" class="ghost" data-v="${esc(x.v)}">${esc(x.label)}</button>`).join('');
        w.hidden = false;
        w.querySelectorAll('button').forEach(b => { b.onclick = () => send(b.dataset.v); });
      }
    };
    f.onsubmit = e => { e.preventDefault(); send(); };
  }

  // 번호를 묻기 전에 가입한 회원이 번호만 한 번 확인한다 (계정 화면)
  function mountPhone(box, o) {
    box.innerHTML = `<div class="sgbox"><form><label>전화번호<input name="phone" type="tel" inputmode="numeric" maxlength="20" autocomplete="tel-national" placeholder="010-0000-0000"></label>
      <button type="submit" class="primary">번호 확인</button></form>
      <p class="sgerr" role="alert" hidden></p></div>`;
    const f = box.querySelector('form'), p = box.querySelector('.sgerr'), btn = f.querySelector('button');
    f.onsubmit = async e => {
      e.preventDefault(); btn.disabled = true; p.hidden = true;
      try { o.onMe((await post('/api/auth/phone', { phone: f.elements.phone.value })).me); }
      catch (x) { btn.disabled = false; p.textContent = x.message; p.hidden = false; }
    };
  }

  const api = { mount, mountPhone, inApp, outUrl };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.SignIn = api;
})();
