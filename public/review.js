// 하이라이트 영상 검토 화면 (단장 본인만). HTML 문자열과 계산만 한다 — 보내고 다시 그리는 일은 app.js.
// 화면에 보이는 값 = 받은 목록(view) ← 보낸 요청(ops) ← 지금 고치는 중인 것(draft).
// 공격·수비 계산은 Code.gs 의 sideOf_ 와 같다. 확정은 언제나 그쪽이 한다.
(() => {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const keyOf = o => (o.type === 'month' || o.month ? o.month : `${o.date} ${o.label}`);
  const len = s => { s = Math.round(s || 0); return s >= 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${s}초`; };
  const clock = s => { s = Math.round(s); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const md = d => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일`;
  const hm = iso => { const d = new Date(Date.parse(iso) + 9 * 3600000).toISOString(); return `${md(d)} ${d.slice(11, 16)}`; };
  const STATUS = { pending: ['검토 전', 'w'], publish: ['게시 대기', 'w'], running: ['게시 중', 'w'], published: ['게시됨', 'g'], auto_published: ['자동 게시됨', 'g'], failed: ['게시 실패', 'r'] };
  const MONTHLY = { none: '아직 만들지 않음', waiting_tags: '경기 종류를 기다리는 중', build: '만들기 대기', running: '만드는 중', done: '완료', failed: '만들지 못함' };
  const FLIP = { building: 'tree', tree: 'building' };
  const empty = d => !d || (!Object.keys(d.fields || {}).length && !Object.keys(d.clips || {}).length);

  function side(c, g) {
    if (c.sideOverride) return c.sideOverride;
    let end = g.attackEnd;
    if (!c.end || !end) return null;
    if (g.switchAtIdx != null && c.idx >= g.switchAtIdx) end = FLIP[end];
    return c.end === end ? 'attack' : 'defense';
  }
  function merged(g, layers) {
    const out = { ...g, clips: g.clips.map(c => ({ ...c })) };
    for (const l of layers) {
      if (!l) continue;
      const f = l.fields || {};
      if ('kind' in f) out.kind = f.kind;
      if ('opponent' in f) out.opponent = f.opponent;
      if ('attack_end' in f) out.attackEnd = f.attack_end;
      if ('switch_at_idx' in f) out.switchAtIdx = f.switch_at_idx;
      for (const c of out.clips) {
        const t = (l.clips || {})[c.idx]; if (!t) continue;
        if ('side_override' in t) c.sideOverride = t.side_override;
        if ('removed' in t) c.removed = t.removed;
        if ('conceded' in t) c.conceded = t.conceded;
      }
    }
    for (const c of out.clips) { c.side = side(c, out); if (c.side !== 'defense') c.conceded = false; }
    return out;
  }
  const seen = (data, g, draft) => merged(g, [...data.ops.filter(o => keyOf(o) === keyOf(g)), draft]);
  const lack = g => (!g.kind ? '경기 종류를 선택하면 게시할 수 있습니다.' : g.kind === 'opponent' && !String(g.opponent).trim() ? '상대 팀 이름을 입력하면 게시할 수 있습니다.' : '');
  const waiting = data => data.view ? data.view.games.filter(g => g.publishable && !data.ops.some(o => keyOf(o) === keyOf(g) && o.publish)).length : 0;

  // 누른 것 하나를 draft 에 적는다. 같은 것을 다시 누르면 풀린다.
  function press(g, draft, d) {
    const n = { fields: { ...(draft || {}).fields }, clips: { ...(draft || {}).clips } };
    const c = g.clips.find(x => x.idx === Number(d.idx)), tag = t => { n.clips[c.idx] = { ...n.clips[c.idx], ...t }; };
    if (d.rv === 'kind') n.fields.kind = d.v;
    if (d.rv === 'opp') n.fields.opponent = d.v;
    if (d.rv === 'end') n.fields.attack_end = g.attackEnd === d.v ? null : d.v;
    if (d.rv === 'switch') n.fields.switch_at_idx = g.switchAtIdx === c.idx ? null : c.idx;
    if (d.rv === 'side') tag({ side_override: c.sideOverride === d.v ? null : d.v });
    if (d.rv === 'removed') tag({ removed: !c.removed });
    if (d.rv === 'conceded') tag({ conceded: !c.conceded });
    return n;
  }

  const seg = (rv, on, text, x = '') => `<button type="button" class="rvseg" data-rv="${rv}" ${x} aria-pressed="${!!on}">${text}</button>`;
  function clip(g, c) {
    const drive = c.fileId ? `https://drive.google.com/file/d/${encodeURIComponent(c.fileId)}/view` : '';
    const i = `data-idx="${c.idx}"`, opp = g.kind === 'opponent', name = `${c.idx}번 장면`;
    const pic = c.thumb ? `<img src="${esc(c.thumb)}" alt="" width="320" height="180" loading="lazy" referrerpolicy="no-referrer">` : '';
    return `<li class="${c.removed ? 'off' : ''}">${drive ? `<a class="rvpic" href="${drive}" target="_blank" rel="noopener noreferrer" aria-label="${name} 재생 (구글 드라이브)">${pic}<span>재생</span></a>` : '<span class="rvpic"></span>'}
      <div><p><b>${name}</b> ${len(c.dur)}${c.shots ? ` · 슈팅 ${c.shots}회` : ''}${c.peak != null ? ` · 원본 ${clock(c.peak)}` : ''}${c.end ? ` · ${c.end === 'building' ? '건물' : '나무'} 쪽` : ''}${c.source === 'ai' ? ' · AI가 찾음' : ''}</p>
      <div class="rvtags">${seg('removed', c.removed, '영상에서 제외', i)}${opp ? seg('side', c.side === 'attack', '공격', i + ' data-v="attack"') + seg('side', c.side === 'defense', '수비', i + ' data-v="defense"')
        + (c.side === 'defense' ? seg('conceded', c.conceded, '실점', i) : '') + (g.hasEnd ? seg('switch', g.switchAtIdx === c.idx, '여기부터 진영 교대', i) : '') : ''}</div></div></li>`;
  }

  function game(data, raw, ui) {
    const k = keyOf(raw), draft = ui.draft[k], g = seen(data, raw, draft), ops = data.ops.filter(o => keyOf(o) === k), r = data.results[k];
    const open = ui.open === k, [st, tone] = STATUS[g.status], left = g.clips.filter(c => !c.removed), out = g.clips.length - left.length, busy = ui.busy === k;
    const title = `${md(g.date)} ${esc(g.label)}${g.kind === 'scrimmage' ? ' · 청백전' : g.kind === 'opponent' && g.opponent ? ' · ' + esc(g.opponent) : ''}`;
    let h = `<article class="rvgame" data-k="${esc(k)}"><button type="button" class="rvhead" data-rv="open" aria-expanded="${open}"><b>${title}</b><span class="rvst ${tone}">${st}</span>
      <small>장면 ${g.clips.length}개${out ? ` · 제외할 장면 ${out}개` : ''} · ${len(left.reduce((s, c) => s + c.dur, 0))}</small></button>`;
    for (const o of ops) h += `<p class="rvwait">${o.publish ? '게시 요청' : '저장'}을 보냈습니다. ${o.takenAt ? '처리하는 중입니다.' : `${data.soon ? '5분' : '한 시간'} 안에 반영됩니다. <button type="button" class="plainlink" data-rv="cancel" data-id="${esc(o.id)}">취소</button>`}</p>`;
    if (r) h += `<p class="rvres ${r.ok ? '' : 'bad'}">${hm(r.at)} ${esc(r.text)}</p>`;
    if (g.status === 'failed' && g.error) h += `<p class="rvres bad">지난 게시 실패: ${esc(g.error)}</p>`;
    if (!open) {
      if (g.status === 'pending' && g.autoAt && !ops.some(o => o.publish)) h += `<p class="rvhint">${hm(g.autoAt)}까지 게시하지 않으면 자동으로 게시됩니다.</p>`;
      return h + (empty(draft) ? '' : '<p class="rvhint">아직 보내지 않은 표시가 있습니다.</p>') + '</article>';
    }
    if (g.ytUrl) h += `<p class="frvlinks"><a href="${esc(g.ytUrl)}" target="_blank" rel="noopener noreferrer">유튜브에서 보기</a></p>`;
    if (!g.editable) return h + '<p class="rvhint">게시하는 중입니다. 완료되면 다시 수정할 수 있습니다.</p></article>';
    h += `<fieldset><legend>경기 종류</legend>${seg('kind', g.kind === 'scrimmage', '청백전', 'data-v="scrimmage"')}${seg('kind', g.kind === 'opponent', '다른 팀', 'data-v="opponent"')}</fieldset>`;
    if (g.kind === 'opponent') {
      h += `<label class="rvopp">상대 팀 이름<input data-rvopp maxlength="40" autocomplete="off" value="${esc(g.opponent)}"></label>`;
      const names = (data.view.opponents || []).filter(n => n !== g.opponent);
      if (names.length) h += `<div class="rvtags">${names.map(n => seg('opp', false, esc(n), `data-v="${esc(n)}"`)).join('')}</div>`;
      if (g.hasEnd) h += `<fieldset><legend>한울타리가 처음 공격한 골대</legend>${seg('end', g.attackEnd === 'building', '건물 쪽', 'data-v="building"')}${seg('end', g.attackEnd === 'tree', '나무 쪽', 'data-v="tree"')}</fieldset>`;
    }
    h += `<p class="rvhint">제외로 표시한 장면은 모든 영상에서 제외됩니다.${g.kind === 'opponent' ? ' 공격·수비·실점은 월간 영상에만 사용되고, 실점 장면은 월간 영상에서만 제외됩니다.' : ''}</p>
      <ol class="rvclips">${g.clips.map(c => clip(g, c)).join('')}</ol>`;
    const sent = ops.some(o => o.publish), can = g.publishable && !sent;      // 게시를 보냈으면 표시만 더 고칠 수 있다
    const why = can ? lack(g) || (left.length ? '' : '남은 장면이 없습니다.') : '';
    h += `<div class="rvbar">${why ? `<p class="rvhint">${why}</p>` : ''}<button type="button" class="ghost" data-rv="save" ${empty(draft) || busy ? 'disabled' : ''}>표시만 저장</button>
      ${can ? `<button type="button" class="primary" data-rv="publish" ${why || busy ? 'disabled' : ''}>${ui.ask === k ? '다시 누르면 게시합니다' : g.status === 'failed' ? '다시 게시' : '유튜브에 게시'}</button>` : ''}</div>`;
    return h + '</article>';
  }
  function month(data, m, ui) {
    const op = data.ops.find(o => keyOf(o) === m.month), r = data.results[m.month];
    return `<article class="rvgame" data-k="${m.month}"><p class="rvhead"><b>${Number(m.month.slice(5))}월 월간 영상</b><span class="rvst">${MONTHLY[m.status]}</span>
      <small>경기 ${m.games}개${m.untagged ? ` · 경기 종류 미선택 경기 ${m.untagged}개는 제외됩니다` : ''}</small></p>${m.ytUrl ? `<p class="frvlinks"><a href="${esc(m.ytUrl)}" target="_blank" rel="noopener noreferrer">유튜브에서 보기</a></p>` : ''}
      ${op ? `<p class="rvwait">만들기 요청을 보냈습니다. ${op.takenAt ? '처리하는 중입니다.' : `<button type="button" class="plainlink" data-rv="cancel" data-id="${esc(op.id)}">취소</button>`}</p>` : ''}${r ? `<p class="rvres ${r.ok ? '' : 'bad'}">${hm(r.at)} ${esc(r.text)}</p>` : ''}
      ${m.canBuild && !op ? `<button type="button" class="ghost" data-rv="month">${ui.ask === m.month ? '다시 누르면 시작합니다' : m.status === 'done' || m.status === 'failed' ? '다시 만들기' : '지금 만들기'}</button>` : ''}</article>`;
  }
  function html(data, ui) {
    if (data === undefined) return '';
    const w = data && data.view ? waiting(data) : 0;
    const head = `<summary><h3>영상 검토</h3><span>${w ? `검토할 경기 ${w}개` : data ? '검토할 경기 없음' : '확인 불가'}</span></summary><p class="frhelp">본인만 볼 수 있습니다.</p>`, again = '<button type="button" class="ghost" data-rv="reload">다시 불러오기</button>';
    if (!data) return head + '<p class="frhelp">검토 목록을 불러오지 못했습니다.</p>' + again;
    const err = ui.err ? `<p class="err" role="alert">${esc(ui.err)}</p>` : '';
    if (!data.view) return head + err + '<p class="frhelp">아직 받은 검토 목록이 없습니다. 다음 확인 때 보입니다.</p>' + again;
    const v = data.view;
    return `${head}
      <p class="frhelp">마지막 확인 ${hm(data.seenAt)} <button type="button" class="plainlink" data-rv="reload">새로고침</button></p>${err}
      ${v.games.map(g => game(data, g, ui)).join('')}${v.months.length ? `<details class="rvmonths" ${ui.months ? 'open' : ''}><summary>월간 영상</summary>${v.months.map(m => month(data, m, ui)).join('')}</details>` : ''}`;
  }
  const api = { html, press, seen, side, keyOf, lack, empty, waiting };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.Review = api;
})();
