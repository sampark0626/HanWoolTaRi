// 구글 로그인 계정 저장소. 다른 저장소와 따로 둔다 — 여기서 터져도 투표·보드·경기 기록은 돈다.
//
//   accounts  구글 계정 하나가 한 줄 (sub가 키). 내용은 doc(jsonb).
//             이메일·활동명·묶인 명부 이름·승인 상태만 둔다. 생년은 두지 않는다.
//             전화번호는 단장 PC가 가져갈 때까지만, PC만 풀 수 있게 잠가서 둔다 (phone-box.js).
// pool이 없으면 메모리에 담는다 — 로컬 확인용.
const R = require('./account-rules');

module.exports = function createAccountStore(pool) {
  if (!pool) {
    const rows = new Map();
    return {
      kind: 'memory',
      async all() { return [...rows.values()].map(a => structuredClone(a)); },
      async get(sub) { const a = rows.get(sub); return a ? structuredClone(a) : null; },
      async upsert(sub, fill) {
        const cur = rows.get(sub);
        const others = [...rows.values()].filter(a => a.sub !== sub).map(a => structuredClone(a));
        const next = fill(cur ? structuredClone(cur) : null, others);
        rows.set(sub, next);
        return structuredClone(next);
      },
      // fn(계정, 다른 계정들)은 동기 함수다. 던지면 아무것도 바뀌지 않는다.
      async update(sub, fn) {
        const cur = rows.get(sub);
        if (!cur) throw new R.AccountError('그 계정이 없습니다.', 404);
        const others = [...rows.values()].filter(a => a.sub !== sub).map(a => structuredClone(a));
        const next = fn(structuredClone(cur), others) || cur;
        rows.set(sub, next);
        return structuredClone(next);
      },
    };
  }

  const ready = pool.query(`
    create table if not exists accounts (
      sub        text primary key,
      doc        jsonb       not null,
      updated_at timestamptz not null default now()
    )`).then(
      () => console.log('[계정] 테이블 준비 완료'),
      e => { console.error('[계정] 테이블 준비 실패:', e.message); throw e; });
  ready.catch(() => {});

  // 한 계정을 잠그고 고친다. 승인 판정이 「다른 계정과 이미 묶였나」를 보므로, 쓰기는 한 줄로 세운다.
  let chain = Promise.resolve();
  const serial = fn => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };

  async function tx(sub, fn, create) {
    await ready;
    const c = await pool.connect();
    try {
      await c.query('begin');
      const r = await c.query('select doc from accounts where sub = $1 for update', [sub]);
      const cur = r.rows[0] ? r.rows[0].doc : null;
      if (!cur && !create) throw new R.AccountError('그 계정이 없습니다.', 404);
      const o = await c.query('select doc from accounts where sub <> $1', [sub]);
      const next = fn(cur, o.rows.map(x => x.doc)) || cur;
      await c.query(
        `insert into accounts (sub, doc, updated_at) values ($1, $2, now())
         on conflict (sub) do update set doc = $2, updated_at = now()`, [sub, next]);
      await c.query('commit');
      return next;
    } catch (e) {
      await c.query('rollback').catch(() => {});
      throw e;
    } finally { c.release(); }
  }

  return {
    kind: 'postgres',
    async all() {
      await ready;
      const r = await pool.query('select doc from accounts order by updated_at desc');
      return r.rows.map(x => x.doc);
    },
    async get(sub) {
      await ready;
      const r = await pool.query('select doc from accounts where sub = $1', [sub]);
      return r.rows[0] ? r.rows[0].doc : null;
    },
    upsert: (sub, fill) => serial(() => tx(sub, fill, true)),
    update: (sub, fn) => serial(() => tx(sub, fn, false)),
  };
};
