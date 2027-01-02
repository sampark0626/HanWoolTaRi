// 일정·참석 API.  /api/events/*
//
//   누구나(링크)        보기: GET /api/events — 일정, 참석·불참 수, **참석하는 분 이름과 등번호**
//                       불참한 분 이름은 총무만 본다. 누가 안 나오는지를 모두에게 늘어놓지 않는다.
//   회원 본인           참석·불참: POST /api/events/reply — 시작 시각까지. 전화 뒷 4자리(투표와 같은 방식) 또는 구글 로그인
//                       아직 투표가 열리지 않은 일요일은 plan 에 이름만 담아 준다
//   총무(열쇠, ?key=)   일정 올리기·고치기·취소·지우기, 대신 답하기(시작한 뒤에도 된다)
const R = require('./event-rules');

module.exports = function mountEvents(app, deps) {
  const {
    store, settings, ROSTER, ROSTER_VIEW, LABELS, DORMANT, AUTH, NEED_CODE,
    codeOk, guard, tooMany, noteFail, fails, accounts,
    login = require('./login-gate').OFF, numbers = async () => ({}),
  } = deps;
  const labelOf = n => LABELS[n] || n;
  const extras = async () => (accounts && accounts.enabled ? accounts.extraMembers() : []);

  const wrap = fn => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { await fn(req, res); }
    catch (e) {
      if (e instanceof R.EventError) return res.status(e.status).json({ error: e.message });
      console.error('[일정]', e);
      res.status(503).json({ error: '일정을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' });
    }
  };
  const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });

  // 매주 일요일 일정을 연간 계획대로 미리 만들어 둔다. 누가 화면을 열 때 살펴본다 (따로 도는 시계가 없다).
  const weekly = async () => {
    if (!settings) return null;
    try { return { ...R.WEEKLY_DEFAULT, ...JSON.parse((await settings.get('event_weekly')) || '{}') }; }
    catch (e) { return null; }                       // 설정을 못 읽으면 만들지 않는다
  };
  const plan = async () => {
    if (!settings) return null;
    try {
      const p = JSON.parse((await settings.get('event_plan')) || '{}');
      return { rule: p.rule || [], days: p.days || {} };
    } catch (e) { return null; }
  };
  const slotDoc = (w, date, s) => R.cleanEvent({ date, time: w.time, place: w.place, kind: s.kind, title: s.title });
  let chain = Promise.resolve();
  const inLine = fn => { const p = chain.then(fn); chain = p.catch(() => {}); return p; };
  const ensureWeekly = () => inLine(async () => {
    const w = await weekly();
    if (!w || !w.on) return;
    const list = R.sundaysToMake(w, await store.all());
    if (!list.length) return;
    const p = await plan();
    if (!p) return;                                  // 계획을 못 읽으면 만들지 않는다
    for (const { date, make } of list) {
      const s = R.planAt(p, date);
      if (make && s.kind !== 'off') await store.createAuto({ ...slotDoc(w, date, s), auto: date });
    }
    await settings.set('event_weekly', JSON.stringify({ ...w, until: list[list.length - 1].date }));
  });

  async function load() {
    await ensureWeekly().catch(e => console.error('[일정] 매주 일정 만들기 실패:', e.message));   // 실패해도 있는 일정은 보여준다
    const [events, replies] = await Promise.all([store.all(), store.replies()]);
    const by = new Map(events.map(e => [e.id, []]));
    for (const r of replies) if (by.has(r.id)) by.get(r.id).push(r);
    for (const l of by.values()) l.sort((a, b) => String(a.at).localeCompare(String(b.at)));   // 먼저 답한 순
    return { events, by, replies };
  }
  const base = (e, rs) => ({
    id: e.id, date: e.date, time: e.time, place: e.place, kind: e.kind, note: e.note,
    title: R.titleOf(e), status: e.status, open: R.isOpen(e),
    yes: rs.filter(r => r.s === 'yes').length, no: rs.filter(r => r.s === 'no').length,
  });

  app.get('/api/events', wrap(async (req, res) => {
    const me = login.on ? ((await login.member(req)) || '') : '';
    const who = String(req.query.member || '') || me;
    const [{ events, by, replies }, num] = await Promise.all([load(), numbers().catch(() => ({}))]);
    const [w, p] = await Promise.all([weekly(), plan()]);
    const view = e => {
      const rs = by.get(e.id), mine = rs.find(r => r.member === who);
      return {
        ...base(e, rs), mine: mine ? mine.s : null,
        going: rs.filter(r => r.s === 'yes').map(r => ({ label: labelOf(r.member), me: r.member === who, ...(num[r.member] == null ? {} : { num: num[r.member] }) })),
      };
    };
    const s = R.split(events, Date.now(), 15);          // 달력이 지난 두어 달을 보여줄 만큼
    res.json({ today: R.todayKst(), stat: who ? R.attendance(events, replies, who) : null, plan: w && p ? R.planned(p, events, w) : [], upcoming: s.upcoming.map(view), past: s.past.map(view) });
  }));

  app.post('/api/events/reply', wrap(async (req, res) => {
    const b = req.body || {}, admin = !!req.query.key;
    if (admin && !guard(req, res)) return;
    let member = String(b.member || '');
    if (login.on && !admin) { member = await login.need(req, res); if (!member) return; }
    else if (!ROSTER.includes(member) && !(await extras()).includes(member)) return bad(res, '명부에 없는 이름입니다.');

    const s = R.cleanReply(b.s);
    const e = await store.get(Number(b.id) || 0);
    if (!e) return bad(res, '해당 일정이 없습니다. 화면을 새로 열어 주세요.', 404);
    if (!admin && e.status === 'cancelled') return bad(res, '취소된 일정입니다.', 403);
    if (!admin && !R.isOpen(e)) return bad(res, '이미 시작한 일정입니다. 변경이 필요하시면 총무에게 문의해 주세요.', 403);

    let codeState = true;
    if (!admin && !login.on && NEED_CODE) {
      // 투표·등번호와 같은 방식: 번호가 달라도 막지 않고 한 번 되묻고, 그래도 다르면 총무에게 표시한다.
      const code = String(b.code || '').replace(/\D/g, '');
      const ok = code.length === 4 && codeOk(member, code);
      const bucket = 'event|' + member + '|' + (req.ip || '');
      if (!ok && b.confirm !== true && !tooMany(bucket)) {
        noteFail(bucket);
        return res.json({ saved: false, mismatch: true });
      }
      if (ok) fails.delete(bucket);
      codeState = Object.prototype.hasOwnProperty.call(AUTH, member) ? ok : null;
    }
    // 같은 답을 다시 눌러도 처음 신청한 순서를 지킨다 (스타팅 라인업의 자동 배치가 이 순서를 쓴다)
    const was = (await store.replies()).find(r => r.id === e.id && r.member === member);
    await store.reply(e.id, member, s && {
      s, at: was && was.s === s && was.at ? was.at : new Date().toISOString(), codeOk: codeState, ...(admin ? { by: 'admin' } : {}),
    });
    res.json({ ok: true, saved: true, s });
  }));

  // ---------- 총무 ----------
  app.get('/api/events/admin/list', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    const { events, by } = await load();
    const extra = (await extras()).filter(n => !ROSTER.includes(n)).map(v => ({ v, label: v }));
    const view = e => {
      const rs = by.get(e.id);
      return {
        ...base(e, rs), rawTitle: e.title,
        replies: Object.fromEntries(rs.map(r => [r.member, { s: r.s, flagged: r.codeOk === false }])),
      };
    };
    const s = R.split(events, Date.now(), 20);
    const [w, p] = await Promise.all([weekly(), plan()]);
    res.json({
      today: R.todayKst(), kinds: R.KIND_LABELS, weekly: w,
      plan: w && p ? { rule: [0, 1, 2, 3, 4].map(i => p.rule[i] || R.PLAN_BLANK), rows: R.planRows(p, events, w.until) } : null,
      members: [...ROSTER_VIEW, ...extra].map(m => ({ ...m, active: !DORMANT.has(m.v) })),
      upcoming: s.upcoming.map(view), past: s.past.map(view),
    });
  }));

  app.post('/api/events/admin/save', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    const b = req.body || {};
    const doc = R.cleanEvent(b);
    // 자동으로 만든 일정이라는 표시는 고쳐도 남긴다
    const cur = b.id ? await store.get(Number(b.id)) : null;
    if (cur && cur.auto) doc.auto = cur.auto;
    const e = b.id ? await store.update(Number(b.id), doc) : await store.create(doc);
    res.json({ ok: true, id: e.id });
  }));

  // 매주 일요일 설정. 시간·장소를 바꾸면, 앞으로 남은 자동 일정 중 손대지 않은 것도 같이 바꾼다.
  app.post('/api/events/admin/weekly', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    const next = R.cleanWeekly(req.body || {});
    await inLine(async () => {
      const old = await weekly();
      if (!old) throw new Error('매주 설정을 읽지 못했습니다');
      const today = R.todayKst();
      for (const { id, ...e } of await store.all()) {
        if (e.auto && e.date > today && e.time === old.time && e.place === old.place)
          await store.update(id, { ...e, time: next.time, place: next.place });
      }
      await settings.set('event_weekly', JSON.stringify({ ...next, until: old.until }));
    });
    res.json({ ok: true });
  }));

  // 연간 계획. rule(1~5주차 기본)과 days(바꾼 날짜만)를 받는다. 이미 올라간 일정도 이름이 바뀌고, 받은 응답은 남는다.
  // 사람이 따로 고친 일정과 날짜를 따로 정한 주는 기본을 바꿔도 그대로 둔다.
  app.post('/api/events/admin/plan', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    const b = req.body || {};
    const rule = b.rule === undefined ? null : R.cleanRule(b.rule), days = R.cleanDays(b.days);
    await ensureWeekly();
    await inLine(async () => {
      const [w, old] = await Promise.all([weekly(), plan()]);
      if (!w || !old) throw new Error('연간 계획을 읽지 못했습니다');
      const events = await store.all();
      const next = { rule: rule || old.rule, days: { ...old.days } };
      const put = async (date, s) => {
        const e = R.eventAt(events, date);
        if (e) {
          const { id, ...doc } = e;
          await store.update(id, s.kind === 'off' ? { ...doc, status: 'cancelled' } : { ...doc, kind: s.kind, title: s.title, status: 'open' });
        } else if (s.kind !== 'off' && w.on && date <= w.until) {
          const doc = slotDoc(w, date, s);
          if (!await store.createAuto({ ...doc, auto: date })) await store.create(doc);    // 자동 일정을 다른 날로 옮긴 주
        }
      };
      if (rule) {
        const auto = new Set(events.filter(e => e.auto === e.date).map(e => e.date));
        for (const { date, made, kind, title } of R.planRows(old, events, w.until)) {
          if (date > w.until) break;
          const was = R.ruleAt(old, date), to = R.ruleAt(next, date);
          if (old.days[date] || days[date] || R.sameSlot(was, to) || !R.sameSlot(was, { kind, title })) continue;
          if (made && (!auto.has(date) || R.closesAt(R.eventAt(events, date)) <= Date.now())) continue;
          await put(date, to);
        }
      }
      for (const [date, s] of Object.entries(days)) {
        await put(date, s);
        if (R.sameSlot(s, R.ruleAt(next, date))) delete next.days[date]; else next.days[date] = s;
      }
      await settings.set('event_plan', JSON.stringify(next));
    });
    res.json({ ok: true });
  }));

  app.post('/api/events/admin/delete', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    res.json({ ok: true, deleted: await store.del(Number((req.body || {}).id) || 0) });
  }));
};
