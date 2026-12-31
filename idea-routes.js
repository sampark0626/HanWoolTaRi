// 건의함 API.  /api/ideas/*  ·  AI 비서용 페이지  /agent/ideas/<열쇠>
//
//   회원        본인이 적은 건의만 보고, 적고, 처리 전이면 지운다. 다른 회원의 건의는 보이지 않는다
//   회장·운영단  전체 보기, 상태와 답변 정하기, AI 비서용 주소 만들기·끊기 (roles.js 의 idea)
//   AI 비서      주소를 아는 쪽이 읽고, 처리 중인 건의에 상태와 답변을 적는다 (단장 결정 2026-12-31).
//               적은 사람은 담지 않고, 글 속의 이름·번호·이메일은 가린다. 사람이 처리한 건의는 고치지 못한다
//
//   주소의 열쇠는 만들 때 한 번만 보여주고 서버에는 해시만 둔다. 새로 만들면 전 주소는 바로 끊긴다.
//   이 주소로는 다른 어떤 자료도 열리지 않는다. 회원 관문(/api) 밖에 있는 것은 이 한 장뿐이다.
const crypto = require('crypto');
const form = require('express').urlencoded({ extended: false, limit: '16kb' });
const R = require('./idea-rules');
const LINK = 'idea_link';
// 듀엣이 답변할 때 읽는 플랫폼 사용 안내. 회원 화면이 바뀌면 함께 고친다
const GUIDE = require('fs').readFileSync(require('path').join(__dirname, 'agent-guide.md'), 'utf8');

module.exports = function mountIdeas(app, deps) {
  const { store, settings, LABELS = {}, ROSTER, guard, IS_PROD, accounts = null, login = require('./login-gate').OFF } = deps;
  const wrap = fn => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { await fn(req, res); }
    catch (e) {
      if (e instanceof R.IdeaError) return res.status(e.status).json({ error: e.message });
      console.error('[건의함]', e.message);
      res.status(503).json({ error: '건의함을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' });
    }
  };
  // 로그인한 본인. 로그인이 꺼진 로컬에서만 화면이 보낸 이름을 쓴다.
  async function me(req, res) {
    if (login.on) return login.need(req, res);
    const n = String(req.query.member || (req.body && req.body.member) || '');
    if (!IS_PROD && ROSTER.includes(n)) return n;
    res.status(403).json({ error: '구글로 로그인한 뒤 이용할 수 있습니다.' });
    return null;
  }
  const names = async () => [...ROSTER, ...Object.values(LABELS), ...(accounts && accounts.extraMembers ? (await accounts.extraMembers()).map(x => (typeof x === 'string' ? x : x.name || x.v || '')) : [])];
  const readLink = async () => { const raw = await settings.get(LINK); return raw ? JSON.parse(raw) : null; };
  const hash = t => crypto.createHash('sha256').update(String(t)).digest('hex');
  const mine = (list, who) => R.order(list.filter(x => x.by === who)).map(x => ({ id: x.id, text: x.text, at: x.at, state: x.state, reply: x.reply || '', ai: x.decidedBy === R.AGENT }));

  app.get('/api/ideas', wrap(async (req, res) => {
    const who = await me(req, res); if (!who) return;
    res.json({ states: R.STATES, max: R.TEXT_MAX, ideas: mine(await store.all(), who) });
  }));
  app.post('/api/ideas/add', wrap(async (req, res) => {
    const who = await me(req, res); if (!who) return;
    const text = R.cleanText(req.body && req.body.text), now = new Date().toISOString();
    if (R.overToday(await store.all(), who, now)) throw new R.IdeaError(`건의는 하루에 ${R.DAY_MAX}건까지 등록할 수 있습니다.`, 429);
    await store.create({ text, by: who, at: now, state: 'new', reply: '' });
    res.json({ ok: true });
  }));
  app.post('/api/ideas/del', wrap(async (req, res) => {
    const who = await me(req, res); if (!who) return;
    if (!(await store.delNew(Number(req.body && req.body.id) || 0, who))) throw new R.IdeaError('처리를 시작한 건의는 삭제할 수 없습니다.', 409);
    res.json({ ok: true });
  }));

  app.get('/api/ideas/admin/list', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    const l = await readLink();
    res.json({ states: R.STATES, link: l ? { at: l.at, by: l.by } : null,
      ideas: R.order(await store.all()).map(x => ({ ...x, byLabel: LABELS[x.by] || x.by })) });
  }));
  app.post('/api/ideas/admin/decide', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    await store.update(Number(req.body && req.body.id) || 0, { ...R.cleanDecision(req.body), decidedAt: new Date().toISOString(), decidedBy: (req.role && req.role.name) || '총무' });
    res.json({ ok: true });
  }));
  app.post('/api/ideas/admin/link', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    if ((req.body || {}).remove === true) { await settings.set(LINK, ''); return res.json({ ok: true }); }
    const token = crypto.randomBytes(32).toString('base64url');
    await settings.set(LINK, JSON.stringify({ hash: hash(token), at: new Date().toISOString(), by: (req.role && req.role.name) || '총무' }));
    res.json({ ok: true, path: '/agent/ideas/' + token });
  }));

  const page = fn => async (req, res) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).type('html');
    try {
      const l = await readLink(), a = Buffer.from(hash(req.params.token)), b = Buffer.from((l && l.hash) || '');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(404).send('<!doctype html><meta charset="utf-8"><p>열 수 없는 주소입니다.</p>');
      await fn(req, res);
    } catch (e) {
      console.error('[건의함]', e.message);
      res.status(503).send('<!doctype html><meta charset="utf-8"><p>건의함을 불러오지 못했습니다. 잠시 후 다시 열어 주세요.</p>');
    }
  };
  const draw = async (res, note) => res.send(R.agentPage(R.forAgent(await store.all(), await names()), Date.now(), note, GUIDE));
  app.get('/agent/ideas/:token', page((req, res) => draw(res, req.query.ok ? '답변을 등록했습니다.' : '')));
  app.post('/agent/ideas/:token', form, page(async (req, res) => {
    try {
      const b = req.body || {}, id = Number(b.id) || 0, x = (await store.all()).find(r => r.id === id);
      await store.update(id, { ...R.cleanAgent(x, b), decidedAt: new Date().toISOString(), decidedBy: R.AGENT });
    } catch (e) {
      if (!(e instanceof R.IdeaError)) throw e;
      return draw(res.status(e.status), e.message);
    }
    res.redirect(303, '/agent/ideas/' + req.params.token + '?ok=1');       // 새로 고쳐도 다시 보내지 않게
  }));
};
