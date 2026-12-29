// 일정·참석 저장소.  events (일정 한 줄) · event_replies (일정 × 회원 한 줄)
//
// 답을 일정 안에 묶지 않고 따로 둔다 — 여러 분이 동시에 눌러도 서로 덮어쓰지 않는다.
// 투표·보드 저장소와 따로 돈다. pool 이 없으면 메모리에 담는다(로컬 확인용).
const { EventError } = require('./event-rules');
const nf = () => new EventError('해당 일정이 없습니다. 화면을 새로 열어 주세요.', 404);

module.exports = function createEventStore(pool) {
  if (!pool) {
    const events = new Map(), replies = new Map();     // replies: id → Map(member → payload)
    let seq = 0;
    return {
      kind: 'memory',
      async all() { return [...events.values()].map(e => ({ ...e })); },
      async get(id) { const e = events.get(id); return e ? { ...e } : null; },
      async replies() {
        return [...replies].flatMap(([id, m]) => [...m].map(([member, p]) => ({ id, member, ...p })));
      },
      async create(doc) {
        const e = { ...doc, id: ++seq };
        events.set(e.id, e); replies.set(e.id, new Map());
        return { ...e };
      },
      async createAuto(doc) {
        return [...events.values()].some(e => e.auto === doc.auto) ? null : this.create(doc);
      },
      async update(id, doc) {
        if (!events.has(id)) throw nf();
        events.set(id, { ...doc, id });
        return { ...doc, id };
      },
      async del(id) { replies.delete(id); return events.delete(id) ? 1 : 0; },
      async reply(id, member, payload) {
        if (!events.has(id)) throw nf();
        if (payload) replies.get(id).set(member, { ...payload }); else replies.get(id).delete(member);
      },
    };
  }

  const ready = pool.query(`
    create table if not exists events (
      id         serial primary key,
      doc        jsonb       not null,
      updated_at timestamptz not null default now()
    );
    create table if not exists event_replies (
      event_id   int         not null references events(id) on delete cascade,
      member     text        not null,
      payload    jsonb       not null,
      updated_at timestamptz not null default now(),
      primary key (event_id, member)
    );
    create unique index if not exists events_auto on events ((doc->>'auto'))`).then(
      () => console.log('[일정] 테이블 준비 완료'),
      e => { console.error('[일정] 테이블 준비 실패:', e.message); throw e; });
  ready.catch(() => {});            // 처리되지 않은 거부로 서버가 죽지 않게 한다

  const q = async (sql, args) => { await ready; return pool.query(sql, args); };
  const row = r => ({ ...r.doc, id: r.id });
  return {
    kind: 'postgres',
    async all() { return (await q('select id, doc from events')).rows.map(row); },
    async get(id) {
      const r = await q('select id, doc from events where id = $1', [id]);
      return r.rows[0] ? row(r.rows[0]) : null;
    },
    async replies() {
      return (await q('select event_id, member, payload from event_replies')).rows
        .map(r => ({ id: r.event_id, member: r.member, ...r.payload }));
    },
    async create(doc) {
      return row((await q('insert into events (doc) values ($1) returning id, doc', [doc])).rows[0]);
    },
    // 자동으로 만드는 일요일. 배포 중 서버가 잠깐 둘이어도 하루에 하나만 생긴다.
    async createAuto(doc) {
      const r = await q('insert into events (doc) values ($1) on conflict do nothing returning id, doc', [doc]);
      return r.rows[0] ? row(r.rows[0]) : null;
    },
    async update(id, doc) {
      const r = await q('update events set doc = $2, updated_at = now() where id = $1 returning id, doc', [id, doc]);
      if (!r.rows[0]) throw nf();
      return row(r.rows[0]);
    },
    async del(id) { return (await q('delete from events where id = $1', [id])).rowCount; },
    async reply(id, member, payload) {
      if (!payload) { await q('delete from event_replies where event_id = $1 and member = $2', [id, member]); return; }
      try {
        await q(`insert into event_replies (event_id, member, payload, updated_at) values ($1, $2, $3, now())
          on conflict (event_id, member) do update set payload = $3, updated_at = now()`, [id, member, payload]);
      } catch (e) {
        if (e.code === '23503') throw nf();     // 누르는 사이 일정이 지워졌다
        throw e;
      }
    },
  };
};
