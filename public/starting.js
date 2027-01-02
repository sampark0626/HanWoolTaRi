// 팀정보의 「상대팀 경기」 — 스타팅 라인업 (단장 요청 2027-01-02).
// 자체전(청백전) 명단·포메이션과 갈래를 나눈다. 선수단만 작성하고, 게시하면 회원에게 보인다.
// 운영단장은 게시 전에도 볼 수 있지만 고치지는 못한다. 막는 일은 서버(starting-routes.js)가 한다.
window.ST = (() => {
  const C = window.BoardCore, FR = window.Frames;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const code = id => C.POS_CODE[id] || id;
  const EMPTY = () => Array(11).fill(null);
  let X = null;                 // app.js 가 준 것: { me, viewAs, pos, foot, redraw }
  let L;                        // 서버에서 받은 것. undefined = 받는 중, null = 못 받음
  let D = null;                 // 작성 중인 라인업 { id, rev, form, slots, sel, dirty, busy, err, msg }
  let tab = '', seq = 0;

  const can = k => !!L && !!L[k] && !X.viewAs();
  const who = v => (L.pool || []).find(p => p.v === v) || { v, label: v, num: null, going: false };
  const shown = () => (L && L.line && (L.line.open || can('see')) ? L.line : null);
  function take(j) {
    L = j;
    const e = j && j.event;
    if (!e || !j.edit) { D = null; return; }
    if (D && D.id === e.id && D.dirty) return;                // 작성 중인 것은 지우지 않는다
    const keep = D && D.id === e.id ? D : {}, ln = j.line;
    D = { id: e.id, rev: j.rev, form: ln ? ln.form : keep.form || '4-4-2', slots: ln ? ln.slots.slice() : EMPTY(), sel: keep.sel == null ? -1 : keep.sel, msg: keep.msg || '', err: '', dirty: false, busy: false };
  }
  async function load() {
    const n = ++seq, was = JSON.stringify(L);
    const j = await fetch('/api/starting', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
    if (n !== seq || (D && D.busy)) return;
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
    return `<div class="lkframe${edit ? ' alone' : ''}"><div class="fpitch lkboard stfield">${C.FORMATION_BY_ID[form].slots.map((s, i) => {
      const p = slots[i] && who(slots[i]), pos = code(s.role);
      if (!p && !edit) return '';
      const cls = `fp${p ? '' : ' none'}${p && p.v === me && !edit ? ' me' : ''}${edit && D.sel === i ? ' sel' : ''}`;
      const act = edit ? `data-st="slot" data-i="${i}" aria-pressed="${D.sel === i}"` : `data-pl="${esc(p.v)}"`;
      return `<button type="button" class="${cls}" ${act} aria-label="${pos} ${p ? esc(p.label) : '비어 있음'}" style="left:${s.x * 100}%;top:${s.y * 100}%">
        <i style="--fc:var(--hw-black);--ft:#fff">${p ? (p.num == null ? '' : p.num) : pos}</i><b>${p ? esc(p.label) : '선택'}</b></button>`;
    }).join('')}</div></div>`;
  }
  const rest = slots => L.pool.filter(p => p.going && !slots.includes(p.v));
  const bench = slots => { const l = rest(slots); return l.length ? `<h3>교체 선수 ${l.length}명</h3><p class="frnote">${l.map(p => esc(p.label)).join(', ')}</p>` : ''; };
  const hm = iso => { const t = new Date(Date.parse(iso) + 9 * 3600000).toISOString(); return `${FR.md(t.slice(0, 10))} ${t.slice(11, 16)}`; };
  const squad = body => `<section class="frcard frcoach stcard" id="stCard"><header><h3>스타팅 라인업</h3><span>선수단 전용</span></header>${body}</section>`;

  const chip = p => {
    const at = D.slots.indexOf(p.v), pos = X.pos(p.v).map(code).join('·');
    return `<button type="button" data-st="pick" data-v="${esc(p.v)}" class="${at >= 0 ? 'in' : ''}"><b>${p.num == null ? '' : `<i>${p.num}</i>`}${esc(p.label)}</b><small>${at >= 0 ? `${code(C.FORMATION_BY_ID[D.form].slots[at].role)} 배치됨` : pos || '포지션 미입력'}</small></button>`;
  };
  function picker() {
    if (D.sel < 0) return '<p class="frhelp">자리를 누른 뒤 선수를 선택해 주세요.</p>' + bench(D.slots);
    const role = C.FORMATION_BY_ID[D.form].slots[D.sel].role;
    const fit = p => { const i = C.posIndex(X.pos(p.v), role); return (D.slots.includes(p.v) ? 20 : 0) + (i < 0 ? 9 : i); };
    const list = L.pool.slice().sort((a, b) => fit(a) - fit(b) || a.label.localeCompare(b.label, 'ko'));
    const go = list.filter(p => p.going), no = list.filter(p => !p.going);
    return `<h3>${code(role)} 선수 선택</h3>${D.slots[D.sel] ? '<button type="button" class="plainlink" data-st="clear">이 자리 비우기</button>' : ''}
      ${go.length ? `<div class="stpick">${go.map(chip).join('')}</div>` : '<p class="frhelp">참석으로 답한 선수가 없습니다.</p>'}
      ${no.length ? `<details class="stmore"${D.more ? ' open' : ''}><summary>참석으로 답하지 않은 회원 ${no.length}명</summary><div class="stpick">${no.map(chip).join('')}</div></details>` : ''}`;
  }
  function editor() {
    const n = D.slots.filter(Boolean).length, out = D.slots.filter(v => v && !who(v).going).map(v => esc(who(v).label));
    const open = !!(L.line && L.line.open), off = D.busy ? ' disabled' : '';
    return squad(`<p class="frhelp">${open ? '회원에게 게시한 라인업입니다. 수정한 뒤 저장하면 바로 반영됩니다.' : '게시하기 전에는 선수단과 운영단장만 볼 수 있습니다.'}${L.line && L.line.at ? `<br>마지막 저장 ${hm(L.line.at)}${L.line.by ? ` · ${esc(L.line.by)}` : ''}` : ''}</p>
      <div class="sttop"><label>포메이션<select id="stForm"${off}>${C.FORMATIONS.map(f => `<option${f.id === D.form ? ' selected' : ''}>${f.id}</option>`).join('')}</select></label>
        <button type="button" class="ghost" data-st="auto"${off}>자동 배치</button></div>
      ${pitch(D.form, D.slots, true)}
      <p class="stcount"><b>${n}명</b> 배치${D.dirty ? ' · 저장하지 않은 변경이 있습니다' : ''}</p>
      ${out.length ? `<p class="frhelp stwarn">참석으로 답하지 않은 선수: ${out.join(', ')}</p>` : ''}
      <div class="stsel">${picker()}</div>
      ${D.err ? `<p class="err" role="alert">${esc(D.err)}</p><button type="button" class="ghost" data-st="reload">다시 불러오기</button>` : ''}
      <p class="frhelp" role="status">${D.msg}</p>
      <div class="stacts"><button type="button" class="ghost" data-st="save"${off}>저장</button>${open ? `<button type="button" class="ghost" data-st="hide"${off}>게시 취소</button>` : `<button type="button" class="primary" data-st="open"${off}>게시하기</button>`}</div>`);
  }
  // 화면 한 갈래: { html, title, tag }
  function section() {
    const e = L.event;
    if (!e) return { html: '<p class="frhelp frempty">예정된 상대팀 경기가 없습니다.</p>', title: '상대팀 경기', tag: '스타팅 라인업' };
    const ln = shown(), head = { title: e.title, tag: [FR.md(e.date), e.time, e.place, ln && ln.open ? ln.form : ''].filter(Boolean).join(' · ') };
    if (!L.active) {
      const say = `스타팅 라인업은 경기 하루 전인 ${FR.md(L.from)}부터 작성합니다.`;
      return { ...head, html: can('see') ? squad(`<p class="frhelp">${say}</p>`) : `<p class="frhelp frempty">${say} 선수단이 게시하면 여기에 표시됩니다.</p>` };
    }
    if (can('edit') && D) return { ...head, html: editor() };
    if (!ln) return { ...head, html: can('see') ? squad('<p class="frhelp">선수단이 아직 작성하지 않았습니다. 작성과 수정은 선수단만 할 수 있습니다.</p>') : '<p class="frhelp frempty">스타팅 라인업은 선수단이 게시하면 표시됩니다.</p>' };
    if (!ln.open) return { ...head, html: squad(`<p class="frhelp">선수단이 작성 중이며 회원에게는 아직 보이지 않습니다. 작성과 수정은 선수단만 할 수 있습니다.</p><div class="stview">${pitch(ln.form, ln.slots, false)}</div>${bench(ln.slots)}`) };
    const i = ln.slots.indexOf(X.me());
    if (i >= 0) { head.tag = [e.title, FR.md(e.date), ln.form].join(' · '); head.title = `${who(X.me()).label} 님은 ${code(C.FORMATION_BY_ID[ln.form].slots[i].role)}입니다`; }
    return { ...head, html: `<section class="frcard lkplan">${pitch(ln.form, ln.slots, false)}${bench(ln.slots)}</section>` };
  }

  const touch = () => { D.dirty = true; D.err = D.msg = ''; };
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
    if (d.st === 'tab') { tab = d.k; return X.redraw(); }
    if (!D || D.busy) return;
    const open = !!(L.line && L.line.open);
    if (d.st === 'save') return save(open);
    if (d.st === 'open') return save(true);
    if (d.st === 'hide') return save(false);
    if (d.st === 'reload') { D = null; L = undefined; return load(); }
    if (d.st === 'slot') { D.sel = D.sel === +d.i ? -1 : +d.i; D.more = false; }
    if (d.st === 'clear') { D.slots[D.sel] = null; touch(); }
    if (d.st === 'pick') {
      // 이미 배치한 선수를 누르면 두 자리를 서로 바꾼다
      const at = D.slots.indexOf(d.v);
      if (at >= 0) D.slots[at] = D.slots[D.sel];
      D.slots[D.sel] = d.v; D.sel = -1; touch();
    }
    if (d.st === 'auto') {
      const go = L.pool.filter(p => p.going).map(p => p.v);
      if (!go.length) { D.err = ''; D.msg = '참석으로 답한 선수가 없어 배치하지 못했습니다.'; return X.redraw(); }
      if (D.slots.some(Boolean) && !window.confirm('참석으로 답한 선수의 희망 포지션에 맞추어 다시 배치합니다. 현재 배치는 지워집니다.')) return;
      const put = C.autoLayout(D.form, go, X.pos, X.foot);
      D.slots = C.FORMATION_BY_ID[D.form].slots.map(s => Object.keys(put).find(v => put[v].x === s.x && put[v].y === s.y) || null);
      D.sel = -1; touch();
    }
    X.redraw();
  }
  function change(el) {
    if (el.id !== 'stForm' || !D) return;
    D.form = el.value; D.sel = -1; touch(); X.redraw();
  }
  const dirty = () => !!(D && D.dirty);
  const more = on => { if (D) D.more = on; };
  return { init: x => { X = x; }, load, reset, now, ready: () => !!L, pick: k => { tab = k; }, todo, tabs, section, click, change, dirty, more };
})();
