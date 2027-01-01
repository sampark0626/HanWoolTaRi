// 단장 PC가 전화번호를 가져가고, 사이트에서는 지운다.  /api/join/*
//
//   PC의 scripts/phone_sync.mjs 만 부른다 (머리글 x-join-key). 회원 로그인이나 총무 비밀번호로는 열리지 않는다.
//     GET  /api/join/pull   기다리는 번호 — 잠긴 채로만 나간다
//                           가입된 계정의 것만. 승인을 기다리는 분의 번호는 승인된 뒤에 나가고, 거절되면 그대로 지워진다
//     POST /api/join/done   명부에 적었다 → 번호를 지운다
//     GET  /api/join/old · POST /api/join/old   예전 투표에 남은 뒷 4자리: 몇 건인지 · 지우기
const A = require('./account-rules');

module.exports = function mountJoin(app, { store, box, votes }) {
  const wrap = fn => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!box || !box.tokenOk(req.headers['x-join-key'])) return res.status(403).json({ error: '열쇠가 맞지 않습니다.' });
    try { await fn(req, res); }
    catch (e) {
      if (e instanceof A.AccountError) return res.status(e.status).json({ error: e.message });
      console.error('[전화번호] 처리하지 못했습니다:', e.code || e.name);           // 값이 섞이지 않게 종류만 남긴다
      res.status(503).json({ error: '처리하지 못했습니다. 잠시 후 다시 시도해 주세요.' });
    }
  };
  app.get('/api/join/pull', wrap(async (req, res) => {
    res.json({ items: (await store.all()).filter(a => a.phone_box && a.status === 'approved').map(a => ({
      sub: a.sub, id: a.phone_id, box: a.phone_box, name: a.name, member: a.member || null, status: a.status, at: a.phone_at,
    })) });
  }));
  app.post('/api/join/done', wrap(async (req, res) => {
    const b = req.body || {};
    // 그사이 다시 입력했으면(id가 다르면) 새 번호는 남겨 두고 다음번에 가져간다
    let done = false;
    const out = await store.update(String(b.sub || ''), a => {
      if (!a.phone_box || a.phone_id !== b.id || a.status !== 'approved') return a;
      done = true;
      return A.settle(a, String(b.result || ''));
    });
    res.json({ ok: true, done, status: out.status });
  }));
  const old = async () => (await votes.all()).filter(r => r.payload && 'code' in r.payload).length;
  app.get('/api/join/old', wrap(async (req, res) => res.json({ votes: await old() })));
  app.post('/api/join/old', wrap(async (req, res) => { await votes.dropCodes(); res.json({ votes: await old() }); }));
};
