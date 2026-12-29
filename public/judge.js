// 골 판독 화면: 짧은 영상을 한 장면씩 보여주고, 누르면 저장한 뒤 다음 장면으로 넘어간다.
//   Judge.queue(matches, today, skipped)  판독할 장면 [{ mid, sid }]
//   Judge.open({ matches, today, roster, send, close })
//     send(mid, sid, body) → { match, err }   서버에 저장하고 최신 경기를 돌려준다
(() => {
  const F = () => (typeof module !== 'undefined' && module.exports ? require('./frames') : window.Frames);      // 쓸 때 찾는다
  const esc = s => F().esc(s), goalish = s => s.ai === 'goal' || s.state === 'goal';
  const key = (mid, s) => `${mid}:${s.id}:${s.rev}`;
  // 아직 아무도 판독하지 않은 장면이 먼저, 그다음이 득점자나 도움만 비어 있는 골. 건너뛴 장면은 누가 고치기 전까지 다시 묻지 않는다.
  function queue(ms, today, skipped = new Set()) {
    const from = new Date(Date.parse(today) - 28 * 86400000).toISOString().slice(0, 10);
    const all = (ms || []).filter(m => m.video && m.date >= from).sort((a, b) => b.date.localeCompare(a.date) || a.label - b.label)
      .flatMap(m => (m.scenes || []).filter(s => s.clip && goalish(s) && !s.done && !skipped.has(key(m.id, s))).map(s => ({ mid: m.id, sid: s.id, open: s.state === 'open' })));
    return [...all.filter(x => x.open), ...all.filter(x => !x.open)].map(({ mid, sid }) => ({ mid, sid }));
  }
  const hasNames = (m, t) => t === 0 || m.kind === 'scrimmage';
  const firstStep = s => (s.state === 'goal' ? { step: s.scorer ? 'assist' : 'scorer', team: s.team, scorer: s.scorer, ...(s.og ? { og: true } : {}) } : { step: 'pick' });
  const btn = (act, text, x = '', cls = '') => `<button type="button" data-j="${act}"${cls ? ` class="${cls}"` : ''}${x}>${text}</button>`;
  // 판독이 끝난 뒤 보여주는 경기별 결과. 틀린 장면은 여기서 바로 고친다
  function result(m, open) {
    const list = (m.scenes || []).filter(goalish), wait = list.filter(s => s.state === 'open').length;
    const say = s => {
      if (s.state === 'open') return '확인 중';
      if (s.state === 'no') return '골 아님';
      if (!s.scorer) return `${esc(m.teams[s.team])} 골${s.og ? ' (자책골)' : ''}${s.done ? '' : ', 득점자 미확인'}`;
      return `${esc(s.scorerLabel || s.scorer)} ${s.og ? '자책골' : '골'}${s.assist ? `, 도움 ${esc(s.assistLabel || s.assist)}` : ''}`;
    };
    return `<details class="jres"${open ? ' open' : ''}><summary><span>${m.label}경기</span><b>${esc(m.teams[0])} ${m.score[0]} : ${m.score[1]} ${esc(m.teams[1])}</b>${wait ? `<small>확인 중 ${wait}장면</small>` : ''}</summary>
      <ol>${list.map((s, i) => `<li${s.state === 'goal' ? ' class="goal"' : ''}><span>${i + 1}. ${say(s)}</span>${s.clip ? btn('fix', '다시 보기', ` data-m="${m.id}" data-s="${s.id}" aria-label="${i + 1}번 장면 다시 보기"`) : ''}</li>`).join('')}</ol></details>`;
  }
  // ui: { step:'pick'|'scorer'|'assist', team, scorer, og, err }   s = 지금 장면, fix = 결과 화면에서 고치러 왔나
  function ask(m, ui, roster, s = {}, fix = false) {
    const lab = n => esc((roster.find(r => r.v === n) || { label: n }).label);
    const names = (t, skip) => {
      const mine = m.squad[t].filter(n => n !== skip), rest = roster.map(r => r.v).filter(n => n !== skip && !mine.includes(n) && !m.squad[1 - t].includes(n));
      const grid = l => `<div class="jnames">${l.map(n => btn('name', lab(n), ` data-n="${esc(n)}"`)).join('')}</div>`;
      return mine.length ? grid(mine) + `<details><summary>명단에 없는 회원</summary>${grid(rest)}</details>` : grid(rest);
    };
    // 앞서 모르겠다고 한 사람 수. 지금 묻는 것이 그때 물은 것과 같을 때만 보여준다
    const n = s.dunno, same = ui.step === firstStep(s).step, hint = n && same ? `<p class="jhint">${n}명이 확인 불가로 답했습니다</p>` : '';
    const err = hint + (ui.err ? `<p class="err" role="alert">${esc(ui.err)}</p>` : '');
    if (ui.step === 'scorer') return `<h3>${ui.og ? '자책골 선수 선택' : '득점자 선택'}</h3>${err}<div class="jrow">${btn('unknown', '확인 불가')}${btn('back', '뒤로')}</div>${names(ui.og ? 1 - ui.team : ui.team)}`;
    if (ui.step === 'assist') return `<h3>${lab(ui.scorer)} 골 · 도움 선수 선택</h3>${err}<div class="jrow">${btn('noassist', '도움 없음')}${btn('unknown', '확인 불가')}${btn('back', '뒤로')}</div>${names(ui.team, ui.scorer)}`;
    return `<h3>골 여부 확인</h3>${err}<div class="jpick">${btn('team', `${esc(m.teams[0])} 골`, ' data-t="0"', 'goal')}${btn('team', `${esc(m.teams[1])} 골`, ' data-t="1"', 'goal')}${btn('no', '골 아님')}${fix ? btn('keep', '그대로 두기') : btn('skip', '확인 불가')}</div>`;
  }
  const api = { queue, ask, result, firstStep, key };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  const SKIP = 'hl_judge_skip';
  const readSkip = () => { try { return new Set(JSON.parse(localStorage.getItem(SKIP) || '[]')); } catch (e) { return new Set(); } };
  const saveSkip = s => { try { localStorage.setItem(SKIP, JSON.stringify([...s].slice(-200))); } catch (e) { /* 저장 못 해도 이번에는 건너뛴다 */ } };

  api.isSkipped = () => { const set = readSkip(); return (m, s) => set.has(key(m.id, s)); };

  api.open = ({ matches, today, roster, send, close }) => {
    const ms = new Map(matches.map(m => [m.id, m])), skipped = readSkip(), blobs = new Map();
    let list = queue(matches, today, skipped), at = 0, ui = null, saved = 0, last = null, busy = false, fix = false;
    const seen = new Set();                                    // 이번에 판독한 경기 — 끝에 결과를 보여준다
    const dlg = document.createElement('dialog');
    dlg.className = 'judge'; dlg.setAttribute('aria-label', '골 판독');
    dlg.innerHTML = '<header><p></p><button type="button" data-j="close">닫기</button></header><div class="jvid"><video muted loop playsinline autoplay></video><p></p><button type="button" data-j="big">크게 보기</button></div><div class="jask"></div><footer hidden></footer>';
    const $ = s => dlg.querySelector(s), video = $('video');
    video.muted = true;                                        // 속성만으로는 자동 재생이 막히는 폰이 있다
    let shut = null;                                           // 방금 고친 경기 — 결과를 펼친 채 둔다
    const cur = () => list[at], M = () => ms.get(cur().mid), S = () => M().scenes.find(s => s.id === cur().sid);
    // 통째로 받아 두고 튼다. 다음 장면을 미리 받아 넘길 때 기다리지 않게 한다.
    const load = x => {
      const k = x.mid + ':' + x.sid;
      if (!blobs.has(k)) {
        const p = fetch(`/api/matches/${x.mid}/scenes/${x.sid}/clip`).then(r => { if (!r.ok) throw new Error(); return r.blob(); }).then(b => URL.createObjectURL(b));
        p.catch(() => blobs.delete(k));
        blobs.set(k, p);
      }
      return blobs.get(k);
    };
    async function play() {
      const x = cur(), say = $('.jvid p');
      video.removeAttribute('src'); video.load(); say.textContent = '영상을 불러오는 중'; say.hidden = false;
      try {
        const url = await load(x);
        if (cur() !== x) return;
        video.src = url; say.hidden = true;
        video.play().catch(() => { video.controls = true; });   // 절전 모드에서는 자동 재생이 막힌다
        if (list[at + 1]) load(list[at + 1]).catch(() => {});
      } catch (e) {
        if (cur() === x) say.innerHTML = `영상을 불러오지 못했습니다. ${btn('retry', '다시 불러오기')}`;
      }
    }
    function draw() {
      const foot = $('footer');
      foot.hidden = !last;
      if (last) foot.innerHTML = `<span>방금: ${esc(last.say)}</span>${btn('undo', '되돌리기')}`;
      if (!cur()) {
        video.pause(); $('.jvid').hidden = true; $('header p').textContent = '골 판독';
        const left = [...ms.values()].reduce((n, m) => n + (m.scenes || []).filter(s => s.clip && goalish(s) && !s.done && skipped.has(key(m.id, s))).length, 0);
        const done = [...ms.values()].filter(m => seen.has(m.id)).sort((a, b) => b.date.localeCompare(a.date) || a.label - b.label);
        $('.jask').innerHTML = `<div class="jend"><h3>${saved ? `${saved}개를 판독했습니다. 감사합니다.` : seen.size ? '모든 장면을 확인하셨습니다. 감사합니다.' : '지금 판독할 장면이 없습니다.'}</h3>${done.length ? `<p>판독 결과를 확인해 주세요. 잘못된 장면은 「다시 보기」에서 수정할 수 있습니다.</p>${done.map(m => result(m, done.length === 1 || m.id === shut)).join('')}` : ''}${
          left ? `<p>확인 불가로 답하신 ${left}개는 다른 회원이 이어서 판독합니다.</p>` : ''}${btn('close', done.length ? '확인 완료' : '메인으로', '', 'goal')}${left ? btn('again', '확인 불가 장면 다시 보기') : ''}</div>`;
        return;
      }
      const m = M();
      $('.jvid').hidden = false;
      $('header p').innerHTML = `<b>${fix ? '다시 보기' : `${at + 1} / ${list.length}`}</b> ${F().md(m.date)} ${m.label}경기`;
      $('.jask').innerHTML = ask(m, ui, roster, S(), fix);
      dlg.querySelectorAll('.jask button').forEach(b => { b.disabled = busy; });
    }
    const show = () => { ui = cur() ? (fix ? { step: 'pick' } : firstStep(S())) : null; draw(); dlg.scrollTop = 0; if (cur()) play(); };
    async function put(body, say) {
      const x = cur(), before = S();
      busy = true; draw();
      const { match, err } = await send(x.mid, x.sid, { rev: before.rev, ...body });
      busy = false;
      if (match) ms.set(match.id, match);
      if (err) {
        if (S().done) { at++; show(); }                         // 그사이 다른 분이 끝냈으면 넘어간다
        else { ui = { ...(S().rev === before.rev ? ui : firstStep(S())), err }; draw(); }
        return;
      }
      seen.add(x.mid);
      // 내가 모른다고 한 칸은 나에게 다시 묻지 않는다
      if (!S().done) { skipped.add(key(x.mid, S())); saveSkip(skipped); }
      const count = body.result !== 'dunno';
      if (count && !fix) saved++;
      last = fix ? null : { at, x, before, say, count }; at++; show();
    }
    async function undo() {
      const l = last, b = l.before; last = null;
      const now = ms.get(l.x.mid).scenes.find(s => s.id === l.x.sid);
      const { match, err } = await send(l.x.mid, l.x.sid, { rev: now.rev, ...(!l.count ? { result: 'dunno', off: true } : b.state === 'goal' ? { result: 'goal', team: b.team, og: b.og, scorer: b.scorer, assist: b.assist, noAssist: b.noAssist } : { result: 'open' }) });
      if (match) ms.set(match.id, match);
      if (!err) { if (l.count) saved--; skipped.delete(key(l.x.mid, now)); saveSkip(skipped); }
      at = l.at; show();
      if (err) { ui = { ...ui, err }; draw(); }
    }
    const who = n => (roster.find(r => r.v === n) || { label: n }).label;
    dlg.addEventListener('click', e => {
      const b = e.target.closest('[data-j]'); if (!b || busy) return;
      const act = b.dataset.j;
      if (act === 'close') return history.back();
      if (act === 'retry') return play();
      if (act === 'undo') return undo();
      if (act === 'again') { skipped.clear(); saveSkip(skipped); fix = false; list = queue([...ms.values()], today, skipped); at = 0; last = null; return show(); }
      if (act === 'fix') { fix = true; shut = +b.dataset.m; list = [{ mid: shut, sid: +b.dataset.s }]; at = 0; last = null; return show(); }
      if (act === 'keep') { at++; return show(); }
      if (act === 'big') { const f = video.requestFullscreen || video.webkitEnterFullscreen; if (f) f.call(video); return; }
      if (act === 'no') return put({ result: 'no' }, '골 아님');
      if (act === 'skip') return put({ result: 'dunno' }, '확인 불가');
      if (act === 'back') { ui = ui.step === 'assist' ? { step: 'scorer', team: ui.team, og: ui.og } : { step: 'pick' }; return draw(); }
      if (act === 'team') {
        const t = +b.dataset.t;
        if (!hasNames(M(), t)) return put({ result: 'goal', team: t }, `${M().teams[t]} 골`);
        ui = { step: 'scorer', team: t }; return draw();
      }
      const goal = { result: 'goal', team: ui.team, ...(ui.og ? { og: true } : {}) }, tn = M().teams[ui.team], was = S();
      // 이미 적힌 골의 빈칸을 모르는 것이면 기록은 두고 모른다는 것만 남긴다
      const same = was.state === 'goal' && was.team === ui.team && !!was.og === !!ui.og;
      if (ui.step === 'scorer') {
        if (act === 'unknown') return same && !was.scorer ? put({ result: 'dunno' }, '확인 불가') : put({ ...goal, dunno: true }, `${tn} 골`);
        if (ui.og) return put({ ...goal, scorer: b.dataset.n }, `${who(b.dataset.n)} 자책골`);
        ui = { step: 'assist', team: ui.team, scorer: b.dataset.n }; return draw();
      }
      const g = { ...goal, scorer: ui.scorer }, say = `${who(ui.scorer)} 골`;
      if (act === 'noassist') return put({ ...g, noAssist: true }, say);
      if (act === 'unknown') return same && was.scorer === ui.scorer && !was.done ? put({ result: 'dunno' }, '확인 불가') : put({ ...g, dunno: true }, say);
      if (act === 'name') return put({ ...g, assist: b.dataset.n }, `${say}, 도움 ${who(b.dataset.n)}`);
    });
    // 폰의 「뒤로」로도 닫힌다
    const off = () => {
      window.removeEventListener('popstate', off);
      blobs.forEach(p => p.then(u => URL.revokeObjectURL(u), () => {}));
      dlg.close(); dlg.remove(); document.documentElement.classList.remove('judging'); close([...ms.values()]);
    };
    dlg.addEventListener('cancel', e => { e.preventDefault(); history.back(); });
    window.addEventListener('popstate', off);
    history.pushState(history.state, '', location.href);
    document.body.append(dlg); document.documentElement.classList.add('judging'); dlg.showModal(); show();
  };
  window.Judge = api;
})();
