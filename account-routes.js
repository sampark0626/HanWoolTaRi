// 구글 로그인 · 활동명 · 승인 API.  /api/auth/*
//
//   누가 무엇을 하나
//     누구나                구글로 로그인: POST /api/auth/google  → 로그인 쿠키
//     로그인한 사람         활동명(실명) 정하기: POST /api/auth/name  → 명단에 있으면 자동 승인, 없으면 대기
//                           내 상태 보기: GET /api/auth/me, 로그아웃: POST /api/auth/logout
//     총무(열쇠, ?key=)     계정 목록·승인·거절·연결 해제: /api/auth/admin/*
//
//   환경변수 GOOGLE_CLIENT_ID가 없으면 구글 로그인만 꺼진다(나머지 사이트는 그대로).
//   로그인 쿠키 서명 열쇠는 SESSION_SECRET, 없으면 ADMIN_KEY에서 만든다. 둘 다 없으면 로그인이 꺼진다.
const crypto = require('crypto');
const G = require('./google-auth');
const A = require('./account-rules');

module.exports = function mountAccounts(app, deps) {
  const {
    store, ROSTER, LABELS, AUTH, codeOk, guard, tooMany, noteFail, fails,
    CLIENT_ID, SECRET, IS_PROD, getKey = G.keyCache(),
  } = deps;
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
      res.status(503).json({ error: '로그인 정보를 불러오지 못했습니다. 잠시 뒤에 다시 해주세요.' });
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
    reason: a.reason ? (A.REASONS[a.reason] || a.reason) : null,
  } : null);

  // 판정에 쓰는 문맥. others = 다른 계정들(같은 트랜잭션 안에서 읽은 것)
  const ctxFor = others => ({
    roster: ROSTER, labels: LABELS,
    hasAuth: n => Object.prototype.hasOwnProperty.call(AUTH, n),
    codeOk,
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
    res.json({ ok: true, me: view(acc) });
  }));

  app.get('/api/auth/me', wrap(async (req, res) => {
    const a = await current(req);
    res.json({ enabled, me: view(a) });
  }));

  app.post('/api/auth/logout', (req, res) => {
    res.set('Set-Cookie', G.cookieHeader('', { secure: IS_PROD, clear: true }));
    res.json({ ok: true });
  });

  // 활동명(실명) 정하기. 명단에 있으면 전화 뒷 4자리로 자동 승인, 아니면 총무 승인 대기.
  app.post('/api/auth/name', wrap(async (req, res) => {
    if (!enabled) return off(res);
    const a = await current(req);
    if (!a) return res.status(401).json({ error: '먼저 구글로 로그인해 주세요.' });
    const b = req.body || {};
    const bucket = 'acct|' + a.sub;
    if (b.code && tooMany(bucket)) return res.status(429).json({ error: '여러 번 틀렸습니다. 10분 뒤에 다시 해주세요.' });
    let auto = false;
    try {
      const out = await store.update(a.sub, (acc, others) => {
        const r = A.submitName(acc, { name: b.name, member: b.member, code: b.code, skipCode: !!b.skipCode }, ctxFor(others));
        auto = r.auto;
        return r.account;
      });
      if (auto) fails.delete(bucket);
      res.json({ ok: true, auto, me: view(out) });
    } catch (e) {
      if (e instanceof A.AccountError && e.status === 403) noteFail(bucket);
      throw e;
    }
  }));

  // ---------- 총무 ----------
  app.get('/api/auth/admin/accounts', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    const all = await store.all();
    const order = { pending: 0, new: 1, approved: 2, rejected: 3 };
    res.json({
      accounts: all.sort((x, y) => order[x.status] - order[y.status] || String(y.submitted_at || '').localeCompare(String(x.submitted_at || '')))
        .map(x => ({ sub: x.sub, ...view(x), submitted_at: x.submitted_at || null, decided_by: x.decided_by || null })),
      roster: ROSTER.map(v => ({ v, label: labelOf(v) })),
    });
  }));

  app.post('/api/auth/admin/decide', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    const b = req.body || {};
    const out = await store.update(String(b.sub || ''), (acc, others) =>
      A.decide(acc, b.action, { member: b.member, by: 'admin' }, ctxFor(others)));
    res.json({ ok: true, account: { sub: out.sub, ...view(out) } });
  }));

  // 다른 기능(경기 기록 등)이 로그인한 회원을 알아보는 데 쓴다.
  return {
    enabled,
    async memberOf(req) { return A.memberOf(await current(req)); },
    // 명단 밖에서 승인된 새 회원 이름들 (경기 라인업 등에 같이 보여 준다)
    async extraMembers() {
      const all = await store.all();
      return all.filter(x => x.status === 'approved' && !x.member && x.name).map(x => x.name);
    },
  };
};

// 쿠키 서명 열쇠: SESSION_SECRET이 있으면 그것, 없으면 ADMIN_KEY에서 만든다(ADMIN_KEY를 바꾸면 모두 다시 로그인).
module.exports.secretFrom = env => env.SESSION_SECRET
  || (env.ADMIN_KEY ? crypto.createHmac('sha256', env.ADMIN_KEY).update('hl-session-v1').digest('hex') : '');
