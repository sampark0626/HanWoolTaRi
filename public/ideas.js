// 건의함 화면 조각.  window.Ideas — HTML 만 만든다. 보내고 다시 그리는 일은 app.js 가 한다.
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const day = iso => { const d = new Date(Date.parse(iso) + 9 * 3600000); return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`; };
  const badge = (I, s) => `<em class="idst s-${s}">${esc(I.states[s])}</em>`;

  // 회원 화면. readOnly = 총무가 회원 화면을 대신 보는 중
  function member(I, readOnly) {
    if (readOnly || I === undefined) return '';
    if (!I) return '<section class="frcard"><header><h3>건의함</h3></header><p class="frhelp">건의함을 불러오지 못했습니다. 잠시 후 다시 열어 주세요.</p></section>';
    const wait = I.ideas.filter(x => x.state === 'new' || x.state === 'go').length;
    return `<details class="frcard frfold idbox" data-fold="idea"><summary><h3>건의함</h3><span>${wait ? `처리 중 ${wait}건` : ''}</span></summary>
      <p class="frhelp">불편한 점이나 바라는 점을 남겨 주세요. AI 비서나 운영단이 확인하고 답변합니다. 다른 회원에게는 보이지 않습니다.</p>
      <form class="evform" id="ideaForm"><label>건의 내용<textarea name="text" rows="4" required minlength="5" maxlength="${I.max}"></textarea></label>
        <p class="hintline">AI 비서는 작성자 이름을 보지 못하고 내용만 읽습니다. 전화번호나 계좌번호 같은 개인정보는 입력하지 말아 주세요.</p>
        <p class="err" role="alert" hidden></p><button class="primary" type="submit">건의 등록</button></form>
      ${I.ideas.length ? `<ul class="idlist">${I.ideas.map(x => `<li><p class="idhead">${badge(I, x.state)}<time>${day(x.at)}</time>${x.state === 'new' ? `<button type="button" class="plainlink" data-ideadel="${x.id}">삭제</button>` : ''}</p>
        <p class="idtext">${esc(x.text)}</p>${x.reply ? `<p class="idreply"><b>${x.ai ? 'AI 비서 답변' : '답변'}</b> ${esc(x.reply)}</p>` : ''}</li>`).join('')}</ul>` : ''}</details>`;
  }

  // 관리 화면. made = 방금 만든 AI 비서용 주소 (이때 한 번만 보인다)
  function admin(I, made) {
    const item = x => `<li><p class="idhead">${badge(I, x.state)}<b>${esc(x.byLabel)}</b><time>${day(x.at)}</time></p><p class="idtext">${esc(x.text)}</p>${x.decidedBy ? `<p class="frhelp">${esc(x.decidedBy)} · ${day(x.decidedAt)} 처리</p>` : ''}
      <form class="evform" data-idea="${x.id}"><label>처리 상태<select name="state">${Object.entries(I.states).map(([k, t]) => `<option value="${k}"${k === x.state ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
        <label>답변 <small>건의한 분에게 보입니다</small><textarea name="reply" rows="2" maxlength="300">${esc(x.reply)}</textarea></label>
        <p class="err" role="alert" hidden></p><button class="primary" type="submit">저장</button></form></li>`;
    const open = I.ideas.filter(x => x.state === 'new' || x.state === 'go'), end = I.ideas.filter(x => x.state === 'done' || x.state === 'no');
    return `<h3 class="sub">처리할 건의 ${open.length}건</h3>
      ${open.length ? `<ul class="idlist">${open.map(item).join('')}</ul>` : '<p class="frhelp">처리할 건의가 없습니다.</p>'}
      ${end.length ? `<details class="idend"><summary>완료·보류 ${end.length}건</summary><ul class="idlist">${end.map(item).join('')}</ul></details>` : ''}
      <h3 class="sub">AI 비서용 주소</h3>
      <p class="note">건의를 읽고 답변할 수 있는 주소입니다. 운영단이 처리한 건의는 AI 비서가 고칠 수 없습니다. 작성자는 표시하지 않고, 본문의 회원 이름과 전화번호는 가립니다. 회원 정보나 회비는 이 주소로 열리지 않습니다.</p>
      ${made ? `<p class="idlink" id="ideaUrl">${esc(made)}</p><p class="note">지금만 보입니다. 주소를 아는 사람은 누구나 답변할 수 있습니다. 복사해 듀엣에만 전달해 주세요.</p><button type="button" class="primary" data-idealink="copy">주소 복사</button>`
        : I.link ? `<p class="note">${esc(I.link.by)} 님이 ${day(I.link.at)}에 만든 주소를 사용하고 있습니다.</p>` : ''}
      <div class="idacts"><button type="button" class="ghost" data-idealink="new">${I.link ? '새 주소로 교체' : '주소 만들기'}</button>${I.link ? '<button type="button" class="ghost" data-idealink="off">주소 차단</button>' : ''}</div>
      <p class="err" id="ideaErr" role="alert" hidden></p>`;
  }
  const api = { member, admin };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.Ideas = api;
})();
