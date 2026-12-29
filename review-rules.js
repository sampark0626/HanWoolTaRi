// 하이라이트 영상 검토 (단장 본인만).  /api/matches/review (match-routes.js)
//
//   실제 규칙과 게시는 자동 시작 스크립트(Apps Script)가 맡는다. 사이트는 그 스크립트를 부를 수 없어서
//     · 스크립트가 보낸 검토 목록(view)을 보여주고
//     · 단장이 누른 것을 요청(ops)으로 모아 두었다가, 스크립트가 물을 때(5분~1시간) 내준다.
//   요청은 id 로 한 번만 처리된다. 스크립트가 결과(done)를 돌려주면 지운다.
const crypto = require('crypto');
class ReviewError extends Error { constructor(m, status = 400) { super(m); this.status = status; } }

const DATE = /^\d{4}-\d{2}-\d{2}$/, MONTH = /^\d{4}-(0[1-9]|1[0-2])$/, LABEL = /^\d{1,3}경기$/;
const STATUS = ['pending', 'publish', 'running', 'published', 'auto_published', 'failed'];
const MONTHLY = ['none', 'waiting_tags', 'build', 'running', 'done', 'failed'];
const str = (v, n) => (v == null ? null : String(v).slice(0, n) || null);
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const one = (v, list) => (list.includes(v) ? v : null);
const yt = v => (/^https:\/\/(youtu\.be|(www\.)?youtube\.com)\//.test(String(v)) ? String(v).slice(0, 200) : null);
const thumb = v => (/^https:\/\/[\w-]+\.googleusercontent\.com\/[^\s"'<>]+$/.test(String(v)) ? String(v).slice(0, 1000) : null);
const list = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);

// 스크립트가 보낸 목록에서 정해진 칸만 담는다
function cleanView(v) {
  return {
    games: list(v.games, 30).filter(g => g && DATE.test(g.date) && LABEL.test(g.label) && STATUS.includes(g.status)).map(g => ({
      date: g.date, label: g.label, status: g.status, name: str(g.name, 120) || `${g.date} ${g.label}`,
      kind: one(g.kind, ['scrimmage', 'opponent']), opponent: str(g.opponent, 40) || '',
      attackEnd: one(g.attackEnd, ['building', 'tree']), switchAtIdx: num(g.switchAtIdx),
      autoAt: str(g.autoAt, 40), ytUrl: yt(g.ytUrl), error: str(g.error, 300),
      editable: !!g.editable, publishable: !!g.publishable, hasEnd: !!g.hasEnd,
      clips: list(g.clips, 300).filter(c => c && Number.isInteger(c.idx) && c.idx > 0).map(c => ({
        idx: c.idx, fileId: /^[\w-]{10,200}$/.test(String(c.fileId)) ? c.fileId : null, dur: num(c.dur) || 0, peak: num(c.peak), shots: num(c.shots) || 0,
        end: one(c.end, ['building', 'tree']), sideOverride: one(c.sideOverride, ['attack', 'defense']),
        removed: !!c.removed, conceded: !!c.conceded, source: one(c.source, ['db', 'ai', 'db+ai']) || 'db', thumb: thumb(c.thumb),
      })),
    })),
    months: list(v.months, 6).filter(m => m && MONTH.test(m.month) && MONTHLY.includes(m.status)).map(m => ({
      month: m.month, status: m.status, games: num(m.games) || 0, untagged: num(m.untagged) || 0, ytUrl: yt(m.ytUrl), canBuild: !!m.canBuild })),
    opponents: list(v.opponents, 8).map(x => str(x, 40)).filter(Boolean),
  };
}

const keyOf = o => (o.type === 'month' ? o.month : `${o.date} ${o.label}`);

// 단장이 보낸 요청
function cleanOp(b) {
  if (b && b.type === 'month') {
    if (!MONTH.test(b.month)) throw new ReviewError('월이 맞지 않습니다.');
    return { type: 'month', month: b.month };
  }
  if (!b || !DATE.test(b.date) || !LABEL.test(b.label)) throw new ReviewError('경기를 다시 선택해 주세요.');
  const op = { type: 'game', date: b.date, label: b.label, fields: {}, clips: {}, publish: b.publish === true };
  const f = b.fields || {}, bad = () => { throw new ReviewError('선택한 값이 맞지 않습니다. 새로고침한 뒤 다시 시도해 주세요.'); };
  const pick = (from, to, k, ok) => { if (k in from) { if (from[k] !== null && !ok(from[k])) bad(); to[k] = from[k]; } };
  pick(f, op.fields, 'kind', v => ['scrimmage', 'opponent'].includes(v));
  if ('opponent' in f) op.fields.opponent = String(f.opponent || '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  pick(f, op.fields, 'attack_end', v => ['building', 'tree'].includes(v));
  pick(f, op.fields, 'switch_at_idx', v => Number.isInteger(v) && v > 0);
  const clips = Object.entries(b.clips || {});
  if (clips.length > 300) bad();
  for (const [k, t] of clips) {
    if (!/^[1-9]\d{0,3}$/.test(k) || !t || typeof t !== 'object') bad();
    const c = {};
    pick(t, c, 'side_override', v => ['attack', 'defense'].includes(v));
    for (const x of ['removed', 'conceded']) if (x in t) c[x] = t[x] === true;
    if (Object.keys(c).length) op.clips[k] = c;
  }
  if (!op.publish && !Object.keys(op.fields).length && !Object.keys(op.clips).length) throw new ReviewError('바꾼 것이 없습니다.');
  return op;
}

// 아직 안 가져간 같은 경기의 요청에는 합친다. 이미 가져간 것은 그대로 두고 뒤에 붙인다.
function addOp(st, b, now) {
  const op = cleanOp(b), ops = st.ops || [], v = st.view;
  if (!v) throw new ReviewError('아직 받은 검토 목록이 없습니다.', 409);
  if (op.type === 'game') {
    const g = v.games.find(x => keyOf({ ...x, type: 'game' }) === keyOf(op));
    if (!g) throw new ReviewError('목록에 없는 경기입니다. 새로고침해 주세요.', 409);
    if (!g.editable) throw new ReviewError('게시하는 중이라 현재 수정할 수 없습니다.', 409);
    if (op.publish && !g.publishable) throw new ReviewError('이미 게시한 경기입니다.', 409);
  } else {
    const m = v.months.find(x => x.month === op.month);
    if (!m || !m.canBuild) throw new ReviewError('현재 만들 수 없는 달입니다.', 409);
  }
  const i = ops.findIndex(o => !o.takenAt && keyOf(o) === keyOf(op));
  let next = { id: crypto.randomUUID(), at: now, ...op };
  if (i >= 0 && op.type === 'game') {
    const old = ops[i], clips = { ...old.clips };
    for (const [k, t] of Object.entries(op.clips)) clips[k] = { ...clips[k], ...t };
    next = { ...next, fields: { ...old.fields, ...op.fields }, clips, publish: old.publish || op.publish };
  }
  const rest = ops.filter((o, n) => n !== i);
  if (rest.length >= 20) throw new ReviewError('대기 중인 요청이 너무 많습니다. 반영된 뒤에 다시 시도해 주세요.', 409);
  const results = { ...(st.results || {}) }; delete results[keyOf(op)];
  return { ...st, ops: [...rest, next], results };
}
function cancelOp(st, id) {
  const op = (st.ops || []).find(o => o.id === id);
  if (!op) throw new ReviewError('이미 처리된 요청입니다. 새로고침해 주세요.', 409);
  if (op.takenAt) throw new ReviewError('이미 처리를 시작해 취소할 수 없습니다.', 409);
  return { ...st, ops: st.ops.filter(o => o !== op) };
}

// 스크립트와 맞추기. 돌려줄 요청과 새로 저장할 상태를 함께 준다.
function sync(st, b, now) {
  const out = { ...st, ops: st.ops || [], results: { ...(st.results || {}) }, seenAt: now };
  if (b && b.view) { out.view = cleanView(b.view); out.viewAt = now; }
  const done = new Map(list(b && b.done, 20).filter(d => d && typeof d.id === 'string').map(d => [d.id, d]));
  for (const o of out.ops) {
    const d = done.get(o.id);
    if (d) out.results[keyOf(o)] = { ok: d.ok === true, text: str(d.text, 300) || '', at: now };
  }
  out.ops = out.ops.filter(o => !done.has(o.id)).map(o => ({ ...o, takenAt: done.size ? o.takenAt : o.takenAt || now }));
  // 목록에서 빠진 경기의 결과는 지운다
  if (out.view) {
    const live = new Set([...out.view.games.map(g => `${g.date} ${g.label}`), ...out.view.months.map(m => m.month)]);
    for (const k of Object.keys(out.results)) if (!live.has(k)) delete out.results[k];
  }
  return { state: out, reply: { ops: done.size ? [] : out.ops.map(({ at, takenAt, ...o }) => o), needView: !out.view } };
}
module.exports = { ReviewError, cleanView, cleanOp, addOp, cancelOp, sync, keyOf };
