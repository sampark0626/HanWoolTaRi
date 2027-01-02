// 17종을 한 화면에 늘어놓고, 마음에 드는 것을 골라 담는다.
// 고른 순서가 곧 순위다 — 1순위 3점, 2순위 2점, 3순위 1점.
// 대진표는 걷어냈다. 붙는 상대에 따라 결과가 흔들려 공정한 비교가 안 됐다.
(() => {
  const V = '14';          // 이미지를 교체하면 올린다 — 안 올리면 옛 그림이 남는다
  const $ = id => document.getElementById(id);
  const show = id => document.querySelectorAll('.screen')
    .forEach(s => s.classList.toggle('on', s.id === id));

  const C = window.BoardCore;
  const KN = window.KitNum;
  const EV = window.Schedule;
  const FR = window.Frames;
  const RV = window.Review;
  const POSBY = C.POS_BY;
  const codeOf = id => C.POS_CODE[id] || id;   // 화면에 쓰는 약자
  // 위(상대 골대)에서 아래(우리 골대)로. 좌우가 있는 자리는 한 줄에 둘을 나란히 놓는다.
  const PITCH_ROWS = [['ST'], ['LW', 'RW'], ['AM'], ['CM'], ['DM'], ['LB', 'RB'], ['CB'], ['GK']];

  let CFG = null, BY = {};
  let voter = '', picks = [], zi = 0;
  let me = { pos: [], foot: '' };         // 내 선수 정보
  let MYVOTE = null, BOARD = null;        // 대시보드가 보여줄 현재 상태
  let KIT = null, kitPoll = 0, kitSig = '';   // 등번호 현황 · 실시간 갱신 타이머 · 직전 상태
  let pick = { number: null, size: '', note: null };   // 지금 고르고 있는 등번호·사이즈
  let AKEY = '', ADMIN_EDIT = false;      // 관리자 키(이 탭에서만), 관리자가 남의 자리를 고치는 중인지
  let adTab = 'todo', adTeam = 0, adShow = 'all';
  let ADKIT = null;                       // 총무 화면이 받아 둔 등번호 신청 현황
  let VIEW_AS = false;                    // 총무가 회원 페이지를 대신 열어 보는 중인지
  let homeTab = 'me';                     // 회원 페이지의 탭: me | coach
  let voteClosed = false;                 // 유니폼 투표가 끝났는지 (끝나면 첫 화면의 시계를 치운다)
  let LOGIN = null;                       // 구글 로그인이 켜져 있을 때: { me: 계정 | null, member: 승인 회원 이름 | null }
  const esc = s => String(s).replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sget = k => { try { return sessionStorage.getItem(k) || ''; } catch (e) { return ''; } };
  const sset = (k, v) => { try { if (v) sessionStorage.setItem(k, v); else sessionStorage.removeItem(k); } catch (e) { /* 무시 */ } };

  const need = () => (CFG && CFG.picks) || 3;

  // 마감까지 남은 시간. 지나면 투표를 막는다.
  function tick() {
    if (!CFG || !CFG.deadline) return;
    const end = Date.parse(CFG.deadline);
    if (!Number.isFinite(end)) return;
    const el = $('timer'), v = $('tval');
    // 투표가 끝난 뒤에도 「마감되었습니다」를 첫 화면 맨 위에 띄우면, 지금 받고 있는
    // 등번호 신청까지 닫힌 줄 안다. 끝난 투표의 시계는 치운다 (총무 요청 2026-10-28).
    // 서버가 「열려 있다」고 답하기 전에도 내지 않는다. 안 그러면 첫 화면이 뜰 때 옛 마감 문구가 스친다.
    if (voteClosed || !voteOn) { el.hidden = true; return; }
    el.hidden = false;
    // 「오전 12:00」은 자정인지 정오인지 헷갈린다. 24시간제로 적는다.
    const t = new Date(end), p0 = n => String(n).padStart(2, '0');
    $('tdate').textContent =
      `${t.getMonth() + 1}월 ${t.getDate()}일 (${'일월화수목금토'[t.getDay()]}) ` +
      `${p0(t.getHours())}:${p0(t.getMinutes())} 마감`;

    let left = end - Date.now();
    if (left <= 0) {
      el.classList.add('over');
      v.textContent = '마감되었습니다';
      return;                       // 투표가 끝나도 들어오는 것은 막지 않는다
    }
    el.classList.remove('over');
    const d = Math.floor(left / 86400000);
    const h = Math.floor(left / 3600000) % 24;
    const m = Math.floor(left / 60000) % 60;
    const sec = Math.floor(left / 1000) % 60;
    const p2 = n => String(n).padStart(2, '0');
    v.textContent = d > 0
      ? `${d}일 ${p2(h)}:${p2(m)}:${p2(sec)}`
      : `${p2(h)}:${p2(m)}:${p2(sec)}`;
  }

  // 로그인 전에는 회원 이름이 비어 온다. 로그인한 뒤에 다시 읽는다.
  async function readConfig() { CFG = await (await fetch('/api/config', { cache: 'no-store' })).json(); }

  let voteOn = false;                      // 서버가 투표를 받고 있다고 답했는가
  async function boot() {
    await readConfig();
    BY = Object.fromEntries(CFG.kits.map(k => [k.id, k]));

    if (CFG.round) { $('roundTag').textContent = CFG.round; $('roundTag').hidden = false; }
    if (!CFG.login) {                      // 로그인이 꺼져 있을 때만 이름 고르기를 펼친다
      $('start').classList.add('named');
      $('nameField').hidden = false;
      $('intro').textContent = '본인 이름을 누르면 번호 입력으로 넘어갑니다.';
    }
    $('pickLabel').textContent = `${need()}개를 선택해 주세요`;
    tick();
    setInterval(tick, 1000);
    buildNames();
    buildGrid();
    if (CFG.login) await readLogin();

    try {
      const s = await (await fetch('/api/status')).json();
      if (s.voters > 0) {
        $('statusNote').textContent =
          `지금까지 ${s.voters}명이 투표했습니다.`;
      }
      voteOn = s.open === true;
      if (s.deadline) { CFG.deadline = s.deadline; tick(); }
      if (!s.open) {
        // 투표만 닫힌 것이다. 등번호 신청과 자리 입력은 그대로 되니 그쪽을 가리킨다.
        voteClosed = s.ready !== false;
        tick();
        $('statusNote').textContent = s.ready === false
          ? '아직 준비 중입니다. 잠시 후 다시 접속해 주세요.'
          : '유니폼 투표는 종료되었습니다. 이름을 누르시면 등번호와 사이즈를 선택하실 수 있습니다.';
      }
    } catch (e) { /* 상태 조회 실패가 투표를 막지는 않는다 */ }
    if (CFG.login) {
      $('statusNote').textContent = '';
      startByLogin();
      // 계정 화면에서 「입장하기」를 이미 누르고 온 참이면 또 묻지 않는다
      if (location.hash === '#enter') {
        history.replaceState(null, '', '/');
        if (LOGIN && LOGIN.member) await enterByLogin();
      } else if (location.hash === '#manage' || location.hash === '#admin') {     // 계정 화면에서 온다
        const k = location.hash;
        history.replaceState(null, '', '/');
        if (k === '#admin') adminOpen();
        else if (LOGIN && LOGIN.member && myCaps().includes('approve')) roleOpen('todo');
      }
      return;
    }
    await resume();
  }

  // ---------- 구글 로그인 (켜져 있으면 이름·번호 대신) ----------
  // 로그인해 승인된 회원이면 바로 들어가고,
  // 아니면 첫 화면에 로그인(또는 승인 대기) 안내만 보인다.
  async function readLogin() {
    try {
      const j = await (await fetch('/api/auth/me', { cache: 'no-store' })).json();
      const a = j && j.me;
      LOGIN = { me: a || null, member: a && a.status === 'approved' ? (a.member || a.name) : null };
    } catch (e) { LOGIN = { me: null, member: null }; }
  }
  // 이미 로그인한 회원도 첫 화면에서 「입장하기」를 눌러야 들어간다 (총무 요청 2026-12-24).
  function startByLogin(joined) {
    const m = LOGIN && LOGIN.member;
    const a = LOGIN && LOGIN.me;
    let box = $('loginBox');
    if (!box) {
      box = document.createElement('div');
      box.id = 'loginBox'; box.className = 'field';
      $('startErr').before(box);
    }
    const h1 = document.querySelector('#start h1');
    if (m) {
      const lab = (CFG.roster.find(x => x.v === m) || {}).label || m;
      // 방금 가입했거나 본인 확인이 남은 분에게는 승인 여부와 직책을 알려준다. 다른 분은 바로 「입장하기」만 본다.
      const tell = joined || !a.phoneOk;
      $('start').classList.toggle('told', !!tell);
      h1.innerHTML = joined ? '가입이 완료되었습니다' : '한울타리 FC';
      $('intro').textContent = `${lab} 님, ${joined ? '환영합니다' : '반갑습니다'}.`;
      box.innerHTML = `${tell ? `<div class="sgbox">${window.SignIn.result(a, joined)}</div>` : ''}
        <button type="button" class="primary" id="loginGo">입장하기</button>
        <p class="note"><a href="/account.html">계정 · 로그아웃</a></p>`;
      $('loginGo').onclick = enterByLogin;
      return;
    }
    $('start').classList.toggle('told', !!a);
    const [head, lead] = !a ? ['한울타리 FC', '일정, 우리 팀, 내 회비를 한곳에서 봅니다.']
      : a.status === 'pending' ? ['가입 승인<br>대기 중입니다', '승인되면 이용할 수 있습니다.']
        : ['이름과 전화번호를<br>입력해 주세요', '명부에 있는 이름이면 바로 가입됩니다.'];
    h1.innerHTML = head;
    $('intro').textContent = lead;
    window.SignIn.mount(box, { me: a, onMe: async x => {
      LOGIN = { me: x || null, member: x && x.status === 'approved' ? (x.member || x.name) : null };
      if (LOGIN.member) await Promise.all([readConfig(), readLogin()]).catch(() => {});
      startByLogin(x && x.joined);
      window.scrollTo(0, 0);
    } });
  }
  async function enterByLogin() {
    const go = $('loginGo');
    if (go) { go.disabled = true; go.textContent = '들어가는 중…'; }   // 응답이 늦을 때 두 번 누르지 않게
    voter = LOGIN.member;
    $('code').value = '';
    try {
      const [v, b, k] = await Promise.all([fetchMine(), fetchBoard(), fetchKit()]);
      BOARD = b; MYVOTE = v === 'badcode' ? null : v; readMe(); readKit(k);
    } catch (e) { MYVOTE = null; BOARD = null; me = { pos: [], foot: '' }; }
    afterLogin();
  }

  // ---------- 이름 고르기 ----------
  // 쳐서 넣게 하면 동명이인(홍길동A/홍길동B)이 자기 이름을 그대로 쳤다가 거부당한다.
  function buildNames() {
    const box = $('names');
    if (!CFG.roster || !CFG.roster.length) { box.innerHTML = ''; return; }
    const q = $('q').value.trim();
    const list = q ? CFG.roster.filter(m => m.label.includes(q) || m.v.includes(q)) : CFG.roster;
    if (!list.length) {
      box.innerHTML = '<p class="none">일치하는 이름이 없습니다. 총무에게 문의해 주세요.</p>';
      return;
    }
    let html = '', head = '';
    for (const m of list) {
      if (m.label[0] !== head) { head = m.label[0]; html += `<i class="grp">${head}</i>`; }
      html += `<button type="button" class="nm${voter === m.v ? ' on' : ''}"` +
              ` role="option" aria-selected="${voter === m.v}" data-v="${m.v}">${m.label}</button>`;
    }
    box.innerHTML = html;
  }

  function pickName(v) {
    voter = v;
    buildNames();
    showPin();
  }

  // ---------- 로그인 ----------
  // 이름을 고르면 번호 화면으로 넘어간다. 폰에서 한 손으로 누르도록 키패드를 쓴다.
  // 번호는 숨은 input(#code)에 담는다 — 다른 화면들이 그 값을 그대로 쓴다.
  function showPin() {
    const m = CFG.roster.find(x => x.v === voter);
    $('pinWho').textContent = `${m ? m.label : voter} 님`;
    $('code').value = '';
    $('pinErr').hidden = true;
    $('pinSkip').hidden = true;
    paintDots();
    show('pin');
    window.scrollTo(0, 0);
    if (!CFG.needCode) login();          // 본인 확인을 안 쓰는 설정이면 바로 통과
  }

  function paintDots() {
    const len = $('code').value.length;
    [...$('dots').children].forEach((d, i) => d.classList.toggle('on', i < len));
  }

  function tapKey(k) {
    const cur = $('code').value;
    if (k === 'del') $('code').value = cur.slice(0, -1);
    else if (cur.length < 4) $('code').value = cur + k;
    $('pinErr').hidden = true;
    $('pinSkip').hidden = true;
    paintDots();
    if ($('code').value.length === 4) login();     // 네 자리가 차면 바로 확인한다
  }

  async function login() {
    if (CFG.needCode && !/^\d{4}$/.test($('code').value)) return;
    const pad = $('keypad');
    pad.classList.add('busy');
    try {
      const [v, b, k] = await Promise.all([fetchMine(), fetchBoard(), fetchKit()]);
      BOARD = b;
      readMe();
      readKit(k);
      if (v === 'badcode') {
        $('pinErr').textContent = '번호가 맞지 않습니다. 다시 입력해 주세요.';
        $('pinErr').hidden = false;
        $('pinSkip').hidden = false;       // 틀려도 막지는 않는다 (기존 방침)
        $('code').value = '';
        paintDots();
        return;
      }
      MYVOTE = v;
      afterLogin();
    } catch (e) {
      MYVOTE = null; BOARD = null; me = { pos: [], foot: '' };
      afterLogin();                        // 조회가 안 되는 것이 입력을 막지는 않는다
    } finally {
      pad.classList.remove('busy');
    }
  }

  // 들어오면 **등번호·사이즈부터** 받고, 그다음 자리를 받는다 (총무 요청 2026-10-28).
  // 유니폼 투표는 끝났으니 더 묻지 않는다 — 1위 시안은 등번호 화면 위에 보여준다.
  // 둘 다 끝낸 사람은 대시보드로 바로 간다.
  function afterLogin() {
    sset('kitKey', ''); AKEY = '';          // 일반 로그인에서는 총무 열쇠를 남기지 않는다
    // 이 탭에서는 로그인을 기억한다 — 보드에 갔다가 「마이페이지」로 돌아오거나 새로고침해도 다시 묻지 않는다.
    // 탭을 닫으면 사라진다. 번호가 틀려 들어온 경우(그냥 들어가기)는 기억하지 않는다.
    const savedCode = $('code').value.trim();
    if (!CFG.login && (!CFG.needCode || /^\d{4}$/.test(savedCode))) sset('hanMe', JSON.stringify({ v: voter, c: savedCode }));
    // 두 감독이 번갈아 뽑는 중이면 감독은 팀 구성부터 본다. 그 밖에는 누구나 메인으로 들어온다.
    homeTab = coachTeamOf(voter) >= 0 && BOARD && BOARD.phase === 'draft' ? 'coach' : 'me';
    // 등번호·포지션처럼 해야 할 것은 메인의 「할 일」에 모아 보여준다 (총무 요청 2026-12-20).
    hubSec = homeTab === 'coach' ? 'team' : '';
    showHome();
  }

  // 이 탭에 기억해 둔 로그인으로 다시 들어간다. 번호가 이제 안 맞으면 지우고 이름 화면에 머문다.
  async function resume() {
    let s = null;
    try { s = JSON.parse(sget('hanMe') || 'null'); } catch (e) { s = null; }
    if (!s || !s.v || !CFG.roster.some(m => m.v === s.v)) return;
    voter = s.v; $('code').value = s.c || '';
    try {
      const [v, b, k] = await Promise.all([fetchMine(), fetchBoard(), fetchKit()]);
      if (v === 'badcode') { sset('hanMe', ''); voter = ''; $('code').value = ''; return; }
      BOARD = b; MYVOTE = v; readMe(); readKit(k); afterLogin();
    } catch (e) { /* 불러오지 못하면 이름 화면에 머문다 */ }
  }

  // ---------- 등번호·사이즈 신청 ----------
  // 투표가 끝나 이 화면이 **로그인 직후 첫 화면**이다 (총무 요청 2026-10-28).
  //
  // 번호 상태는 서버가 매번 다시 계산해 내려준다. 여기서는 그대로 그릴 뿐이다 —
  // 두 곳에서 따로 판단하면 화면에서 눌리는 번호가 저장할 때 거부되는 일이 생긴다.
  //   taken   다른 활동 회원이 쓰는 번호 (내 번호는 들어 있지 않다) — 누를 수 없다
  //   dormant 휴면 회원이 쓰던 번호 — 색만 다르고 고를 수 있다
  //   그 밖    비어 있다
  // 다른 분이 번호를 바꾸면 몇 초 안에 반영되어야 하니, 이 화면에 있는 동안만 받아 온다.
  function showNumbers() {
    const m = CFG.roster.find(x => x.v === voter);
    $('nbWho').textContent = `${m ? m.label : voter} 님`;
    $('nbErr').hidden = true;
    renderKit();
    startKitPoll();
    show('numbers');
    window.scrollTo(0, 0);
  }

  const fetchKit = () => fetch('/api/kit?member=' + encodeURIComponent(voter) + (VIEW_AS || ADMIN_EDIT ? '&key=' + encodeURIComponent(AKEY) : ''))
    .then(r => (r.ok ? r.json() : null)).catch(() => null);

  const sizeName = id => (KN.SIZES.find(s => s.id === id) || { name: id || '—' }).name;

  // 아직 아무것도 안 고른 분에게는 **기존 번호·사이즈를 그대로** 채워 둔다.
  // 활동 회원은 번호를 유지하는 것이 기본이고, 그러면 누를 것이 하나도 없는 분이 생기지 않는다.
  function readKit(k) {
    KIT = k;
    if (!k) return;
    if (pick.number == null)
      pick.number = k.mine ? k.mine.number : (k.base ? k.base.number : null);
    if (!pick.size)
      pick.size = (k.mine && k.mine.size) || (k.base && k.base.size) || '';
    if (pick.note == null) {
      pick.note = (k.mine && k.mine.note) || '';
      $('nbNote').value = pick.note;
    }
  }

  function renderKit() {
    const k = KIT;
    if (!k) {
      $('nbGrid').innerHTML = '<p class="note">번호 현황을 불러오지 못했습니다. 잠시 후 다시 열어 주세요.</p>';
      $('nbSave').disabled = true;
      return;
    }
    const rd = k.round || {}, w = !rd.id || rd.id === 'first' ? k.winner : null;      // 투표 1위는 그 투표로 맞춘 유니폼에만
    $('nbWinner').hidden = !w;
    if (w) {
      // 카드 전체가 버튼이다 — 작은 돋보기 아이콘보다 누르기 쉽다 (총무 요청 2026-10-31).
      $('nbWinner').innerHTML =
        `<img src="/kits/${w.id}.jpg?v=${V}" alt="">
         <div><span class="wtag">회원 투표 ${w.tie ? '공동 1위' : '1위'}</span>
         <strong>${esc(w.name)}</strong>
         <p class="note">${w.voters}명이 투표했습니다</p>
         <span class="wmore">크게 보기</span></div>`;
      $('nbWinner').setAttribute('aria-label', `${w.name} — 크게 보기`);
    }
    $('nbTitle').textContent = rd.asked ? '신청하신 등번호입니다' : '등번호와 사이즈를 선택해 주세요';
    $('nbLead').textContent = w
      ? '투표로 정해진 위 유니폼으로 맞춥니다. 등번호와 사이즈만 선택해 주세요.'
      : `${rd.name || '새 유니폼'}을 맞춥니다. 등번호와 사이즈만 선택해 주세요.`;
    buildSizes();
    buildNumGrid();

    const picked = pick.number != null;
    $('nbPicked').hidden = !picked;
    $('nbPicked').textContent = picked ? ` · ${pick.number}번` : '';
    const closed = k.open === false && !ADMIN_EDIT;
    $('nbCount').textContent = closed
      ? '현재 신청 기간이 아닙니다. 등번호는 유니폼을 새로 맞출 때 변경할 수 있습니다.'
      : `${k.count.total}명 중 ${k.count.done}명이 신청하셨습니다.`;
    $('nbSave').disabled = closed || !picked || !pick.size;
    $('nbSave').textContent = rd.asked ? '이 번호로 변경' : '이 번호로 신청하기';
  }

  function buildSizes() {
    const k = KIT;
    $('nbSizes').innerHTML = (k.sizes || KN.SIZES).map(s =>
      `<button type="button" data-s="${s.id}" class="${pick.size === s.id ? 'on' : ''}"
        aria-pressed="${pick.size === s.id}"><b>${esc(s.name)}</b><small>${esc(s.hint)}</small></button>`).join('');
    const base = k.base && k.base.size;
    $('nbSizeHint').textContent = k.mine && k.mine.size
      ? `신청하신 사이즈는 ${sizeName(k.mine.size)} 입니다.`
      : base ? `명부에는 ${sizeName(base)} 로 등록되어 있습니다. 바뀌었으면 수정해 주세요.`
        : '상의 기준입니다. 하의가 다르면 아래에 입력해 주세요.';
  }

  function buildNumGrid() {
    const k = KIT;
    const { grid, over } = KN.numbersToShow(
      [...Object.keys(k.taken), ...Object.keys(k.dormant), k.mineHolds], pick.number);
    const cell = n => {
      const t = k.taken[n], d = k.dormant[n];
      let cls = 'num', who = '';
      if (n === pick.number) { cls += ' on'; who = '내 번호'; }
      else if (t) { cls += ' taken'; who = t.join(' '); }
      else if (d) { cls += ' dormant'; who = d.join(' '); }
      if (n === k.mineHolds && n !== pick.number) cls += ' was';
      const lock = !!t && n !== pick.number;
      return `<button type="button" class="${cls}" data-n="${n}" data-lock="${lock ? 1 : 0}"
        aria-pressed="${n === pick.number}"
        aria-label="${n}번 ${lock ? who + ' 님이 사용하는 번호' : d ? '휴면 회원 번호 · 선택할 수 있습니다' : '선택할 수 있습니다'}"
        ><b>${n}</b><i>${esc(who)}</i></button>`;
    };
    $('nbGrid').innerHTML = grid.concat(over).map(cell).join('');
    $('nbTap').textContent = k.mineHolds != null && k.mineHolds !== pick.number
      ? `원래 사용하시던 ${k.mineHolds}번에는 초록 점으로 표시했습니다. 그대로 사용하시려면 다시 눌러 주세요.`
      : '회색 칸은 다른 회원이 사용하는 번호라 누를 수 없습니다.';
  }

  function tapNumber(n, locked, who) {
    if (locked) {
      $('nbErr').textContent = `${n}번은 ${who} 님이 사용하고 있어 선택할 수 없습니다.`;
      $('nbErr').hidden = false;
      return;
    }
    $('nbErr').hidden = true;
    pick.number = pick.number === n ? null : n;
    renderKit();
  }

  async function saveKit() {
    if (pick.number == null || !pick.size) return;
    const btn = $('nbSave'), was = btn.textContent;
    btn.disabled = true;
    btn.textContent = '저장 중…';
    $('nbErr').hidden = true;
    try {
      // 번호는 들어올 때 이미 확인했다. 여기서 또 되묻지 않는다 (포지션 저장과 같다).
      const r = await fetch('/api/kit/save' + (ADMIN_EDIT ? '?key=' + encodeURIComponent(AKEY) : ''), {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          member: voter, number: pick.number, size: pick.size, note: $('nbNote').value,
          code: $('code').value.trim(), confirm: true,
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || '저장하지 못했습니다.');
      pick.note = $('nbNote').value;
      readKit(await fetchKit());
      if (ADMIN_EDIT) { backToAdmin(); return; }
      stopKitPoll();
      // 자리를 아직 안 적은 분은 그리로, 다 하신 분은 대시보드로
      if (!me.pos.length && BOARD && BOARD.positionsOpen) showPlayer(); else showHome();
    } catch (e) {
      $('nbErr').textContent = e.message;
      $('nbErr').hidden = false;
      // 다른 분이 방금 가져간 번호일 수 있다. 새 상태로 다시 그린다.
      const k = await fetchKit();
      if (k) { KIT = k; if (k.taken[pick.number]) pick.number = null; renderKit(); }
    } finally {
      btn.disabled = false;
      btn.textContent = was;
    }
  }

  // 확정 유니폼 크게 보기. 큰 그림(/kits/lg)을 쓴다 — 목록용 그림은 확대하면 뭉갠다.
  function openKitZoom() {
    const w = KIT && KIT.winner;
    if (!w) return;
    $('kzImg').src = `/kits/lg/${w.id}.jpg?v=${V}`;
    $('kzImg').alt = w.name;
    $('kzName').textContent = w.name;
    $('kzoom').hidden = false;
    document.body.style.overflow = 'hidden';
    $('kzClose').focus();
  }
  const closeKitZoom = () => { $('kzoom').hidden = true; document.body.style.overflow = ''; };

  // 이 화면에 있는 동안만 돈다. 다른 분이 번호를 놓거나 가져가면 몇 초 안에 색이 바뀐다.
  function startKitPoll() {
    stopKitPoll();
    kitSig = KIT
      ? JSON.stringify([KIT.taken, KIT.dormant, KIT.mineHolds, KIT.count.done, KIT.open]) : '';
    kitPoll = setInterval(async () => {
      if (!$('numbers').classList.contains('on')) return stopKitPoll();
      const k = await fetchKit();
      if (!k) return;
      // 바뀐 게 없으면 다시 그리지 않는다. 5초마다 격자를 새로 그리면
      // 누르려던 칸이 손가락 밑에서 바뀌고, 화면도 깜박인다.
      const sig = JSON.stringify([k.taken, k.dormant, k.mineHolds, k.count.done, k.open]);
      if (sig === kitSig) return;
      kitSig = sig;
      KIT = k;
      // 고르던 번호를 그사이 다른 분이 가져갔으면 바로 알린다
      if (pick.number != null && k.taken[pick.number]) {
        $('nbErr').textContent =
          `방금 ${pick.number}번을 ${k.taken[pick.number].join(' ')} 님이 먼저 신청했습니다. 다른 번호를 선택해 주세요.`;
        $('nbErr').hidden = false;
        pick.number = null;
      }
      renderKit();
    }, 5000);
  }
  const stopKitPoll = () => { if (kitPoll) { clearInterval(kitPoll); kitPoll = 0; } };

  async function fetchMine() {
    const r = await fetch('/api/mine' + (VIEW_AS ? '?key=' + encodeURIComponent(AKEY) : ''), {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ voter, code: $('code').value.trim() }),
    });
    if (r.status === 403) return 'badcode';
    if (!r.ok) return null;
    return r.json();
  }
  const fetchBoard = () => fetch('/api/board').then(r => (r.ok ? r.json() : null)).then(FR.withFixed).catch(() => null);

  function readMe() {
    const mine = BOARD && (BOARD.members || []).find(m => m.v === voter);
    me = { pos: (mine && mine.pos) || [], foot: (mine && mine.foot) || '' };
  }

  // ---------- 선수 정보 ----------
  function showPlayer() {
    const m = CFG.roster.find(x => x.v === voter);
    $('plEyebrow').textContent = `${m ? m.label : voter} 님`;
    $('plWho').textContent = ADMIN_EDIT ? '포지션을 수정해 주세요'
      : (me.pos.length ? '포지션 수정' : '포지션 선택');
    $('plSkip').textContent = ADMIN_EDIT ? '취소' : '나중에';
    $('plErr').hidden = true;
    // 좌우를 안 나누던 때의 값은 여기서 새로 고르게 한다. 왼쪽인지 오른쪽인지 대신 정하지 않는다.
    const either = me.pos.filter(C.isEither);
    me.pos = me.pos.filter(p => !C.isEither(p));
    $('plSplit').hidden = !either.length;
    $('plSplit').textContent = either.length ? `전에 선택한 ${either.map(p => POSBY[p].name).join('·')} 자리가 좌우로 나뉘었습니다. 다시 선택해 주세요.` : '';
    buildPitch();
    buildFeet();
    show('player');
    window.scrollTo(0, 0);
  }

  function buildPitch() {
    const zone = id => {
      const p = POSBY[id];
      const at = me.pos.indexOf(id);
      return `<button type="button" class="zone${at >= 0 ? ' on' : ''}"
        data-p="${id}" aria-pressed="${at >= 0}">
        <span class="rk">${at + 1}</span><b>${C.POS_CODE[id]}</b><small>${p.name}</small></button>`;
    };
    $('pitch').innerHTML = PITCH_ROWS.map(r => (r.length > 1 ? `<div class="zrow">${r.map(zone).join('')}</div>` : zone(r[0]))).join('');
    $('plSave').disabled = !me.pos.length;
  }

  function buildFeet() {
    $('feet').innerHTML = C.FEET.map(f =>
      `<button type="button" class="foot${me.foot === f.id ? ' on' : ''}" data-f="${f.id}"
        aria-pressed="${me.foot === f.id}">${f.name}</button>`).join('');
  }

  async function savePlayer() {
    if (!me.pos.length) return;
    const btn = $('plSave'), was = btn.textContent;
    btn.disabled = true;
    btn.textContent = '저장 중…';
    try {
      // 번호는 들어올 때 이미 확인했다. 여기서 또 되묻지 않는다.
      const r = await fetch('/api/board/positions' + (ADMIN_EDIT ? '?key=' + encodeURIComponent(AKEY) : ''), {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          member: voter, positions: me.pos, foot: me.foot || null,
          code: $('code').value.trim(), confirm: true,
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || '저장하지 못했습니다.');
      BOARD = await fetchBoard();
      if (ADMIN_EDIT) { backToAdmin(); return; }
      readMe();
      showHome();
    } catch (e) {
      $('plErr').textContent = e.message;
      $('plErr').hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = was;
    }
  }

  // ---------- 대시보드 ----------
  // 총무가 따로 올리는 글은 없다. **지금 열려 있는 일**만 서버 상태를 보고 카드로 세운다.
  function card(kind, title, state, body, action, isNew) {
    return `<section class="hcard ${kind}">
      <header><div><h3>${title}</h3><p class="state">${state}</p></div>
      ${isNew ? '<span class="new">NEW</span>' : ''}</header>
      ${body || ''}${action ? `<div class="act">${action}</div>` : ''}</section>`;
  }

  // ---------- 여섯 화면 (총무 요청 2026-12-24) ----------
  // 들어오면 메인. 아래 탭으로 내정보 · 팀정보 · 경기기록 · 하이라이트 · 이벤트를 오간다.
  let hubSec = '';                        // '' = 메인 | me | team | video | event
  let CLIPS = [], vidYear = '', vidWeeks = 6;            // 경기 기록에 붙기 전의 영상 · 하이라이트에 보이는 주 수
  let MATCHES = null, MYSTATS = null;     // 하이라이트·내 기록 (한 번 받아 둔다)
  let EVENTS;                             // 일정·참석. undefined = 받는 중, null = 못 받음
  let FLOW;                               // 하이라이트 처리 상태(단장 본인만). undefined = 볼 수 없거나 받는 중, null = 못 받음
  let REVIEW;                             // 영상 검토(단장 본인만). 뜻은 위와 같다
  const RVUI = { open: '', ask: '', busy: '', err: '', months: false, draft: {} };   // 보내기 전의 표시는 여기에만 있다
  let POSTS;                              // 게시판과 회비 안내. 뜻은 위와 같다
  let statYear = 'latest', payOf = null;  // 내 기록에서 고른 연도 · 이체 창을 연 연도의 회비
  let IDEAS, ideaUrl = '';                 // 내 건의 · 방금 만든 AI 비서용 주소
  let DUES;                               // 내 회비. 뜻은 위와 같다
  let CANREC = false;                     // 하이라이트를 올릴 수 있는 사람인지 (기록원·감독)
  let cal = { ym: '', sel: '' };          // 달력에 펼친 달 · 누른 날
  let teamSeg = -1;                       // 팀정보에서 보고 있는 팀. -1 = 아직 안 골랐다(내 팀부터)
  let openPost = 0, postEdit = 0;         // 펼친 글 · 쓰는 중인 글(-1 = 새 글)
  let ADEV = null, evEdit = 0;            // 총무 화면의 일정 목록 · 고치는 중인 일정(-1 = 새 일정)
  let PENDING = 0;                        // 가입 관리자에게: 승인을 기다리는 가입 신청 수
  const SECS = {
    me: { title: '내정보', tag: '유니폼 · 포지션 · 출석 · 회비' },
    team: { title: '팀정보', tag: '이번주 경기와 자체전 명단' },
    video: { title: '하이라이트', tag: '경기 영상' },
    event: { title: '이벤트', tag: '공지와 행사' },
    room: { title: '라커룸', tag: '' },
  };
  const dday = iso => {
    const t = Date.parse(iso); if (!Number.isFinite(t)) return '';
    const left = Math.ceil((t - Date.now()) / 86400000);
    return left > 0 ? `마감 D-${left}` : left === 0 ? '오늘 마감' : '';
  };

  // 필드에 선 자리의 이름. 말이 자리에서 조금 벗어나도 가장 가까운 자리로 부른다.
  function spotOf(t, v) {
    const f = (BOARD.formation || [])[t] || {}, p = (f.pieces || {})[v];
    const form = C.FORMATION_BY_ID[f.id];
    if (!p || !form) return '';
    const s = form.slots.slice().sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0];
    return codeOf(s.role);
  }
  const teamName = t => (BOARD.names || [])[t] || `${t ? 'B' : 'A'}팀`;
  const hasForm = t => Object.keys(((BOARD.formation || [])[t] || {}).pieces || {}).length > 0;
  // 회원이 어느 팀 어느 자리인지 한 문장
  function mySpot(t) {
    if (!hasForm(t)) return '감독이 포메이션을 게시하면 자리가 보입니다';
    return spotOf(t, voter) || '후보';
  }

  // 회장은 어디서나 모든 것을 고칠 수 있다. 남의 화면을 보는 중에는 그 회원의 화면 그대로 둔다.
  const myCaps = () => (LOGIN && LOGIN.me && LOGIN.me.caps) || [];

  // 화면마다 카드를 만든다. 그리기는 renderHome.
  function homeModel() {
    const G = { me: [], team: [], video: [], event: [], room: [] };
    const me0 = (CFG.roster.find(x => x.v === voter) || { label: voter }).label;
    let teamHead = null;                   // 팀정보 머리글: 내 자리 한 문장
    const next = EVENTS && EVENTS.upcoming[0], my = CFG.roster.find(x => x.v === voter);
    G.room.push(next ? LK.room(next, my ? my.label : voter) + (next.going.length ? '<button type="button" class="ghost" data-pic="room">사진 복사</button>' : '') : '<p class="frhelp frempty">등록된 일정이 없습니다.</p>');
    const todo = [];                       // { sec, text, go } — sec 은 아래 탭 중 실제로 그 일이 있는 곳(빨간 점을 찍는다)
    // 승인 대기는 관리 화면에서 하는 일이다. 메인의 「할 일」에만 뜨고 내정보 안에는 없다 — 메인( '') 탭에 점을 찍는다.
    if (PENDING && !VIEW_AS) todo.push({ sec: '', text: `가입 신청 ${PENDING}명 승인 대기`, go: 'approve' });
    const ask = FR.sceneAsk(MATCHES, new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10), Judge.isSkipped());
    if (ask) todo.push({ sec: 'video', text: ask.until ? `골 장면 ${ask.n}개를 판독해 주세요 (${FR.md(new Date(ask.until + 9 * 3600000).toISOString().slice(0, 10))}까지)` : `골 장면 ${ask.n}개의 득점자와 도움을 확인해 주세요`, go: 'scenes', id: ask.id });
    const kclosed = !KIT || KIT.open === false;
    const pclosed = BOARD && BOARD.positionsState === 'after';

    // --- 내정보: 유니폼 ---
    if (KIT) {
      const mine = KIT.mine, base = KIT.base || {}, asked = !!(KIT.round && KIT.round.asked);
      const num = mine && mine.number != null ? mine.number : base.number, size = (mine && mine.size) || base.size;
      if (!asked && !kclosed) todo.push({ sec: 'me', text: '등번호와 사이즈를 선택해 주세요', go: 'kit' });
      const kb = kclosed && !VIEW_AS ? '' : asked ? '<button type="button" class="frmore" data-go="kit">수정</button>' : '';
      G.me.push(`<section class="frcard"><header><h3>유니폼</h3>${kb}</header>
        <p class="frhelp">${kclosed && !VIEW_AS ? '관리자가 신청을 열면 수정할 수 있습니다.' : asked ? `등번호 ${num == null ? '없음' : num + '번'}, 사이즈 ${size ? esc(sizeName(size)) : '없음'}로 신청하셨습니다.` : `${esc((KIT.round || {}).name || '새 유니폼')}은 아직 신청 전입니다.`}</p>
        ${kb || (kclosed && !VIEW_AS) ? '' : '<button type="button" class="primary" data-go="kit">신청하기</button>'}</section>`);
    }
    // --- 내정보: 포지션 ---
    if (!me.pos.length && BOARD && BOARD.positionsOpen) todo.push({ sec: 'me', text: '포지션을 입력해 주세요', go: 'player' });
    const foot = (C.FEET.find(f => f.id === me.foot) || {}).name;
    const pedit = !pclosed || VIEW_AS;
    G.me.push(`<section class="frcard"><header><h3>포지션</h3>${pedit && me.pos.length ? '<button type="button" class="frmore" data-go="player">수정</button>' : ''}</header>
      ${me.pos.length ? `<ol class="lkpos">${me.pos.map(id => `<li>${codeOf(id)}</li>`).join('')}</ol>
        <p class="frhelp">${me.pos.length > 1 ? '먼저 표시된 포지션이 우선입니다.' : '선택한 포지션입니다.'}</p>${pedit && me.pos.some(C.isEither) ? '<p class="frhelp">「수정」에서 왼쪽·오른쪽을 선택해 주세요.</p>' : ''}` : '<p class="frhelp">가능한 포지션을 선택하면 감독이 팀 구성에 참고합니다.</p>'}
      ${!pedit ? '<p class="frhelp">입력 기간이 종료되었습니다.</p>' : me.pos.length ? '' : '<button type="button" class="primary" data-go="player">포지션 선택</button>'}</section>`);
    // --- 내정보: 주발. 누르면 바로 저장된다 ---
    G.me.push(`<section class="frcard"><header><h3>주발</h3>${pedit ? '' : `<b class="frside">${foot || '미선택'}</b>`}</header>
      ${pedit ? `<div class="feet" role="group" aria-label="주발 선택">${C.FEET.map(f => `<button type="button" class="foot${me.foot === f.id ? ' on' : ''}" data-foot="${f.id}" aria-pressed="${me.foot === f.id}">${f.name}</button>`).join('')}</div><p class="err" id="footErr" role="alert" hidden></p>` : ''}</section>`);
    // --- 내정보: 자체전 팀 ---
    const mt = myTeam();
    if (mt >= 0) {
      G.me.push(`<section class="frcard frteam" style="--tc:${esc((BOARD.colors || [])[mt] || '#1f4fd8')}"><header><h3>자체전 팀</h3><button type="button" class="frmore" data-tab="team">팀 보기</button></header>
        <p class="lkteam"><i></i><b>${esc(teamName(mt))}</b> ${esc(mySpot(mt))}</p></section>`);
    } else if (BOARD) {
      G.me.push(`<section class="frcard"><header><h3>자체전 팀</h3></header><p class="frhelp">${
        BOARD.phase === 'setup' ? '아직 팀을 나누기 전입니다.' : BOARD.phase === 'draft' ? '감독이 팀을 구성하고 있습니다.' : '이번 자체전 명단에 없습니다.'}</p></section>`);
    }
    G.me.push(FR.attendance(EVENTS), FR.dues(DUES));
    // --- 내정보: 경기 기록 · 계정 ---
    const st = MYSTATS;
    if (st && (st.apps || (st.plays || []).length || (st.years || []).length > 1)) {
      G.me.push(`<section class="frcard"><header><h3>${st.year ? st.year + '년 ' : ''}내 경기 기록</h3><a class="frmore" href="/matches.html${st.year ? `?year=${st.year}` : ''}#p/${encodeURIComponent(voter)}">경기별로 보기</a></header>${FR.seasonTabs('stat', st.years || [], st.year)}<div class="statrow">
          <div><b>${st.apps}</b><span>경기</span></div><div><b>${st.minutes}</b><span>분</span></div>
          <div><b>${st.goals}</b><span>골</span></div><div><b>${st.assists}</b><span>도움</span></div></div>${FR.plays(st.plays, st.year)}</section>`);
    }
    if (CFG.login && !VIEW_AS) {
      G.me.push(`<section class="frcard"><header><h3>계정</h3><a class="frmore" href="/account.html">계정 보기</a></header><p class="frhelp">구글로 로그인했습니다.</p></section>`);
    }

    // --- 팀정보 ---
    // 이번주(상대팀) 경기와 자체전은 갈래를 나눈다 (단장 요청 2027-01-02)
    const ct = coachTeamOf(voter), match = ST.ready() && ST.now() === 'match';
    G.team.push(ST.tabs());
    if (match) { const s = ST.section(); G.team.push(s.html); teamHead = { title: s.title, tag: s.tag }; }
    if (!match && ct < 0 && !VIEW_AS && myCaps().includes('teams'))
      G.team.push(`<section class="frcard frcoach"><header><h3>팀 구성</h3><span>두 팀 모두</span></header>
        <p class="frhelp">선수 명단과 포메이션을 수정합니다. 수정한 뒤 「게시하기」를 누르면 회원에게 보입니다.</p>
        <button type="button" class="primary" data-go="board">팀 구성 열기</button></section>`);
    if (ct >= 0) {
      const myturn = BOARD.phase === 'draft' && BOARD.turn === ct;
      if (myturn) todo.push({ sec: 'team', text: '현재 선수를 선택하실 차례입니다', go: 'coach' });
      if (!match) G.team.push(`<section class="frcard frcoach"><header><h3>팀 구성</h3><span>${esc(teamName(ct))} ${isDelegateV(voter) ? '보조 감독' : '감독'}</span></header>
        <p class="frhelp">${BOARD.phase === 'setup' ? '총무가 팀 나누기를 시작하면 선수를 선택할 수 있습니다.'
          : hasForm(ct) ? '게시한 포메이션이 회원에게 보입니다. 수정한 뒤에는 다시 게시해 주세요.' : '선수와 자리를 정한 뒤 「게시하기」를 누르면 회원에게 보입니다.'}</p>
        <button type="button" class="primary" data-go="coach">팀 구성 열기</button></section>`);
    }
    if (match) { /* 자체전 명단은 「자체전」에서 보여준다 */ }
    else if (!BOARD) G.team.push('<p class="frhelp">팀 정보를 불러오지 못했습니다. 잠시 후 다시 열어 주세요.</p>');
    else if (!BOARD.teams.some(l => l.length)) G.team.push('<p class="frhelp frempty">아직 팀을 나누기 전입니다. 팀이 정해지면 명단과 자리가 여기에 표시됩니다.</p>');
    else {
      const t = teamSeg >= 0 ? teamSeg : Math.max(mt, 0), tp = teamParts(t, voter, true), co = coachName(t), now = FR.teamStatus(BOARD);
      if (now) G.team.push(`<p class="frhelp" role="status">${now}</p>`);
      G.team.push(`<div class="frseg" role="group" aria-label="팀 선택">${[0, 1].map(i =>
        `<button type="button" data-team="${i}" class="${i === t ? 'on' : ''}" aria-pressed="${i === t}" style="--tc:${esc((BOARD.colors || [])[i] || '#1f4fd8')}">
          <i></i>${esc(teamName(i))}${i === mt ? '<small>내 팀</small>' : ''}</button>`).join('')}</div>`);
      teamHead = { title: t === mt && hasForm(t) ? `${me0} 님은 ${mySpot(t)}입니다` : teamName(t), tag: [t === mt && hasForm(t) ? teamName(t) : '', co ? `감독 ${co}` : '감독 미정', tp.hasField ? tp.f.id : ''].filter(Boolean).join(' · ') };
      G.team.push(`<section class="frcard lkplan">${tp.hasField ? '' : '<header><h3>포메이션</h3></header>'}
        ${tp.hasField ? `<div class="lkframe"><div id="tmField" class="fpitch lkboard">${tp.field}</div></div>${tp.f.note ? `<h3>감독 메모</h3><p class="frnote">${esc(tp.f.note)}</p>` : ''}
          <button type="button" class="ghost" data-share="${t}">사진 복사</button>`
          : '<p class="frhelp">감독이 아직 포메이션을 게시하지 않았습니다.</p>'}</section>`);
      G.team.push(`<section class="frcard"><header><h3>선수 명단</h3><span>${tp.list.length}명</span></header>
        ${tp.hasField ? '<p class="frhelp"><i class="sdot on"></i>선발</p>' : ''}<ul class="tmlist lklist">${tp.listHtml}</ul></section>`);
    }

    // --- 하이라이트 ---
    // 관리하는 분에게만 보이는 것은 맨 위 한 상자에 한 줄씩 접어 둔다
    const tools = [];
    if (CANREC && !VIEW_AS) tools.push('<a class="frline" href="/matches.html#quick"><span>골·도움 기록</span><i>›</i></a>');
    if (!VIEW_AS) tools.unshift(FR.flow(FLOW), REVIEW === undefined ? '' : `<details class="frcard frflow frfold" id="rvBox" data-fold="review">${RV.html(REVIEW, RVUI)}</details>`);
    if (CANREC || VIEW_AS || ct >= 0 || myCaps().includes('all')) tools.push(FR.videoForm((EVENTS || {}).today));
    if (tools.some(Boolean)) G.video.push(`<div class="lkquick frtools">${tools.join('')}</div>`);
    G.video.push(FR.videos(MATCHES, CLIPS, vidWeeks, vidYear));

    // --- 이벤트: 게시판, 그 아래 열려 있는 투표·신청 ---
    const win = KIT && KIT.winner;
    G.event.push(postEdit && POSTS ? FR.postForm(POSTS, POSTS.posts.find(p => p.id === postEdit)) : FR.posts(POSTS, openPost, VIEW_AS));
    if (CFG.open !== false && !win) {
      const voted = MYVOTE && MYVOTE.voted;
      if (!voted && !VIEW_AS) todo.push({ sec: 'event', text: '유니폼 투표가 진행 중입니다', go: 'vote' });
      G.event.push(card('kit', '유니폼 투표', voted ? '하셨습니다' : `진행 중${CFG.deadline ? ' · ' + dday(CFG.deadline) : ''}`,
        voted ? `<div class="mylist">${MYVOTE.picks.map((id, i) => `
          <div class="mine"><b>${i + 1}순위</b><img src="/kits/${id}.jpg?v=${V}" alt="">
          <span>${BY[id] ? BY[id].name : id}</span></div>`).join('')}</div>`
          : '<p class="lead">2027 시즌 유니폼을 회원 투표로 정합니다. 17종 중 3개를 선택하며, 2~3분 정도 걸립니다.</p>',
        VIEW_AS ? '' : voted
          ? (MYVOTE.canEdit ? '<button type="button" class="ghost" data-go="vote">다시 선택</button>' : '')
          : '<button type="button" class="primary" data-go="vote">투표하러 가기</button>', !voted));
    }
    if (win) {
      G.event.push(FR.fold('kit', '유니폼 투표 결과', esc(win.name),
        `<p class="frhelp">${win.voters}명 참여</p><div class="mylist"><div class="mine"><b>${win.tie ? '공동 1위' : '1위'}</b>
          <img src="/kits/${win.id}.jpg?v=${V}" alt=""><span>${esc(win.name)}</span></div></div>`));
    }
    G.event.push(Ideas.member(IDEAS, VIEW_AS));
    return { G, todo, teamHead };
  }

  function showHome() {
    const m = CFG.roster.find(x => x.v === voter);
    $('hmWho').textContent = `${m ? m.label : voter} 님`;
    // 경기 기록 화면의 하단 탭처럼 /#video · /#me 로 들어오면 그 갈래를 바로 연다
    const h = decodeURIComponent(location.hash.replace(/^#/, ''));
    if (SECS[h]) hubSec = h;
    $('asBanner').hidden = !VIEW_AS;
    $('asText').textContent = `관리자 보기 · ${m ? m.label : voter} 님의 페이지`;
    $('hmLead').textContent = VIEW_AS ? '해당 회원에게 보이는 화면입니다.' : '';
    $('hmLead').hidden = !VIEW_AS;
    if (homeTab === 'coach' && coachTeamOf(voter) < 0) homeTab = 'me';
    show('home');
    if (evFor !== voter) {                 // 다른 회원의 답·회비가 잠깐이라도 보이지 않게
      EVENTS = POSTS = DUES = IDEAS = undefined; MYSTATS = null; statYear = 'latest'; CANREC = false; evFor = voter;
      cal = { ym: '', sel: '' }; folds = {}; teamSeg = -1; openPost = postEdit = 0; ST.reset();
    }
    renderHome();
    setHomeTab(homeTab, true);
    window.scrollTo(0, 0);
    loadEvents();
    loadHomeExtras();
  }

  // 메인 맨 위의 「관리」. 달라졌을 때만 바꾼다.
  let mgHtml = null;
  function drawManage() {
    const h = VIEW_AS ? '' : MG.card(LOGIN && LOGIN.me);
    if (h === mgHtml) return;
    mgHtml = h; $('mgBox').innerHTML = h;
  }

  // ---------- 일정 · 참석 ----------
  let evFor = '';                         // EVENTS 가 누구 것인지
  async function loadEvents() {
    const who = voter;
    const j = await fetch('/api/events?member=' + encodeURIComponent(who), { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null)).catch(() => null);
    if (voter !== who) return;
    if (j || !EVENTS) EVENTS = j;         // 한 번 받았으면, 새로 못 받아도 보던 것을 지우지 않는다
    if ($('home').classList.contains('on')) renderHome();
  }
  // 누른 것을 다시 누르면 답을 지운다.
  async function replyEvent(btn) {
    const box = btn.closest('section'), id = +btn.dataset.ev, who = voter;
    const s = btn.classList.contains('on') ? null : btn.dataset.s;
    const all = box.querySelectorAll('.evbtn'), err = box.querySelector('.everr');
    all.forEach(b => { b.disabled = true; });
    err.hidden = true;
    try {
      // 번호는 들어올 때 이미 확인했다. 여기서 또 되묻지 않는다 (등번호·포지션 저장과 같다).
      const r = await fetch('/api/events/reply' + (VIEW_AS ? '?key=' + encodeURIComponent(AKEY) : ''), {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id, member: who, s, code: $('code').value.trim(), confirm: true }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || '저장하지 못했습니다.');
      await loadEvents();
    } catch (e) {
      err.textContent = e instanceof TypeError ? '저장하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.' : e.message;
      err.hidden = false;
    } finally { all.forEach(b => { b.disabled = false; }); }
  }

  // 총무 탭
  async function renderAdCal(fresh) {
    const box = $('adCal');
    if (fresh !== false) {
      if (!ADEV) box.innerHTML = '<p class="note">불러오는 중…</p>';
      try {
        const r = await fetch('/api/events/admin/list?key=' + encodeURIComponent(AKEY), { cache: 'no-store' });
        if (!r.ok) throw new Error();
        ADEV = await r.json();
      } catch (e) {
        box.innerHTML = '<p class="note">일정을 불러오지 못했습니다. 잠시 후 다시 열어 주세요.</p>';
        return;
      }
    }
    const opened = new Set([...box.querySelectorAll('.evroster[open]')].map(d => +d.dataset.id));
    const writing = $('evForm');          // 적던 일정은 목록을 다시 그려도 지우지 않는다
    const plan = $('evPlanBox');          // 적던 계획도 마찬가지
    box.innerHTML = EV.admin(ADEV, evEdit, opened);
    if (plan && $('evPlanBox')) { if (plan.dataset.dirty) $('evPlanBox').replaceWith(plan); else $('evPlanBox').open = plan.open; }
    const form = $('evForm');
    if (form && writing && writing.dataset.id === form.dataset.id) form.replaceWith(writing);
    evTitleLabel();
  }
  function evTitleLabel() {
    const f = $('evForm'); if (!f) return;
    $('evTitleRow').querySelector('span').textContent = EV.TITLE_LABEL[f.elements.kind.value];
  }
  async function evPost(path, body) {
    const r = await fetch('/api/events/' + path + '?key=' + encodeURIComponent(AKEY), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || '저장하지 못했습니다.');
    return j;
  }
  const evErr = (id, e) => { const el = $(id); if (el) { el.textContent = e.message; el.hidden = false; } };
  async function saveEvent(f) {
    const v = Object.fromEntries(new FormData(f)), btn = f.querySelector('.primary');
    btn.disabled = true;
    try {
      await evPost('admin/save', { ...v, id: +f.dataset.id || undefined, status: f.dataset.status });
      evEdit = 0;
      await renderAdCal();
    } catch (e) { evErr('evFormErr', e); btn.disabled = false; }
  }
  async function savePlan(f) {
    const btns = [...f.querySelectorAll('.primary')], err = f.querySelector('.err');
    err.hidden = true;
    btns.forEach(b => { b.disabled = true; });
    try {
      await evPost('admin/plan', EV.planValues(f));
      delete $('evPlanBox').dataset.dirty;
      await renderAdCal();
      if ($('evPlan')) $('evPlan').querySelectorAll('.primary').forEach(b => { b.textContent = '저장했습니다'; });
      loadEvents();                       // 회원 화면의 투표명도 바로 바뀌게
    } catch (e) { err.textContent = e.message; err.hidden = false; btns.forEach(b => { b.disabled = false; }); err.scrollIntoView({ block: 'center' }); }
  }
  async function adEvent(b) {
    const act = b.dataset.act, id = +b.dataset.id;
    const e = [...ADEV.upcoming, ...ADEV.past].find(x => x.id === id);
    if (act === 'new' || act === 'close' || act === 'edit') {
      evEdit = act === 'new' ? -1 : act === 'edit' ? id : 0;
      renderAdCal(false);
      if (evEdit) $('evForm').scrollIntoView({ block: 'start' });
      return;
    }
    if (act === 'copy') {
      const t = EV.copyText(e, ADEV.members);
      try { await navigator.clipboard.writeText(t); b.textContent = '복사했습니다'; }
      catch (x) { window.prompt('아래 글을 복사해 주세요', t); }
      return;
    }
    if (act === 'del' && !window.confirm(`「${e.title} ${EV.when(e)}」 일정과 받은 응답 ${e.yes + e.no}건을 삭제합니다. 되돌릴 수 없습니다.`)) return;
    if (act === 'cancel' && e.status === 'open' && !window.confirm('이 일정을 취소로 바꿉니다. 회원 화면에 「취소되었습니다」로 보입니다.')) return;
    b.disabled = true;
    try {
      if (act === 'del') { await evPost('admin/delete', { id }); if (evEdit === id) evEdit = 0; }
      if (act === 'cancel') await evPost('admin/save', { ...e, title: e.rawTitle, status: e.status === 'open' ? 'cancelled' : 'open' });
      if (act === 'reply') await evPost('reply', { id, member: b.dataset.v, s: b.classList.contains('on') ? null : b.dataset.s });
      await renderAdCal();
    } catch (x) { b.disabled = false; evErr('evAdErr', x); $('evAdErr').scrollIntoView({ block: 'center' }); }
  }

  // 내 회비. 서버가 로그인한 본인 것만 준다 (총무가 회원 페이지를 대신 볼 때는 열쇠로)
  async function loadDues() {
    const who = voter;
    const j = await fetch('/api/dues' + (VIEW_AS ? `?key=${encodeURIComponent(AKEY)}&member=${encodeURIComponent(who)}` : ''), { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null)).catch(() => null);
    if (voter !== who) return;
    DUES = j;
    if ($('home').classList.contains('on')) renderHome();
  }

  // ---------- 건의함 ----------
  async function loadIdeas() {
    if (VIEW_AS) return;
    const who = voter;
    const j = await fetch('/api/ideas?member=' + encodeURIComponent(who), { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
    if (voter !== who) return;
    IDEAS = j;
    if ($('home').classList.contains('on')) renderHome();
  }
  async function addIdea(f) {
    if (await sendForm(f, v => postJson('/api/ideas/add', { text: v.text, member: voter }))) { f.reset(); await loadIdeas(); }
  }
  async function delIdea(b) {
    if (!window.confirm('이 건의를 삭제하시겠습니까?')) return;
    b.disabled = true;
    try { await postJson('/api/ideas/del', { id: +b.dataset.ideadel, member: voter }); } catch (e) { window.alert(e.message); }
    loadIdeas();
  }
  const ideaQ = () => '?key=' + encodeURIComponent(AKEY);
  async function renderAdIdea() {
    const j = await fetch('/api/ideas/admin/list' + ideaQ(), { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
    $('adIdea').innerHTML = j ? Ideas.admin(j, ideaUrl) : '<p class="note">불러오지 못했습니다. 잠시 후 다시 열어 주세요.</p>';
  }
  async function ideaLink(b) {
    const act = b.dataset.idealink;
    if (act === 'copy') {
      try { await navigator.clipboard.writeText(ideaUrl); b.textContent = '복사했습니다'; } catch (e) { getSelection().selectAllChildren($('ideaUrl')); b.textContent = '주소를 길게 눌러 복사해 주세요'; }
      return;
    }
    if (act === 'off' && !window.confirm('AI 비서용 주소를 차단합니다. 듀엣이 건의함을 읽거나 답변할 수 없습니다.')) return;
    if (act === 'new' && b.textContent.includes('교체') && !window.confirm('새 주소를 만들면 지금 주소는 바로 차단됩니다. 듀엣에도 새 주소를 알려 주셔야 합니다.')) return;
    b.disabled = true;
    try {
      const j = await postJson('/api/ideas/admin/link' + ideaQ(), act === 'off' ? { remove: true } : {});
      ideaUrl = j.path ? location.origin + j.path : '';
      renderAdIdea();
    } catch (e) { b.disabled = false; $('ideaErr').textContent = e.message; $('ideaErr').hidden = false; }
  }

  // 경기영상·내 기록은 회원 화면이 뜬 뒤 받아 와서 채운다 (첫 화면을 붙잡지 않는다)
  async function loadFlow() {
    const who = voter;
    const get = async u => { try { const r = await fetch(u, { cache: 'no-store' }); return r.ok ? await r.json() : null; } catch (e) { return null; } };   // 못 받으면 다시 불러오기를 보여준다
    const [f, rv] = await Promise.all([get('/api/matches/flow'), get('/api/matches/review')]);
    if (voter !== who) return;
    FLOW = f; REVIEW = rv;
    if ($('home').classList.contains('on')) renderHome();
  }
  // --- 영상 검토 (review.js) ---
  const rvGame = k => REVIEW.view.games.find(g => RV.keyOf(g) === k);
  function rvDraw() { const box = $('rvBox'); if (box) box.innerHTML = RV.html(REVIEW, RVUI); }
  async function rvSend(k, body) {
    RVUI.busy = k; RVUI.err = ''; rvDraw();
    try {
      REVIEW = await postJson('/api/matches/review', body);
      if (!body.cancel) delete RVUI.draft[k];
    } catch (e) { RVUI.err = e.message; }
    RVUI.busy = ''; rvDraw();
    if (RVUI.err) document.querySelector('#rvBox .err').scrollIntoView({ block: 'center' });
  }
  async function rvAct(b) {
    const d = b.dataset, art = b.closest('.rvgame'), k = art && art.dataset.k, asked = RVUI.ask === k;
    RVUI.ask = '';
    if (d.rv === 'reload') { b.disabled = true; RVUI.err = ''; return loadFlow(); }
    if (RVUI.busy) return;
    if (d.rv === 'cancel') {                    // 취소해도 표시는 남겨 두어 고쳐서 다시 보낼 수 있다
      const op = REVIEW.ops.find(o => o.id === d.id), late = RVUI.draft[k] || {};
      await rvSend(k, { cancel: d.id });
      if (!RVUI.err && op.type === 'game') {
        const clips = { ...op.clips };
        for (const i of Object.keys(late.clips || {})) clips[i] = { ...clips[i], ...late.clips[i] };
        RVUI.draft[k] = { fields: { ...op.fields, ...late.fields }, clips };
        rvDraw();
      }
      return;
    }
    if (d.rv === 'open') { RVUI.open = RVUI.open === k ? '' : k; return rvDraw(); }
    if (d.rv === 'month' || d.rv === 'publish') {
      if (!asked) { RVUI.ask = k; RVUI.months = d.rv === 'month' || RVUI.months; return rvDraw(); }     // 두 번 눌러야 보낸다
      if (d.rv === 'month') return rvSend(k, { type: 'month', month: k });
    }
    const g = rvGame(k), dr = RVUI.draft[k] || {};
    if (d.rv === 'save' || d.rv === 'publish') return rvSend(k, { type: 'game', date: g.date, label: g.label, fields: dr.fields, clips: dr.clips, publish: d.rv === 'publish' });
    RVUI.draft[k] = RV.press(RV.seen(REVIEW, g, dr), dr, d);
    rvDraw();
  }
  async function flowAct(b) {
    if (b.dataset.flow === 'reload') { b.disabled = true; return loadFlow(); }
    try { await navigator.clipboard.writeText(FLOW.post.text); b.textContent = '복사했습니다'; setTimeout(() => { b.textContent = '글 복사'; }, 2000); }
    catch (e) { getSelection().selectAllChildren($('flowPost')); b.textContent = '글을 선택했습니다. 길게 눌러 복사해 주세요'; }
  }
  async function loadHomeExtras() {
    const who = voter;
    loadDues(); loadIdeas(); ST.load();
    loadPosts().then(() => { if (voter === who && $('home').classList.contains('on')) renderHome(); });
    const [ms, st, meta] = await Promise.all([
      MATCHES ? MATCHES : fetch('/api/matches').then(r => (r.ok ? r.json() : { matches: [] })).then(j => { CLIPS = j.clips || CLIPS; if (j.flow) loadFlow(); return j.matches || []; }).catch(() => []),
      fetch(statsUrl(who, statYear)).then(r => (r.ok ? r.json() : null)).catch(() => null),
      fetch('/api/matches/meta').then(r => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    if (voter !== who) return;
    CANREC = !!(meta && ((meta.can && meta.me === who) || meta.recorders.some(x => x.v === who)));
    if (LOGIN && LOGIN.me && LOGIN.me.admin && !VIEW_AS) {
      try {
        const r = await fetch('/api/auth/admin/accounts', { cache: 'no-store' });
        if (r.ok) PENDING = ((await r.json()).accounts || []).filter(a => a.status === 'pending').length;
      } catch (e) { /* 못 받아도 홈은 그대로 */ }
    }
    MATCHES = ms; MYSTATS = st || { apps: 0, minutes: 0, goals: 0, assists: 0 };
    if ($('home').classList.contains('on')) renderHome();
  }

  const statsUrl = (name, year) => `/api/match-stats/player?year=${year}&name=${encodeURIComponent(name)}`;
  // 연도 버튼. 하이라이트는 받아 둔 것을 거르고, 내 기록은 그 해 것을 새로 받는다
  async function seasonPick(b) {
    const y = b.dataset.y;
    if (b.dataset.season === 'video') { vidYear = y; vidWeeks = 6; return renderHome(); }
    const who = voter;
    statYear = y; b.disabled = true;
    const st = await fetch(statsUrl(who, y)).then(r => (r.ok ? r.json() : null)).catch(() => null);
    if (voter !== who || statYear !== y) return;
    if (st) MYSTATS = st;
    renderHome();
  }

  // 접었다 편 것을 기억한다 — 화면은 자료가 올 때마다 통째로 다시 그려진다
  let folds = {};
  const openFolds = () => document.querySelectorAll('#home [data-fold]').forEach(d => { if (d.dataset.fold in folds) d.open = folds[d.dataset.fold]; });
  function foldClick(e) {
    const s = e.target.closest('[data-fold] > summary'); if (!s) return;
    const d = s.parentNode;
    folds[d.dataset.fold] = !d.open;
    // 접으면 그 안에서 재생하던 영상도 멈춘다
    if (d.open && playing && d.contains(playing.fr)) { playing.fr.closest('.frvid').classList.remove('on'); playing.fr.replaceWith(playing.b); }
  }

  function renderHome() {
    const { G, todo, teamHead } = homeModel();
    // 적던 글·영상 주소는 다른 자료가 늦게 도착해 다시 그려도 지우지 않는다
    const keep = ['postForm', 'vidForm', 'ideaForm'].map(id => $(id)).filter(Boolean);
    const vidOpen = !!document.querySelector('.frvform[open]');
    $('frTabs').innerHTML = FR.tabs(hubSec === 'room' ? '' : hubSec, new Set(VIEW_AS ? [] : todo.map(t => t.sec)));
    $('hub').hidden = !!hubSec;
    $('sec').hidden = !hubSec;
    if (!hubSec) {
      renderLocker();
      $('evBox').innerHTML = EV.homeCard(EVENTS, VIEW_AS);
      if (!cal.ym && EVENTS) cal.ym = EVENTS.today.slice(0, 7);
      const day = FR.onDate(EVENTS, cal.sel);
      $('calBox').innerHTML = EVENTS ? FR.fold('cal', '일정 달력', EVENTS.upcoming.length ? `예정 ${EVENTS.upcoming.length}건` : '',
        `${FR.calendar(EVENTS, cal)}<div id="calDay">${day.map(e => EV.item(e, EVENTS, VIEW_AS, true)).join('')}</div>`) : '';
      $('todo').hidden = !todo.length || VIEW_AS;
      $('todo').innerHTML = `<h3>할 일 ${todo.length}</h3>` + todo.map(t =>
        `<button type="button" class="todoit" data-go="${t.go}"${t.id ? ` data-id="${t.id}"` : ''}><span>${esc(t.text)}</span><i>›</i></button>`).join('');
      drawManage();
      // 자주 보는 순서: 할 일 → 내 자리 · 회비 → 소식 → 달력 → 회비 안내
      const mt = myTeam();
      const spot = mt < 0 ? '' : `<button type="button" class="frline" data-tab="team"><span>내 자리</span><b>${esc(teamName(mt))}${hasForm(mt) ? ' ' + esc(mySpot(mt)) : ''}</b><i>›</i></button>`;
      const lines = spot + FR.duesLine(DUES);
      $('newsBox').innerHTML = (lines ? `<div class="lkquick">${lines}</div>` : '') + FR.titles(POSTS);
      $('ruleBox').innerHTML = FR.rules(POSTS);
      openFolds();
      return;
    }
    $('secTag').textContent = SECS[hubSec].tag;
    $('secTitle').textContent = SECS[hubSec].title;
    if (hubSec === 'team' && teamHead) { $('secTitle').textContent = teamHead.title; $('secTag').textContent = teamHead.tag; }
    $('secArt').hidden = hubSec !== 'me' || !KIT;
    if (hubSec === 'me') {
      const k = KIT && KIT.mine, b = (KIT && KIT.base) || {}, n = k && k.number != null ? k.number : b.number, sz = (k && k.size) || b.size;
      $('secTitle').textContent = (CFG.roster.find(x => x.v === voter) || { label: voter }).label;
      if (KIT) {
        $('secArt').innerHTML = LK.jersey(n);
        $('secTag').textContent = `${n == null ? '등번호 없음' : `등번호 ${n}번`} · ${sz ? `사이즈 ${sizeName(sz)}` : '사이즈 없음'}`;
      }
    }
    $('cards').classList.toggle('lkrows', hubSec === 'me');
    if (hubSec === 'room' && EVENTS && EVENTS.upcoming[0]) $('secTag').innerHTML = `${EV.when(EVENTS.upcoming[0])} · ${EV.counts(EVENTS.upcoming[0])}`;
    $('cards').innerHTML = G[hubSec].join('');
    openFolds();
    for (const f of keep) {
      const now = $(f.id);
      if (now && now.dataset.id === f.dataset.id) now.replaceWith(f);
    }
    if (vidOpen && $('vidForm')) $('vidForm').closest('details').open = true;
    // 선발이 아닌 팀원은 희망 포지션 자리에 작게 이름을 보여준다 (피치가 보인 뒤에 자리를 잡는다)
    if ($('tmField') && window.LU) {
      const t = +document.querySelector('.frseg .on').dataset.team;
      requestAnimationFrame(() => { if ($('tmField')) LU.decoratePitch($('tmField'), BOARD, t, BOARD.formation[t].pieces, 'member'); });
    }
  }

  // 메인의 내 라커. 이름·번호가 그대로면 다시 그리지 않고 상태만 바꾼다 — 유니폼이 걸리는 움직임이 보이게.
  function renderLocker() {
    const box = $('locker'), m = CFG.roster.find(x => x.v === voter), e = EVENTS && EVENTS.upcoming[0];
    const mine = KIT && KIT.mine, num = mine && mine.number != null ? mine.number : KIT && KIT.base ? KIT.base.number : null;
    const key = voter + '|' + num;
    if (box.dataset.k !== key) { box.innerHTML = LK.hero(m ? m.label : voter, num); box.dataset.k = key; }
    box.dataset.s = !e || e.status === 'cancelled' ? 'yes' : e.mine || 'ask';
  }

  // 화면 바꾸기. 폰의 뒤로 가기로도 앞 화면으로 돌아온다.
  function openSec(k, fromPop) {
    const same = hubSec === (SECS[k] ? k : '') && homeTab !== 'coach';
    hubSec = SECS[k] ? k : '';
    postEdit = 0;
    if (!fromPop && !same) {
      try { history.pushState({ sec: hubSec }, '', hubSec ? '#' + hubSec : location.pathname + location.search); } catch (e) { /* 무시 */ }
    }
    if (homeTab === 'coach') setHomeTab('me', true);
    renderHome();
    window.scrollTo(0, 0);
    if (hubSec === 'team' || hubSec === 'me') refreshBoard();      // 감독이 방금 게시한 것이 바로 보이게
    if (hubSec === 'team') ST.load();
  }
  async function refreshBoard() {
    const b = await fetchBoard();
    // 달라진 것이 없으면 다시 그리지 않는다 — 읽던 자리와 누르던 버튼이 그대로 남게
    if (b && $('home').classList.contains('on') && JSON.stringify(b) !== JSON.stringify(BOARD)) { BOARD = b; renderHome(); }
  }
  // 팀정보를 보고 있는 동안에는 선발과 게시가 저절로 따라온다. 선발 중 3초, 그 밖에는 10초 (단장 요청 2026-12-30)
  ST.init({
    me: () => voter, viewAs: () => VIEW_AS,
    pos: v => (BOARD ? posOfV(v) : []), foot: v => (((BOARD && BOARD.members) || []).find(m => m.v === v) || {}).foot || null,
    redraw: () => { if ($('home').classList.contains('on')) renderHome(); },
  });
  setInterval(() => { if (watching()) ST.load(); }, 15000);
  const watching = () => !document.hidden && hubSec === 'team' && homeTab === 'me' && $('home').classList.contains('on');
  (function watchTeam() {
    setTimeout(async () => { if (watching()) await refreshBoard(); watchTeam(); },
      BOARD && (BOARD.phase === 'draft' || BOARD.phase === 'review') ? 3000 : 10000);
  })();
  document.addEventListener('visibilitychange', () => { if (watching()) refreshBoard(); });

  // ---------- 게시판 · 하이라이트 올리기 ----------
  const whoBody = () => (VIEW_AS || $('admin').classList.contains('on') ? {} : { who: { name: voter, code: $('code').value.trim() } });
  const keyQ = () => (VIEW_AS || $('admin').classList.contains('on') ? '?key=' + encodeURIComponent(AKEY) : '');
  async function postJson(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      .catch(() => { throw new Error('저장하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.'); });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || '저장하지 못했습니다.');
    return j;
  }
  async function loadPosts() {
    const j = await fetch('/api/posts?member=' + encodeURIComponent(voter), { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null)).catch(() => null);
    if (j || !POSTS) POSTS = j;
  }
  const redrawPosts = () => { if ($('admin').classList.contains('on')) renderAdPosts(false); else renderHome(); };
  async function sendForm(f, send) {
    const btn = f.querySelector('.primary'), err = f.querySelector('.err');
    btn.disabled = true; err.hidden = true;
    try { await send(Object.fromEntries(new FormData(f))); return true; }
    catch (e) { err.textContent = e.message; err.hidden = false; return false; }
    finally { btn.disabled = false; }
  }
  // 고른 사진을 서버가 받는 크기의 JPEG로 줄인다. 글자가 뭉개지지 않게 화질보다 크기를 먼저 지킨다.
  async function shrinkPhoto(file) {
    const url = URL.createObjectURL(file), im = new Image();
    try {
      im.src = url;
      await im.decode().catch(() => { throw new Error('사진을 읽지 못했습니다. 다른 사진을 선택해 주세요.'); });
      for (const side of [1600, 1280, 1000, 800]) {
        const k = Math.min(1, side / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
        c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
        const g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
        for (const q of [0.9, 0.8, 0.7, 0.6]) {
          const d = c.toDataURL('image/jpeg', q);
          if (d.length < 228000) return d;
        }
      }
      throw new Error('사진이 너무 큽니다. 다른 사진을 선택해 주세요.');
    } finally { URL.revokeObjectURL(url); }
  }
  const FILE_MAX = 3 * 1024 * 1024, FILES_MAX = 3;
  const readFile = file => new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1] || '');
    r.onerror = () => no(new Error('파일을 읽지 못했습니다. 다시 선택해 주세요.'));
    r.readAsDataURL(file);
  });
  async function savePost(f) {
    const ok = await sendForm(f, async v => {
      // 글을 저장하기 전에 먼저 본다. 글만 올라가고 파일이 빠지는 일을 줄인다.
      const add = [...f.elements.files.files], del = [...f.querySelectorAll('[name=delfile]:checked')].map(x => +x.value);
      const had = ((POSTS.posts.find(p => p.id === +f.dataset.id) || {}).files || []).length;
      if (had - del.length + add.length > FILES_MAX) throw new Error(`파일은 ${FILES_MAX}개까지 첨부할 수 있습니다.`);
      const over = add.find(x => x.size > FILE_MAX);
      if (over) throw new Error(`「${over.name}」 파일이 너무 큽니다. 3MB까지 첨부할 수 있습니다.`);
      delete v.files; delete v.delfile;
      if (v.photo && v.photo.size) v.image = await shrinkPhoto(v.photo);
      else if (v.noimg) v.image = '';
      delete v.photo; delete v.noimg;
      const j = await postJson('/api/posts/save' + keyQ(), { ...v, id: +f.dataset.id || undefined, ...whoBody() });
      openPost = j.id;
      // 여기부터 실패하면 글은 이미 있다. 다시 눌렀을 때 같은 글이 또 생기지 않게 번호를 적어 둔다.
      f.dataset.id = j.id;
      try {
        for (const fid of del) {
          await postJson('/api/posts/file/del' + keyQ(), { id: j.id, fid, ...whoBody() });
          f.querySelector(`[name=delfile][value="${fid}"]`).closest('label').remove();
        }
        for (const [i, x] of add.entries()) {
          await postJson('/api/posts/file/add' + keyQ(), { id: j.id, name: x.name, data: await readFile(x), ...whoBody() });
          const rest = new DataTransfer();
          add.slice(i + 1).forEach(y => rest.items.add(y));
          f.elements.files.files = rest.files;
        }
      } catch (e) { await loadPosts(); throw new Error('글은 저장했지만 파일을 다 첨부하지 못했습니다. ' + e.message); }
      await loadPosts();
    });
    if (ok) { postEdit = 0; redrawPosts(); }
  }
  async function postAct(b) {
    const act = b.dataset.pact, id = +b.dataset.id;
    if (act === 'del') {
      const p = POSTS.posts.find(x => x.id === id);
      if (!window.confirm(`「${p.title}」 글을 삭제합니다. 되돌릴 수 없습니다.`)) return;
      b.disabled = true;
      try { await postJson('/api/posts/delete' + keyQ(), { id, ...whoBody() }); await loadPosts(); openPost = 0; }
      catch (e) { b.disabled = false; window.alert(e.message); return; }
    }
    postEdit = act === 'new' ? -1 : act === 'edit' ? id : 0;
    redrawPosts();
    if (postEdit) $('postForm').scrollIntoView({ block: 'center' });
  }
  function togglePost(id) {
    openPost = openPost === id ? 0 : id;
    redrawPosts();
  }
  async function saveVideo(f) {
    const ok = await sendForm(f, async v => {
      await postJson('/api/matches/video' + keyQ(), { ...v, label: +v.label, ...whoBody() });
      MATCHES = null;
      f.reset();
      f.closest('details').open = false;
    });
    if (!ok) return;
    if ($('admin').classList.contains('on')) { $('adVidMsg').hidden = false; return; }
    loadHomeExtras();
  }
  // 누른 자리에서 바로 재생한다. 유튜브 주소가 아니면 새 창으로 여는 링크만 쓴다.
  let playing = null;
  function playVideo(b, start = 0) {
    const id = b.dataset.yt; if (!id) return;
    const fr = document.createElement('iframe');
    fr.className = 'frthumb'; fr.title = '하이라이트 영상';
    fr.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0${start ? '&start=' + start : ''}`;
    fr.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'; fr.allowFullscreen = true;
    // 한 번에 하나만 재생한다. 보던 것은 다시 썸네일로 돌린다.
    if (playing && playing.fr.isConnected) { const old = playing.fr.closest('.frvid'), box = old.querySelector('.frscenes'); if (!box || box.hidden) old.classList.remove('on'); playing.fr.replaceWith(playing.b); }
    playing = { fr, b };
    b.closest('.frvid').classList.add('on');
    b.replaceWith(fr);
  }

  // ---------- 골 장면 채우기: 영상을 본 회원 누구나 ----------
  // 영상이 끊기지 않게 화면 전체를 다시 그리지 않고 그 영상 아래 목록만 바꾼다.
  let SC = { mid: 0, ui: null };
  function drawScenes(art) {
    const m = MATCHES.find(x => x.id === SC.mid), box = art.querySelector('.frscenes');
    box.innerHTML = FR.scenes(m, SC.ui, CFG.roster);
    art.querySelector('.frfill').innerHTML = box.hidden ? FR.sceneBtn(m) : '골 판독 닫기';
  }
  function openScenes(b) {
    const art = b.closest('.frvid'), open = art.querySelector('.frscenes').hidden, wk = b.closest('[data-fold]');
    if (wk && !wk.open) wk.open = folds[wk.dataset.fold] = true;   // 할 일에서 바로 온 때
    document.querySelectorAll('.frscenes:not([hidden])').forEach(x => {
      const a = x.closest('.frvid'); x.hidden = true; x.innerHTML = '';
      a.querySelector('.frfill').innerHTML = FR.sceneBtn(MATCHES.find(y => y.id === SC.mid));
      if (!a.querySelector('iframe')) a.classList.remove('on');
    });
    SC = { mid: +b.dataset.fill, ui: null };
    if (!open) return;
    art.querySelector('.frscenes').hidden = false; art.classList.add('on');
    drawScenes(art);
    art.scrollIntoView({ block: 'start' });
  }
  function sceneAct(b) {
    const art = b.closest('.frvid'), sid = +b.dataset.sid, m = MATCHES.find(x => x.id === SC.mid), s = m.scenes.find(x => x.id === sid);
    const more = !!(art.querySelector('[data-more]') || {}).open;
    const ui = SC.ui && SC.ui.sid === sid ? SC.ui : { sid }, act = b.dataset.sc;
    const go = x => { SC.ui = { ...ui, err: '', more, ...x }; drawScenes(art); };
    const put = x => sendScene(art, m, s, { rev: s.rev, ...x }, { ...ui, more });
    if (act === 'play') {
      const fr = art.querySelector('iframe.frthumb');
      if (fr) fr.src = fr.src.replace(/&start=\d+/, '') + '&start=' + s.t; else playVideo(art.querySelector('button.frthumb'), s.t);
      return;
    }
    if (act === 'team') return go({ step: 'scorer', team: +b.dataset.t, og: false, scorer: null });
    if (act === 'og') return go({ og: !ui.og });
    if (act === 'edit') {
      // 빈칸만 남았으면 그 칸부터 묻는다
      if (s.state === 'goal' && !s.done) return go({ step: s.scorer ? 'assist' : 'scorer', team: s.team, og: s.og, scorer: s.scorer });
      return go({ step: 'pick' });
    }
    if (act === 'back') return go({ step: ui.step === 'assist' ? 'scorer' : ui.step === 'scorer' ? 'pick' : '' });
    if (act === 'no') return put({ result: 'no' });
    if (act === 'undo') return put({ result: 'open' });
    if (act === 'unknown') return put({ result: 'goal', team: ui.team, og: ui.og });
    if (act === 'name' && ui.step === 'scorer') return ui.og ? put({ result: 'goal', team: ui.team, og: true, scorer: b.dataset.n }) : go({ step: 'assist', scorer: b.dataset.n });
    const goal = { result: 'goal', team: ui.team, scorer: ui.scorer };
    if (act === 'name') return put({ ...goal, assist: b.dataset.n });
    if (act === 'noassist') return put({ ...goal, noAssist: true });
    if (act === 'noidea') return put(goal);
  }
  // 짧은 영상이 있는 장면은 한 장면씩 넘기며 판독한다. 없으면 false — 하이라이트의 목록으로 간다.
  function openJudge() {
    const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
    if (!Judge.queue(MATCHES, today).length) return false;
    Judge.open({ matches: MATCHES, today, roster: CFG.roster,
      send: async (mid, sid, body) => {
        try { return { match: (await postJson(`/api/matches/${mid}/scenes/${sid}${keyQ()}`, { ...body, ...whoBody() })).match }; }
        catch (e) {
          const j = await fetch('/api/matches', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
          return { err: e.message, match: j && j.matches.find(x => x.id === mid) };
        }
      },
      close: ms => { MATCHES = ms; renderHome(); } });
    return true;
  }
  async function sendScene(art, m, s, body, ui) {
    SC.ui = { ...ui, err: '', busy: true }; drawScenes(art);
    let next = null, err = '';
    try { next = (await postJson(`/api/matches/${m.id}/scenes/${s.id}${keyQ()}`, { ...body, ...whoBody() })).match; }
    catch (e) {
      err = e.message;
      // 다른 분이 먼저 적었을 수 있다. 최신 내용을 받아 같이 보여준다
      const j = await fetch('/api/matches', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
      next = j && j.matches.find(x => x.id === m.id);
    }
    const i = MATCHES.findIndex(x => x.id === m.id);
    if (next) MATCHES[i] = next;
    if (SC.mid !== m.id || !art.isConnected) return;
    const moved = next && next.scenes.find(x => x.id === s.id);
    SC.ui = err ? { ...ui, busy: false, err, step: moved && moved.rev !== s.rev ? '' : ui.step } : { more: ui.more };
    drawScenes(art);
    const h = art.querySelector('h4');
    if (next) h.innerHTML = `${FR.esc(next.label + '경기')}${next.goals || next.manualScore ? ` <span>${FR.esc(next.score.join(' : '))}</span>` : ''}`;
  }

  // ---------- 총무 탭: 게시판·영상 / 회비 ----------
  async function renderAdPosts(fresh) {
    const box = $('adPosts');
    if (fresh !== false) {
      await loadPosts();
    }
    if (!POSTS) { box.innerHTML = '<p class="note">게시판을 불러오지 못했습니다. 잠시 후 다시 열어 주세요.</p>'; return; }
    box.innerHTML = (postEdit ? FR.postForm(POSTS, POSTS.posts.find(p => p.id === postEdit)) : FR.posts(POSTS, openPost, true))
      + `<h3 class="sub">하이라이트</h3>${FR.videoForm()}<p class="note" id="adVidMsg" hidden>등록했습니다.</p>
      <h3 class="sub">회비 안내</h3><form class="evform" id="rulesForm"><label>한 줄에 하나씩 입력해 주세요
        <textarea name="text" rows="7" maxlength="1200">${esc(POSTS.rules.lines.join('\n'))}</textarea></label>
        <p class="err" role="alert" hidden></p><button class="primary" type="submit">회비 안내 저장</button></form>
      <p class="note">글을 등록할 수 있는 임원은 「직책」에서 정합니다.</p>`;
  }
  async function renderAdDues() {
    const box = $('adDues');
    const j = await fetch('/api/dues/admin/info?key=' + encodeURIComponent(AKEY)).then(r => (r.ok ? r.json() : null)).catch(() => null);
    if (!j) { box.innerHTML = '<p class="note">불러오지 못했습니다. 잠시 후 다시 열어 주세요.</p>'; return; }
    box.innerHTML = `<h3 class="sub">회비 내역</h3>
      <section class="frcard adstat"><header><h3>${j.years.length ? '등록된 회비' : '등록된 회비 내역이 없습니다'}</h3></header>
      ${j.years.length ? `<ul class="frrows">${j.years.map(d => `<li><span><b>${d.year}년</b> ${d.count}명 · ${FR.md(d.asOf)} 기준</span><button type="button" class="plainlink" data-dueclear="${d.year}">삭제</button></li>`).join('')}</ul>` : ''}
      <p class="frhelp">${j.loginOn ? '회원은 구글로 로그인해 본인 것만 봅니다.' : '구글 로그인이 아직 꺼져 있어, 등록해도 회원에게는 보이지 않습니다.'}</p></section>
      <form class="evform" id="duesForm"><label>회비 파일 <small>총무 PC의 reports/dues_upload_연도.json · 같은 연도의 내역만 바뀝니다</small><input type="file" name="file" accept=".json,application/json" required></label>
        <p class="err" role="alert" hidden></p><button class="primary" type="submit">등록</button></form>
      <h3 class="sub">회비 받는 계좌</h3>
      <p class="note">${j.pay ? `${esc(j.pay.by)} 님이 ${new Date(j.pay.at).toLocaleDateString('ko-KR')}에 정했습니다. 남은 회비가 있는 회원의 「이체하기」에 이 계좌가 나옵니다.` : '계좌를 입력하면 남은 회비가 있는 회원에게 「이체하기」 버튼이 생깁니다. 로그인한 본인에게만 보입니다.'}</p>
      <form class="evform" id="payForm"><label>은행<select name="bank">${j.banks.map(b => `<option${j.pay && j.pay.bank === b ? ' selected' : ''}>${esc(b)}</option>`).join('')}</select></label>
        <label>계좌번호<input name="account" inputmode="numeric" autocomplete="off" required maxlength="24" value="${esc(j.pay ? j.pay.show : '')}"></label>
        <label>예금주<input name="holder" autocomplete="off" required maxlength="20" value="${esc(j.pay ? j.pay.holder : '')}"></label>
        <p class="err" role="alert" hidden></p><button class="primary" type="submit">계좌 저장</button></form>
      ${j.pay ? '<button type="button" class="plainlink" id="payOff">이체하기 버튼 삭제</button>' : ''}`;
  }
  async function savePay(f) {
    const v = Object.fromEntries(new FormData(f));
    if (!window.confirm(`${v.bank} ${v.account}\n예금주 ${v.holder}\n\n회원의 회비가 이 계좌로 입금됩니다. 계좌를 저장하시겠습니까?`)) return;
    if (await sendForm(f, x => postJson('/api/dues/admin/pay?key=' + encodeURIComponent(AKEY), x))) renderAdDues();
  }
  async function uploadDues(f) {
    const ok = await sendForm(f, async v => {
      let doc;
      try { doc = JSON.parse(await v.file.text()); } catch (e) { throw new Error('회비 파일이 아닙니다.'); }
      await postJson('/api/dues/admin/upload?key=' + encodeURIComponent(AKEY), doc);
    });
    if (ok) renderAdDues();
  }

  // ---------- 내 팀 ----------
  // 감독이 뽑고 배치한 결과를 회원이 읽기만 한다. 고칠 수 있는 것은 없다.
  const myTeam = () => (BOARD && BOARD.teams ? BOARD.teams.findIndex(t => (t || []).includes(voter)) : -1);
  const labOf = v => {
    const m = (BOARD.members || []).find(x => x.v === v);
    return (m && m.label) || v;
  };
  const posOfV = v => {
    const m = (BOARD.members || []).find(x => x.v === v);
    return (m && m.pos) || [];
  };

  // 한 팀의 말·팀원 목록을 그리는 조각. 회원의 「내 팀」과 관리자 화면이 같이 쓴다.
  // board: 회원의 전술판. 자석에 등번호를 적는다 (번호가 없으면 비워 둔다).
  function teamParts(t, meV, board) {
    const numOf = v => { const m = (BOARD.members || []).find(x => x.v === v); return board && m && m.num != null ? m.num : null; };
    const color = (BOARD.colors || [])[t] || '#2e86de';
    // 밝은 팀 색 위의 번호는 검정으로 적는다
    const lum = [1, 3, 5].reduce((s, i, k) => s + parseInt(color.slice(i, i + 2), 16) * [.299, .587, .114][k], 0);
    const ink = lum > 140 ? '#0d1118' : '#fff';
    const f = (BOARD.formation || [])[t] || {};
    const pieces = f.pieces || {};
    const names = Object.keys(pieces);
    const field = names.map(v => {
      const q = pieces[v];
      const first = board ? numOf(v) ?? '' : codeOf(posOfV(v)[0]) || '?';
      return `<button type="button" class="fp${v === meV ? ' me' : ''}" data-pl="${esc(v)}" aria-label="${esc(labOf(v))} 선수 정보" style="left:${q.x * 100}%;top:${q.y * 100}%">
        <i${String(first).includes('/') ? ' class="two"' : ''} style="--fc:${color};--ft:${ink}">${first}</i><b>${esc(labOf(v))}</b></button>`;
    }).join('');
    const list = (BOARD.teams || [])[t] || [];
    // 스타팅은 이름 왼쪽에 초록불 — 포메이션을 짠 팀에서만. 나머지는 빈 동그라미이고 말로 가르지 않는다.
    const listHtml = list.map(v => {
      const ps = posOfV(v).map(codeOf).join(' · ');
      const dot = names.length ? `<i class="sdot${names.includes(v) ? ' on' : ''}"></i>` : '';
      return `<li${v === meV ? ' class="me"' : ''}><button type="button" data-pl="${esc(v)}"><b>${dot}${esc(labOf(v))}</b>
        <span>${ps || '미입력'}</span></button></li>`;
    }).join('');
    return { color, f, hasField: names.length > 0, field, list, listHtml };
  }
  // ---------- 선수 정보: 포메이션의 말이나 명단의 이름을 누르면 ----------
  let plFrom = null;
  async function openPl(v, from) {
    const m = (BOARD.members || []).find(x => x.v === v);
    if (!m) return;
    const t = (BOARD.teams || []).findIndex(l => (l || []).includes(v));
    const spot = t >= 0 && hasForm(t) ? spotOf(t, v) || '후보' : '';
    const foot = (C.FEET.find(f => f.id === m.foot) || {}).name;
    const draw = st => {
      $('pcBody').innerHTML = `<header>${m.num == null ? '' : `<i>${m.num}</i>`}<div><h3 id="pcName">${esc(m.label)}</h3>
          <span>${[t >= 0 ? esc(teamName(t)) : '', spot].filter(Boolean).join(' · ')}</span></div></header>
        <dl><div><dt>선호 포지션</dt><dd>${m.pos && m.pos.length ? m.pos.map(codeOf).join(' · ') : '미입력'}</dd></div>
          <div><dt>주발</dt><dd>${foot || '미입력'}</dd></div></dl>
        ${st === undefined ? '<p class="frhelp">기록을 불러오는 중입니다.</p>' : st === null ? '<p class="frhelp">기록을 불러오지 못했습니다. 잠시 후 다시 눌러 주세요.</p>'
          : `${st.year ? `<p class="frhelp">${st.year}년 기록</p>` : ''}<div class="statrow three"><div><b>${st.apps}</b><span>출전</span></div><div><b>${st.goals}</b><span>득점</span></div><div><b>${st.assists}</b><span>도움</span></div></div>
            ${st.apps ? `<p class="frhelp">${st.w}승 ${st.d}무 ${st.l}패${st.mainPos ? ` · 주 출전 포지션 ${codeOf(st.mainPos)}` : ''}</p>` : st.goals || st.assists ? '' : '<p class="frhelp">아직 기록된 경기가 없습니다.</p>'}
            ${(st.games || []).length ? `<a class="ghost linkbtn" href="/matches.html#p/${encodeURIComponent(v)}">경기별 기록 보기</a>` : ''}`}`;
    };
    const id = openPl.id = (openPl.id || 0) + 1;
    plFrom = from;
    draw();
    $('plCard').hidden = false; document.body.style.overflow = 'hidden';
    $('pcClose').focus();
    const st = await fetch(statsUrl(v, 'latest')).then(r => (r.ok ? r.json() : null)).catch(() => null);
    if (id === openPl.id && !$('plCard').hidden) draw(st);      // 그새 다른 선수를 눌렀으면 버린다
  }
  function closePl() {
    $('plCard').hidden = true; document.body.style.overflow = '';
    if (plFrom && plFrom.isConnected) plFrom.focus();
    plFrom = null;
  }
  // ---------- 회비 이체 ----------
  let payFrom = null;
  function openPay(from) {
    const p = DUES && DUES.pay, d = p && [DUES, ...(DUES.past || [])].find(x => x.year === from.dataset.pay);
    if (!d || !d.me) return;
    payFrom = from; payOf = d.me;
    const phone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    $('payBody').innerHTML = `<h3 id="payTitle">${d.year}년 회비 이체</h3>
      <label class="payamt"><span>이체 금액</span><input id="payAmt" inputmode="numeric" autocomplete="off" value="${d.me.unpaid.toLocaleString('ko-KR')}"><em>원</em></label>
      <p class="payto"><b>${esc(p.bank)} ${esc(p.show)}</b><span>예금주 ${esc(p.holder)}</span></p>
      ${phone ? '<div class="paybtns"><button type="button" class="paybtn kakao" data-app="kakao"><img src="/pay/kakaopay.png" width="60" height="22" alt=""><span>카카오페이로 보내기</span></button><button type="button" class="paybtn toss" data-app="toss"><img src="/pay/toss.png" width="36" height="36" alt=""><span>토스로 보내기</span></button></div>' : ''}
      <button type="button" class="ghost" id="payCopy">계좌번호 복사</button>
      <p class="paymsg" id="payMsg" role="status">${phone ? '' : '카카오페이와 토스 버튼은 휴대폰에서 보입니다.'}</p>
      <p class="frhelp">${FR.md(d.asOf)}까지의 입금 내역을 기준으로 계산했습니다. 이후 이체하신 금액이 있으면 제외하고 보내 주세요. 이체하신 금액은 총무가 통장에서 확인한 뒤 반영합니다.</p>`;
    $('paySheet').hidden = false; document.body.style.overflow = 'hidden';
    $('payClose').focus();
  }
  function closePay() {
    $('paySheet').hidden = true; document.body.style.overflow = '';
    if (payFrom && payFrom.isConnected) payFrom.focus();
    payFrom = null;
  }
  async function copyAccount() {
    try { await navigator.clipboard.writeText(DUES.pay.account); return true; }
    catch (e) { return false; }
  }
  async function payClick(e) {
    if (e.target.id === 'paySheet' || e.target.id === 'payClose') return closePay();
    const say = t => { $('payMsg').textContent = t; };
    if (e.target.id === 'payCopy') return say(await copyAccount() ? '계좌번호를 복사했습니다. 사용하시는 은행 앱에 붙여 넣어 주세요.' : '복사하지 못했습니다. 위의 계좌번호를 길게 눌러 복사해 주세요.');
    const b = e.target.closest('[data-app]'); if (!b) return;
    const n = FR.payAmount($('payAmt').value, payOf.unpaid);
    if (!n) { say(`이체 금액은 1,000원부터 ${payOf.unpaid.toLocaleString('ko-KR')}원까지 입력할 수 있습니다.`); return $('payAmt').focus(); }
    copyAccount();                                     // 앱이 안 열려도 붙여 넣을 수 있게
    say('');
    location.href = FR.payLinks(DUES.pay, n)[b.dataset.app];
    setTimeout(() => { if (!document.hidden && !$('paySheet').hidden) say('앱이 열리지 않으면 「계좌번호 복사」를 눌러 은행 앱에서 이체해 주세요.'); }, 2500);
  }
  async function saveFoot(b) {
    const was = me.foot, foot = was === b.dataset.foot ? '' : b.dataset.foot;     // 다시 누르면 해제
    document.querySelectorAll('[data-foot]').forEach(x => { x.disabled = true; });
    try {
      await postJson('/api/board/positions' + keyQ(), { member: voter, footOnly: true, foot: foot || null, code: $('code').value.trim(), confirm: true });
      me.foot = foot;
      const m = (BOARD.members || []).find(x => x.v === voter); if (m) m.foot = foot || null;
      renderHome();
    } catch (e) {
      document.querySelectorAll('[data-foot]').forEach(x => { x.disabled = false; });
      $('footErr').textContent = e.message; $('footErr').hidden = false;
    }
  }
  const coachName = t => {
    const co = (BOARD.coaches || [])[t];
    return co && (typeof co === 'string' ? co : (co.label || co.v));
  };

  // 라인업을 이미지로 저장·공유 — 한 팀의 스타팅·후보·포메이션을 한 장에 담는다.
  function shareTeam(t) {
    if (!window.LU || !BOARD || t < 0) return;
    const f = (BOARD.formation || [])[t] || {};
    LU.openShare(LU.fromBoard(BOARD, t, f.pieces || {}, f.id || ''), true);
  }
  // 이번주 경기 전술판과 라커룸 참석 명단을 사진 한 장으로 복사한다. 어느 쪽에서 눌러도 같다 (단장 요청 2027-01-02)
  // 다음 일정이 자체전처럼 전술판이 없는 날이면 라커룸에서는 참석 명단만 담는다
  function copyPhoto(k) {
    const both = o => (o.list.length ? LU.renderRoom({ ...o, week: o, stamp: LK.stamp() }) : LU.renderWeek(o));
    if (k === 'week') { const o = ST.picture(); return o && LU.openPhoto({ title: o.title, draw: () => both(o), copy: true }); }
    const e = EVENTS.upcoming[0];
    const o = { title: e.title, sub: [FR.md(e.date), e.time, e.place, `참석 ${e.going.length}명`].filter(Boolean).join(' · '), list: e.going.map(p => ({ label: p.label, num: p.num })), stamp: LK.stamp() };
    LU.openPhoto({ title: `${e.title} 참석`, copy: true, draw: async () => {
      await ST.load();                                       // 방금 누른 참석까지 담는다
      const w = ST.picture(true);
      return w && w.id === e.id ? both(w) : LU.renderRoom(o);
    } });
  }

  // ---------- 관리자 ----------
  // 두 팀의 선수 구성·포메이션을 보고, 전 회원의 자리·주발을 고친다.
  // 팀을 뽑고 말을 옮기는 일은 보드(/board.html)의 총무 모드에서 한다 — 여기는 보고 고치는 곳이다.
  // 키는 투표 집계 화면·보드와 같은 sessionStorage('kitKey')를 쓴다. 한 번 넣으면 셋 다 열린다.
  async function adminCheck(k) {
    const r = await fetch('/api/board/admin/check?key=' + encodeURIComponent(k));
    if (!r.ok) throw new Error(r.status === 429
      ? '입력 가능 횟수를 초과했습니다. 15분 후 다시 시도해 주세요.' : '비밀번호가 맞지 않습니다.');
  }

  // 직책으로 들어온 관리 화면. 비밀번호 대신 key=me 를 보내고, 서버가 로그인한 분의 직책을 확인한다.
  function roleOpen(tab) {
    AKEY = 'me'; ADMIN_EDIT = false; adTab = tab;
    show('admin');
    window.scrollTo(0, 0);
    adminMain();
  }
  // 관리 화면에서 나간다. 직책으로 들어왔으면 내 메인으로 돌아간다.
  function adminLeave() {
    const mine = AKEY === 'me' && LOGIN && LOGIN.member;
    sset('kitKey', ''); AKEY = ''; resetFrames();
    if (mine) return enterByLogin();
    show('start'); window.scrollTo(0, 0);
  }
  // 이 탭을 볼 수 있나: 비밀번호나 회장이면 전부, 아니면 직책에 맞는 것만
  const TABCAP = { todo: 'approve', roster: 'members', cal: 'events', board: 'teams', kit: 'kit', dues: 'dues', idea: 'idea' };
  const canTab = t => AKEY !== 'me' || myCaps().includes('all') || myCaps().includes(TABCAP[t]);
  // 큰 메뉴 다섯 안에 작은 메뉴를 묶는다. 쓸 수 없는 것은 보이지 않는다 (총무 요청 2026-12-24).
  const MENU = [
    ['할 일', [['todo', '할 일']]],
    ['회원', [['roster', '회원 명부'], ['roles', '직책']]],
    ['경기·팀', [['cal', '일정·참석'], ['board', '팀 구성'], ['teams', '팀 보기'], ['pos', '포지션']]],
    ['유니폼', [['kit', '유니폼']]],
    ['소식·회비', [['posts', '글·영상'], ['dues', '회비'], ['idea', '건의함']]],
  ].map(([name, subs]) => ({ name, subs }));
  let adCount = 0;                        // 할 일 종류 수. 「할 일」을 열어 본 뒤에 메뉴에 붙는다
  let adAdd = '';                         // 「할 일」에서 명부에 넣으려고 고른 새 회원 이름

  async function adminOpen() {
    ADMIN_EDIT = false;
    show('admin');
    window.scrollTo(0, 0);
    $('adErr').hidden = true;
    const k = sget('kitKey');
    if (k && k !== 'me') {
      try { await adminCheck(k); AKEY = k; return adminMain(); } catch (e) { sset('kitKey', ''); }
    }
    AKEY = '';
    $('adLogin').hidden = false;
    $('adMain').hidden = $('adSide').hidden = $('adTabs').hidden = true;
    $('adTitle').textContent = '관리';
    $('adKey').value = '';
  }

  async function adminEnter() {
    const k = $('adKey').value.trim();
    if (!k) return;
    const btn = $('adEnter'); btn.disabled = true;
    try {
      await adminCheck(k);
      AKEY = k; sset('kitKey', k);
      $('adErr').hidden = true;
      await adminMain();
    } catch (e) {
      $('adErr').textContent = e.message;
      $('adErr').hidden = false;
    } finally { btn.disabled = false; }
  }

  async function adminMain() {
    $('adLogin').hidden = true;
    $('adMain').hidden = false;
    if (!CFG.roster.length) await readConfig().catch(() => {});      // 비밀번호로 들어왔으면 이제 이름을 받을 수 있다
    BOARD = await fetchBoard();
    renderAdmin();
  }

  function backToAdmin() {
    if (VIEW_AS) {                         // 회원 페이지를 대신 보다가 고친 것이면 그 페이지로 돌아간다
      ADMIN_EDIT = false;
      readMe();
      showHome();
      return;
    }
    ADMIN_EDIT = false;
    adTab = 'pos';
    show('admin');
    renderAdmin();
    window.scrollTo(0, 0);
  }

  function renderAdmin() {
    const menu = MENU.map(g => ({ name: g.name, subs: g.subs.filter(s => canTab(s[0])) })).filter(g => g.subs.length);
    const here = menu.find(g => g.subs.some(s => s[0] === adTab)) || menu[0];
    if (here && !here.subs.some(s => s[0] === adTab)) adTab = here.subs[0][0];
    const name = ((here && here.subs.find(s => s[0] === adTab)) || ['', '관리'])[1];
    $('adTitle').textContent = name;
    // PC: 왼쪽에 모든 메뉴를 펼친다. 폰: 위의 큰 메뉴와 그 아래 작은 메뉴로 나눈다.
    const num = k => (k === 'todo' && adCount ? `<em>${adCount}</em>` : '');
    $('adSide').hidden = false;
    $('adSide').innerHTML = '<p>한울타리 FC 관리</p>' + menu.map(g => `<div>${g.subs.length > 1 ? `<h3>${g.name}</h3>` : ''}${g.subs.map(([k, t]) =>
      `<button type="button" data-tab="${k}" class="${k === adTab ? 'on' : ''}"${k === adTab ? ' aria-current="page"' : ''}>${t}${num(k)}</button>`).join('')}</div>`).join('');
    $('adTabs').hidden = menu.length < 2;
    $('adTabs').innerHTML = menu.map(g => `<button type="button" data-tab="${g.subs[0][0]}" class="${g === here ? 'on' : ''}"${g === here ? ' aria-current="page"' : ''}>${g.subs.length === 1 ? g.subs[0][1] : g.name}${num(g.subs[0][0])}</button>`).join('');
    $('adSub').hidden = !here || here.subs.length < 2;
    $('adSub').innerHTML = here ? here.subs.map(([k, t]) => `<button type="button" data-tab="${k}" class="${k === adTab ? 'on' : ''}" aria-pressed="${k === adTab}">${t}</button>`).join('') : '';
    $('admin').dataset.tab = adTab;
    const full = AKEY !== 'me' || myCaps().includes('all');
    $('adLinks').hidden = !full;
    $('adToBoard').hidden = !['board', 'teams', 'pos'].includes(adTab);
    $('adToVote').hidden = adTab !== 'kit';
    const q = '?key=' + encodeURIComponent(AKEY), me = AKEY === 'me' && LOGIN ? LOGIN.me : null;
    $('adTodo').hidden = adTab !== 'todo';
    $('adBack').textContent = AKEY === 'me' ? '‹ 메인으로' : '‹ 처음으로';
    $('adRoster').hidden = adTab !== 'roster';
    $('adRoles').hidden = adTab !== 'roles';
    $('adKit').hidden = adTab !== 'kit';
    $('adCal').hidden = adTab !== 'cal';
    $('adPosts').hidden = adTab !== 'posts';
    $('adDues').hidden = adTab !== 'dues';
    $('adIdea').hidden = adTab !== 'idea';
    $('adTeams').hidden = adTab !== 'teams';
    $('adPos').hidden = adTab !== 'pos';
    $('adBoard').hidden = adTab !== 'board';
    if (adTab === 'board') { ensureAdFrame(); return; }
    if (adTab === 'todo') { MG.todo($('adTodo'), q, me, { go: (t, name) => { adTab = t; adAdd = name || ''; renderAdmin(); }, count: n => {
      adCount = n;
      document.querySelectorAll('#admin nav [data-tab=todo]').forEach(b => { const m = b.querySelector('em'); if (m) m.remove(); if (n) b.insertAdjacentHTML('beforeend', `<em>${n}</em>`); });
    } }); return; }
    if (adTab === 'roster') { const add = adAdd; adAdd = ''; MG.roster($('adRoster'), q, me, { view: adminViewMember, add }); return; }
    if (adTab === 'roles') { MG.roles($('adRoles'), q, me); return; }
    if (adTab === 'cal') { renderAdCal(); return; }
    if (adTab === 'posts') { postEdit = 0; renderAdPosts(); return; }
    if (adTab === 'dues') { renderAdDues(); return; }
    if (adTab === 'idea') { ideaUrl = ''; renderAdIdea(); return; }
    if (adTab === 'kit') { renderAdKit(); return; }        // 보드 정보가 없어도 열린다
    if (!BOARD) {
      $('adTeams').innerHTML = $('adPos').innerHTML =
        '<p class="note">보드 정보를 불러오지 못했습니다. 잠시 후 다시 열어 주세요.</p>';
      return;
    }
    if (adTab === 'teams') renderAdTeams();
    else renderAdPos();
  }

  // 등번호·사이즈 신청 현황. 명부에 옮겨 적을 표까지 여기서 뜬다 —
  // 이 서버는 명부를 모르니, 반영은 총무가 members.csv 에 붙여 넣는 것으로 끝낸다.
  async function renderAdKit() {
    const box = $('adKit');
    if (!box.dataset.ready) box.innerHTML = '<p class="note">불러오는 중…</p>';
    let j = null;
    try {
      const r = await fetch('/api/kit/admin/list?key=' + encodeURIComponent(AKEY));
      j = r.ok ? await r.json() : null;
    } catch (e) { j = null; }
    if (!j) { box.innerHTML = '<p class="note">등번호 신청 현황을 불러오지 못했습니다.</p>'; return; }
    ADKIT = j;
    const act = j.members.filter(m => m.active);
    const done = act.filter(m => m.asked);
    const left = act.filter(m => !m.asked);
    const kst = iso => new Date(iso).toLocaleString('ko-KR', {
      month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

    const rd = j.round, cnt = {};
    for (const m of done) cnt[m.size] = (cnt[m.size] || 0) + 1;
    const openForm = (act2, name) => `<form class="evform" data-round="${act2}">${act2 === 'new' ? '<label>유니폼 이름<input name="name" maxlength="30" autocomplete="off" placeholder="예) 2028 유니폼" required></label>' : ''}
      <label>마감 <small>비워 두면 직접 마감할 때까지 신청을 받습니다</small><input name="deadline" type="datetime-local"></label>
      <p class="err" role="alert" hidden></p><button type="submit" class="primary">${name}</button></form>`;
    let html = `<section class="frcard"><header><h3>${esc(rd.name)} 신청</h3><span>${j.open ? '받는 중' : '닫힘'}</span></header>
      <p class="frhelp">활동 회원 ${act.length}명 중 <b>${done.length}명</b>이 신청했습니다.${j.open ? (j.deadline ? ` ${kst(j.deadline)}에 닫힙니다.` : ' 직접 마감할 때까지 신청을 받습니다.') : ' 닫혀 있는 동안 회원은 등번호를 변경할 수 없습니다.'}</p>
      ${done.length ? `<dl class="kitsum">${KN.SIZES.filter(s => cnt[s.id]).map(s => `<div><dt>${esc(s.name)}</dt><dd>${cnt[s.id]}</dd></div>`).join('')}</dl>` : ''}
      ${j.open ? '<button type="button" class="ghost" data-round-act="close">신청 닫기</button>' : ''}
      <p class="err" role="alert" id="adKitErr" hidden></p></section>`;
    if (!j.open) html += `<details class="mgmore"${''}><summary>새 유니폼 신청 열기</summary>${openForm('new', '신청 열기')}</details>
      <details class="mgmore"><summary>${esc(rd.name)} 신청 다시 열기</summary>${openForm('open', '다시 열기')}</details>
      <details class="mgmore"${rd.extra.length ? ' open' : ''}><summary>개별 신청 열기</summary><div class="evform"><p class="frhelp">중도 가입 회원에게 7일 동안 신청을 열어 드립니다.</p>
        ${rd.extra.length ? `<ul class="mgrows">${rd.extra.map(x => `<li><p class="mgwho"><b>${esc(x.label)}</b> ${kst(x.until)}까지</p><div class="mgacts"><button type="button" class="ghost" data-round-act="disallow" data-v="${esc(x.v)}">닫기</button></div></li>`).join('')}</ul>` : ''}
        <label>회원<select id="adKitAllow"><option value="">선택해 주세요</option>${j.members.filter(m => m.active && !rd.extra.some(x => x.v === m.v)).map(m => `<option value="${esc(m.v)}">${esc(m.label)}</option>`).join('')}</select></label></div></details>`;
    if (j.winner) html += `<p class="note">투표 1위 · ${esc(j.winner.name)} (${j.winner.voters}명 참여)</p>`;
    if (j.clash && j.clash.length)
      html += `<p class="kitwarn">중복된 등번호가 있습니다 — ${j.clash
        .map(c => `${c.number}번 (${c.who.map(esc).join(', ')})`).join(' · ')}.<br>명부를 확인해 주세요.</p>`;
    html += '<h3 class="sub">회원별</h3><div class="kitlist">' + j.members.map(m => {
      const n = m.number != null ? m.number : m.base;
      const how = m.asked ? `신청 · ${m.at ? kst(m.at) : ''}`
        : n != null ? '기존 번호 (신청 전)' : '번호 없음';
      return `<div class="kitrow${m.active ? '' : ' off'}">
        <span class="kn${n == null ? ' none' : ''}">${n == null ? '—' : n}</span>
        <span class="who">${esc(m.label)}<small>${m.active ? '활동' : '휴면'} · ${esc(how)}${
        m.note ? ` · ${esc(m.note)}` : ''}</small></span>
        <span class="ks">${m.size ? esc(sizeName(m.size))
          : m.baseSize ? `${esc(sizeName(m.baseSize))}<small>명부</small>` : '—'}</span>
        ${m.flagged ? '<span class="flag">번호 확인</span>' : ''}</div>`;
    }).join('') + '</div>';
    html += `<p class="note">미신청 활동 회원 ${left.length}명${
      left.length ? ' · ' + left.map(m => esc(m.label)).join(', ') : ''}</p>`;
    html += '<button type="button" class="ghost" id="adKitCopy">명부 보정에 붙여 넣을 줄 복사하기</button>';
    box.innerHTML = html;
    box.dataset.ready = '1';
  }

  async function kitRound(body) {
    try { await postJson('/api/kit/admin/round?key=' + encodeURIComponent(AKEY), body); await renderAdKit(); }
    catch (e) { $('adKitErr').textContent = e.message; $('adKitErr').hidden = false; $('adKitErr').scrollIntoView({ block: 'center' }); }
  }

  // members/adjustments.csv 에 그대로 붙여 넣을 줄로 내보낸다.
  // members.csv 는 build_master.py 가 다시 만드는 파일이라 직접 고치면 다음 실행에 사라진다 —
  // 보정 파일에 남겨야 「왜 그 번호인지」도 같이 남는다.
  // 이미 명부와 같은 값이면 빼둔다. 바뀐 것만 붙여 넣으면 된다.
  async function copyAdKit() {
    if (!ADKIT) return;
    const today = new Date().toISOString().slice(0, 10);
    const esc2 = s => (/[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    const rows = [];
    for (const m of ADKIT.members) {
      if (m.number == null) continue;
      const why = `${ADKIT.round.name} 신청 (${today})${m.note ? ' — ' + m.note : ''}`;
      if (m.number !== m.base) rows.push(['number', m.v, m.number, esc2(why)].join(','));
      if (m.size && m.size !== m.baseSize) rows.push(['size', m.v, m.size, esc2(why)].join(','));
    }
    const text = rows.join('\n');
    const btn = $('adKitCopy');
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = rows.length
        ? `복사했습니다 (${rows.length}줄 — adjustments.csv 에 붙여 넣어 주세요)`
        : '명부와 달라진 것이 없습니다';
    } catch (e) {
      // 클립보드가 막힌 브라우저 — 눌러서 복사할 수 있게 그냥 펼쳐 둔다
      const pre = document.createElement('textarea');
      pre.className = 'adinput';
      pre.rows = 8;
      pre.value = text;
      btn.replaceWith(pre);
      pre.select();
    }
  }

  function renderAdTeams() {
    const b = BOARD;
    const phase = ({ setup: '팀 구성 전', draft: '팀 구성 중', review: '확정 대기', done: '확정됨' })[b.phase] || b.phase;
    const seg = [0, 1].map(i => {
      const co = coachName(i);
      return `<button type="button" data-t="${i}" class="${adTeam === i ? 'on' : ''}">
        ${esc((b.names || [])[i] || (i ? 'B팀' : 'A팀'))}${co ? ' · ' + esc(co) : ''}
        <small>${((b.teams || [])[i] || []).length}명</small></button>`;
    }).join('');
    const tp = teamParts(adTeam, null, true);
    let body;
    if (!tp.list.length) {
      body = '<p class="note">아직 이 팀에 선택된 선수가 없습니다.</p>';
    } else {
      body = (tp.hasField
        ? `<div class="lkframe alone"><div class="fpitch lkboard" id="adField">${tp.field}</div></div>
           <p class="note">${tp.f.note ? '감독 메모 — ' + esc(tp.f.note) : '포메이션 ' + esc(tp.f.id || '')}</p>`
        : '<p class="note">감독이 아직 포메이션을 게시하지 않았습니다. 팀원만 보여드립니다.</p>') +
        `<button type="button" class="ghost" data-share="1">사진 복사</button>
         <h3 class="sub">팀원 ${tp.list.length}명${tp.hasField ? ' <span class="sleg"><i class="sdot on"></i>스타팅</span>' : ''}</h3>
         <ul class="tmlist lklist boxed">${tp.listHtml}</ul>`;
    }
    $('adTeams').innerHTML =
      `<p class="note">현재 단계 — <b>${phase}</b> · 활동 ${(b.members || []).filter(m => m.active).length}명 중
        ${((b.teams || [])[0] || []).length + ((b.teams || [])[1] || []).length}명이 팀에 선택됨</p>
       <div class="adseg" id="adSeg">${seg}</div>${body}`;
    if (tp.hasField && window.LU) requestAnimationFrame(() => LU.decoratePitch($('adField'), BOARD, adTeam, tp.f.pieces, 'member'));
  }

  // 포지션 관리 — 선수 아이콘을 눌러 고친다. 보드의 「내 포지션」 화면과 같은 규칙이다:
  //   활동은 밝게(주 포지션 묶음 색), 아직 안 적은 활동 회원은 점선, 휴면은 어둡게.
  const FOOT_SHORT = { R: '오른발', L: '왼발', B: '양발' };
  // 한 분에 한 줄: 이름, 고른 자리(앞이 1순위), 주발
  const adRow = m => `<li><button type="button" class="admem${m.active ? '' : ' off'}" data-v="${esc(m.v)}" aria-label="${esc(m.label)} 포지션 수정">
      <b>${esc(m.label)}${m.active ? '' : '<small>휴면</small>'}</b>
      <span>${m.pos && m.pos.length ? m.pos.map(codeOf).join(' · ') : '<em>미입력</em>'}${m.pos && FOOT_SHORT[m.foot] ? `<small>${FOOT_SHORT[m.foot]}</small>` : ''}</span><i>›</i></button></li>`;

  function renderAdPos() {
    const ms = BOARD.members || [];
    const act = ms.filter(m => m.active), off = ms.filter(m => !m.active);
    const filled = act.filter(m => m.pos).length;
    const list = ms.filter(m => adShow === 'all' || (adShow === 'act' ? m.active : !m.active))
      .sort((a, b) => (b.active - a.active) || (!!(a.pos && a.pos.length) - !!(b.pos && b.pos.length)) || a.label.localeCompare(b.label, 'ko'));
    $('adPos').innerHTML =
      `<p class="note">이름을 누르면 포지션과 주발을 수정할 수 있습니다. 미입력 회원이 먼저 표시됩니다.</p>
       <div class="adprog">활동 ${act.length}명 중 <b>${filled}명</b>이 입력했습니다
         <div class="adbar"><i style="width:${act.length ? Math.round(filled / act.length * 100) : 0}%"></i></div></div>
       <div class="mgchips adshow" id="adShow" role="group" aria-label="보기">
         <button type="button" data-s="all" class="${adShow === 'all' ? 'on' : ''}">전체 ${ms.length}</button>
         <button type="button" data-s="act" class="${adShow === 'act' ? 'on' : ''}">활동 ${act.length}</button>
         <button type="button" data-s="off" class="${adShow === 'off' ? 'on' : ''}">휴면 ${off.length}</button>
       </div>
       ${list.length ? `<ul class="adrows">${list.map(adRow).join('')}</ul>`
        : '<p class="note">조건에 맞는 회원이 없습니다.</p>'}`;
  }

  function adminEdit(v) {
    const m = (BOARD.members || []).find(x => x.v === v);
    if (!m) return;
    ADMIN_EDIT = true;
    voter = v;
    me = { pos: (m.pos || []).slice(), foot: m.foot || '' };
    showPlayer();
  }

  // ---------- 회원 페이지의 탭 · 감독 ----------
  // 각 회원은 자기 페이지(대시보드)를 갖고, 자체전 감독이면 「감독」 탭이 하나 더 생긴다.
  // 감독 탭은 보드(/board.html)를 임베드한다 — 선수 뽑기·최종 확정·포메이션 화면을 다시 만들지
  // 않고 같은 규칙·같은 화면을 쓴다. 감독 인증은 로그인에서 끝났으니 sessionStorage 로 넘겨
  // 한 번 더 묻지 않는다 (board.js 가 boardCoach 를 읽는다).
  const coachId = c => (c ? (typeof c === 'string' ? c : c.v) : '');
  // 감독이거나 위임받은 팀. 위임받은 회원에게도 「감독」 탭이 생긴다.
  const coachTeamOf = v => {
    if (!BOARD || !BOARD.coaches) return -1;
    const c = BOARD.coaches.findIndex(x => coachId(x) === v);
    if (c >= 0) return c;
    const dl = BOARD.delegates || [[], []];
    return dl[0].some(x => coachId(x) === v) ? 0 : dl[1].some(x => coachId(x) === v) ? 1 : -1;
  };
  const isDelegateV = v => coachTeamOf(v) >= 0 && !BOARD.coaches.some(x => coachId(x) === v);

  function setHomeTab(t, quiet) {
    if (t === 'coach' && coachTeamOf(voter) < 0) t = 'me';
    homeTab = t;
    $('mTabs').hidden = t !== 'coach';        // 감독 화면에서만 「‹ 홈」 줄이 보인다
    document.querySelectorAll('#mTabs button').forEach(b => b.classList.toggle('on', b.dataset.m === t));
    $('mMe').hidden = t !== 'me';
    $('mCoach').hidden = t !== 'coach';
    $('frTabs').hidden = t === 'coach';
    if (t === 'coach') ensureCoachFrame();
    if (!quiet) window.scrollTo(0, 0);
  }

  // 같은 회원·같은 보기면 다시 불러오지 않는다. 사람이 바뀌면 새로 연다.
  function ensureCoachFrame() {
    const fr = $('coachFrame');
    const key = (VIEW_AS ? 'a:' : 'c:') + voter;
    if (fr.dataset.k === key) return;
    const q = new URLSearchParams({ embed: '1', tab: BOARD && BOARD.phase === 'done' ? 'form' : 'draft' });
    let verified = true;
    if (VIEW_AS) {
      // 총무 열쇠로 연다. 감독 로그인은 지우고, 그 감독의 팀을 먼저 보여준다.
      sset('kitKey', AKEY);
      sset('boardCoach', '');
      const t = coachTeamOf(voter);
      if (t >= 0) q.set('team', t);
    } else {
      const code = $('code').value.trim();
      verified = !!CFG.login || /^\d{4}$/.test(code);     // 구글 로그인이면 보드가 쿠키로 확인한다
      sset('boardCoach', verified && !CFG.login ? JSON.stringify({ name: voter, code }) : '');
    }
    $('coachNote').hidden = verified;
    fr.dataset.k = key;
    fr.src = '/board.html?' + q.toString();
  }

  // 로그아웃·사람 바꾸기: 이 탭에 남은 감독·총무 인증과 임베드를 비운다.
  function resetFrames() {
    VIEW_AS = false; ADMIN_EDIT = false; homeTab = 'me';
    sset('boardCoach', '');
    for (const id of ['coachFrame', 'adFrame']) {
      const f = $(id);
      f.dataset.k = '';
      if (f.getAttribute('src')) f.src = 'about:blank';
    }
  }

  // ---------- 총무: 모든 회원 페이지 · 감독 보드 ----------
  async function adminViewMember(v) {
    VIEW_AS = true; ADMIN_EDIT = false; voter = v; homeTab = 'me';
    sset('kitKey', AKEY);
    pick = { number: null, size: '', note: null };   // 다른 회원을 열었으니 내 선택은 버린다
    const [mv, b, k] = await Promise.all([fetchMine(), fetchBoard(), fetchKit()]);
    if (b) BOARD = b;
    MYVOTE = mv && mv !== 'badcode' ? mv : null;
    readMe();
    readKit(k);
    showHome();
  }

  async function adminReturn() {
    resetFrames();
    adTab = 'roster';
    show('admin');
    await adminMain();
    window.scrollTo(0, 0);
  }

  // 총무의 「감독 보드」 — 두 팀을 모두 보고 대신 조작한다. 감독 로그인은 지운다.
  function ensureAdFrame() {
    const fr = $('adFrame');
    if (fr.dataset.k === '1') return;
    sset('kitKey', AKEY);
    sset('boardCoach', '');
    fr.dataset.k = '1';
    fr.src = '/board.html?embed=1&tab=' + (BOARD && BOARD.phase === 'done' ? 'form' : 'draft');
  }

  // 투표 화면으로. 전에 고른 것이 있으면 그 위에서 고치게 한다.
  function toChoose() {
    if (CFG.open === false) return;        // 마감된 투표는 들어가지 않는다 (총무 요청 2026-10-28)
    picks = (MYVOTE && MYVOTE.picks ? MYVOTE.picks : []).slice(0, need());
    paint();
    show('choose');
    window.scrollTo(0, 0);
  }

  // ---------- 디자인 고르기 ----------
  function buildGrid() {
    $('grid').innerHTML = CFG.kits.map((k, i) => `
      <div class="card" data-id="${k.id}" data-i="${i}">
        <div class="pic">
          <img src="/kits/${k.id}.jpg?v=${V}" alt="${k.name}" loading="lazy" decoding="async">
          <span class="rank"></span>
          <button type="button" class="mag" data-zoom="${i}" aria-label="${k.name} 크게 보기">⤢</button>
        </div>
        <span class="cname">${k.name}</span>
      </div>`).join('');
    paint();
  }

  function toggle(id) {
    const at = picks.indexOf(id);
    if (at >= 0) picks.splice(at, 1);
    else if (picks.length < need()) picks.push(id);
    else {                      // 다 찼으면 가장 먼저 고른 것을 내보낸다
      picks.shift(); picks.push(id);
    }
    paint();
  }

  function paint() {
    for (const c of document.querySelectorAll('#grid .card')) {
      const at = picks.indexOf(c.dataset.id);
      c.classList.toggle('on', at >= 0);
      c.querySelector('.rank').textContent = at >= 0 ? at + 1 : '';
    }
    $('pickCount').textContent = `${picks.length} / ${need()}`;
    $('slots').innerHTML = Array.from({ length: need() }, (_, i) => {
      const k = BY[picks[i]];
      return `<span class="slot${k ? ' filled' : ''}">${i + 1}. ${k ? k.name : '—'}</span>`;
    }).join('');
    $('submit').disabled = picks.length !== need();
    $('submit').textContent = picks.length === need()
      ? '제출하기' : `${need() - picks.length}개 더 선택해 주세요`;
    if (!$('zoom').hidden) paintZoom();
  }

  // ---------- 크게 보기 ----------
  function openZoom(i) {
    zi = i; $('zoom').hidden = false;
    document.body.style.overflow = 'hidden';
    paintZoom();
  }
  function closeZoom() { $('zoom').hidden = true; document.body.style.overflow = ''; }
  function paintZoom() {
    const k = CFG.kits[zi];
    $('zimg').src = `/kits/lg/${k.id}.jpg?v=${V}`;
    $('zimg').alt = k.name;
    $('zname').textContent = k.name;
    const on = picks.includes(k.id);
    $('zpick').textContent = on ? `해제 (${picks.indexOf(k.id) + 1}순위)` : '선택';
    $('zpick').classList.toggle('on', on);
  }
  const step = d => { zi = (zi + d + CFG.kits.length) % CFG.kits.length; paintZoom(); };

  // ---------- 제출 ----------
  // 번호가 다르면 막지 않고 한 번 되묻는다. 그래도 다르면 그대로 받고 번호만 남긴다.
  async function submit(force) {
    const btn = force === undefined ? $('submit') : $('reSubmit');
    btn.disabled = true;
    const was = btn.textContent;
    btn.textContent = '보내는 중…';
    try {
      const code = ($('recheck').hidden ? $('code').value : $('recode').value).trim();
      const r = await fetch('/api/vote', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ voter, picks, code, confirm: force === true }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || '제출에 실패했습니다.');
      if (j.mismatch) {                 // 저장 안 됨 — 번호를 다시 묻는다
        $('recode').value = code;
        $('reMsg').textContent = '입력하신 번호가 명부와 다릅니다. 다시 확인해 주세요.';
        $('recheck').hidden = false;
        document.body.style.overflow = 'hidden';
        btn.disabled = false; btn.textContent = was;
        $('recode').focus();
        return;
      }
      $('recheck').hidden = true;
      document.body.style.overflow = '';
      $('doneLead').textContent = `${need()}개를 제출하셨습니다.`;
      $('mylist').innerHTML = picks.map((id, i) => `
        <div class="mine">
          <b>${i + 1}순위</b>
          <img src="/kits/${id}.jpg?v=${V}" alt="">
          <span>${BY[id].name}</span>
        </div>`).join('');
      $('doneMsg').textContent =
        `지금까지 ${j.voters}명이 투표했습니다. 창을 닫아도 됩니다.`;
      MYVOTE = { voted: true, picks: picks.slice(), at: new Date().toISOString(), canEdit: true };
      show('done'); window.scrollTo(0, 0);
    } catch (e) {
      btn.textContent = was;
      btn.disabled = false;
      alert(e.message);
    }
  }

  // ---------- 이벤트 ----------
  $('q').addEventListener('input', buildNames);
  $('names').addEventListener('click', e => {
    const b = e.target.closest('.nm'); if (b) pickName(b.dataset.v);
  });
  $('pinBack').addEventListener('click', () => { show('start'); window.scrollTo(0, 0); });
  $('keypad').addEventListener('click', e => {
    const b = e.target.closest('button[data-k]'); if (!b) return;
    tapKey(b.dataset.k);
  });
  $('pinSkip').addEventListener('click', () => { MYVOTE = null; afterLogin(); });

  // 등번호·사이즈
  $('nbWinner').addEventListener('click', openKitZoom);
  $('kzClose').addEventListener('click', closeKitZoom);
  // 그림 말고 어디를 눌러도 닫힌다 — 닫는 법을 찾느라 헤매지 않게
  $('kzoom').addEventListener('click', e => { if (e.target.id !== 'kzImg') closeKitZoom(); });
  $('nbSizes').addEventListener('click', e => {
    const b = e.target.closest('button[data-s]'); if (!b) return;
    pick.size = pick.size === b.dataset.s ? '' : b.dataset.s;   // 다시 누르면 해제
    renderKit();
  });
  $('nbGrid').addEventListener('click', e => {
    const b = e.target.closest('.num'); if (!b) return;
    tapNumber(+b.dataset.n, b.dataset.lock === '1', (b.querySelector('i') || {}).textContent || '');
  });
  const takeBig = () => {
    const el = $('nbBig');
    let n;
    try { n = KN.cleanNumber(el.value); } catch (err) {
      $('nbErr').textContent = err.message; $('nbErr').hidden = false; return;
    }
    if (KIT && KIT.taken[n]) {
      $('nbErr').textContent = `${n}번은 ${KIT.taken[n].join(' ')} 님이 사용하고 있어 선택할 수 없습니다.`;
      $('nbErr').hidden = false;
      return;
    }
    el.value = '';
    $('nbErr').hidden = true;
    pick.number = n;
    renderKit();
  };
  $('nbBigAdd').addEventListener('click', takeBig);
  $('nbBig').addEventListener('keydown', e => { if (e.key === 'Enter') takeBig(); });
  $('nbSave').addEventListener('click', () => saveKit());
  $('nbSkip').addEventListener('click', () => {
    stopKitPoll();
    if (ADMIN_EDIT) backToAdmin(); else showHome();
  });

  $('adminLink').addEventListener('click', e => { e.preventDefault(); adminOpen(); });
  $('adBack').addEventListener('click', () => { if (AKEY === 'me') return adminLeave(); show('start'); window.scrollTo(0, 0); });
  $('adEnter').addEventListener('click', adminEnter);
  $('adKey').addEventListener('keydown', e => { if (e.key === 'Enter') adminEnter(); });
  $('adOut').addEventListener('click', adminLeave);
  $('mgBox').addEventListener('click', e => {
    const b = e.target.closest('[data-mg]'); if (!b) return;
    roleOpen(b.dataset.mg);
  });
  for (const id of ['adTabs', 'adSub', 'adSide']) $(id).addEventListener('click', e => {
    const b = e.target.closest('button[data-tab]'); if (!b) return;
    adTab = b.dataset.tab; renderAdmin(); window.scrollTo(0, 0);
  });
  $('adKit').addEventListener('click', e => {
    if (e.target.closest('#adKitCopy')) return copyAdKit();
    const b = e.target.closest('[data-round-act]'); if (!b) return;
    if (b.dataset.roundAct === 'close' && !window.confirm('신청을 닫으시겠습니까? 닫으면 회원은 등번호와 사이즈를 변경할 수 없습니다. 다시 열 수 있습니다.')) return;
    kitRound({ act: b.dataset.roundAct, member: b.dataset.v });
  });
  $('adKit').addEventListener('change', e => { if (e.target.id === 'adKitAllow' && e.target.value) kitRound({ act: 'allow', member: e.target.value }); });
  $('adKit').addEventListener('submit', e => {
    e.preventDefault();
    const f = e.target;
    sendForm(f, async v => {
      // 고른 시각은 이 기기의 시각이다. 서버는 다른 시간대에서 돌아서 표준시로 바꿔 보낸다
      await postJson('/api/kit/admin/round?key=' + encodeURIComponent(AKEY), { act: f.dataset.round, name: v.name, deadline: v.deadline ? new Date(v.deadline).toISOString() : '' });
    }).then(ok => { if (ok) renderAdKit(); });
  });
  $('adTeams').addEventListener('click', e => {
    if (e.target.closest('[data-share]')) return shareTeam(adTeam);
    const b = e.target.closest('button[data-t]'); if (!b) return;
    adTeam = +b.dataset.t; renderAdmin();
  });
  $('adPos').addEventListener('click', e => {
    const s = e.target.closest('#adShow button[data-s]');
    if (s) { adShow = s.dataset.s; renderAdPos(); return; }
    const b = e.target.closest('.admem'); if (!b) return;
    adminEdit(b.dataset.v);
  });

  $('grid').addEventListener('click', e => {
    const mag = e.target.closest('.mag');
    if (mag) { e.stopPropagation(); return openZoom(+mag.dataset.zoom); }
    const c = e.target.closest('.card');
    if (c) toggle(c.dataset.id);
  });

  $('zclose').addEventListener('click', closeZoom);
  $('zprev').addEventListener('click', () => step(-1));
  $('znext').addEventListener('click', () => step(1));
  $('zpick').addEventListener('click', () => toggle(CFG.kits[zi].id));
  $('zoom').addEventListener('click', e => { if (e.target.id === 'zoom') closeZoom(); });
  document.addEventListener('keydown', e => {
    if (!$('kzoom').hidden && e.key === 'Escape') return closeKitZoom();
    if ($('zoom').hidden) return;
    if (e.key === 'Escape') closeZoom();
    if (e.key === 'ArrowLeft') step(-1);
    if (e.key === 'ArrowRight') step(1);
  });

  $('submit').addEventListener('click', () => submit());
  $('reSubmit').addEventListener('click', () => submit());
  $('reForce').addEventListener('click', () => submit(true));
  $('reCancel').addEventListener('click', () => {
    $('recheck').hidden = true; document.body.style.overflow = '';
  });
  $('recode').addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
  $('again').addEventListener('click', () => { show('choose'); window.scrollTo(0, 0); });
  // 투표를 마치면 자리를 아직 안 적은 분은 그리로, 다 한 분은 대시보드로
  $('toHome').addEventListener('click', () => { if (me.pos.length) showHome(); else showPlayer(); });

  $('pitch').addEventListener('click', e => {
    const b = e.target.closest('.zone'); if (!b) return;
    const id = b.dataset.p, at = me.pos.indexOf(id);
    if (at >= 0) me.pos.splice(at, 1);
    else { if (me.pos.length >= C.MAX_POS) me.pos.shift(); me.pos.push(id); }
    $('plErr').hidden = true;
    buildPitch();
  });
  $('feet').addEventListener('click', e => {
    const b = e.target.closest('.foot'); if (!b) return;
    me.foot = me.foot === b.dataset.f ? '' : b.dataset.f;   // 다시 누르면 해제
    buildFeet();
  });
  $('plSave').addEventListener('click', savePlayer);
  document.addEventListener('click', e => { const b = e.target.closest('[data-pl]'); if (b && BOARD) openPl(b.dataset.pl, b); });
  document.addEventListener('click', e => { const b = e.target.closest('[data-pay]'); if (b) openPay(b); });
  $('paySheet').addEventListener('click', payClick);
  $('payBody').addEventListener('input', e => { if (e.target.id === 'payAmt') { const n = Number(e.target.value.replace(/\D/g, '')); e.target.value = n ? n.toLocaleString('ko-KR') : ''; } });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('paySheet').hidden) closePay(); });
  $('plCard').addEventListener('click', e => { if (e.target.id === 'plCard' || e.target.id === 'pcClose') closePl(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('plCard').hidden) closePl(); });
  $('plSkip').addEventListener('click', () => { if (ADMIN_EDIT) backToAdmin(); else { readMe(); showHome(); } });
  $('evBox').addEventListener('click', e => {
    const b = e.target.closest('.evbtn'); if (b) return replyEvent(b);
    if (e.target.closest('[data-tab="room"]')) openSec('room');          // 누가 나오는지
  });
  $('home').addEventListener('click', foldClick);
  $('calBox').addEventListener('click', e => {
    const ev = e.target.closest('.evbtn'); if (ev) return replyEvent(ev);
    const m = e.target.closest('[data-ym]'); if (m) { cal.ym = m.dataset.ym; return renderHome(); }
    const d = e.target.closest('[data-date]'); if (!d) return;
    cal.sel = cal.sel === d.dataset.date ? '' : d.dataset.date;
    renderHome();
    if (cal.sel) $('calDay').scrollIntoView({ block: 'nearest' });
  });
  $('newsBox').addEventListener('click', e => {
    const p = e.target.closest('[data-post]');
    if (p) { openPost = +p.dataset.post; openSec('event'); const el = $('post' + openPost); if (el) el.scrollIntoView({ block: 'center' }); return; }
    const t = e.target.closest('[data-tab]'); if (t) openSec(t.dataset.tab);
  });
  $('frTabs').addEventListener('click', e => { const b = e.target.closest('button[data-tab]'); if (b) openSec(b.dataset.tab); });
  $('adCal').addEventListener('click', e => {
    const b = e.target.closest('button[data-act]'); if (b) adEvent(b);
  });
  $('adCal').addEventListener('submit', e => {
    e.preventDefault();
    if (e.target.id === 'evPlan') return savePlan(e.target);
    if (e.target.id !== 'evWeekly') return saveEvent(e.target);
    sendForm(e.target, v => evPost('admin/weekly', v)).then(ok => { if (ok) renderAdCal(); });
  });
  $('adCal').addEventListener('change', e => {
    if (e.target.name === 'kind') evTitleLabel();
    if (e.target.matches('.evslot select')) EV.slotKind(e.target);
  });
  $('adCal').addEventListener('input', e => {
    if (!e.target.closest('.evslot')) return;
    $('evPlanBox').dataset.dirty = '1';
    $('evPlan').querySelectorAll('.primary').forEach(b => { b.textContent = '계획 저장'; });
  });
  $('cards').addEventListener('click', e => {
    const ft = e.target.closest('[data-foot]'); if (ft) return saveFoot(ft);
    const x = e.target.closest('[data-pic],[data-st],[data-season],[data-ideadel],[data-pact],[data-post],[data-team],[data-share],[data-tab],[data-weeks],[data-flow],[data-rv],[data-fill],[data-sc],.frthumb,[data-go]'); if (!x) return;
    const d = x.dataset;
    if (d.pic) return copyPhoto(d.pic);
    if (d.st) return ST.click(x);
    if (d.season) return seasonPick(x);
    if (d.ideadel) return delIdea(x);
    if (d.flow) return flowAct(x);
    if (d.rv) return rvAct(x);
    if (d.fill) return openScenes(x);
    if (d.sc) return sceneAct(x);
    if (d.pact) return postAct(x);
    if (d.post) return togglePost(+d.post);
    if (d.team) { teamSeg = +d.team; return renderHome(); }
    if (d.share) return shareTeam(+d.share);
    if (d.tab) return openSec(d.tab);
    if (d.weeks) { vidWeeks = +d.weeks; return renderHome(); }
    if (x.matches('.frthumb')) return playVideo(x, +x.dataset.t || 0);
    const b = x;
    if (b.dataset.go === 'vote') toChoose();
    if (b.dataset.go === 'kit') { ADMIN_EDIT = VIEW_AS; showNumbers(); }
    if (b.dataset.go === 'player') { ADMIN_EDIT = VIEW_AS; showPlayer(); }
    if (b.dataset.go === 'coach') setHomeTab('coach');
    if (b.dataset.go === 'board') roleOpen('board');
  });
  // 상대 이름은 적는 동안 다시 그리지 않고 담아만 두고, 다 적으면 버튼을 새로 그린다
  $('cards').addEventListener('input', e => {
    if (!e.target.matches('[data-rvopp]')) return;
    const k = e.target.closest('.rvgame').dataset.k, dr = RVUI.draft[k] || {};
    RVUI.draft[k] = { ...dr, fields: { ...dr.fields, opponent: e.target.value } };
    const g = RV.seen(REVIEW, rvGame(k), RVUI.draft[k]);
    for (const b of e.target.closest('.rvgame').querySelectorAll('.rvbar button')) b.disabled = b.dataset.rv === 'publish' && !!RV.lack(g);
  });
  $('cards').addEventListener('change', e => ST.change(e.target));
  $('cards').addEventListener('toggle', e => { if (e.target.matches('.stmore')) ST.more(e.target.open); if (e.target.matches('.rvmonths')) RVUI.months = e.target.open; }, true);
  window.addEventListener('beforeunload', e => { if (ST.dirty() || Object.values(RVUI.draft).some(d => !RV.empty(d))) e.preventDefault(); });
  $('cards').addEventListener('submit', e => { e.preventDefault(); if (e.target.id === 'postForm') savePost(e.target); if (e.target.id === 'vidForm') saveVideo(e.target); if (e.target.id === 'ideaForm') addIdea(e.target); });
  $('adPosts').addEventListener('click', e => {
    const x = e.target.closest('[data-pact],[data-post]'); if (!x) return;
    if (x.dataset.pact) return postAct(x);
    togglePost(+x.dataset.post);
  });
  $('adPosts').addEventListener('submit', e => {
    e.preventDefault();
    const f = e.target;
    if (f.id === 'postForm') savePost(f);
    if (f.id === 'vidForm') saveVideo(f);
    if (f.id === 'rulesForm') sendForm(f, v => postJson('/api/posts/admin/rules?key=' + encodeURIComponent(AKEY), v)).then(ok => { if (ok) renderAdPosts(); });
  });
  $('adIdea').addEventListener('submit', async e => {
    e.preventDefault();
    if (await sendForm(e.target, v => postJson('/api/ideas/admin/decide' + ideaQ(), { ...v, id: +e.target.dataset.idea }))) renderAdIdea();
  });
  $('adIdea').addEventListener('click', e => { const b = e.target.closest('[data-idealink]'); if (b) ideaLink(b); });
  $('adDues').addEventListener('submit', e => { e.preventDefault(); if (e.target.id === 'payForm') savePay(e.target); else uploadDues(e.target); });
  $('adDues').addEventListener('click', async e => {
    if (e.target.id === 'payOff' && window.confirm('회원 화면에서 「이체하기」 버튼을 삭제합니다. 저장한 계좌도 삭제됩니다.')) {
      try { await postJson('/api/dues/admin/pay?key=' + encodeURIComponent(AKEY), { remove: true }); renderAdDues(); } catch (x) { window.alert(x.message); }
      return;
    }
    const year = e.target.dataset.dueclear;
    if (!year || !window.confirm(`서버에 등록한 ${year}년 회비 내역을 삭제합니다. 장부는 그대로입니다.`)) return;
    try { await postJson('/api/dues/admin/clear?key=' + encodeURIComponent(AKEY), { year }); renderAdDues(); } catch (x) { window.alert(x.message); }
  });
  $('todo').addEventListener('click', e => {
    const b = e.target.closest('[data-go]'); if (!b) return;
    if (b.dataset.go === 'vote') toChoose();
    if (b.dataset.go === 'kit') showNumbers();
    if (b.dataset.go === 'player') showPlayer();
    if (b.dataset.go === 'coach') setHomeTab('coach');
    if (b.dataset.go === 'scenes' && openJudge()) return;
    if (b.dataset.go === 'scenes') {
      vidYear = ((MATCHES || []).find(m => String(m.id) === b.dataset.id) || { date: '' }).date.slice(0, 4);      // 그 경기가 있는 해를 연다
      openSec('video');
      const f = document.querySelector(`[data-fill="${b.dataset.id}"]`); if (f) openScenes(f);
    }
    if (b.dataset.go === 'approve') roleOpen('todo');
  });
  window.addEventListener('popstate', e => {
    if (!$('home').classList.contains('on')) return;
    openSec((e.state && e.state.sec) || '', true);
  });
  // 「처음 화면으로」 — 이름 고르는 첫 화면으로 돌아가고, 이 탭의 로그인도 푼다
  $('hmBack').addEventListener('click', () => {
    sset('hanMe', ''); resetFrames(); show('start'); window.scrollTo(0, 0);
    if (CFG && CFG.login) startByLogin();
  });
  $('mTabs').addEventListener('click', e => {
    if (e.target.closest('button[data-m="me"]')) openSec('team');
  });
  $('asExit').addEventListener('click', adminReturn);
  // 폰 키보드로도 칠 수 있게 — 키패드와 같은 값을 넣는다
  document.addEventListener('keydown', e => {
    if (!$('pin').classList.contains('on')) return;
    if (/^[0-9]$/.test(e.key)) tapKey(e.key);
    else if (e.key === 'Backspace') tapKey('del');
  });

  boot();
})();
