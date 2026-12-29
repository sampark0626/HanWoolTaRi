// 게시판 저장소. posts 한 테이블. pool 이 없으면 메모리에 담는다(로컬 확인용).
const { PostError } = require('./post-rules');
const nf = () => new PostError('해당 글이 없습니다. 화면을 새로 열어 주세요.', 404);

module.exports = function createPostStore(pool) {
  if (!pool) {
    const rows = new Map();
    let seq = 0;
    return {
      kind: 'memory',
      async all() { return [...rows.values()].map(r => ({ ...r })); },
      async get(id) { const r = rows.get(id); return r ? { ...r } : null; },
      async create(doc) { const r = { ...doc, id: ++seq }; rows.set(r.id, r); return { ...r }; },
      async update(id, doc) { if (!rows.has(id)) throw nf(); rows.set(id, { ...doc, id }); return { ...doc, id }; },
      async del(id) { return rows.delete(id) ? 1 : 0; },
    };
  }
  const ready = pool.query(`
    create table if not exists posts (
      id         serial primary key,
      doc        jsonb       not null,
      updated_at timestamptz not null default now()
    )`).then(
      () => console.log('[게시판] 테이블 준비 완료'),
      e => { console.error('[게시판] 테이블 준비 실패:', e.message); throw e; });
  ready.catch(() => {});            // 처리되지 않은 거부로 서버가 죽지 않게 한다
  const q = async (sql, args) => { await ready; return pool.query(sql, args); };
  const row = r => ({ ...r.doc, id: r.id });
  return {
    kind: 'postgres',
    async all() { return (await q('select id, doc from posts')).rows.map(row); },
    async get(id) { const r = await q('select id, doc from posts where id = $1', [id]); return r.rows[0] ? row(r.rows[0]) : null; },
    async create(doc) { return row((await q('insert into posts (doc) values ($1) returning id, doc', [doc])).rows[0]); },
    async update(id, doc) {
      const r = await q('update posts set doc = $2, updated_at = now() where id = $1 returning id, doc', [id, doc]);
      if (!r.rows[0]) throw nf();
      return row(r.rows[0]);
    },
    async del(id) { return (await q('delete from posts where id = $1', [id])).rowCount; },
  };
};
