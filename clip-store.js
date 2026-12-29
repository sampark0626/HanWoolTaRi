// 골 판독용 짧은 영상 저장소. 경기 문서(matches)에 넣으면 목록을 읽을 때마다 딸려 오므로 표를 따로 둔다.
// pool 이 없으면 메모리에 담는다(로컬 확인용).
// 데이터베이스는 1GB 이고 다른 기록과 함께 쓴다. 짧은 영상은 이만큼만 담고, 넘으면 받지 않는다(판독은 유튜브로 할 수 있다).
const TOTAL_MAX = 200 * 1024 * 1024;
module.exports = function createClipStore(pool) {
  if (!pool) {
    const rows = new Map(), k = (m, s) => m + ':' + s;
    return {
      async put(m, s, data) { rows.set(k(m, s), data); },
      async size() { return [...rows.values()].reduce((n, b) => n + b.length, 0); },
      async drop(m) { for (const x of rows.keys()) if (x.startsWith(m + ':')) rows.delete(x); },
      async get(m, s) { return rows.get(k(m, s)) || null; },
    };
  }
  const ready = pool.query(`
    create table if not exists match_clips (
      match_id int         not null references matches(id) on delete cascade,
      scene_id int         not null,
      data     bytea       not null,
      at       timestamptz not null default now(),
      primary key (match_id, scene_id)
    )`);
  ready.catch(e => console.error('[판독 영상] 테이블 준비 실패:', e.message));
  return {
    async put(m, s, data) {
      await ready;
      await pool.query(`insert into match_clips (match_id, scene_id, data) values ($1, $2, $3)
        on conflict (match_id, scene_id) do update set data = excluded.data, at = now()`, [m, s, data]);
    },
    async size() {
      await ready;
      return Number((await pool.query('select coalesce(sum(octet_length(data)), 0) as n from match_clips')).rows[0].n);
    },
    async drop(m) { await ready; await pool.query('delete from match_clips where match_id = $1', [m]); },
    async get(m, s) {
      await ready;
      const r = await pool.query('select data from match_clips where match_id = $1 and scene_id = $2', [m, s]);
      return r.rows[0] ? r.rows[0].data : null;
    },
  };
};
module.exports.TOTAL_MAX = TOTAL_MAX;
