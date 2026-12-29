// 구글 로그인 · 활동명 · 승인 API.  /api/auth/*
//
//   누가 무엇을 하나
//     누구나                구글로 로그인: POST /api/auth/google  → 로그인 쿠키
//     로그인한 사람         이름·전화번호 내기: POST /api/auth/name  → 이름이 명부에 있으면 바로 승인, 없으면 대기
//                           번호를 묻기 전에 가입한 회원의 번호 확인: POST /api/auth/phone
//                           (명단 한 이름엔 계정 하나만 — 이미 묶였으면 총무 확인)
//                           내 상태 보기: GET /api/auth/me, 로그아웃: POST /api/auth/logout
//     관리자                계정 목록·승인·거절·연결 해제: /api/auth/admin/*
//                           — 총무 열쇠(?key=), 직책이 있는 임원 모두(roles.js · 총무 요청 2026-12-24),
//                             또는 구글로 로그인한 가입 관리자(ACCOUNT_ADMINS에 이름이 있는 승인 회원)
//                           가입 관리자는 총무 결정 2026-12-20. 이름은 공개 저장소라 코드에 두지 않고
//                           환경변수 ACCOUNT_ADMINS(쉼표로, 괄호 안 이름은 다른 이름으로 같이 인정)에 둔다.
//
//   환경변수 GOOGLE_CLIENT_ID가 없으면 구글 로그인만 꺼진다(나머지 사이트는 그대로).
//   로그인 쿠키 서명 열쇠는 SESSION_SECRET, 없으면 ADMIN_KEY에서 만든다. 둘 다 없으면 로그인이 꺼진다.
const crypto = require('crypto');
const G = require('./google-auth');
const A = require('./account-rules');

module.exports = function mountAccounts(app, deps) {
  const {
    store, ROSTER, LABELS, DORMANT, guard,
    CLIENT_ID, SECRET, IS_PROD, getKey = G.keyCache(),
    ADMINS = '', roles = null,
    seePhone = async () => false,       // 가입하며 적은 번호를 볼 수 있는 사람인가 (contacts.js)
    strongKey = () => false,            // 짧은 비밀번호가 아니라 총무의 긴 열쇠로 왔나
    AUTH = {}, codeOk = () => false, tooMany = () => false, noteFail = () => {},
  } = deps;
  const ADMIN_NAMES = module.exports.parseAdmins(ADMINS);
  // 가입 관리자: 번호까지 확인된 승인 계정이고(이름만으로 관리 권한을 주지 않는다), 묶인 명부 이름이나 활동명이 관리자 명단에 있다
  const isAdminAcc = a => !!(a && a.status === 'approved' && a.phone_ok
    && ((a.member && ADMIN_NAMES.has(a.member)) || (a.name && ADMIN_NAMES.has(a.name))));
  const enabled = !!(CLIENT_ID && SECRET);
  const sess = enabled ? G.sessions(SECRET) : null;
  const labelOf = n => LABELS[n] || n;

  const wrap = fn => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { await fn(req, res); }
    catch (e) {
      if (e instanceof A.AccountError || e instanceof G.AuthError) {
        return res.status(e.status).json({ error: e.message, ...(e.extra || {}) });
      }
      console.error('[계정]', e);
      res.status(503).json({ error: '로그인 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' });
    }
  };
  const off = res => res.status(503).json({ error: '구글 로그인이 아직 설정되지 않았습니다.' });

  // 쿠키 → 계정 (없거나 틀리면 null)
  async function current(req) {
    if (!enabled) return null;
    const sub = sess.read(G.readCookie(req));
    return sub ? store.get(sub) : null;
  }

  const view = a => (a ? {
    status: a.status, name: a.name || null, email: a.email || null,
    member: a.member || null, memberLabel: a.member ? labelOf(a.member) : null,
    phoneOk: !!a.phone_ok, phoneWait: !a.phone_ok && !!(a.phone || a.phone_box),
    reason: a.reason ? (A.REASONS[a.reason] || a.reason) : null,
  } : null);
  // 내 직책과 지금 쓸 수 있는 권한. 화면은 이것으로 「관리」에 무엇을 보일지 정한다(실제 확인은 서버가 다시 한다).
  // w 를 주면 그 직책을 그대로 쓴다 — 구글 로그인 응답은 쿠키를 아직 읽을 수 없어 바로 넘긴다.
  async function viewMe(req, a, w) {
    if (!a) return null;
    const r = w || (roles && a.status === 'approved' ? await roles.who(req) : { kinds: [], caps: [] });
    return { ...view(a), admin: isAdminAcc(a) || r.caps.includes('approve'), roles: r.kinds, caps: r.caps };
  }

  // 판정에 쓰는 문맥. others = 다른 계정들(같은 트랜잭션 안에서 읽은 것)
  const hasPhone = v => Object.prototype.hasOwnProperty.call(AUTH, v);
  const ctxFor = others => ({
    phoneOk: (v, last4) => (hasPhone(v) ? codeOk(v, last4) : null),
    roster: ROSTER, labels: LABELS, dormant: DORMANT,
    linkedSub: (member, sub) => (others.find(o => o.sub !== sub && o.status === 'approved' && o.member === member) || {}).sub || null,
    nameTaken: (name, sub) => others.some(o => o.sub !== sub && o.status === 'approved'
      && (o.member ? false : o.name === name)),
  });

  app.get('/api/auth/config', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ enabled, clientId: enabled ? CLIENT_ID : null });
  });

  app.post('/api/auth/google', wrap(async (req, res) => {
    if (!enabled) return off(res);
    const claims = await G.verifyIdToken((req.body || {}).credential, { clientId: CLIENT_ID, getKey });
    const now = new Date().toISOString();
    const acc = await store.upsert(claims.sub, cur => ({
      ...(cur || { sub: claims.sub, status: 'new', name: null, member: null, created_at: now }),
      email: claims.email || (cur && cur.email) || null,
      last_login: now,
    }));
    res.set('Set-Cookie', G.cookieHeader(sess.make(claims.sub), { secure: IS_PROD }));
    // 저장하지 않고 이번 화면에만 돌려준다. 계정 화면은 이 응답의 me 로 바로 그리므로 직책·권한도 /api/auth/me 와 똑같이 싣는다.
    const w = roles && acc.status === 'approved' ? await roles.of(A.memberOf(acc), !!acc.phone_ok) : { kinds: [], caps: [] };
    res.json({ ok: true, me: await viewMe(req, acc, w), suggest: acc.name ? '' : A.nameHint(claims) });
  }));

  app.get('/api/auth/me', wrap(async (req, res) => {
    const a = await current(req);
    res.json({ enabled, me: await viewMe(req, a) });
  }));

  app.post('/api/auth/logout', (req, res) => {
    // 총무 비밀번호로 열어 둔 2시간짜리 쿠키(security.js)도 함께 지운다. 같은 폰을 이어 쓰는 사람에게 남지 않게
    res.set('Set-Cookie', [G.cookieHeader('', { secure: IS_PROD, clear: true }), 'hl_adm=; Path=/api; HttpOnly; SameSite=Strict; Max-Age=0']);
    res.json({ ok: true });
  });

  // 활동명(실명) 정하기. 명단에 있으면 번호와 상관없이 바로 승인, 아니면(또는 이미 다른 계정과 묶인 이름이면) 총무 승인 대기.
  app.post('/api/auth/name', wrap(async (req, res) => {
    if (!enabled) return off(res);
    const a = await current(req);
    if (!a) return res.status(401).json({ error: '먼저 구글로 로그인해 주세요.' });
    const b = req.body || {};
    // 뒷자리는 1만 가지뿐이다. 계정을 바꿔 가며 넣어 보는 것도 이름으로 센다.
    const bucket = 'join:' + String(b.name || '').replace(/\s/g, '').slice(0, 20);
    if (tooMany(bucket)) return res.status(429).json({ error: '입력 가능 횟수를 초과했습니다. 10분 후 다시 시도하시거나 총무에게 문의해 주세요.' });
    let auto = false;
    const out = await store.update(a.sub, (acc, others) => {
      const r = A.submitName(acc, { name: b.name, phone: b.phone, member: b.member }, ctxFor(others));
      auto = r.auto;
      return r.account;
    });
    if (auto && !out.phone_ok && hasPhone(out.member)) noteFail(bucket);
    res.json({ ok: true, auto, me: await viewMe(req, out) });
  }));

  app.post('/api/auth/phone', wrap(async (req, res) => {
    if (!enabled) return off(res);
    const a = await current(req);
    if (!a) return res.status(401).json({ error: '먼저 구글로 로그인해 주세요.' });
    const bucket = 'join:' + String(a.name || '').replace(/\s/g, '');
    if (tooMany(bucket)) return res.status(429).json({ error: '입력 가능 횟수를 초과했습니다. 10분 후 다시 시도하시거나 총무에게 문의해 주세요.' });
    const out = await store.update(a.sub, (acc, others) => A.submitPhone(acc, req.body || {}, ctxFor(others)));
    if (!out.phone_ok && out.member && hasPhone(out.member)) noteFail(bucket);
    res.json({ ok: true, me: await viewMe(req, out) });
  }));

  // ---------- 관리자 (총무 열쇠 또는 가입 관리자 로그인) ----------
  // 성공하면 누가 했는지 이름을 돌려준다 ('총무' 또는 관리자 이름). 실패면 답하고 null.
  async function adminWho(req, res) {
    if (req.query.key && req.query.key !== 'me') return guard(req, res) ? { by: 'admin', sub: null } : null;
    const a = await current(req);
    if (isAdminAcc(a) || (roles && a && await roles.can(req, 'approve'))) return { by: a.member || a.name, sub: a.sub };
    res.status(403).json({ error: '임원만 볼 수 있습니다. 전화번호 확인이 완료되었는지 확인해 주세요.' });
    return null;
  }
  app.get('/api/auth/admin/accounts', wrap(async (req, res) => {
    if (!(await adminWho(req, res))) return;
    const all = await store.all(), see = await seePhone(req);
    const mask = p => (p ? p.slice(0, 3) + '****' + p.slice(-4) : null);
    const order = { pending: 0, new: 1, approved: 2, rejected: 3 };
    res.json({
      accounts: all.sort((x, y) => order[x.status] - order[y.status] || String(y.submitted_at || '').localeCompare(String(x.submitted_at || '')))
        .map(x => ({ sub: x.sub, ...view(x), phone: see ? x.phone || null : mask(x.phone), phoneSeen: see, trusted: !!x.trusted, submitted_at: x.submitted_at || null, decided_by: x.decided_by || null })),
      roster: ROSTER.map(v => ({ v, label: labelOf(v) })),
    });
  }));

  app.post('/api/auth/admin/decide', wrap(async (req, res) => {
    const who = await adminWho(req, res);
    if (!who) return;
    const b = req.body || {};
    // 직책이 있는 이름을 승인하거나 번호를 확인해 주면 그 직책의 권한이 열린다. 그래서 총무(비밀번호)와 회장만 한다.
    if (who.sub && roles && ['approve', 'filed'].includes(b.action) && !(await roles.can(req, 'all'))) {
      const t = await store.get(String(b.sub || '')), held = await roles.names();
      if ([b.member, t && t.member, t && t.name].some(n => n && held.includes(n)))
        return res.status(403).json({ error: '직책이 있는 분의 확인은 총무나 회장이 합니다.' });
    }
    // 「이 구글 계정이 본인」 확인. 연락처가 열리는 마지막 자물쇠라 회장(본인 것 빼고)이나 총무의 긴 열쇠로만 한다.
    if (b.action === 'trust' && !(who.sub ? roles && await roles.can(req, 'all') : strongKey(req)))
      return res.status(403).json({ error: '회장이나 총무 열쇠(긴 비밀번호)로만 할 수 있습니다.' });
    if (who.sub && String(b.sub || '') === who.sub) return res.status(409).json({ error: '본인 계정은 다른 관리자나 총무가 처리합니다.' });
    const out = await store.update(String(b.sub || ''), (acc, others) =>
      A.decide(acc, b.action, { member: b.member, by: who.by, on: b.on !== false }, ctxFor(others)));
    res.json({ ok: true, account: { sub: out.sub, ...view(out) } });
  }));

  // 다른 기능(경기 기록 등)이 로그인한 회원을 알아보는 데 쓴다.
  const principal = a => (A.memberOf(a) ? { name: A.memberOf(a), phoneOk: !!a.phone_ok } : null);
  return {
    enabled,
    // 직책 확인용: 승인된 회원의 이름과, 번호까지 확인됐는지
    async principal(req) { return principal(await current(req)); },
    // 명부 밖에서 승인된 새 회원을 명부에 넣었을 때, 그 계정을 명부 이름과 묶는다
    async linkByName(name) {
      const a = (await store.all()).find(x => x.status === 'approved' && !x.member && x.name === name);
      if (a) await store.update(a.sub, acc => ({ ...acc, member: name }));
    },
    async memberOf(req) { return A.memberOf(await current(req)); },
    // 연락처를 보여도 되는 로그인인지: 본인 확인을 받은 계정인지와 로그인한 시각
    async session(req) {
      const a = await current(req);
      return a && a.status === 'approved' ? { trusted: !!a.trusted, at: sess.at(G.readCookie(req)) } : null;
    },
    // 회원 이름 → 가입 상태 (회원 명부 화면용). 번호와 이메일은 싣지 않는다
    async states() {
      const out = {};
      for (const a of await store.all()) {
        const n = a.member || a.name;
        if (!n || !['approved', 'pending'].includes(a.status) || (out[n] && out[n].join === 'yes')) continue;
        out[n] = { join: a.status === 'approved' ? 'yes' : 'wait', phone: a.phone_ok ? 'ok' : (a.phone || a.phone_box) ? 'diff' : 'no' };
      }
      return out;
    },
    // 번호까지 확인된 회원인지. 회비처럼 남이 보면 안 되는 것은 이것도 본다
    async phoneState(req) { const a = await current(req); return !a ? 'no' : a.phone_ok ? 'ok' : a.phone ? 'wait' : 'no'; },
    // 명단 밖에서 승인된 새 회원 이름들 (경기 라인업 등에 같이 보여 준다)
    async extraMembers() {
      const all = await store.all();
      return all.filter(x => x.status === 'approved' && !x.member && x.name).map(x => x.name);
    },
  };
};

// 쿠키 서명 열쇠: SESSION_SECRET이 있으면 그것, 없으면 ADMIN_KEY에서 만든다(ADMIN_KEY를 바꾸면 모두 다시 로그인).
// 「홍길동(홍길순), 김철수」 → {홍길동, 홍길순, 김철수}. 괄호 안은 같은 사람의 다른 이름으로 같이 인정한다.
module.exports.parseAdmins = v => new Set(String(v || '').split(',')
  .flatMap(x => { const m = x.trim().match(/^([^()]+?)\s*(?:\(([^()]+)\))?$/); return m ? [m[1], m[2]] : []; })
  .map(x => (x || '').trim().replace(/\s+/g, ' ')).filter(Boolean));

module.exports.secretFrom = env => env.SESSION_SECRET
  || (env.ADMIN_KEY ? crypto.createHmac('sha256', env.ADMIN_KEY).update('hl-session-v1').digest('hex') : '');
