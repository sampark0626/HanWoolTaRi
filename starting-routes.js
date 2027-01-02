// 상대팀 경기 스타팅 라인업 API.  /api/starting
//
//   보기   이번 주 경기면 참석한 분들을 누른 순서대로 회원 모두에게 준다. 화면이 자동으로 배치한다
//          선수단이 고친 라인업은 게시한 뒤에 회원이 본다. 게시 전에는 선수단(roles.js 의 lineup), 회장, 운영단장(HL_OWNER)만
//   작성   선수단만. 회장과 운영단장은 보기만 한다 (단장 요청 2027-01-02). 총무 비밀번호는 전처럼 모두 연다
const R = require('./starting-rules');
const ER = require('./event-rules');

module.exports = function mountStarting(app, deps) {
  const { settings, eventStore, ROSTER, LABELS, DORMANT, KEEPERS = [], guard, roles, accounts, login, numbers = async () => ({}), HL_OWNER = '', now = Date.now } = deps;
  const labelOf = n => LABELS[n] || n;
  const everyone = async () => [...new Set([...ROSTER, ...(accounts && accounts.enabled ? await accounts.extraMembers() : [])])];
  const wrap = fn => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { await fn(req, res); }
    catch (e) {
      if (e instanceof R.StartError) return res.status(e.status).json({ error: e.message });
      console.error('[라인업]', e);
      res.status(503).json({ error: '라인업을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' });
    }
  };
  async function view(who, edit, see) {
    const ev = R.nextMatch(await eventStore.all(), now());
    if (!ev) return { event: null, edit, see };
    const [raw, replies, num, all] = await Promise.all([settings.get('starting'), eventStore.replies(), numbers().catch(() => ({})), everyone()]);
    const soon = R.isSoon(ev, now()), active = R.isActive(ev, now()), d = R.parse(raw)[ev.id] || null, shown = active && d && (d.open || see) ? d : null;
    // 먼저 참석을 누른 순. 자동 배치와 서브가 이 순서를 따른다
    const going = new Set(replies.filter(r => r.id === ev.id && r.s === 'yes').sort((a, b) => String(a.at).localeCompare(String(b.at))).map(r => r.member)), put = new Set(shown ? shown.slots : []);
    // 참석하는 분과 배치한 분. 작성하는 선수단에게만 나머지 활동 회원도 준다
    const known = new Set(all);
    const list = soon ? [...[...going].filter(n => known.has(n)), ...all.filter(n => !going.has(n) && (put.has(n) || (edit && active && !DORMANT.has(n))))] : [];
    return {
      event: { id: ev.id, title: ER.titleOf(ev), date: ev.date, time: ev.time, place: ev.place }, soon, active, edit, see,
      rev: see && d ? d.rev : 0,
      line: shown ? { form: shown.form, slots: shown.slots, open: shown.open, at: shown.at, ...(see && shown.by ? { by: labelOf(shown.by) } : {}) } : null,
      keeper: (soon && KEEPERS.find(n => going.has(n) && known.has(n))) || null,     // 자동 배치에서 GK 에 고정할 분
      pool: list.map(v => ({ v, label: labelOf(v), num: num[v] == null ? null : num[v], going: going.has(v) })),
    };
  }

  app.get('/api/starting', wrap(async (req, res) => {
    if (req.query.key && !guard(req, res)) return;
    const w = await roles.who(req), key = !!req.query.key;
    const edit = key || w.caps.includes('lineup');
    const boss = w.caps.includes('all') || !!HL_OWNER && w.name === HL_OWNER && (await login.phone(req)) === 'ok';
    res.json(await view(w.name, edit, edit || boss));
  }));

  let chain = Promise.resolve();                     // 두 분이 함께 저장해도 한 번에 하나씩
  app.post('/api/starting/save', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    if (req.role && !req.role.caps.includes('lineup')) return res.status(403).json({ error: '스타팅 라인업은 선수단만 작성할 수 있습니다.' });
    const b = req.body || {}, by = req.role ? req.role.name : null;
    const run = chain.then(async () => {
      const ev = R.nextMatch(await eventStore.all(), now());
      if (!ev || ev.id !== Number(b.id)) throw new R.StartError('일정이 바뀌었습니다. 화면을 새로 열어 주세요.', 409);
      if (!R.isActive(ev, now())) throw new R.StartError('스타팅 라인업은 경기 하루 전부터 작성할 수 있습니다.', 403);
      const all = R.parse(await settings.get('starting')), cur = all[ev.id];
      if ((cur ? cur.rev : 0) !== Number(b.rev)) throw new R.StartError('다른 분이 먼저 저장했습니다. 「다시 불러오기」를 누른 뒤 수정해 주세요.', 409);
      all[ev.id] = { ...R.clean(b, new Set(await everyone())), rev: (cur ? cur.rev : 0) + 1, by, at: new Date(now()).toISOString() };
      await settings.set('starting', JSON.stringify(R.trim(all)));
    });
    chain = run.catch(() => {});
    await run;
    res.json(await view(by, true, true));
  }));
};
