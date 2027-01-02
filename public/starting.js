// 팀정보의 「상대팀 경기」 — 스타팅 라인업 (단장 요청 2027-01-02).
// 자체전(청백전) 명단·포메이션과 갈래를 나눈다. 선수단만 작성하고, 게시하면 회원에게 보인다.
// 회장과 운영단장은 게시 전에도 볼 수 있지만 고치지는 못한다. 막는 일은 서버(starting-routes.js)가 한다.
window.ST = (() => {
  const C = window.BoardCore, FR = window.Frames;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const code = id => C.POS_CODE[id] || id;
  const EMPTY = () => Array(11).fill(null);
  let X = null;                 // app.js 가 준 것: { me, viewAs, pos, foot, redraw }
  let L;                        // 서버에서 받은 것. undefined = 받는 중, null = 못 받음
  let D = null;                 // 작성 중인 라인업 { id, rev, form, slots, sel, dirty, busy, err, msg }
  let tab = '', seq = 0;

  const FORM = '4-2-3-1';        // 처음 열 때의 포메이션
  const can = k => !!L && !!L[k] && !X.viewAs();
  const who = v => (L.pool || []).find(p => p.v === v) || { v, label: v, num: null, going: false };
  const shown = () => (L && L.line && (L.line.open || can('see')) ? L.line : null);
  function take(j) {
    L = j;
    const e = j && j.event;
    if (!e || !j.edit) { D = null; return; }
    if (D && D.id === e.id && D.dirty) return;                // 작성 중인 것은 지우지 않는다
    const keep = D && D.id === e.id ? D : {}, ln = j.line;
    D = { id: e.id, rev: j.rev, form: ln ? ln.form : keep.form || FORM, slots: ln ? ln.slots.slice() : EMPTY(), auto: !ln, sel: keep.sel == null ? -1 : keep.sel, msg: keep.msg || '', err: '', dirty: false, busy: false };
    if (D.auto) D.slots = lay(firsts());                      // 다시 그리지 않는 갱신 뒤에도 배치가 비지 않게 바로 채운다
  }
  // 선수를 희망 포지션에 맞추어 앉힌다
  function lay(names, form = D.form) {
    const put = C.autoLayout(form, names, X.pos, X.foot);
    return C.FORMATION_BY_ID[form].slots.map(s => names.find(v => put[v] && put[v].x === s.x && put[v].y === s.y) || null);
  }
  // 포메이션만 바꿀 때: 같은 선수들을 다시 앉히되, 골키퍼는 그대로 둔다
  function reseat() {
    const gk = D.slots[0];
    D.slots = lay(D.slots.filter(Boolean));
    const at = D.slots.indexOf(gk);
    if (gk && at > 0) { D.slots[at] = D.slots[0]; D.slots[0] = gk; }
  }
  // 먼저 참석을 신청한 11명. 12번째부터는 서브다 (단장 요청 2027-01-02)
  const firsts = () => L.pool.filter(p => p.going).slice(0, C.FIELD_MAX).map(p => p.v);
  async function load() {
    const n = ++seq, was = JSON.stringify(L);
    const j = await fetch('/api/starting', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
    if (n !== seq || (D && D.busy) || drag) return;
    if (!j && L) return;                                      // 잠깐 끊겨도 보던 것을 지우지 않는다
    take(j);
    if (JSON.stringify(L) !== was) X.redraw();
  }
  const reset = () => { seq++; L = undefined; D = null; tab = ''; };
  const now = () => tab || (L && L.active && (can('see') || shown()) ? 'match' : 'own');
  const todo = () => can('edit') && L.active && !(L.line && L.line.open);

  const tabs = () => (!L ? '' : `<div class="frseason sttabs" role="group" aria-label="경기 선택">${[['match', '상대팀 경기'], ['own', '자체전']].map(([k, t]) =>
    `<button type="button" data-st="tab" data-k="${k}" class="${now() === k ? 'on' : ''}" aria-pressed="${now() === k}">${t}</button>`).join('')}</div>`);

  function pitch(form, slots, edit) {
    const me = X.me();
    return `<div class="stwrap"><div class="lkframe alone"><div class="fpitch lkboard stfield">${C.FORMATION_BY_ID[form].slots.map((s, i) => {
      const p = slots[i] && who(slots[i]), pos = code(s.role);
      if (!p && !edit) return '';
      const cls = `fp${p ? '' : ' none'}${p && p.v === me && !edit ? ' me' : ''}${edit && D.sel === i ? ' sel' : ''}`;
      const act = edit ? `data-st="slot" data-i="${i}"${p ? ` data-v="${esc(p.v)}"` : ''}` : `data-pl="${esc(p.v)}"`;
      return `<button type="button" class="${cls}" ${act} aria-label="${pos} ${p ? esc(p.label) : '비어 있음'}" style="left:clamp(29px, ${s.x * 100}%, calc(100% - 29px));top:${s.role === 'GK' ? 'calc(100% - 42px)' : s.y * 94 + '%'}">
        <i style="--fc:var(--hw-black);--ft:#fff">${p ? (p.num == null ? '' : p.num) : pos}</i><b>${p ? esc(p.label) : '선택'}</b></button>`;
    }).join('')}</div></div>${side(slots, edit)}</div>`;
  }
  const rest = slots => L.pool.filter(p => p.going && !slots.includes(p.v));
  // 필드 옆의 서브. 참석을 신청한 순서대로 선다
  const side = (slots, edit) => { const l = rest(slots), me = X.me(); return `<div class="stside"><h4>서브 ${l.length}</h4>${l.map(p =>
    `<button type="button" ${edit ? `data-st="man" data-v="${esc(p.v)}"` : `data-pl="${esc(p.v)}"`}${p.v === me && !edit ? ' class="me"' : ''}><i>${p.num == null ? '' : p.num}</i><b>${esc(p.label)}</b></button>`).join('')}</div>`; };
  const hm = iso => { const t = new Date(Date.parse(iso) + 9 * 3600000).toISOString(); return `${FR.md(t.slice(0, 10))} ${t.slice(11, 16)}`; };
  const squad = body => `<section class="frcard frcoach stcard" id="stCard"><header><h3>스타팅 라인업</h3></header>${body}</section>`;

  // 자체전 보드와 같은 방식: 자리를 누르면 적합한 선수 순서로, 서브를 누르면 적합한 자리 순서로 목록이 열린다
  const cost = (v, role) => C.fitCost(X.pos(v), role, X.foot(v));
  const fitOf = (v, role) => { const [t, k] = C.fitLabel(X.pos(v), cost(v, role)); return `<em class="${k}">${t}</em>`; };
  const slotsOf = () => C.FORMATION_BY_ID[D.form].slots;
  function sheet() {
    if (D.sel < 0 && !D.man) return '';
    const S = slotsOf(), occ = D.sel >= 0 ? D.slots[D.sel] : null;
    let title, body;
    if (D.man) {
      title = `${esc(who(D.man).label)} 님의 자리를 선택해 주세요`;
      body = S.map((s, i) => ({ s, i, c: cost(D.man, s.role) })).sort((a, b) => a.c - b.c || !!D.slots[a.i] - !!D.slots[b.i] || a.i - b.i)
        .map(({ s, i }) => `<button type="button" data-st="seat" data-i="${i}"><span><b>${code(s.role)}</b><small>${C.slotName(s.role)}</small></span><small>${D.slots[i] ? esc(who(D.slots[i]).label) + ' 있음' : '비어 있음'}</small>${fitOf(D.man, s.role)}</button>`).join('');
    } else {
      const role = S[D.sel].role, on = p => D.slots.includes(p.v);
      title = `${code(role)} 자리`;
      const list = L.pool.map((p, k) => ({ p, k, c: cost(p.v, role) })).sort((a, b) => a.c - b.c || on(a.p) - on(b.p) || a.k - b.k).map(x => x.p);
      const row = p => { const at = D.slots.indexOf(p.v); return `<button type="button" data-st="pick" data-v="${esc(p.v)}"${p.v === occ ? ' class="cur"' : ''}><span><b>${esc(p.label)}</b><small>${X.pos(p.v).map(code).join(' · ') || '-'}</small></span><small>${p.v === occ ? '지금 이 자리' : at >= 0 ? '필드 · ' + code(S[at].role) : p.going ? '서브' : '참석 미응답·불참'}</small>${fitOf(p.v, role)}</button>`; };
      const no = list.filter(p => !p.going);
      body = (list.filter(p => p.going).map(row).join('') || '<p>참석으로 답한 선수가 없습니다.</p>')
        + (no.length ? `<details class="stmore"${D.more ? ' open' : ''}><summary>참석으로 답하지 않은 회원 ${no.length}명</summary>${no.map(row).join('')}</details>` : '');
    }
    return `<div class="sheet" data-st="close"><div class="sheetbox stsheet" data-st="stay" role="dialog" aria-modal="true" aria-label="${title}"><h3>${title}</h3>${body}
      ${occ ? `<button type="button" class="ghost" data-st="clear">${esc(who(occ).label)} 님을 서브로</button>` : ''}<button type="button" class="plainlink" data-st="close">닫기</button></div></div>`;
  }
  function editor() {
    if (D.auto && !D.dirty) D.slots = lay(firsts());         // 저장하기 전에는 참석 신청이 바뀌는 대로 따라간다
    const n = D.slots.filter(Boolean).length, out = D.slots.filter(v => v && !who(v).going).map(v => esc(who(v).label));
    const open = !!(L.line && L.line.open), off = D.busy ? ' disabled' : '';
    return squad(`<div class="sttop"><label>포메이션<select id="stForm"${off}>${C.FORMATIONS.map(f => `<option${f.id === D.form ? ' selected' : ''}>${f.id}</option>`).join('')}</select></label>
        <button type="button" class="ghost" data-st="auto"${off}>자동 배치</button></div>
      ${pitch(D.form, D.slots, true)}
      <p class="stcount"><b>${n}명</b> 배치${D.dirty ? ' · 저장 전' : L.line && L.line.at ? ` · ${hm(L.line.at)} 저장${L.line.by ? ` (${esc(L.line.by)})` : ''}` : ''}</p>
      ${out.length ? `<p class="frhelp stwarn">참석으로 답하지 않은 선수: ${out.join(', ')}</p>` : ''}
      ${D.err ? `<p class="err" role="alert">${esc(D.err)}</p><button type="button" class="ghost" data-st="reload">다시 불러오기</button>` : ''}
      <p class="frhelp" role="status">${D.msg}</p>
      <div class="stacts"><button type="button" class="ghost" data-st="save"${off}>저장</button>${open ? `<button type="button" class="ghost" data-st="hide"${off}>게시 취소</button>` : `<button type="button" class="primary" data-st="open"${off}>게시하기</button>`}</div>${sheet()}`);
  }
  // 화면 한 갈래: { html, title, tag }
  function section() {
    const e = L.event;
    if (!e) return { html: '<p class="frhelp frempty">예정된 상대팀 경기가 없습니다.</p>', title: '상대팀 경기', tag: '스타팅 라인업' };
    const ln = shown(), head = { title: e.title, tag: [FR.md(e.date), e.time, e.place, ln && ln.open ? ln.form : L.active && can('see') ? '게시 전' : ''].filter(Boolean).join(' · ') };
    if (!L.active) {
      const say = `스타팅 라인업은 경기 하루 전인 ${FR.md(L.from)}부터 작성합니다.`;
      return { ...head, html: can('see') ? squad(`<p class="frhelp">${say}</p>`) : `<p class="frhelp frempty">${say} 선수단이 게시하면 여기에 표시됩니다.</p>` };
    }
    if (can('edit') && D) return { ...head, html: editor() };
    if (!ln) return { ...head, html: can('see') ? squad(`${pitch(FORM, lay(firsts(), FORM), false)}`) : '<p class="frhelp frempty">스타팅 라인업은 선수단이 게시하면 표시됩니다.</p>' };
    if (!ln.open) return { ...head, html: squad(`${pitch(ln.form, ln.slots, false)}`) };
    const i = ln.slots.indexOf(X.me());
    if (i >= 0) { head.tag = [e.title, FR.md(e.date), ln.form].join(' · '); head.title = `${who(X.me()).label} 님은 ${code(C.FORMATION_BY_ID[ln.form].slots[i].role)}입니다`; }
    return { ...head, html: `<section class="frcard lkplan">${pitch(ln.form, ln.slots, false)}</section>` };
  }

  const touch = () => { D.dirty = true; D.err = D.msg = ''; };
  // 선수를 자리에 앉힌다. 이미 필드에 있던 선수면 두 자리를 서로 바꾸고, 서브였으면 있던 선수가 서브로 간다
  function seat(v, i) {
    const at = D.slots.indexOf(v);
    if (at >= 0) D.slots[at] = D.slots[i];
    D.slots[i] = v; D.sel = -1; D.man = ''; touch();
  }
  // 끌기: 필드의 선수나 서브를 다른 자리에 놓으면 바꾸고, 필드 선수를 서브 칸에 놓으면 서브로 간다
  let drag = null, dragged = 0;
  function down(e) {
    const el = e.target.closest('.stfield [data-st=slot][data-v], .stside [data-st=man]');
    if (el && D && !D.busy) drag = { el, v: el.dataset.v, id: e.pointerId, x: e.clientX, y: e.clientY, on: false };
  }
  function move(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const x = e.clientX - drag.x, y = e.clientY - drag.y;
    if (!drag.on && Math.hypot(x, y) < 6) return;
    if (!drag.on) { drag.on = true; drag.el.classList.add('drag'); try { drag.el.setPointerCapture(e.pointerId); } catch (err) { /* 무시 */ } }
    drag.el.style.translate = `${x}px ${y}px`;
  }
  function up(e, cancel) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (!d.on) return;
    dragged = Date.now();
    const inside = el => { const r = el.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; };
    const field = document.querySelector('.stfield'), bench = document.querySelector('.stside');
    if (!cancel && field && inside(field)) {
      let to = -1, best = 60;
      field.querySelectorAll('[data-st=slot]').forEach(s => {
        if (s === d.el) return;
        const r = s.querySelector('i').getBoundingClientRect(), far = Math.hypot(r.left + r.width / 2 - e.clientX, r.top + r.height / 2 - e.clientY);
        if (far < best) { best = far; to = +s.dataset.i; }
      });
      if (to >= 0) seat(d.v, to);
    } else if (!cancel && bench && inside(bench) && D.slots.includes(d.v)) { D.slots[D.slots.indexOf(d.v)] = null; touch(); }
    X.redraw();
  }
  async function save(open) {
    D.busy = true; D.err = D.msg = ''; X.redraw();
    try {
      const r = await fetch('/api/starting/save?key=me', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: D.id, rev: D.rev, form: D.form, slots: D.slots, open }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || '저장하지 못했습니다.');
      const was = !!(L.line && L.line.open);
      seq++; D.dirty = false; D.busy = false; D.sel = -1; take(j);
      if (D) D.msg = open === was ? '저장했습니다.' : open ? '회원에게 게시했습니다.' : '게시를 취소했습니다.';
    } catch (e) {
      D.busy = false;
      D.err = e instanceof TypeError ? '저장하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.' : e.message;
    }
    X.redraw();
  }
  function click(b) {
    const d = b.dataset;
    if (Date.now() - dragged < 300) return;                   // 끌고 놓을 때 따라오는 누름은 버린다
    if (d.st === 'tab') { tab = d.k; return X.redraw(); }
    if (!D || D.busy) return;
    const open = !!(L.line && L.line.open);
    if (d.st === 'save') return save(open);
    if (d.st === 'open') return save(true);
    if (d.st === 'hide') return save(false);
    if (d.st === 'reload') { D = null; L = undefined; return load(); }
    if (d.st === 'slot') { D.sel = D.sel === +d.i ? -1 : +d.i; D.more = false; D.man = ''; }
    if (d.st === 'close') { D.sel = -1; D.man = ''; }
    if (d.st === 'stay') return;
    if (d.st === 'man') { D.man = d.v; D.sel = -1; }
    if (d.st === 'seat') seat(D.man, +d.i);
    if (d.st === 'clear') { D.slots[D.sel] = null; D.sel = -1; touch(); }
    if (d.st === 'pick') seat(d.v, D.sel);
    if (d.st === 'auto') {
      const go = firsts();
      if (!go.length) { D.err = ''; D.msg = '참석으로 답한 선수가 없어 배치하지 못했습니다.'; return X.redraw(); }
      if (D.slots.some(Boolean) && !window.confirm('먼저 참석을 신청한 11명을 희망 포지션에 맞추어 다시 배치합니다. 현재 배치는 지워집니다.')) return;
      D.slots = lay(go);
      D.sel = -1; touch();
    }
    X.redraw();
  }
  function change(el) {
    if (el.id !== 'stForm' || !D) return;
    if (D.auto && !D.dirty) { D.form = el.value; D.sel = -1; return X.redraw(); }
    D.form = el.value; reseat(); D.sel = -1; touch(); X.redraw();      // 같은 선수들을 새 자리에 다시 앉힌다
  }
  const dirty = () => !!(D && D.dirty);
  const more = on => { if (D) D.more = on; };
  return { init: x => { X = x; }, load, reset, now, ready: () => !!L, pick: k => { tab = k; }, todo, tabs, section, click, change, dirty, more, down, move, up };
})();
