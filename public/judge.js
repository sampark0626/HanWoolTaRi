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
  const firstStep = s => (s.state === 'goal' ? { step: s.scorer ? 'assist' : 'scorer', team: s.team, scorer: s.scorer } : { step: 'pick' });
  const btn = (act, text, x = '', cls = '') => `<button type="button" data-j="${act}"${cls ? ` class="${cls}"` : ''}${x}>${text}</button>`;
  // ui: { step:'pick'|'scorer'|'assist', team, scorer, err }
  function ask(m, ui, roster) {
    const lab = n => esc((roster.find(r => r.v === n) || { label: n }).label);
    const names = (t, skip) => {
      const mine = m.squad[t].filter(n => n !== skip), rest = roster.map(r => r.v).filter(n => n !== skip && !mine.includes(n) && !m.squad[1 - t].includes(n));
      const grid = l => `<div class="jnames">${l.map(n => btn('name', lab(n), ` data-n="${esc(n)}"`)).join('')}</div>`;
      return mine.length ? grid(mine) + `<details><summary>명단에 없는 회원</summary>${grid(rest)}</details>` : grid(rest);
    };
    const err = ui.err ? `<p class="err" role="alert">${esc(ui.err)}</p>` : '';
    if (ui.step === 'scorer') return `<h3>누가 넣었나요?</h3>${err}<div class="jrow">${btn('unknown', '모르겠음')}${btn('back', '뒤로')}</div>${names(ui.team)}`;
    if (ui.step === 'assist') return `<h3>${lab(ui.scorer)} 골, 누가 도왔나요?</h3>${err}<div class="jrow">${btn('noassist', '도움 없음')}${btn('unknown', '모르겠음')}${btn('back', '뒤로')}</div>${names(ui.team, ui.scorer)}`;
    return `<h3>골이 들어갔나요?</h3>${err}<div class="jpick">${btn('team', `${esc(m.teams[0])} 골`, ' data-t="0"', 'goal')}${btn('team', `${esc(m.teams[1])} 골`, ' data-t="1"', 'goal')}${btn('no', '골 아님')}${btn('skip', '모르겠음')}</div>`;
  }
  const api = { queue, ask, firstStep, key };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  const SKIP = 'hl_judge_skip';
  const readSkip = () => { try { return new Set(JSON.parse(localStorage.getItem(SKIP) || '[]')); } catch (e) { return new Set(); } };
  const saveSkip = s => { try { localStorage.setItem(SKIP, JSON.stringify([...s].slice(-200))); } catch (e) { /* 저장 못 해도 이번에는 건너뛴다 */ } };

  api.open = ({ matches, today, roster, send, close }) => {
    const ms = new Map(matches.map(m => [m.id, m])), skipped = readSkip(), blobs = new Map();
    let list = queue(matches, today, skipped), at = 0, ui = null, saved = 0, last = null, busy = false;
    const dlg = document.createElement('dialog');
    dlg.className = 'judge'; dlg.setAttribute('aria-label', '골 판독');
    dlg.innerHTML = '<header><p></p><button type="button" data-j="close">닫기</button></header><div class="jvid"><video muted loop playsinline autoplay></video><p></p><button type="button" data-j="big">크게 보기</button></div><div class="jask"></div><footer hidden></footer>';
    const $ = s => dlg.querySelector(s), video = $('video');
    video.muted = true;                                        // 속성만으로는 자동 재생이 막히는 폰이 있다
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
        $('.jask').innerHTML = `<div class="jend"><h3>${saved ? `${saved}개를 판독했습니다. 고맙습니다.` : '지금 판독할 장면이 없습니다.'}</h3>${left ? `<p>모르겠다고 하신 ${left}개는 다른 회원이 이어서 판독합니다.</p>${btn('again', '건너뛴 장면 다시 보기')}` : ''}${btn('close', '메인으로', '', 'goal')}</div>`;
        return;
      }
      const m = M();
      $('.jvid').hidden = false;
      $('header p').innerHTML = `<b>${at + 1} / ${list.length}</b> ${F().md(m.date)} ${m.label}경기`;
      $('.jask').innerHTML = ask(m, ui, roster);
      dlg.querySelectorAll('.jask button').forEach(b => { b.disabled = busy; });
    }
    const show = () => { ui = cur() ? firstStep(S()) : null; draw(); dlg.scrollTop = 0; if (cur()) play(); };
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
      // 내가 모른다고 한 칸은 나에게 다시 묻지 않는다
      if (!S().done) { skipped.add(key(x.mid, S())); saveSkip(skipped); }
      saved++; last = { at, x, before, say }; at++; show();
    }
    async function undo() {
      const l = last, b = l.before; last = null;
      if (b.skip) { skipped.delete(b.skip); saveSkip(skipped); at = l.at; return show(); }
      const now = ms.get(l.x.mid).scenes.find(s => s.id === l.x.sid);
      const { match, err } = await send(l.x.mid, l.x.sid, { rev: now.rev, ...(b.state === 'goal' ? { result: 'goal', team: b.team, og: b.og, scorer: b.scorer, assist: b.assist, noAssist: b.noAssist } : { result: 'open' }) });
      if (match) ms.set(match.id, match);
      if (!err) { saved--; skipped.delete(key(l.x.mid, now)); saveSkip(skipped); }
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
      if (act === 'again') { skipped.clear(); saveSkip(skipped); list = queue([...ms.values()], today, skipped); at = 0; last = null; return show(); }
      if (act === 'big') { const f = video.requestFullscreen || video.webkitEnterFullscreen; if (f) f.call(video); return; }
      if (act === 'no') return put({ result: 'no' }, '골 아님');
      if (act === 'skip') {
        const k = key(cur().mid, S());
        skipped.add(k); saveSkip(skipped); last = { at, before: { skip: k }, say: '모르겠음' }; at++; return show();
      }
      if (act === 'back') { ui = ui.step === 'assist' ? { step: 'scorer', team: ui.team } : { step: 'pick' }; return draw(); }
      if (act === 'team') {
        const t = +b.dataset.t;
        if (!hasNames(M(), t)) return put({ result: 'goal', team: t }, `${M().teams[t]} 골`);
        ui = { step: 'scorer', team: t }; return draw();
      }
      const goal = { result: 'goal', team: ui.team }, tn = M().teams[ui.team];
      if (ui.step === 'scorer') {
        if (act === 'unknown') return put(goal, `${tn} 골`);
        ui = { step: 'assist', team: ui.team, scorer: b.dataset.n }; return draw();
      }
      const g = { ...goal, scorer: ui.scorer }, say = `${who(ui.scorer)} 골`;
      if (act === 'noassist') return put({ ...g, noAssist: true }, say);
      if (act === 'unknown') return put(g, say);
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
