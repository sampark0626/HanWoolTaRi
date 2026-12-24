// 게시판 API.  /api/posts/*
//
//   누구나(링크)        보기: GET /api/posts — 글과 회비 규칙
//   임원진              글 올리기, **자기 글** 고치기·지우기. 구글 로그인, 꺼져 있으면 이름 + 전화 뒷 4자리(틀리면 막는다)
//   총무(열쇠, ?key=)   모든 글, 회비 규칙 고치기, 임원진 지정
//
//   사진은 글마다 한 장. 글과 따로 settings 의 post_img_<글 번호>에 둔다 — 목록을 부를 때마다 사진까지 읽지 않게.
//   보기: GET /api/posts/:id/image
//   임원진 명단은 총무가 화면에서 정하고 DB(settings 의 post_staff)에 둔다 — 코드에 이름을 적지 않는다.
const R = require('./post-rules');

module.exports = function mountPosts(app, deps) {
  const {
    store, settings, ROSTER, LABELS, AUTH, NEED_CODE, codeOk, guard, tooMany, noteFail, fails,
    IS_PROD, accounts, login = require('./login-gate').OFF,
  } = deps;
  const labelOf = n => LABELS[n] || n;
  const known = async () => new Set([...ROSTER, ...(accounts && accounts.enabled ? await accounts.extraMembers() : [])]);
  const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
  const wrap = fn => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { await fn(req, res); }
    catch (e) {
      if (e instanceof R.PostError) return res.status(e.status).json({ error: e.message });
      console.error('[게시판]', e);
      res.status(503).json({ error: '게시판을 불러오지 못했습니다. 잠시 뒤에 다시 해주세요.' });
    }
  };
  const readJson = async (key, dflt) => {
    const raw = await settings.get(key);
    try { return raw ? JSON.parse(raw) : dflt; } catch (e) { return dflt; }
  };
  const staff = async () => { const s = await readJson('post_staff', []); return Array.isArray(s) ? s : []; };

  const imgKey = id => 'post_img_' + id;

  // 글을 쓸 수 있는 사람인지. 성공하면 { admin, name }.
  async function writer(req, res) {
    if (req.query.key) return guard(req, res) ? { admin: true, name: null } : null;
    const who = (req.body && req.body.who) || {};
    let name = String(who.name || '');
    if (login.on) { name = await login.need(req, res); if (!name) return null; }
    if (!(await staff()).includes(name)) { bad(res, '임원진과 총무만 글을 올릴 수 있습니다.', 403); return null; }
    if (login.on) return { admin: false, name };
    if (!NEED_CODE) {
      if (!IS_PROD) return { admin: false, name };
      bad(res, '본인 확인 설정이 없어 지금은 총무만 올릴 수 있습니다.', 403); return null;
    }
    if (!Object.prototype.hasOwnProperty.call(AUTH, name)) {
      bad(res, '연락처가 등록되지 않아 본인 확인을 할 수 없습니다. 총무에게 대신 요청해 주세요.', 403); return null;
    }
    const bucket = 'post|' + name + '|' + (req.ip || '');
    if (tooMany(bucket)) { bad(res, '여러 번 틀렸습니다. 10분 뒤에 다시 해주세요.', 429); return null; }
    const code = String(who.code || '').replace(/\D/g, '');
    if (code.length !== 4 || !codeOk(name, code)) {
      noteFail(bucket);
      bad(res, '전화번호 뒷 4자리가 맞지 않습니다. 이름을 다시 골라 번호를 눌러 주세요.', 403); return null;
    }
    fails.delete(bucket);
    return { admin: false, name };
  }

  app.get('/api/posts', wrap(async (req, res) => {
    const me = login.on ? await login.member(req) : String(req.query.member || '');
    const [posts, st, rules] = await Promise.all([store.all(), staff(), readJson('dues_rules', null)]);
    res.json({
      kinds: R.KINDS,
      canWrite: !!me && st.includes(me),           // 화면에 「글쓰기」를 보일지만 정한다. 실제 확인은 저장할 때 한다
      rules: { lines: (rules && rules.lines) || R.RULES_DEFAULT, at: (rules && rules.at) || null },
      posts: R.order(posts).map(p => ({
        id: p.id, kind: p.kind, title: p.title, body: p.body, pin: !!p.pin, at: p.at, edited: p.edited || null, img: p.img || null,
        author: p.author ? labelOf(p.author) : '총무', mine: !!me && p.author === me,
      })),
    });
  }));

  app.post('/api/posts/save', wrap(async (req, res) => {
    const a = await writer(req, res);
    if (!a) return;
    const b = req.body || {}, doc = R.cleanPost(b), image = R.cleanImage(b.image), now = new Date().toISOString();
    if (!b.id) {
      const p = await store.create({ ...doc, author: a.name, at: now, edited: null });
      if (image) {
        await settings.set(imgKey(p.id), image);
        await store.update(p.id, { ...doc, author: a.name, at: now, edited: null, img: Date.now() });
      }
      return res.json({ ok: true, id: p.id });
    }
    const cur = await store.get(Number(b.id) || 0);
    if (!cur) return bad(res, '그 글이 없습니다. 화면을 새로 열어주세요.', 404);
    if (!a.admin && cur.author !== a.name) return bad(res, '본인이 올린 글만 고칠 수 있습니다.', 403);
    if (image !== undefined) await settings.set(imgKey(cur.id), image);
    const img = image === undefined ? cur.img || null : image ? Date.now() : null;
    await store.update(cur.id, { ...doc, author: cur.author, at: cur.at, edited: now, img });
    res.json({ ok: true, id: cur.id });
  }));

  app.post('/api/posts/delete', wrap(async (req, res) => {
    const a = await writer(req, res);
    if (!a) return;
    const cur = await store.get(Number((req.body || {}).id) || 0);
    if (!cur) return bad(res, '그 글이 없습니다. 화면을 새로 열어주세요.', 404);
    if (!a.admin && cur.author !== a.name) return bad(res, '본인이 올린 글만 지울 수 있습니다.', 403);
    const deleted = await store.del(cur.id);
    if (cur.img) await settings.set(imgKey(cur.id), '');
    res.json({ ok: true, deleted });
  }));

  app.get('/api/posts/:id/image', wrap(async (req, res) => {
    const cur = await store.get(Number(req.params.id) || 0);
    const raw = cur && cur.img ? await settings.get(imgKey(cur.id)) : null;
    if (!raw) return bad(res, '사진이 없습니다.', 404);
    res.set({ 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=86400' });
    res.send(Buffer.from(raw, 'base64'));
  }));

  // ---------- 총무 ----------
  app.get('/api/posts/admin/staff', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    const names = [...(await known())].map(v => ({ v, label: labelOf(v) })).sort((a, b) => a.label.localeCompare(b.label, 'ko'));
    res.json({ staff: await staff(), members: names });
  }));
  app.post('/api/posts/admin/staff', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    const names = (req.body || {}).names, all = await known();
    if (!Array.isArray(names) || names.length > 30) return bad(res, '임원진 목록이 맞지 않습니다.');
    const ok = [...new Set(names.map(String))].filter(n => all.has(n));
    await settings.set('post_staff', JSON.stringify(ok));
    res.json({ ok: true, staff: ok });
  }));
  app.post('/api/posts/admin/rules', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    const lines = R.cleanRules((req.body || {}).text);
    await settings.set('dues_rules', JSON.stringify({ lines, at: new Date().toISOString() }));
    res.json({ ok: true, lines });
  }));
};
