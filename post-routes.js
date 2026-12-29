// 게시판 API.  /api/posts/*
//
//   누구나(링크)        보기: GET /api/posts — 글과 회비 규칙
//   임원(직책이 있는 분) 글 올리기, **자기 글** 고치기·지우기. 구글 로그인, 꺼져 있으면 이름 + 전화 뒷 4자리(틀리면 막는다)
//   총무(열쇠, ?key=)·회장  모든 글, 회비 규칙 고치기
//
//   사진은 글마다 한 장. 글과 따로 settings 의 post_img_<글 번호>에 둔다 — 목록을 부를 때마다 사진까지 읽지 않게.
//   보기: GET /api/posts/:id/image
//   첨부 파일은 글마다 셋까지. 목록(이름·크기)은 글에, 내용은 settings 의 post_file_<글 번호>_<파일 번호>에 둔다.
//   올리기: POST /api/posts/file/add · 떼기: POST /api/posts/file/del · 받기: GET /api/posts/:id/file/:fid
//   누가 임원인지는 roles.js 가 정한다.
const express = require('express');
const R = require('./post-rules');

module.exports = function mountPosts(app, deps) {
  const {
    store, settings, LABELS, AUTH, NEED_CODE, codeOk, guard, tooMany, noteFail, fails,
    IS_PROD, roles, login = require('./login-gate').OFF,
  } = deps;
  const labelOf = n => LABELS[n] || n;
  const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
  const wrap = fn => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { await fn(req, res); }
    catch (e) {
      if (e instanceof R.PostError) return res.status(e.status).json({ error: e.message });
      console.error('[게시판]', e);
      res.status(503).json({ error: '게시판을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' });
    }
  };
  const readJson = async (key, dflt) => {
    const raw = await settings.get(key);
    try { return raw ? JSON.parse(raw) : dflt; } catch (e) { return dflt; }
  };

  const imgKey = id => 'post_img_' + id, fileKey = (id, fid) => `post_file_${id}_${fid}`;

  // 글을 쓸 수 있는 사람인지. 성공하면 { admin, name }.
  async function writer(req, res) {
    if (req.query.key) return guard(req, res) ? { admin: true, name: req.role ? req.role.name : null } : null;
    const who = (req.body && req.body.who) || {};
    let name = String(who.name || '');
    if (login.on) {
      name = await login.need(req, res);
      if (!name) return null;
      const w = await roles.who(req);
      if (w.caps.includes('post')) return { admin: w.caps.includes('all'), name };
      bad(res, w.kinds.length ? '전화번호가 확인된 뒤에 글을 등록할 수 있습니다.' : '임원진과 총무만 글을 등록할 수 있습니다.', 403);
      return null;
    }
    if (!(await roles.names()).includes(name)) { bad(res, '임원진과 총무만 글을 등록할 수 있습니다.', 403); return null; }
    if (!NEED_CODE) {
      if (!IS_PROD) return { admin: false, name };
      bad(res, '본인 확인 설정이 없어 현재 총무만 등록할 수 있습니다.', 403); return null;
    }
    if (!Object.prototype.hasOwnProperty.call(AUTH, name)) {
      bad(res, '연락처가 등록되지 않아 본인 확인을 할 수 없습니다. 총무에게 대신 요청해 주세요.', 403); return null;
    }
    const bucket = 'post|' + name + '|' + (req.ip || '');
    if (tooMany(bucket)) { bad(res, '입력 가능 횟수를 초과했습니다. 10분 후 다시 시도해 주세요.', 429); return null; }
    const code = String(who.code || '').replace(/\D/g, '');
    if (code.length !== 4 || !codeOk(name, code)) {
      noteFail(bucket);
      bad(res, '전화번호 뒷 4자리가 맞지 않습니다. 이름을 다시 선택한 후 번호를 입력해 주세요.', 403); return null;
    }
    fails.delete(bucket);
    return { admin: false, name };
  }

  app.get('/api/posts', wrap(async (req, res) => {
    const me = login.on ? await login.member(req) : String(req.query.member || '');
    const [posts, can, rules] = await Promise.all([store.all(),
      login.on ? roles.can(req, 'post') : roles.names().then(l => l.includes(me)), readJson('dues_rules', null)]);
    res.json({
      kinds: R.KINDS,
      canWrite: !!me && can,           // 화면에 「글쓰기」를 보일지만 정한다. 실제 확인은 저장할 때 한다
      rules: { lines: (rules && rules.lines) || R.RULES_DEFAULT, at: (rules && rules.at) || null },
      posts: R.order(posts).map(p => ({
        id: p.id, kind: p.kind, title: p.title, body: p.body, pin: !!p.pin, at: p.at, edited: p.edited || null, img: p.img || null, files: p.files || [],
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
    if (!cur) return bad(res, '해당 글이 없습니다. 화면을 새로 열어 주세요.', 404);
    if (!a.admin && cur.author !== a.name) return bad(res, '본인이 등록한 글만 수정할 수 있습니다.', 403);
    if (image !== undefined) await settings.set(imgKey(cur.id), image);
    const img = image === undefined ? cur.img || null : image ? Date.now() : null;
    await store.update(cur.id, { ...doc, author: cur.author, at: cur.at, edited: now, img, files: cur.files || [] });
    res.json({ ok: true, id: cur.id });
  }));

  app.post('/api/posts/delete', wrap(async (req, res) => {
    const a = await writer(req, res);
    if (!a) return;
    const cur = await store.get(Number((req.body || {}).id) || 0);
    if (!cur) return bad(res, '해당 글이 없습니다. 화면을 새로 열어 주세요.', 404);
    if (!a.admin && cur.author !== a.name) return bad(res, '본인이 등록한 글만 삭제할 수 있습니다.', 403);
    const deleted = await store.del(cur.id);
    if (cur.img) await settings.set(imgKey(cur.id), '');
    for (const f of cur.files || []) await settings.set(fileKey(cur.id, f.id), '');
    res.json({ ok: true, deleted });
  }));

  app.get('/api/posts/:id/image', wrap(async (req, res) => {
    const cur = await store.get(Number(req.params.id) || 0);
    const raw = cur && cur.img ? await settings.get(imgKey(cur.id)) : null;
    if (!raw) return bad(res, '사진이 없습니다.', 404);
    res.set({ 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=86400' });
    res.send(Buffer.from(raw, 'base64'));
  }));

  // ---------- 첨부 파일 ----------
  // 고칠 수 있는 사람인지 보고 글을 돌려준다.
  async function editable(req, res) {
    const a = await writer(req, res);
    if (!a) return null;
    const cur = await store.get(Number((req.body || {}).id) || 0);
    if (!cur) { bad(res, '해당 글이 없습니다. 화면을 새로 열어 주세요.', 404); return null; }
    if (!a.admin && cur.author !== a.name) { bad(res, '본인이 등록한 글만 수정할 수 있습니다.', 403); return null; }
    return cur;
  }
  // 파일이 커서 이 주소만 큰 요청을 받는다. 회원 관문을 지난 뒤에 읽는다(server.js 는 이 주소를 건너뛴다).
  const big = express.json({ limit: '4500kb' });
  const readBig = (req, res, next) => big(req, res, e => (e ? bad(res, '파일이 너무 큽니다. 3MB까지 첨부할 수 있습니다.', 413) : next()));
  app.post('/api/posts/file/add', readBig, wrap(async (req, res) => {
    const cur = await editable(req, res);
    if (!cur) return;
    const f = R.cleanFile(req.body), files = cur.files || [];
    if (files.length >= R.FILES_MAX) return bad(res, `파일은 ${R.FILES_MAX}개까지 첨부할 수 있습니다.`);
    const fid = Math.max(Date.now(), ...files.map(x => x.id + 1));
    await settings.set(fileKey(cur.id, fid), f.data);
    await store.update(cur.id, { ...cur, files: [...files, { id: fid, name: f.name, size: f.size }] });
    res.json({ ok: true, id: fid });
  }));
  app.post('/api/posts/file/del', wrap(async (req, res) => {
    const cur = await editable(req, res);
    if (!cur) return;
    const fid = Number(req.body.fid), files = cur.files || [];
    if (!files.some(f => f.id === fid)) return bad(res, '해당 파일이 없습니다. 화면을 새로 열어 주세요.', 404);
    await store.update(cur.id, { ...cur, files: files.filter(f => f.id !== fid) });
    await settings.set(fileKey(cur.id, fid), '');
    res.json({ ok: true });
  }));
  // 늘 내려받기로만 준다. 브라우저가 이 사이트의 화면으로 열지 않는다.
  app.get('/api/posts/:id/file/:fid', wrap(async (req, res) => {
    const cur = await store.get(Number(req.params.id) || 0);
    const f = cur && (cur.files || []).find(x => x.id === Number(req.params.fid));
    const raw = f ? await settings.get(fileKey(cur.id, f.id)) : null;
    if (!raw) return bad(res, '파일이 없습니다.', 404);
    res.attachment(f.name);
    res.set({ 'Content-Type': /\.pdf$/i.test(f.name) ? 'application/pdf' : 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=86400' });
    res.send(Buffer.from(raw, 'base64'));
  }));

  // ---------- 총무 ----------
  app.post('/api/posts/admin/rules', wrap(async (req, res) => {
    if (!guard(req, res)) return;
    const lines = R.cleanRules((req.body || {}).text);
    await settings.set('dues_rules', JSON.stringify({ lines, at: new Date().toISOString() }));
    res.json({ ok: true, lines });
  }));
};
