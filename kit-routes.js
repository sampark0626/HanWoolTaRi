// 등번호·사이즈 신청 API.  /api/kit/*
//
//   누가 무엇을 하나
//     가입한 회원                보기: GET /api/kit        — 어느 번호가 비었는지, 누가 쓰는지 (사이즈는 본인 것만)
//     회원 본인                  신청: POST /api/kit/save  — 전화 뒷 4자리 (투표와 같은 방식)
//     총무(열쇠, ?key=)          모두 보기·대리 입력·삭제·신청 열고 닫기
//
//   번호 상태는 **그때그때 계산한다**. 어딘가에 「점유 표」를 따로 두면 회원이 번호를 바꿨을 때
//   그 표를 같이 고쳐야 하고, 한 번 틀어지면 멀쩡한 번호가 영영 잠긴다.
//   기존 번호(NUMBERS)와 신청 내역만 두고 매번 겹쳐서 본다 (kitnum.js 의 claimsOf).
const K = require('./public/kitnum');

class KitError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

module.exports = function mountKit(app, deps) {
  const {
    store, settings, ROSTER, ROSTER_VIEW, LABELS, DORMANT, AUTH, NEED_CODE,
    BASE, BASE_SIZE, codeOk, guard, tooMany, noteFail, fails, winner,
    login = require('./login-gate').OFF,
  } = deps;

  const OPEN = process.env.KIT_OPEN === 'true';       // 관리자가 열기 전에는 닫혀 있다 (총무 확인 2026-12-25)
  const DEADLINE_DEFAULT = process.env.KIT_DEADLINE || '';

  const labelOf = n => LABELS[n] || n;
  const isActive = n => !DORMANT.has(n);
  const expired = d => { const t = Date.parse(d); return Number.isFinite(t) && Date.now() >= t; };

  async function deadline() {
    const saved = await settings.get('kit_deadline').catch(() => null);
    return saved == null ? DEADLINE_DEFAULT : saved;      // 빈 값은 「마감 없음」
  }
  // 회차. **유니폼을 새로 맞출 때만** 등번호 변경을 받는다 (총무 요청 2026-12-24).
  //   { id, name, on, until, extra: { 이름: 언제까지(ISO) } }
  //   아직 회차를 정한 적이 없으면 '첫 회차'로 보고 **닫아 둔다**. 관리 화면 「유니폼」에서 열어야 받는다.
  //   extra = 신청이 닫혀 있어도 따로 열어 준 회원 (중간에 들어온 분). 이레 뒤 저절로 닫힌다.
  const FIRST = 'first', EXTRA_DAYS = 7;
  async function round() {
    let r = null;
    try { r = JSON.parse((await settings.get('kit_round')) || 'null'); } catch (e) { r = null; }
    const d = await deadline();
    if (!r) r = { id: FIRST, name: '2027 유니폼', on: OPEN, extra: {} };
    return { ...r, extra: r.extra || {}, until: d || null, open: !!r.on && !(d && expired(d)) };
  }
  const openFor = (r, member) => r.open || !!(member && r.extra[member] && !expired(r.extra[member]));
  const inRound = (r, o) => !!o && (o.round || FIRST) === r.id;
  async function isOpen() { return (await round()).open; }

  const wrap = fn => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { await fn(req, res); }
    catch (e) {
      if (e instanceof KitError) return res.status(e.status).json({ error: e.message });
      console.error('[등번호]', e);
      res.status(503).json({ error: '등번호 신청을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' });
    }
  };
  const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });

  const ctxOf = orders => ({ roster: ROSTER, base: BASE, orders, isActive });

  // 공개 응답. 번호와 그 번호를 쓰는 사람 이름까지다 — 사이즈는 본인과 총무만 본다.
  //
  // **taken·dormant 에서 나는 빼고 보낸다.** 내가 쥔 번호는 내가 다시 고를 수 있어서,
  // 화면이 「누를 수 없음」을 taken 에 있는지만 보고 판단할 수 있게 된다.
  // 내가 쥔 번호는 mineHolds 로 따로 알려준다 (원래 쓰던 번호를 찾아 돌아올 수 있게).
  function publicView(orders, claims, me) {
    const taken = {}, dormant = {};
    let mineHolds = null;
    for (const [n, c] of claims) {
      if (me && (c.hard.includes(me) || c.soft.includes(me))) mineHolds = n;
      const hard = me ? c.hard.filter(x => x !== me) : c.hard;
      const soft = me ? c.soft.filter(x => x !== me) : c.soft;
      if (hard.length) taken[n] = hard.map(labelOf);
      else if (soft.length) dormant[n] = soft.map(labelOf);
    }
    const mine = me && orders[me] ? orders[me] : null;
    return {
      open: null,                       // 아래에서 채운다 (await 가 필요해서)
      sizes: K.SIZES,
      gridMax: K.GRID_MAX, numMax: K.NUM_MAX, noteMax: K.NOTE_MAX,
      taken, dormant, mineHolds,
      count: { done: Object.keys(orders).length, total: ROSTER.filter(isActive).length },
      base: me ? { number: K.parseBase(BASE[me]), size: BASE_SIZE[me] || null } : null,
      mine: mine ? { round: mine.round || FIRST, number: mine.number, size: mine.size, note: mine.note || '', at: mine.at } : null,
      needCode: NEED_CODE && !login.on,
      login: login.on,
    };
  }

  // ---------- 보기 ----------
  app.get('/api/kit', wrap(async (req, res) => {
    // 로그인이 켜져 있으면 「내 것」은 로그인한 본인 것뿐이다. 사이즈는 본인과 총무만 본다.
    // 총무가 회원 페이지를 대신 볼 때만 열쇠와 함께 이름을 보낸다.
    const asked = String(req.query.member || '');
    if (req.query.key && !guard(req, res)) return;
    const me = login.on && !req.query.key ? ((await login.member(req)) || '') : asked;
    const rows = await store.all();
    const orders = Object.fromEntries(rows.map(r => [r.member, r.payload]));
    const claims = K.claimsOf(ctxOf(orders));
    const out = publicView(orders, claims, login.on || ROSTER.includes(me) ? me : '');
    const d = await deadline();
    const r = await round();
    out.open = openFor(r, me);
    out.round = { id: r.id, name: r.name, asked: !!out.mine && out.mine.round === r.id };
    out.count.done = rows.filter(x => inRound(r, x.payload)).length;
    out.deadline = d || null;
    out.winner = await winner();
    res.json(out);
  }));

  // ---------- 회원: 신청 ----------
  app.post('/api/kit/save', wrap(async (req, res) => {
    const body = req.body || {};
    const isAdminReq = !!req.query.key, rd = await round();

    // 구글 로그인이 켜져 있으면 회원 본인 것만 받는다(총무 대리 입력은 고른 이름).
    const viaLogin = login.on && !isAdminReq;
    let member = String(body.member || '');
    if (viaLogin) { member = await login.need(req, res); if (!member) return; }
    else if (!ROSTER.includes(member)) return bad(res, '명부에 없는 이름입니다.');
    if (!isAdminReq && !openFor(rd, member))
      return bad(res, '현재 유니폼 신청 기간이 아닙니다. 등번호는 유니폼을 새로 맞출 때 변경할 수 있습니다.', 403);

    let number, size, note;
    try {
      number = K.cleanNumber(body.number);
      size = K.cleanSize(body.size);
      note = K.cleanNote(body.note);
    } catch (e) { return bad(res, e.message); }

    let codeState = null;
    if (isAdminReq) {
      if (!guard(req, res)) return;                 // 총무 대리 입력 — 번호 확인 없음
    } else if (viaLogin) {
      codeState = true;
    } else if (NEED_CODE) {
      // 투표·포지션과 같은 방식: 번호가 달라도 막지 않고 한 번 되묻는다.
      // 그래도 다르면 받고 표시만 남긴다 — 총무가 나중에 확인한다.
      const code = String(body.code || '').replace(/\D/g, '');
      const known = Object.prototype.hasOwnProperty.call(AUTH, member);
      const ok = code.length === 4 && codeOk(member, code);
      const bucket = 'kit|' + member + '|' + (req.ip || '');
      if (!ok && body.confirm !== true && !tooMany(bucket)) {
        noteFail(bucket);
        return res.json({ saved: false, mismatch: true });
      }
      if (ok) fails.delete(bucket);
      codeState = known ? ok : null;
    }

    // 읽기와 쓰기가 한 덩어리다. 두 분이 같은 번호를 동시에 눌러도 한 분만 지나간다.
    try {
      await store.save(member, orders => {
        const claims = K.claimsOf(ctxOf(orders));
        if (!K.canTake(claims, number, member)) {
          const who = (claims.get(number).hard || []).map(labelOf).join(', ');
          throw new KitError(`${number}번은 ${who} 님이 사용하고 있어 선택할 수 없습니다. 다른 번호를 선택해 주세요.`, 409);
        }
        const was = orders[member];           // 기간이 아닐 때 총무가 고친 것은 신청으로 세지 않는다
        const rid = openFor(rd, member) ? rd.id : (was && was.round) || (was ? FIRST : 'fix');
        return { number, size, note, at: new Date().toISOString(), codeOk: codeState, round: rid };
      });
    } catch (e) {
      if (e instanceof KitError) return res.status(e.status).json({ error: e.message, taken: true });
      throw e;
    }
    res.json({ ok: true, saved: true, number, size, note });
  }));

  // ---------- 총무 ----------
  app.get('/api/kit/admin/list', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    const rows = await store.all();
    const orders = Object.fromEntries(rows.map(r => [r.member, r.payload]));
    const claims = K.claimsOf(ctxOf(orders));
    const r = await round();
    res.json({
      open: r.open,
      round: { id: r.id, name: r.name, on: !!r.on, extra: Object.entries(r.extra).filter(([, t]) => !expired(t)).map(([v, t]) => ({ v, label: labelOf(v), until: t })) },
      deadline: r.until,
      winner: await winner(),
      members: ROSTER_VIEW.map(({ v, label }) => {
        const o = orders[v];
        return {
          v, label, active: isActive(v),
          base: K.parseBase(BASE[v]), baseSize: BASE_SIZE[v] || null,
          number: o ? o.number : null,
          size: o ? o.size : null,
          asked: inRound(r, o),
          note: (o && o.note) || '',
          at: (o && o.at) || null,
          // 번호가 달라서 표시만 남은 신청. 공개 화면에는 싣지 않는다.
          flagged: !!(o && o.codeOk === false),
        };
      }),
      // 활동 회원끼리 번호가 겹치는 자리 — 명부를 손봐야 하는 곳이다
      clash: [...claims].filter(([, c]) => c.hard.length > 1)
        .map(([n, c]) => ({ number: n, who: c.hard.map(labelOf) })),
    });
  }));

  app.post('/api/kit/admin/delete', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    const n = await store.del(String((req.body || {}).member || ''));
    res.json({ ok: true, deleted: n });
  }));

  // 신청 열기·닫기. { act:'new', name, deadline } 새로 받기 | 'open' 지금 회차 다시 열기 | 'close' | 'allow' / 'disallow' { member }
  app.post('/api/kit/admin/round', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    const b = req.body || {}, cur = await round();
    const r = { id: cur.id, name: cur.name, on: !!cur.on, extra: { ...cur.extra } };
    const d = String(b.deadline || '').trim();
    if (d && !(Date.parse(d) > Date.now())) return bad(res, '마감 시각을 지금보다 뒤로 정해 주세요.');
    if (b.act === 'new' || b.act === 'open') {
      if (b.act === 'new') {
        const name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 30);
        if (!name) return bad(res, '어떤 유니폼인지 이름을 입력해 주세요.');
        if (cur.open) return bad(res, '지금 받고 있는 신청을 먼저 닫아 주세요.', 409);
        Object.assign(r, { id: 'r' + Date.now().toString(36), name, extra: {} });
      }
      r.on = true;
      await settings.set('kit_deadline', d);
    } else if (b.act === 'close') r.on = false;
    else if (b.act === 'allow') {
      if (!ROSTER.includes(b.member)) return bad(res, '명부에 없는 이름입니다.');
      r.extra[b.member] = new Date(Date.now() + EXTRA_DAYS * 86400000).toISOString();
    } else if (b.act === 'disallow') delete r.extra[b.member];
    else return bad(res, '알 수 없는 처리입니다.');
    for (const [n, t] of Object.entries(r.extra)) if (expired(t)) delete r.extra[n];
    await settings.set('kit_round', JSON.stringify(r));
    res.json({ ok: true });
  }));

  app.post('/api/kit/admin/deadline', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    const v = String((req.body || {}).deadline || '').trim();
    if (v && !Number.isFinite(Date.parse(v)))
      return bad(res, '날짜 형식이 올바르지 않습니다.');
    await settings.set('kit_deadline', v);        // 빈 값이면 마감 없이 계속 받는다
    res.json({ ok: true, deadline: v || null, open: await isOpen() });
  }));
};
