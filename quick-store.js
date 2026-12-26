// 간단 골·도움 기록 저장소. 날짜 하나에 한 줄.
//
//   match_goals: match_date (primary key) · doc(jsonb) · updated_at
// 표는 서버가 켜질 때 없으면 만든다 (matches · events 와 같은 방식 — 운영 DB를 손으로 건드리지 않는다).
// pool 이 없으면 메모리에 담는다 — 로컬 확인용.
//
// 같은 날에 다시 저장하면 그 날 한 줄을 덮어쓴다 (한 날짜 = 한 기록).

module.exports = function createQuickStore(pool) {
  if (!pool) {
    const rows = new Map();
    return {
      kind: 'memory',
      async all() { return [...rows.values()].map(d => structuredClone(d)); },
      async get(date) { const d = rows.get(date); return d ? structuredClone(d) : null; },
      async save(date, doc) {
        const d = { ...structuredClone(doc), date };
        rows.set(date, d);
        return structuredClone(d);
      },
      async del(date) { return rows.delete(date) ? 1 : 0; },
    };
  }

  const ready = pool.query(`
    create table if not exists match_goals (
      match_date date        primary key,
      doc        jsonb       not null,
      updated_at timestamptz not null default now()
    )`).then(
    () => console.log('[기록] 간단 골·도움 테이블 준비 완료'),
    e => { console.error('[기록] 간단 골·도움 테이블 준비 실패:', e.message); throw e; });
  ready.catch(() => {});            // 처리되지 않은 거부로 서버가 죽지 않게 한다

  // match_date 는 글자로 받는다 ('YYYY-MM-DD') — Date 로 받으면 기기 시간대에 따라 하루가 밀린다.
  const toDoc = r => ({ ...r.doc, date: r.date });

  return {
    kind: 'postgres',
    async all() {
      await ready;
      const r = await pool.query('select match_date::text as date, doc from match_goals order by match_date desc');
      return r.rows.map(toDoc);
    },
    async get(date) {
      await ready;
      const r = await pool.query('select match_date::text as date, doc from match_goals where match_date = $1', [date]);
      return r.rows[0] ? toDoc(r.rows[0]) : null;
    },
    async save(date, doc) {
      await ready;
      const d = { ...doc, date };
      await pool.query(
        `insert into match_goals (match_date, doc, updated_at) values ($1, $2, now())
         on conflict (match_date) do update set doc = $2, updated_at = now()`, [date, d]);
      return d;
    },
    async del(date) {
      await ready;
      const r = await pool.query('delete from match_goals where match_date = $1', [date]);
      return r.rowCount;
    },
  };
};
