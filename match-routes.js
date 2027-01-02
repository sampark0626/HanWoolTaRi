// 경기 기록 API.  /api/matches/*  /api/match-stats/*
//
//   누가 무엇을 하나
//     누구나(링크를 아는 사람)   경기 목록·경기 상세·개인 기록·순위 보기
//     기록원                     경기 만들기, 경기 정보·라인업·골 기록 고치기, 잘못 만든 빈 경기 지우기
//                                = 총무가 지정한 기록원 + 지금 자체전 보드의 감독·위임받은 분 + 회장·운영단(직책)
//                                구글로 로그인해 승인된 기록원은 그대로 통과, 아니면 이름 + 전화 뒷 4자리(틀리면 막는다)
//     총무(열쇠, ?key=)          위 전부 + 경기 지우기(골·점수·영상이 있어도) + 기록원 지정
//     회장·운영단(직책)          위 전부 + 골·직접 점수·하이라이트가 있는 경기도 지우기 (역할 「events」·「all」)
//     HLEditor(헤더 x-hl-key)    하이라이트 영상(YouTube)과 원본(Drive) 링크 붙이기: POST /api/matches/video
//                                기록원·총무도 같은 주소로 손으로 붙일 수 있다 (열쇠 헤더가 없을 때)
//
//   간단 골·도움 기록  /api/match-goals   (quick-rules.js · quick-store.js)
//     보기                날짜 하나: 그날 참석 투표한 선수, 지금 저장된 값, 최근 날짜
//     저장(기록원·총무)   그날 골·도움 개수. 같은 날 다시 저장하면 덮어쓴다(수정).
//                        순위표(/api/match-stats)가 이 날을 간단 기록으로 센다
//     지우기(기록원·총무) 저장과 같은 권한(기록원·자체전 감독·회장·운영단·총무).
//                        지우면 같은 날 자세한 경기 기록이 다시 순위표에 반영된다
//
//   공개 응답에는 이름(화면 라벨)과 기록만 싣는다. 연락처·연령대는 여기서 다루지 않는다.
const crypto = require('crypto');
const express = require('express');
const { TOTAL_MAX: CLIP_MAX } = require('./clip-store');
const R = require('./match-rules');
const Q = require('./quick-rules');
const ER = require('./event-rules');
const FLOW = require('./flow-rules');
const START = require('./starting-rules');
const RV = require('./review-rules');
const C = require('./public/core');

module.exports = function mountMatches(app, deps) {
  const {
    store, settings, boardStore, roles = null, ROSTER, ROSTER_VIEW, LABELS, AUTH, NEED_CODE,
    codeOk, guard, tooMany, noteFail, fails, IS_PROD, HL_KEY, accounts,
    clipStore = null, quickStore = null, eventStore = null, numbers = null, HL_OWNER = '', SITE = '',
    login = require('./login-gate')(accounts),
  } = deps;
  const labelOf = n => LABELS[n] || n;
  // 회원 = 명부(ROSTER) + 구글 로그인으로 승인된 새 회원(accounts). 새 회원은 활동명이 곧 이름이다.
  async function extras() {
    if (!accounts) return [];
    const list = await accounts.extraMembers().catch(() => []);
    return list.filter(n => !ROSTER.includes(n));
  }
  async function rosterSet() { return new Set([...ROSTER, ...(await extras())]); }
  async function membersView() {
    const ex = (await extras()).map(v => ({ v, label: v, extra: true }));
    return [...ROSTER_VIEW, ...ex].sort((a, b) => a.label.localeCompare(b.label, 'ko'));
  }

  const wrap = fn => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { await fn(req, res); }
    catch (e) {
      if (e instanceof R.MatchError || e instanceof Q.QuickError || e instanceof FLOW.FlowError || e instanceof RV.ReviewError) return res.status(e.status).json({ error: e.message });
      console.error('[경기]', e);
      res.status(503).json({ error: '경기 기록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' });
    }
  };
  const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
  const idOf = req => { const n = Number(req.params.id); return Number.isInteger(n) && n > 0 ? n : null; };

  // ---------- 기록원 ----------
  async function recorders() {
    const raw = await settings.get('match_recorders').catch(() => null);
    const known = await rosterSet();
    try { const a = JSON.parse(raw || '[]'); return Array.isArray(a) ? a.filter(n => known.has(n)) : []; }
    catch (e) { return []; }
  }
  async function coachesNow() {
    if (!boardStore) return [];
    const st = await boardStore.state().catch(() => null);
    if (!st) return [];
    return [...(st.coaches || []), ...((st.delegates || []).flat())].filter(Boolean);
  }
  async function canRecord(name) {
    if (!(await rosterSet()).has(name)) return false;
    if ((await recorders()).includes(name)) return true;
    return (await coachesNow()).includes(name);
  }

  // 직책으로 기록할 수 있는 분: 회장과, 일정을 맡는 운영단
  const roleRecords = async req => !!roles && (await roles.can(req, 'all') || await roles.can(req, 'events'));

  // 기록원 확인. 총무 열쇠가 있으면 그것으로 통과. 성공하면 {admin, name, canDeleteAll}.
  // canDeleteAll: 골 기록·직접 넣은 점수·하이라이트가 있는 경기도 지울 수 있는지 — 총무(열쇠)와 회장·운영단(직책)만.
  // any: 골 장면 채우기처럼 회원이면 누구나 할 수 있는 일. 본인 확인은 똑같이 한다.
  async function recAuth(req, res, any = false) {
    const may = async n => (any ? (await rosterSet()).has(n) : canRecord(n));
    if (req.query.key) {
      if (!guard(req, res)) return null;
      return { admin: true, name: req.role ? req.role.name : null, canDeleteAll: true };
    }
    const who = (req.body && req.body.who) || {};
    // 구글 로그인이 켜져 있으면 로그인한 본인으로만 기록한다(번호 없음). 꺼져 있으면 예전 이름 + 뒷 4자리.
    if (login.on) {
      const me = await login.need(req, res);
      if (!me) return null;
      const role = await roleRecords(req);
      if (await may(me)) return { admin: false, name: me, viaLogin: true, canDeleteAll: role };
      if (role) return { admin: false, name: me, viaLogin: true, canDeleteAll: true };
      bad(res, '기록원이나 자체전 감독만 기록할 수 있습니다. 총무에게 기록원 지정을 요청해 주세요.', 403);
      return null;
    }
    if (accounts && !who.name) {
      const me = await accounts.memberOf(req);
      if (me && (await may(me))) return { admin: false, name: me, viaLogin: true, canDeleteAll: false };
      if (me) { bad(res, '기록원이나 자체전 감독만 기록할 수 있습니다. 총무에게 기록원 지정을 요청해 주세요.', 403); return null; }
    }
    const name = String(who.name || '');
    if (!(await may(name))) { bad(res, '기록원이나 자체전 감독만 기록할 수 있습니다. 총무에게 기록원 지정을 요청해 주세요.', 403); return null; }
    if (NEED_CODE) {
      if (!Object.prototype.hasOwnProperty.call(AUTH, name)) {
        bad(res, '연락처가 등록되지 않아 본인 확인을 할 수 없습니다. 총무에게 대신 요청해 주세요.', 403);
        return null;
      }
      const bucket = 'rec|' + name + '|' + (req.ip || '');
      if (tooMany(bucket)) { bad(res, '입력 가능 횟수를 초과했습니다. 10분 후 다시 시도해 주세요.', 429); return null; }
      const code = String(who.code || '').replace(/\D/g, '');
      if (code.length !== 4 || !codeOk(name, code)) {
        noteFail(bucket);
        bad(res, '전화번호 뒷 4자리가 맞지 않습니다.', 403);
        return null;
      }
      fails.delete(bucket);
    } else if (IS_PROD) {
      bad(res, '본인 확인 설정이 없어 현재 총무만 기록할 수 있습니다.', 403);
      return null;
    }
    return { admin: false, name };
  }

  // ---------- 응답 모양 ----------
  const drivesOf = v => (v && (v.drives || (v.drive ? [v.drive] : []))) || [];
  function summary(m) {
    const s = R.scoreOf(m);
    return {
      id: m.id, date: m.date, label: m.label, kind: m.kind, title: R.matchTitle(m),
      teams: [R.teamName(m, 0), R.teamName(m, 1)], score: s, manualScore: Array.isArray(m.score),
      players: new Set(m.lineup.map(r => r.member)).size,
      goals: m.events.length,
      video: m.video ? m.video.url : null,
      videoTitle: m.video ? m.video.title : null,
      drive: (m.video && m.video.drive) || null,
      drives: drivesOf(m.video),
      judgeUntil: R.closeAt(m) || null,
      scenes: R.scenesOf(m).map(s => ({ ...s, ...(s.scorer ? { scorerLabel: labelOf(s.scorer) } : {}), ...(s.assist ? { assistLabel: labelOf(s.assist) } : {}), ...(s.by ? { byLabel: labelOf(s.by) } : {}) })),
      squad: [0, 1].map(t => [...new Set(m.lineup.filter(r => r.team === t).map(r => r.member))]),
    };
  }
  function detail(m) {
    return {
      ...summary(m),
      opponent: m.opponent, names: m.names, duration: m.duration, note: m.note,
      manual: m.score, eventScore: R.scoreFromEvents(m),
      lineup: m.lineup.map(r => ({ ...r, label: labelOf(r.member), minutes: R.stintMinutes(m, r) })),
      events: m.events.map(e => ({
        ...e,
        scorerLabel: e.scorer ? labelOf(e.scorer) : null,
        assistLabel: e.assist ? labelOf(e.assist) : null,
      })),
      videoInfo: m.video,
    };
  }
  // 구글 로그인이 켜져 있으면 원본(드라이브) 링크는 로그인한 회원에게만 준다. 원본에는 편집 안 한 영상이 그대로 있다.
  const strip = async (req, x) => {
    if (!login.on || (await login.member(req))) return x;
    const one = m => ({ ...m, drive: null, drives: [], ...(m.videoInfo ? { videoInfo: { ...m.videoInfo, drive: null, drives: [] } } : {}) });
    return Array.isArray(x) ? x.map(one) : one(x);
  };
  // 시즌은 해마다 나눈다 (단장 요청 2026-12-31). year=latest 는 기록이 있는 가장 최근 해다 —
  // 새해 첫 경기를 기록하기 전에는 지난 시즌이, 기록한 뒤에는 새 시즌이 먼저 보인다.
  const newest = all => all.map(m => (m.date || '').slice(0, 4)).sort().pop() || Q.todayKst().slice(0, 4);
  const filt = (q, all) => ({
    year: q.year === 'latest' ? newest(all) : /^\d{4}$/.test(q.year || '') ? q.year : null,
    month: /^\d{4}-\d{2}$/.test(q.month || '') ? q.month : null,
    kind: R.KINDS.includes(q.kind) ? q.kind : null,
  });
  const yearsOf = all => [...new Set([Q.todayKst(), ...all.map(m => m.date || '')].map(d => d.slice(0, 4)).filter(Boolean))].sort().reverse();

  // 그날 일정이 상대팀 경기인지. 경기를 시작할 때 종류·상대 이름·게시한 스타팅 라인업을 여기서 가져온다 (단장 요청 2027-01-02)
  async function opponentDay(date) {
    if (!eventStore) return null;
    const ev = (await eventStore.all()).filter(e => e.date === date && e.kind !== 'event' && e.status === 'open')
      .sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')) || a.id - b.id)[0];
    return ev && ev.kind === 'match' ? { opponent: ER.opponentOf(ev), line: await START.published(settings, ev.id) } : null;
  }

  // ---------- 보기 (누구나) ----------
  app.get('/api/matches/meta', wrap(async (req, res) => {
    const [all, recs, coaches] = await Promise.all([store.all(), recorders(), coachesNow()]);
    const me = accounts ? await accounts.memberOf(req) : null;
    // 회장·운영단은 골·점수·영상이 있는 경기도 지운다 (화면이 「이 경기 지우기」를 항상 보여 줄 수 있게 내려준다)
    const canDeleteAll = !!(login.on && me && (await roleRecords(req)));
    const can = !!(login.on && me && (canDeleteAll || (await canRecord(me))));
    const opp = await opponentDay(Q.todayKst()).catch(() => null);
    res.json({
      today: opp && { opponent: opp.opponent, line: !!opp.line },
      members: await membersView(),
      positions: C.POSITIONS.map(p => ({ id: p.id, name: p.name, group: p.group })),
      kinds: R.KINDS.map(k => ({ id: k, name: R.KIND_LABEL[k] })),
      duration: R.DURATION_DEFAULT,
      recorders: [...new Set([...recs, ...coaches])].map(n => ({ v: n, label: labelOf(n) })),
      years: yearsOf(all),
      needCode: NEED_CODE && !login.on,
      login: !!(accounts && accounts.enabled),
      me,
      can,
      canDeleteAll,
    });
  }));

  // 경기 기록에 붙기 전에 만든 하이라이트 (2026-06-07 ~ 12-13, 유튜브 공개 영상). 화면에만 같이 보이고 경기 기록은 만들지 않는다.
  const CLIPS = require('./highlights.json');

  app.get('/api/matches', wrap(async (req, res) => {
    const [all, quick] = await Promise.all([store.all(), quickAll()]);
    const f = filt(req.query, [...all, ...quick]);
    const list = R.filterMatches(all, f)
      .sort((a, b) => b.date.localeCompare(a.date) || b.label - a.label);
    // 경기 목록에 간단 기록도 같은 날짜 줄에 같이 보여 준다 (목록에서 바로 열어 고치거나 지울 수 있게).
    const detailedDates = new Set(all.map(m => m.date).filter(Boolean));
    const qList = R.filterQuick(quick, f).slice()
      .sort((a, b) => b.date.localeCompare(a.date))
      .map(q => {
        const ps = (q.players || []).filter(p => p && p.member);
        return {
          date: q.date, kind: q.kind || 'scrimmage', title: R.quickTitle(q.date),
          players: ps.length,
          goals: ps.reduce((s, p) => s + (p.goals || 0), 0),
          assists: ps.reduce((s, p) => s + (p.assists || 0), 0),
          byLabel: q.by ? labelOf(q.by) : '총무', at: q.at || null,
          detailed: detailedDates.has(q.date),
        };
      });
    res.json({ matches: await strip(req, list.map(summary)), quick: qList, year: f.year, years: yearsOf([...all, ...quick]), clips: CLIPS, ...((await isOwner(req)) ? { flow: true } : {}) });
  }));

  app.get('/api/matches/:id(\\d+)', wrap(async (req, res) => {
    const m = await store.get(idOf(req));
    if (!m) return bad(res, '해당 경기가 없습니다.', 404);
    const day = (await store.all()).filter(x => x.date === m.date).sort((a, b) => a.label - b.label).map(x => ({ id: x.id, label: x.label }));
    res.json({ ...(await strip(req, detail(m))), day });
  }));

  const quickAll = async () => (quickStore ? quickStore.all() : []);

  app.get('/api/match-stats', wrap(async (req, res) => {
    const [all, quick] = await Promise.all([store.all(), quickAll()]);
    const f = filt(req.query, [...all, ...quick]);
    const rows = R.playerStats(all, f, quick).map(x => ({ ...x, label: labelOf(x.member) }));
    // 경기에 적힌 날 수: 간단 기록이 있는 날은 자세한 경기 대신 간단 기록 하나로 센다
    const qs = R.filterQuick(quick, f), qDates = new Set(qs.map(q => q.date));
    const count = R.filterMatches(all, f).filter(m => !qDates.has(m.date)).length + qs.length;
    res.json({ rows, matches: count, year: f.year, years: yearsOf([...all, ...quick]) });
  }));

  app.get('/api/match-stats/player', wrap(async (req, res) => {
    const name = String(req.query.name || '');
    if (!(await rosterSet()).has(name)) return bad(res, '명부에 없는 이름입니다.', 404);
    const [all, quick] = await Promise.all([store.all(), quickAll()]);
    const f = filt(req.query, [...all, ...quick]);
    const mine = R.playerStats(all, f, quick).find(x => x.member === name)
      || { member: name, apps: 0, minutes: 0, goals: 0, assists: 0, og: 0, w: 0, d: 0, l: 0, points: 0, mainPos: null };
    res.json({ ...mine, label: labelOf(name), games: R.playerGames(R.filterMatches(all, f), name, R.filterQuick(quick, f)),
      plays: R.playsOf(R.filterMatches(all, f), name).map(p => ({ ...p, ...(p.mate ? { mate: labelOf(p.mate) } : {}) })), year: f.year, years: yearsOf([...all, ...quick]) });
  }));

  // ---------- 기록 (기록원·총무) ----------
  // 화면이 「기록 모드」로 들어갈 때 한 번 확인한다.
  app.post('/api/matches/auth', wrap(async (req, res) => {
    const a = await recAuth(req, res);
    if (!a) return;
    res.json({ ok: true, admin: a.admin, name: a.name, label: a.name ? labelOf(a.name) : '총무' });
  }));

  // 새 경기. fromBoard면 지금 자체전 보드의 두 팀·자리를 라인업으로 가져온다.
  app.post('/api/matches', wrap(async (req, res) => {
    const a = await recAuth(req, res);
    if (!a) return;
    const b = req.body || {};
    const m = R.blank();
    const opp = b.fromEvent && !b.from ? await opponentDay(String(b.date || '')) : null;
    if (opp) { b.kind = 'opponent'; b.opponent = opp.opponent; }
    R.setMeta(m, {
      date: b.date, label: b.label || 1, kind: b.kind || 'scrimmage',
      ...(b.opponent !== undefined ? { opponent: b.opponent } : {}),
      ...(b.duration !== undefined ? { duration: b.duration } : {}),
    });
    let bench = [];
    const prev = b.from ? await store.get(Number(b.from) || 0) : null;
    if (b.from && !prev) return bad(res, '앞 경기를 찾지 못했습니다.', 404);
    if (prev) R.follow(m, prev);
    else if (opp) { if (opp.line) { const known = await rosterSet(); R.setLineup(m, START.toRows(opp.line, known), known); } }
    else if (b.fromBoard && m.kind === 'scrimmage' && boardStore) {
      const st = await boardStore.state();
      const known = await rosterSet();
      const got = R.lineupFromBoard(st, known, C);
      R.setMeta(m, { names: got.names });
      R.setLineup(m, got.rows, known);
      bench = got.bench.map(x => ({ ...x, label: labelOf(x.member) }));
    }
    const made = await store.create(m);
    res.json({ ok: true, match: detail(made), bench });
  }));

  app.post('/api/matches/:id(\\d+)/meta', wrap(async (req, res) => {
    const a = await recAuth(req, res);
    if (!a) return;
    const f = { ...(req.body || {}) }; delete f.who;
    const m = await store.update(idOf(req), d => R.setMeta(d, f));
    res.json({ ok: true, match: detail(m) });
  }));

  app.post('/api/matches/:id(\\d+)/lineup', wrap(async (req, res) => {
    const a = await recAuth(req, res);
    if (!a) return;
    const rows = (req.body || {}).rows;
    const known = await rosterSet();
    const m = await store.update(idOf(req), d => R.setLineup(d, rows, known));
    res.json({ ok: true, match: detail(m) });
  }));

  app.post('/api/matches/:id(\\d+)/events', wrap(async (req, res) => {
    const a = await recAuth(req, res);
    if (!a) return;
    const ev = (req.body || {}).event || {};
    const known = await rosterSet();
    const m = await store.update(idOf(req), d => R.addEvent(d, ev, known));
    res.json({ ok: true, match: detail(m) });
  }));

  app.post('/api/matches/:id(\\d+)/events/:eid(\\d+)', wrap(async (req, res) => {
    const a = await recAuth(req, res);
    if (!a) return;
    const eid = Number(req.params.eid);
    const body = req.body || {};
    const known = await rosterSet();
    const m = await store.update(idOf(req), d => (body.remove
      ? R.delEvent(d, eid) : R.editEvent(d, eid, body.event || {}, known)));
    res.json({ ok: true, match: detail(m) });
  }));

  // 골 장면 채우기 — 회원이면 누구나. 영상을 보고 누구의 골이고 도움인지, 골이 아닌지 적는다.
  app.post('/api/matches/:id(\\d+)/scenes/:sid(\\d+)', wrap(async (req, res) => {
    const a = await recAuth(req, res, true);
    if (!a) return;
    const known = await rosterSet();
    const m = await store.update(idOf(req), d => R.markScene(d, Number(req.params.sid), req.body || {}, a.name || '총무', known));
    res.json({ ok: true, match: await strip(req, summary(m)) });
    sweepQuietly();
  }));

  // 경기 지우기 — 총무(열쇠)와 회장·운영단(직책)은 골 기록·직접 점수·하이라이트가 있어도 지운다.
  // 일반 기록원은 잘못 만든 빈 경기만 지우고, 일반 회원은 위 recAuth 에서 막힌다.
  app.post('/api/matches/:id(\\d+)/delete', wrap(async (req, res) => {
    const a = await recAuth(req, res);
    if (!a) return;
    const id = idOf(req);
    if (!id) return bad(res, '해당 경기가 없습니다.', 404);
    if (!a.admin && !a.canDeleteAll) {                 // 기록원은 잘못 만든 빈 경기만 지운다
      const m = await store.get(id);
      if (!m) return bad(res, '해당 경기가 없습니다.', 404);
      if (m.events.length || m.score || m.video) return bad(res, '골 기록·직접 입력한 점수·하이라이트가 있는 경기는 총무·회장·운영단만 삭제할 수 있습니다.', 403);
    }
    const n = await store.del(id);
    if (!n) return bad(res, '해당 경기가 없습니다.', 404);
    res.json({ ok: true, deleted: n });
  }));

  app.get('/api/matches/admin/recorders', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    const recs = await recorders();
    res.json({ recorders: recs.map(n => ({ v: n, label: labelOf(n) })), coaches: (await coachesNow()).map(n => ({ v: n, label: labelOf(n) })) });
  }));
  app.post('/api/matches/admin/recorders', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    const names = (req.body || {}).names;
    if (!Array.isArray(names) || names.length > 20) return bad(res, '기록원 목록이 맞지 않습니다.');
    const known = await rosterSet();
    const ok = [...new Set(names.map(String))].filter(n => known.has(n));
    await settings.set('match_recorders', JSON.stringify(ok));
    res.json({ ok: true, recorders: ok.map(n => ({ v: n, label: labelOf(n) })) });
  }));

  // ---------- HLEditor 연동 ----------
  // HLEditor가 YouTube에 올린 뒤 부른다. 날짜+경기 번호로 경기를 찾아 영상을 붙이고, 없으면 빈 경기를 만든다.
  //   헤더 x-hl-key: HL_KEY (Render 환경변수). 없으면 이 기능은 꺼져 있다.
  //   body: {date:'YYYY-MM-DD', label:1, url, drive?, drives?:[], title?, kind?:'scrimmage'|'opponent', opponent?}
  // 이미 적힌 경기 종류·상대 이름은 덮지 않는다 — 사람이 적은 값이 이긴다. 비어 있을 때만 채운다.
  const keyOk = k => {
    if (!HL_KEY) return false;
    const a = Buffer.from(String(k || '')), b = Buffer.from(HL_KEY);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  app.post('/api/matches/video', wrap(async (req, res) => {
    const b = req.body || {};
    if (req.get('x-hl-key') === undefined && (req.query.key || b.who)) {
      if (!(await recAuth(req, res))) return;              // 사람이 화면에서 직접 붙인다
    } else {
      if (!HL_KEY) return bad(res, '영상 연동이 설정되지 않았습니다 (HL_KEY).', 503);
      if (!keyOk(req.get('x-hl-key'))) return bad(res, '연동 키가 맞지 않습니다.', 403);
    }
    if (!R.isDate(b.date)) return bad(res, '날짜를 YYYY-MM-DD로 보내 주세요.');
    const label = Number(b.label);
    if (!Number.isInteger(label) || label < 1 || label > 20) return bad(res, '경기 번호가 맞지 않습니다.');
    const video = R.cleanVideo({ url: b.url, title: b.title, drive: b.drive, drives: b.drives });
    const scenes = b.scenes === undefined ? null : R.cleanScenes(b.scenes);
    const fill = d => {
      // 장면 목록 없이 같은 영상을 다시 보내면 전에 받은 목록을 지킨다
      const list = scenes || (d.video && d.video.url === video.url && d.video.scenes) || [];
      // 같은 영상을 원본 링크 없이 다시 보내면, 전에 적어 둔 원본 링크는 지우지 않는다
      if (d.video && d.video.url === video.url) video.at = d.video.at || video.at;     // 같은 영상을 다시 보내도 판독 마감은 미뤄지지 않는다
      else { delete d.ytSig; delete d.ytTried; }                                       // 새 영상의 구간 정보에는 아직 골 표시가 없다
      const keep = !video.drive && d.video && d.video.url === video.url ? drivesOf(d.video) : drivesOf(video);
      d.video = { ...video, drive: keep[0] || null };
      if (keep.length > 1) d.video.drives = keep;
      if (list.length) d.video.scenes = list;
      const untouched = !d.lineup.length && !d.events.length && !d.opponent;
      if (R.KINDS.includes(b.kind) && untouched) d.kind = b.kind;
      if (d.kind === 'opponent' && !d.opponent && b.opponent) R.setMeta(d, { opponent: b.opponent });
      return d;
    };
    const found = await store.find(b.date, label);
    if (found) {
      const m = await store.update(found.id, fill);
      return res.json({ ok: true, id: m.id, created: false });
    }
    const m = fill(R.setMeta(R.blank(), { date: b.date, label }));
    try {
      const made = await store.create(m);
      return res.json({ ok: true, id: made.id, created: true });
    } catch (e) {
      // 동시에 두 번 오면 한쪽이 겹침으로 막힌다 — 그때는 생긴 경기에 붙인다.
      if (!(e instanceof R.MatchError) || e.status !== 409) throw e;
      const again = await store.find(b.date, label);
      const upd = await store.update(again.id, fill);
      return res.json({ ok: true, id: upd.id, created: false });
    }
  }));

  // 골 판독용 짧은 영상(mp4). 영상 처리기가 장면마다 하나씩 보내고, 회원 화면이 받아 튼다. 로그인 관문은 security.js 가 지킨다.
  app.post('/api/matches/:id(\\d+)/scenes/:sid(\\d+)/clip', (req, res, next) => (clipStore && keyOk(req.get('x-hl-key')) ? next() : bad(res, '연동 키가 맞지 않습니다.', 403)),
    express.raw({ type: 'video/mp4', limit: '6mb' }), wrap(async (req, res) => {
      const id = idOf(req), sid = Number(req.params.sid), b = req.body;
      if (!Buffer.isBuffer(b) || b.length < 12 || b.toString('latin1', 4, 8) !== 'ftyp') return bad(res, 'mp4 영상이 아닙니다.');
      const m = await store.get(id);
      if (!m || !R.scenesOf(m).some(s => s.id === sid)) return bad(res, '해당 장면이 없습니다.', 404);
      // 자리가 모자라면 마감이 지난 경기 중 오래된 것부터 비운다. 새 경기를 못 받는 일이 없게 한다
      const old = (await store.all()).filter(x => x.id !== id && (x.clipIds || []).length && x.date < m.date && Date.now() >= R.closeAt(x)).sort((x, y) => x.date.localeCompare(y.date));
      while (await clipStore.size() + b.length > CLIP_MAX && old.length) await dropClips(old.shift().id);
      if (await clipStore.size() + b.length > CLIP_MAX) return bad(res, '짧은 영상을 저장할 공간이 부족합니다.', 507);
      await clipStore.put(id, sid, b);
      await store.update(id, d => { d.clipIds = [...new Set([...(d.clipIds || []), sid])]; return d; });
      res.json({ ok: true });
    }));
  app.get('/api/matches/:id(\\d+)/scenes/:sid(\\d+)/clip', wrap(async (req, res) => {
    const b = clipStore && await clipStore.get(idOf(req), Number(req.params.sid));
    if (!b) return bad(res, '영상이 없습니다.', 404);
    res.set({ 'Content-Type': 'video/mp4', 'Cache-Control': 'private, max-age=86400' });
    res.send(b);
  }));

  // 다 쓴 짧은 영상 지우기. 서버가 켜질 때, 판독이 저장될 때, 처리기가 들를 때 한 시간에 한 번까지 돈다
  async function dropClips(id) {
    await store.update(id, d => { delete d.clipIds; return d; });      // 표시부터 뗀다 — 화면이 없는 영상을 찾지 않게
    await clipStore.drop(id);
  }
  let sweptAt = 0;
  async function sweep(force) {
    const now = Date.now();
    if (!clipStore || (!force && now - sweptAt < 3600000)) return;
    sweptAt = now;
    for (const m of await store.all()) {
      if (R.clipsOver(m, now)) await dropClips(m.id);
    }
  }
  const sweepQuietly = () => sweep().catch(e => console.error('[판독 영상] 정리 실패:', e.message));
  sweepQuietly();

  // 영상 처리기가 들러서 할 일을 가져간다: 짧은 영상이 필요한 장면, 유튜브 구간 정보를 새로 적을 경기. 회원 이름은 주지 않는다.
  app.get('/api/matches/judge', wrap(async (req, res) => {
    if (!keyOk(req.get('x-hl-key'))) return bad(res, '연동 키가 맞지 않습니다.', 403);
    await sweep(true);
    const now = Date.now(), out = [];
    for (const m of await store.all()) {
      const clips = clipStore ? R.clipsWanted(m, now) : [], due = R.youtubeDue(m), j = R.judgeOf(m);
      if (!clips.length && !due) continue;
      out.push({ id: m.id, date: m.date, label: m.label, clips, youtube: due ? { url: m.video.url, sig: j.sig,
        scenes: R.scenesOf(m).map(s => ({ id: s.id, goal: s.state === 'goal', side: s.state === 'goal' && m.kind === 'opponent' ? (s.team === 0 ? '한울타리' : '상대팀') : null })) } : null });
      // 한 번 건넨 결과로는 처리기를 또 깨우지 않는다. 유튜브가 안 되면 다음 실행 때 다시 건네받는다
      if (due) await store.update(m.id, d => { d.ytTried = j.sig; return d; });
    }
    res.json({ matches: out });
  }));
  app.post('/api/matches/:id(\\d+)/judge', wrap(async (req, res) => {
    if (!keyOk(req.get('x-hl-key'))) return bad(res, '연동 키가 맞지 않습니다.', 403);
    const sig = String((req.body || {}).sig ?? '').slice(0, 2000);
    await store.update(idOf(req), d => { d.ytSig = sig; return d; });
    res.json({ ok: true });
  }));
  // 새 판독 결과가 있고 30분 동안 더 고치지 않았으면 처리기를 깨운다 (Code.gs syncReview_)
  const judged = async () => (await store.all()).some(m => { const j = R.judgeOf(m); return R.youtubeDue(m) && j.sig !== m.ytTried && Date.now() - Date.parse(j.at || 0) > 1800000; });

  // ---------- 하이라이트 처리 상태와 영상 검토 (단장 본인만) ----------
  // 이름만으로는 열지 않는다. 가입할 때 이름은 본인이 적는 것이라, 번호까지 확인된 계정이어야 한다.
  async function isOwner(req) {
    if (!HL_OWNER || !accounts || !accounts.enabled) return false;
    const p = await accounts.principal(req);
    return !!(p && p.phoneOk && p.name === HL_OWNER);
  }
  const readFlow = async () => { try { return JSON.parse((await settings.get('hl_flow')) || 'null') || {}; } catch (e) { return {}; } };
  let flowTurn = Promise.resolve();                 // 단계와 확인할 일이 동시에 와도 서로 덮지 않게 차례로 적는다
  app.post('/api/matches/flow', wrap(async (req, res) => {
    if (!HL_KEY) return bad(res, '영상 연동이 설정되지 않았습니다 (HL_KEY).', 503);
    if (!keyOk(req.get('x-hl-key'))) return bad(res, '연동 키가 맞지 않습니다.', 403);
    const run = flowTurn.then(async () => settings.set('hl_flow', JSON.stringify(FLOW.merge(await readFlow(), req.body, new Date().toISOString()))));
    flowTurn = run.catch(() => {});
    await run;
    res.json({ ok: true });
  }));
  app.get('/api/matches/flow', wrap(async (req, res) => {
    // 볼 수 없는 분에게는 이런 화면이 있다는 것도 알리지 않는다
    if (!(await isOwner(req))) return bad(res, '없는 주소입니다.', 404);
    const f = await readFlow();
    res.json({ state: f.state || null, notes: f.notes || null, post: FLOW.bandText(await store.all(), SITE || `${req.protocol}://${req.get('host')}`, labelOf) });
  }));

  // 영상 검토 (review-rules.js). 목록과 요청을 한 칸에 적으므로 고치는 일은 차례로 한다
  const readReview = async () => JSON.parse((await settings.get('hl_review')) || 'null') || {};
  let reviewTurn = Promise.resolve();
  const editReview = fn => {
    const run = reviewTurn.then(async () => { const [st, out] = fn(await readReview()); await settings.set('hl_review', JSON.stringify(st)); return out; });
    reviewTurn = run.catch(() => {});
    return run;
  };
  // 검토할 경기가 있거나 일·월요일이면 5분마다, 아니면 한 시간마다 확인한다 (Code.gs syncReview_)
  const reviewView = st => {
    const day = new Date(Date.now() + 9 * 3600000).getUTCDay();
    return { view: st.view || null, viewAt: st.viewAt || null, seenAt: st.seenAt || null, ops: st.ops || [], results: st.results || {},
      soon: day < 2 || !!(st.view && st.view.games.some(g => ['pending', 'publish', 'running', 'failed'].includes(g.status))) };
  };
  app.post('/api/matches/review/sync', wrap(async (req, res) => {
    if (!HL_KEY) return bad(res, '영상 연동이 설정되지 않았습니다 (HL_KEY).', 503);
    if (!keyOk(req.get('x-hl-key'))) return bad(res, '연동 키가 맞지 않습니다.', 403);
    const reply = await editReview(st => { const r = RV.sync(st, req.body, new Date().toISOString()); return [r.state, r.reply]; });
    res.json({ ...reply, judged: await judged() });
  }));
  app.get('/api/matches/review', wrap(async (req, res) => {
    if (!(await isOwner(req))) return bad(res, '없는 주소입니다.', 404);
    res.json(reviewView(await readReview()));
  }));
  app.post('/api/matches/review', wrap(async (req, res) => {
    if (!(await isOwner(req))) return bad(res, '없는 주소입니다.', 404);
    const b = req.body || {};
    res.json(await editReview(st => { const n = b.cancel ? RV.cancelOp(st, b.cancel) : RV.addOp(st, b, new Date().toISOString()); return [n, reviewView(n)]; }));
  }));

  // ---------- 간단 골·도움 기록 ----------
  // 그날 참석 투표(「참석」)한 선수만 불러오고, 투표에 없던 선수는 명부에서 추가해 적는다.
  // 기본 날짜: 오늘 일정(자체전·경기)이 있으면 오늘, 없으면 가장 최근 지난 일정(또는 저장한 간단 기록) 날짜.
  if (!quickStore || !eventStore) return;            // 저장소가 없으면 이 기능은 꺼진다 (나머지는 그대로)
  const gamesOf = events => events.filter(e => e.kind !== 'event' && e.status === 'open');
  const eventsOn = (events, date) => gamesOf(events)
    .filter(e => e.date === date)
    .sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')) || a.id - b.id);
  const numOf = async () => { try { return (numbers ? await numbers() : {}) || {}; } catch (e) { return {}; } };

  async function quickView(wantDate) {
    const today = Q.todayKst();
    const [events, replies, quickList, matchList, num, members] = await Promise.all([
      eventStore.all().catch(() => []), eventStore.replies().catch(() => []),
      quickStore.all(), store.all(), numOf(), membersView(),
    ]);
    const games = gamesOf(events);
    const savedDates = new Set(quickList.map(q => q.date));
    const allDates = [...new Set([...games.map(e => e.date), ...quickList.map(q => q.date)])].filter(d => d && d <= today).sort();
    const date = Q.isDate(wantDate) ? wantDate : (allDates.includes(today) ? today : (allDates[allDates.length - 1] || today));

    const ev = eventsOn(events, date)[0] || null;
    const kind = ev && ev.kind === 'match' ? 'opponent' : 'scrimmage';
    const info = n => ({ member: n, label: labelOf(n), number: num[n] == null ? null : num[n] });
    const yes = ev ? [...new Set(replies.filter(r => r.id === ev.id && r.s === 'yes').map(r => r.member))] : [];
    const yesSet = new Set(yes);
    const savedDoc = quickList.find(q => q.date === date) || null;

    // 그날 자세한 경기 기록이 골을 갖고 있으면 미리 채워 준다 (아직 간단 기록을 저장하지 않은 날만).
    const tally = new Map();
    let detG = 0, detA = 0;
    for (const m of matchList) if (m.date === date) for (const e of m.events || []) {
      if (e.scorer && !e.og) { detG++; const t = tally.get(e.scorer) || { goals: 0, assists: 0 }; t.goals++; tally.set(e.scorer, t); }
      if (e.assist) { detA++; const t = tally.get(e.assist) || { goals: 0, assists: 0 }; t.assists++; tally.set(e.assist, t); }
    }
    const roster = await rosterSet();
    const base = new Map();
    const put = (n, goals, assists, added) => { if (roster.has(n)) base.set(n, { ...info(n), goals: goals || 0, assists: assists || 0, added: !!added }); };
    if (savedDoc) {
      for (const p of savedDoc.players || []) put(p.member, p.goals, p.assists, !yesSet.has(p.member));
      for (const n of yes) if (!base.has(n)) put(n, 0, 0, false);
    } else if (detG || detA) {
      for (const n of yes) { const t = tally.get(n) || {}; put(n, t.goals, t.assists, false); }
      for (const [n, t] of tally) if (!yesSet.has(n)) put(n, t.goals, t.assists, true);
    } else {
      for (const n of yes) put(n, 0, 0, false);
    }
    const players = [...base.values()].sort(Q.byNumber);

    // 최근 날짜 고르기: 지난 일정·저장한 날을 날짜 순으로
    const yesOfEv = new Map();
    for (const r of replies) if (r.s === 'yes') {
      if (!yesOfEv.has(r.id)) yesOfEv.set(r.id, new Set());
      yesOfEv.get(r.id).add(r.member);
    }
    const titleByDate = new Map();
    for (const e of games) if (!titleByDate.has(e.date)) titleByDate.set(e.date, ER.titleOf(e));
    const dates = [...new Set([...games.map(e => e.date), ...quickList.map(q => q.date)])]
      .filter(d => d && d <= today).sort().reverse().slice(0, 14).map(d => {
        const e0 = eventsOn(events, d)[0];
        return { date: d, title: titleByDate.get(d) || '기록', yes: e0 ? (yesOfEv.get(e0.id) || new Set()).size : 0, saved: savedDates.has(d) };
      });

    return {
      date, today, kind,
      event: ev ? { id: ev.id, title: ER.titleOf(ev), time: ev.time || '', place: ev.place || '', kind: ev.kind } : null,
      attendees: yes.map(info).sort(Q.byNumber),
      players,
      members: members.map(x => info(x.v)).sort(Q.byNumber),
      saved: savedDoc ? { at: savedDoc.at || null, by: savedDoc.by || null, byLabel: savedDoc.by ? labelOf(savedDoc.by) : '총무' } : null,
      detailed: (detG || detA) ? { goals: detG, assists: detA } : null,
      dates,
    };
  }

  app.get('/api/match-goals', wrap(async (req, res) => {
    res.json(await quickView(String(req.query.date || '') || null));
  }));

  app.post('/api/match-goals', wrap(async (req, res) => {
    const a = await recAuth(req, res);
    if (!a) return;
    const body = req.body || {};
    const doc = Q.cleanDoc(body, await rosterSet());
    // 빈 저장을 막는다 — 선수 0명짜리 간단 기록이 저장되면 그 날 자세한 경기 기록이 순위표에서 가려진다.
    if (!doc.players.length) return bad(res, '기록할 선수가 없습니다. 선수를 추가하거나, 기록이 없으면 「이 날 간단 기록 삭제」를 눌러 주세요.');
    const ev = eventsOn(await eventStore.all().catch(() => []), doc.date)[0] || null;
    const kind = ev && ev.kind === 'match' ? 'opponent' : (body.kind === 'opponent' ? 'opponent' : 'scrimmage');
    await quickStore.save(doc.date, {
      date: doc.date, kind, players: doc.players,
      by: a.name || null, at: new Date().toISOString(),
    });
    res.json({ ok: true, ...(await quickView(doc.date)) });
  }));

  // 그날 간단 기록 지우기 — 저장과 같은 권한(기록원·자체전 감독·회장·운영단·총무).
  // 지우면 같은 날 자세한 경기 기록이 다시 순위표에 반영된다.
  app.post('/api/match-goals/clear', wrap(async (req, res) => {
    const a = await recAuth(req, res);
    if (!a) return;
    const date = String((req.body || {}).date || '');
    if (!Q.isDate(date)) return bad(res, '날짜를 YYYY-MM-DD로 입력해 주세요.');
    await quickStore.del(date);
    res.json({ ok: true, ...(await quickView(date)) });
  }));
};
