// 팀정보의 「이번주 경기」 — 참석을 누른 순서대로 필드에 세운다. 참석하는 재미를 위한 화면이다 (단장 요청 2027-01-02).
// 필드는 자체전과 같은 판·같은 동그라미를 쓴다(단장 요청: 통일감). 동그라미에 포지션 이름을 두고, 그 아래에 번호와 이름을 누른 순서대로 적는다. 첫 줄이 선발, 다음 줄부터 서브다.
// 자체전(청백전) 명단·포메이션과 갈래를 나눈다. 선수단이 고친 라인업은 게시하면 회원에게 보인다.
// 회장과 운영단장은 게시 전에도 볼 수 있지만 고치지는 못한다. 막는 일은 서버(starting-routes.js)가 한다.
window.ST = (() => {
  const C = window.BoardCore, LU = window.LU, FR = window.Frames;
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
  // 정해 둔 골키퍼가 있으면 GK 에 고정하고, 나머지 선수는 필드 자리에만 앉힌다 (단장 결정 2027-01-02)
  function lay(names, form = D.form) {
    const gk = names.includes(L.keeper) ? L.keeper : null, rest = names.filter(v => v !== gk);
    const put = C.autoLayout(form, rest, gk ? v => X.pos(v).filter(p => p !== 'GK') : X.pos, X.foot);
    return C.FORMATION_BY_ID[form].slots.map(s => (gk && s.role === 'GK' ? gk : rest.find(v => put[v] && put[v].x === s.x && put[v].y === s.y) || null));
  }
  // 포메이션만 바꿀 때: 같은 선수들을 다시 앉히되, 골키퍼는 그대로 둔다
  function reseat() {
    const gk = D.slots[0];
    D.slots = lay(D.slots.filter(Boolean));
    const at = D.slots.indexOf(gk);
    if (gk && at > 0) { D.slots[at] = D.slots[0]; D.slots[0] = gk; }
  }
  // 먼저 참석을 신청한 11명. 12번째부터는 서브다 (단장 요청 2027-01-02)
  // 정해 둔 골키퍼는 늦게 눌러도 선발이고, 나머지 열 자리를 누른 순서로 채운다
  const firsts = () => { const go = L.pool.filter(p => p.going).map(p => p.v), gk = go.includes(L.keeper) ? [L.keeper] : []; return [...gk, ...go.filter(v => v !== L.keeper)].slice(0, C.FIELD_MAX); };
  async function load() {
    const n = ++seq, was = JSON.stringify(L);
    const j = await fetch('/api/starting', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
    if (n !== seq || (D && D.busy)) return;
    if (!j && L) return;                                      // 잠깐 끊겨도 보던 것을 지우지 않는다
    take(j);
    if (JSON.stringify(L) !== was) X.redraw();
  }
  const reset = () => { seq++; L = undefined; D = null; tab = ''; };
  const now = () => tab || (L && L.soon ? 'match' : 'own');

  const tabs = () => (!L ? '' : `<div class="frseason sttabs" role="group" aria-label="경기 선택">${[['match', '이번주 경기'], ['own', '자체전']].map(([k, t]) =>
    `<button type="button" data-st="tab" data-k="${k}" class="${now() === k ? 'on' : ''}" aria-pressed="${now() === k}">${t}</button>`).join('')}</div>`);

  // 필드에는 이름만 쓴다. 같은 이름이 둘이면 구분까지 쓴다
  const short = p => { const m = LU.mainName(p.label); return L.pool.some(q => q.v !== p.v && LU.mainName(q.label) === m) ? p.label : m; };
  const rest = slots => L.pool.filter(p => p.going && !slots.includes(p.v));
  // 서브를 누른 순서대로 포지션에 나눈다. 희망 포지션을 먼저 보되 한 자리에 몰리지 않게 한다
  function groups(form, slots) {
    const S = C.FORMATION_BY_ID[form].slots, out = slots.map(v => (v ? [who(v)] : []));
    for (const p of rest(slots)) {
      let to = 0, best = Infinity;                             // 가운데 CB 는 바로 아래가 골키퍼라 줄을 늘리지 않는다
      S.forEach((s, i) => { const c = C.fitCost(X.pos(p.v), s.role, X.foot(p.v)) + out[i].length * 1.5 + (s.role === 'CB' && s.x === .5 ? 9 : 0); if (c < best) { best = c; to = i; } });
      out[to].push(p);
    }
    return out;
  }
  function pitch(form, slots, edit) {
    const me = X.me();
    return `<div class="stwrap"><div class="lkframe alone"><div class="fpitch lkboard stfield">${groups(form, slots).map((l, i) => {
      const s = C.FORMATION_BY_ID[form].slots[i], pos = code(s.role);
      const half = Math.ceil(Math.max(20, ...l.map(p => (LU.approxWidth(short(p).replace(/ ?\(.+\)$/, ''), 13) + LU.approxWidth((short(p).match(/\(.+\)$/) || [''])[0], 10) + (p.num == null ? 0 : String(p.num).length * 6 + 4)) / 2 + 3)));
      const line = (p, k) => { const c = [k || p.v !== slots[i] ? 'stwait' : '', p.v === me && !edit ? 'me' : ''].join(' '), t = `${p.num == null ? '' : `<em>${p.num}</em>`}${esc(short(p)).replace(/ ?(\(.+\))$/, '<small>$1</small>')}`;
        return edit ? `<span class="${c}">${t}</span>` : `<button type="button" class="${c}" data-pl="${esc(p.v)}">${t}</button>`; };
      const at = `style="left:clamp(${half}px, ${s.x * 100}%, calc(100% - ${half}px));top:${(1.5 + (s.y - .16) * 108).toFixed(1)}%"`;
      const body = `<i style="--fc:var(--hw-black);--ft:#fff">${pos}</i>${l.map(line).join('')}`, cls = `fp stpos${!edit && slots[i] === me ? ' me' : ''}`;
      return edit ? `<button type="button" class="${cls}" data-st="slot" data-i="${i}" aria-label="${pos} ${l.map(p => esc(p.label)).join(', ') || '비어 있음'}" ${at}>${body}</button>` : `<div class="${cls}" ${at}>${body}</div>`;
    }).join('')}</div></div>${slots.some(Boolean) ? '<button type="button" class="ghost stpic" data-pic="week">사진 복사</button>' : ''}</div>`;
  }
  // 지금 화면에 보이는 전술판을 사진으로 그릴 값. 본인 표시는 넣지 않는다. 그릴 것이 없으면 null
  // pub: 전술판을 보지 않고 누른 곳(라커룸)에서는 게시하기 전 라인업을 넣지 않는다
  function picture(pub) {
    if (!L || !L.soon || !L.event) return null;
    const e = L.event, s0 = shown(), ln = pub && s0 && !s0.open ? null : s0, ed = !pub && L.active && can('edit') && D;
    const form = ed ? D.form : ln ? ln.form : FORM, slots = ed ? D.slots : ln ? ln.slots : lay(firsts(), FORM);
    if (!slots.some(Boolean)) return null;
    return { id: e.id, title: e.title, list: L.pool.filter(p => p.going).map(p => ({ label: p.label, num: p.num })), sub: [FR.md(e.date), e.time, e.place, `참석 ${L.pool.filter(p => p.going).length}명`].filter(Boolean).join(' · '),
      cells: groups(form, slots).map((l, i) => { const s = C.FORMATION_BY_ID[form].slots[i]; return { x: s.x, y: (1.5 + (s.y - .16) * 108) / 100, pos: code(s.role), lines: l.map(p => ({ num: p.num, name: short(p) })) }; }) };
  }
  const hm = iso => { const t = new Date(Date.parse(iso) + 9 * 3600000).toISOString(); return `${FR.md(t.slice(0, 10))} ${t.slice(11, 16)}`; };
  const squad = body => `<section class="frcard frcoach stcard" id="stCard"><header><h3>스타팅 라인업</h3></header>${body}</section>`;

  // 자체전 보드와 같은 방식: 자리를 누르면 적합한 선수 순서로 목록이 열린다
  const cost = (v, role) => C.fitCost(X.pos(v), role, X.foot(v));
  const fitOf = (v, role) => { const [t, k] = C.fitLabel(X.pos(v), cost(v, role)); return `<em class="${k}">${t}</em>`; };
  const slotsOf = () => C.FORMATION_BY_ID[D.form].slots;
  function sheet() {
    if (D.sel < 0) return '';
    const S = slotsOf(), occ = D.slots[D.sel], role = S[D.sel].role, on = p => D.slots.includes(p.v), title = `${code(role)} 자리`;
    const list = L.pool.map((p, k) => ({ p, k, c: cost(p.v, role) })).sort((a, b) => a.c - b.c || on(a.p) - on(b.p) || a.k - b.k).map(x => x.p);
    const row = p => { const at = D.slots.indexOf(p.v); return `<button type="button" data-st="pick" data-v="${esc(p.v)}"${p.v === occ ? ' class="cur"' : ''}><span><b>${esc(p.label)}</b><small>${X.pos(p.v).map(code).join(' · ') || '-'}</small></span><small>${p.v === occ ? '지금 이 자리' : at >= 0 ? '필드 · ' + code(S[at].role) : p.going ? '서브' : '참석 미응답·불참'}</small>${fitOf(p.v, role)}</button>`; };
    const no = list.filter(p => !p.going);
    const body = (list.filter(p => p.going).map(row).join('') || '<p>참석으로 답한 선수가 없습니다.</p>')
        + (no.length ? `<details class="stmore"${D.more ? ' open' : ''}><summary>참석으로 답하지 않은 회원 ${no.length}명</summary>${no.map(row).join('')}</details>` : '');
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
    if (!e) return { html: '<p class="frhelp frempty">예정된 상대팀 경기가 없습니다.</p>', title: '이번주 경기', tag: '' };
    const ln = shown(), slots = ln ? ln.slots : lay(firsts(), FORM), form = ln ? ln.form : FORM;
    const head = { title: e.title, tag: [FR.md(e.date), e.time, e.place, ln && !ln.open ? '게시 전' : `참석 ${L.pool.filter(p => p.going).length}명`].filter(Boolean).join(' · ') };
    if (!L.soon) return { title: '이번주 경기', tag: '', html: `<p class="frhelp frempty">이번 주에는 상대팀 경기가 없습니다.<br>다음 경기는 ${FR.md(e.date)} ${esc(e.title)}입니다.</p>` };
    if (L.active && can('edit') && D) return { ...head, html: editor() };
    if (!slots.some(Boolean)) return { ...head, html: '<p class="frhelp frempty">참석을 누르면 누른 순서대로 필드에 표시됩니다.</p>' };
    const i = slots.indexOf(X.me());
    if (i >= 0) { head.tag = [e.title, FR.md(e.date)].join(' · ') + (ln && !ln.open ? ' · 게시 전' : ''); head.title = `${who(X.me()).label} 님은 ${code(C.FORMATION_BY_ID[form].slots[i].role)}입니다`; }
    return { ...head, html: ln && !ln.open ? squad(pitch(form, slots, false)) : `<section class="frcard lkplan">${pitch(form, slots, false)}</section>` };
  }

  const touch = () => { D.dirty = true; D.err = D.msg = ''; };
  // 선수를 자리에 앉힌다. 이미 필드에 있던 선수면 두 자리를 서로 바꾸고, 서브였으면 있던 선수가 서브로 간다
  function seat(v, i) {
    const at = D.slots.indexOf(v);
    if (at >= 0) D.slots[at] = D.slots[i];
    D.slots[i] = v; D.sel = -1; touch();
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
    if (d.st === 'tab') { tab = d.k; return X.redraw(); }
    if (!D || D.busy) return;
    const open = !!(L.line && L.line.open);
    if (d.st === 'save') return save(open);
    if (d.st === 'open') return save(true);
    if (d.st === 'hide') return save(false);
    if (d.st === 'reload') { D = null; L = undefined; return load(); }
    if (d.st === 'slot') { D.sel = D.sel === +d.i ? -1 : +d.i; D.more = false; }
    if (d.st === 'close') D.sel = -1;
    if (d.st === 'stay') return;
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
  return { init: x => { X = x; }, load, reset, now, ready: () => !!L, tabs, section, click, change, dirty, more, picture };
})();
