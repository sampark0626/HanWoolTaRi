// 건의함 저장소. ideas 한 테이블. pool 이 없으면 메모리에 담는다(로컬 확인용).
const { IdeaError } = require('./idea-rules');
const nf = () => new IdeaError('해당 건의가 없습니다. 화면을 새로 열어 주세요.', 404);

module.exports = function createIdeaStore(pool) {
  if (!pool) {
    const rows = new Map();
    let seq = 0;
    return {
      kind: 'memory',
      async all() { return [...rows.values()].map(r => ({ ...r })); },
      async create(doc) { const r = { ...doc, id: ++seq }; rows.set(r.id, r); return { ...r }; },
      async update(id, patch) { if (!rows.has(id)) throw nf(); const r = { ...rows.get(id), ...patch, id }; rows.set(id, r); return { ...r }; },
      // 본인이 아직 처리되지 않은 것만 지운다
      async delNew(id, by) { const r = rows.get(id); return r && r.by === by && r.state === 'new' && rows.delete(id) ? 1 : 0; },
    };
  }
  const ready = pool.query(`
    create table if not exists ideas (
      id         serial primary key,
      doc        jsonb       not null,
      updated_at timestamptz not null default now()
    )`).then(
      () => console.log('[건의함] 테이블 준비 완료'),
      e => { console.error('[건의함] 테이블 준비 실패:', e.message); throw e; });
  ready.catch(() => {});            // 처리되지 않은 거부로 서버가 죽지 않게 한다
  const q = async (sql, args) => { await ready; return pool.query(sql, args); };
  const row = r => ({ ...r.doc, id: r.id });
  return {
    kind: 'postgres',
    async all() { return (await q('select id, doc from ideas')).rows.map(row); },
    async create(doc) { return row((await q('insert into ideas (doc) values ($1) returning id, doc', [doc])).rows[0]); },
    async update(id, patch) {
      const r = await q('update ideas set doc = doc || $2::jsonb, updated_at = now() where id = $1 returning id, doc', [id, patch]);
      if (!r.rows[0]) throw nf();
      return row(r.rows[0]);
    },
    async delNew(id, by) { return (await q("delete from ideas where id = $1 and doc->>'by' = $2 and doc->>'state' = 'new'", [id, by])).rowCount; },
  };
};
