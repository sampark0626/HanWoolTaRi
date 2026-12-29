// 경기 기록 저장소. 투표·보드·등번호 저장소와 따로 둔다 — 여기서 터져도 나머지는 돈다.
//
//   matches  경기 한 건이 한 줄. 내용은 doc(jsonb) 하나에 담는다 (라인업·골 기록 포함).
//            match_date + label 은 따로 열로 두고 겹치지 않게 막는다 — 같은 날 같은 번호 경기는 하나뿐이다.
//            HLEditor가 영상 링크를 보낼 때 이 둘로 경기를 찾는다.
//
// 한 해에 많아야 백여 경기라 통계는 전부 읽어서 JS에서 센다 (match-rules.js).
// pool이 없으면 메모리에 담는다 — 로컬 확인용.
const R = require('./match-rules');

const dup = () => new R.MatchError('같은 날짜에 같은 번호 경기가 이미 있습니다.', 409);
const nf = () => new R.MatchError('해당 경기가 없습니다.', 404);

module.exports = function createMatchStore(pool) {
  if (!pool) {
    const rows = new Map();
    let seq = 0;
    const clash = (d, id) => [...rows.values()].some(m => m.id !== id && m.date === d.date && m.label === d.label);
    return {
      kind: 'memory',
      async all() { return [...rows.values()].map(m => structuredClone(m)); },
      async get(id) { const m = rows.get(id); return m ? structuredClone(m) : null; },
      async find(date, label) {
        const m = [...rows.values()].find(x => x.date === date && x.label === label);
        return m ? structuredClone(m) : null;
      },
      async create(doc) {
        if (clash(doc, null)) throw dup();
        const m = { ...structuredClone(doc), id: ++seq };
        rows.set(m.id, m);
        return structuredClone(m);
      },
      // fn은 동기 함수다. 던지면 아무것도 바뀌지 않는다.
      async update(id, fn) {
        const cur = rows.get(id);
        if (!cur) throw nf();
        const next = structuredClone(cur);
        const out = fn(next) || next;
        out.id = id;
        if (clash(out, id)) throw dup();
        rows.set(id, out);
        return structuredClone(out);
      },
      async del(id) { return rows.delete(id) ? 1 : 0; },
    };
  }

  const ready = pool.query(`
    create table if not exists matches (
      id         serial primary key,
      match_date date        not null,
      label      int         not null,
      doc        jsonb       not null,
      updated_at timestamptz not null default now(),
      unique (match_date, label)
    )`).then(
      () => console.log('[경기] 테이블 준비 완료'),
      e => { console.error('[경기] 테이블 준비 실패:', e.message); throw e; });
  ready.catch(() => {});            // 처리되지 않은 거부로 서버가 죽지 않게 한다

  const toDoc = r => ({ ...r.doc, id: r.id });
  const isDup = e => e && e.code === '23505';

  return {
    kind: 'postgres',
    async all() {
      await ready;
      const r = await pool.query('select id, doc from matches order by match_date desc, label desc');
      return r.rows.map(toDoc);
    },
    async get(id) {
      await ready;
      const r = await pool.query('select id, doc from matches where id = $1', [id]);
      return r.rows[0] ? toDoc(r.rows[0]) : null;
    },
    async find(date, label) {
      await ready;
      const r = await pool.query('select id, doc from matches where match_date = $1 and label = $2', [date, label]);
      return r.rows[0] ? toDoc(r.rows[0]) : null;
    },
    async create(doc) {
      await ready;
      const d = { ...doc }; delete d.id;
      try {
        const r = await pool.query(
          'insert into matches (match_date, label, doc) values ($1, $2, $3) returning id, doc',
          [d.date, d.label, d]);
        return toDoc(r.rows[0]);
      } catch (e) { if (isDup(e)) throw dup(); throw e; }
    },
    // 두 사람이 같은 경기를 동시에 고쳐도 한 사람씩 지나가게 행을 잠근다.
    async update(id, fn) {
      await ready;
      const c = await pool.connect();
      try {
        await c.query('begin');
        const r = await c.query('select id, doc from matches where id = $1 for update', [id]);
        if (!r.rows[0]) throw nf();
        const next = toDoc(r.rows[0]);
        const out = fn(next) || next;
        delete out.id;
        await c.query('update matches set match_date = $2, label = $3, doc = $4, updated_at = now() where id = $1',
          [id, out.date, out.label, out]);
        await c.query('commit');
        return { ...out, id };
      } catch (e) {
        await c.query('rollback').catch(() => {});
        if (isDup(e)) throw dup();
        throw e;
      } finally { c.release(); }
    },
    async del(id) {
      await ready;
      const r = await pool.query('delete from matches where id = $1', [id]);
      return r.rowCount;
    },
  };
};
