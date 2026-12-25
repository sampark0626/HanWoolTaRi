// 일정·참석 화면 조각. app.js 가 홈·일정 갈래·총무 탭에 끼워 넣는다.
// 여기서는 HTML 문자열만 만든다. 서버에 보내고 다시 그리는 일은 app.js 가 한다.
// 클래스는 전부 ev 로 시작한다 — style.css 에 일반적인 이름이 많아 겹치기 쉽다.
(() => {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // 날짜 글자를 그대로 쪼갠다. new Date('2027-01-03')은 기기 시간대에 따라 하루가 밀린다.
  const parts = d => { const [y, m, day] = d.split('-').map(Number); return { y, m, d: day, w: '일월화수목금토'[new Date(y, m - 1, day).getDay()] }; };
  const dayNo = d => { const p = parts(d); return Date.UTC(p.y, p.m - 1, p.d) / 86400000; };
  const when = e => { const p = parts(e.date); return `${p.m}월 ${p.d}일 (${p.w})${e.time ? ' ' + e.time : ''}`; };
  const left = (e, today) => {
    const n = dayNo(e.date) - dayNo(today);
    return n === 0 ? '오늘' : n === 1 ? '내일' : n > 1 ? `${n}일 뒤` : '';
  };

  function buttons(e, canAnswer) {
    if (e.status === 'cancelled') return '<p class="evcancel">취소되었습니다</p>';
    if (!canAnswer) {
      return `<p class="evclosed">${e.mine === 'yes' ? '참석으로 답하셨습니다.' : e.mine === 'no' ? '불참으로 답하셨습니다.' : '답을 받지 않는 일정입니다.'}</p>`;
    }
    const b = (s, t) => `<button type="button" class="evbtn ev-${s}${e.mine === s ? ' on' : ''}" data-ev="${e.id}" data-s="${s}"
      aria-pressed="${e.mine === s}">${e.mine === s ? '✓ ' : ''}${t}</button>`;
    return `<div class="evbtns">${b('yes', '참석')}${b('no', '불참')}</div>`;
  }
  const counts = e => `참석 <b>${e.yes}</b>명 · 불참 <b>${e.no}</b>명`;

  // 홈 맨 위 — 가장 가까운 일정 하나
  function homeCard(j, admin) {
    if (j === undefined) return '<section class="evnext evwait"><p>일정을 불러오는 중…</p></section>';
    if (!j) return '<section class="evnext evwait"><p>일정을 불러오지 못했습니다. 잠시 뒤에 다시 열어주세요.</p></section>';
    if (!j.upcoming.length) return '';
    // 취소된 것은 그다음 일정이 있으면 건너뛰지 않는다 — 취소 소식이 제일 먼저 보여야 한다
    const e = j.upcoming[0];
    return `<section class="evnext">
      <p class="evtop"><b>${esc(e.title)}</b><span class="evleft">${left(e, j.today)}</span></p>
      <p class="evwhen">${when(e)}</p>
      ${e.place ? `<p class="evplace">${esc(e.place)}</p>` : ''}
      ${buttons(e, e.open || admin)}
      <button type="button" class="evmore" data-tab="room"><span>${counts(e)}</span><span>라커룸 보기 ›</span></button>
      <p class="everr" role="alert" hidden></p></section>`;
  }

  // open: 참석자 명단을 펼쳐 둔다 (달력에서 날짜를 눌러 연 경우)
  function item(e, j, admin, open) {
    const p = parts(e.date);
    const past = e.date < j.today;
    return `<section class="evitem${e.status === 'cancelled' ? ' off' : ''}">
      <header><div class="evdate"><b>${p.d}</b><span>${p.m}월 (${p.w})</span></div>
        <div class="evinfo"><h3>${esc(e.title)}</h3>
          <p>${[e.time, e.place].filter(Boolean).map(esc).join(' · ') || '시간과 장소는 정해지는 대로 알려드립니다'}</p></div>
        ${past ? '' : `<span class="evleft">${left(e, j.today)}</span>`}</header>
      ${e.note ? `<p class="evnote">${esc(e.note)}</p>` : ''}
      ${past ? '' : buttons(e, e.open || admin)}
      ${e.going.length ? `<details class="evwho" data-id="${e.id}"${open ? ' open' : ''}><summary>${counts(e)}</summary>
        <p>${e.going.map(g => `<span${g.me ? ' class="me"' : ''}>${esc(g.label)}</span>`).join('')}</p></details>`
        : `<p class="evcount">${counts(e)}</p>`}
      <p class="everr" role="alert" hidden></p></section>`;
  }
  function list(j, admin) {
    if (j === undefined) return ['<p class="note">일정을 불러오는 중…</p>'];
    if (!j) return ['<p class="note">일정을 불러오지 못했습니다. 잠시 뒤에 다시 열어주세요.</p>'];
    const out = j.upcoming.length ? j.upcoming.map(e => item(e, j, admin))
      : ['<p class="note">올라온 일정이 없습니다. 총무가 일정을 올리면 여기에 보입니다.</p>'];
    if (j.past.length) out.push('<h3 class="sub">지난 일정</h3>', ...j.past.map(e => item(e, j, admin)));
    return out;
  }

  // ---------- 총무 ----------
  // 다음 일요일. 오늘이 일요일이면 오늘.
  function nextSunday(today) {
    const p = parts(today), t = new Date(Date.UTC(p.y, p.m - 1, p.d));
    t.setUTCDate(t.getUTCDate() + (7 - t.getUTCDay()) % 7);
    return t.toISOString().slice(0, 10);
  }
  // 새 일정이면 가장 최근에 올린 자체전·경기의 시간과 장소를 채워 둔다. 매주 같은 걸 다시 적지 않게.
  function form(j, e) {
    const last = [...j.upcoming, ...j.past].filter(x => x.kind !== 'event').sort((a, b) => b.id - a.id)[0];
    const v = e || { kind: 'practice', date: nextSunday(j.today), time: last ? last.time : '', place: last ? last.place : '', rawTitle: '', note: '', status: 'open' };
    const answered = e ? e.yes + e.no : 0;
    return `<form id="evForm" class="evform" data-id="${e ? e.id : ''}" data-status="${v.status}">
      <h3 class="sub">${e ? '일정 고치기' : '새 일정'}</h3>
      <label>종류<select name="kind">${Object.entries(j.kinds).map(([k, t]) =>
        `<option value="${k}"${k === v.kind ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
      <label id="evTitleRow"><span>제목</span><input name="title" maxlength="40" autocomplete="off" value="${esc(v.rawTitle)}"></label>
      <div class="evrow"><label>날짜<input name="date" type="date" required value="${esc(v.date)}"></label>
        <label>시작 시간<input name="time" type="time" value="${esc(v.time)}"></label></div>
      <label>장소<input name="place" maxlength="40" autocomplete="off" value="${esc(v.place)}"></label>
      <label>안내 <small>안 적으셔도 됩니다</small><textarea name="note" rows="2" maxlength="200">${esc(v.note)}</textarea></label>
      <p class="hintline">시작 시간이 되면 회원 답을 닫습니다. 시간을 비우면 그날 밤까지 받습니다.</p>
      ${answered ? `<p class="kitwarn">이미 ${answered}명이 답했습니다. 날짜나 시간을 바꿔도 그 답은 그대로 남습니다.</p>` : ''}
      <p class="err" id="evFormErr" role="alert" hidden></p>
      <button class="primary" type="submit">${e ? '고친 내용 저장' : '일정 올리기'}</button>
      <button class="plainlink" type="button" data-act="close">닫기</button></form>`;
  }
  function adminItem(e, j, opened) {
    const past = e.date < j.today;
    const st = m => (e.replies[m.v] || {}).s;
    const active = j.members.filter(m => m.active);
    const none = active.filter(m => !st(m)).length;
    // 휴면이라도 답했으면 보여준다 — 활동 의사의 가장 분명한 증거다
    const ms = j.members.filter(m => m.active || st(m));
    const row = m => {
      const r = e.replies[m.v] || {};
      const b = (s, t) => `<button type="button" data-act="reply" data-id="${e.id}" data-v="${esc(m.v)}" data-s="${s}"
        class="${r.s === s ? 'on ' : ''}ev-${s}" aria-pressed="${r.s === s}" aria-label="${esc(m.label)} ${t}">${t}</button>`;
      return `<li><span>${esc(m.label)}${m.active ? '' : ' <em>휴면</em>'}${r.flagged ? ' <em class="warn">번호 확인</em>' : ''}</span>${b('yes', '참석')}${b('no', '불참')}</li>`;
    };
    return `<section class="evitem${e.status === 'cancelled' ? ' off' : ''}" data-id="${e.id}">
      <header><div class="evinfo"><h3>${esc(e.title)}</h3><p>${when(e)}${e.place ? ' · ' + esc(e.place) : ''}</p></div>
        <span class="evleft">${e.status === 'cancelled' ? '취소됨' : left(e, j.today)}</span></header>
      <p class="evcount">${counts(e)} · 아직 답 안 한 활동 회원 <b>${none}</b>명</p>
      <details class="evwho evroster" data-id="${e.id}"${opened ? ' open' : ''}><summary>회원별로 보기 · 대신 답하기</summary>
        <ul>${ms.map(row).join('')}</ul></details>
      <div class="evacts">
        <button type="button" data-act="copy" data-id="${e.id}"${e.yes ? '' : ' disabled'}>참석자 복사</button>
        <button type="button" data-act="edit" data-id="${e.id}">고치기</button>
        ${past ? '' : `<button type="button" data-act="cancel" data-id="${e.id}">${e.status === 'cancelled' ? '취소 되돌리기' : '일정 취소'}</button>`}
        <button type="button" data-act="del" data-id="${e.id}">지우기</button></div></section>`;
  }
  // 매주 일요일 자동 일정 설정
  function weeklyForm(w) {
    if (!w) return '';
    return `<details class="frvform"><summary>매주 일요일 자동 올리기 · ${w.on ? '켜짐' : '꺼짐'}</summary><form id="evWeekly" class="evform">
      <label class="frcheck"><input type="checkbox" name="on"${w.on ? ' checked' : ''}> 4주 앞까지 일요일 자체전을 미리 올립니다</label>
      <div class="evrow"><label>시작 시간<input name="time" type="time" value="${esc(w.time)}"></label>
        <label>장소<input name="place" maxlength="40" autocomplete="off" value="${esc(w.place)}"></label></div>
      <p class="hintline">쉬는 주는 그 일정만 취소하거나 지우시면 됩니다. 다시 생기지 않습니다.</p>
      <p class="err" role="alert" hidden></p><button class="primary" type="submit">저장</button></form></details>`;
  }
  // opened: 펼쳐 둔 명단의 일정 번호들. 대신 답할 때마다 접히지 않게.
  function admin(j, editing, opened) {
    const all = [...j.upcoming, ...j.past];
    const e = all.find(x => x.id === editing);
    const it = x => adminItem(x, j, opened.has(x.id));
    return (editing ? form(j, e) : '<header class="adtop"><h3 class="sub">일정</h3><button type="button" class="primary evnew" data-act="new">새 일정</button></header>')
      + weeklyForm(j.weekly) + '<p class="err" id="evAdErr" role="alert" hidden></p>'
      + (j.upcoming.length ? j.upcoming.map(it).join('') : '<p class="note">다가오는 일정이 없습니다.</p>')
      + (j.past.length ? '<h3 class="sub">지난 일정</h3>' + j.past.map(it).join('') : '');
  }
  // 카톡에 붙여 넣을 글
  function copyText(e, members) {
    const yes = members.filter(m => (e.replies[m.v] || {}).s === 'yes').map(m => m.label);
    return `${e.title} · ${when(e)}${e.place ? ' · ' + e.place : ''}\n참석 ${yes.length}명\n${yes.join(', ')}`;
  }
  // 종류에 따라 제목 칸의 뜻이 달라진다
  const TITLE_LABEL = { practice: '제목 (비우면 「자체전」)', match: '상대팀 이름', event: '행사 이름' };

  const api = { counts, when, left, homeCard, item, list, admin, copyText, nextSunday, TITLE_LABEL };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.Schedule = api;
})();
